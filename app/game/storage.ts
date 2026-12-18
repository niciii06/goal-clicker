// Local save handling, normalisation of stored games and mini game cooldowns.
import type { GameFeatures } from "../feature-data";
import type { GameState, LayoutCardId, MiniGameCooldowns, MiniGameId } from "./types";
import { ACHIEVEMENTS, BACKUP_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, BALANCE_VERSION, DEFAULT_LAYOUT_ORDER, LAYOUT_CARD_IDS, LEGACY_STORAGE_KEYS, MAX_SEASON_STARS, MINI_GAME_COOLDOWN_SECONDS, MINI_GAME_IDS, RECOVERY_STORAGE_KEY, STORAGE_KEY } from "./constants";
import { compareStoredGameProgress, parseStoredGame, selectSafestStoredGame, shouldRejectRegressedSave } from "../save-safety";
import type { StoredGameLike } from "../save-safety";
import { getPassiveIncomePower, normalizeUpgrades } from "./economy";
import { GAME_FEATURES_SCHEMA_VERSION, getGoalBoostedPassiveReward, initialGameFeatures, normalizeGameFeatures, normalizeSaveReceipts } from "../feature-data";
import { bumpSaveRevision, readSaveRevision, SAVE_WRITER_KEY, setLocalSaveFailed } from "./save-revision";
import { getCurrentTime } from "./clock";
import { pendingSaveKey, readPendingSlots, readSaveOwner } from "./pending-save";
import type { PendingSlot } from "./pending-save";

/**
 * The most passive income a hidden tab earns when it comes back (or saves in the background): 8 hours. The time
 * itself is measured with the monotonic clock (app/game/clock.ts), so changing the system clock earns nothing.
 */
export const MAX_BACKGROUND_CATCH_UP_MS = 8 * 60 * 60_000;

export function normalizeLayoutOrder(value: unknown) {
  const saved = Array.isArray(value) ? value.filter((id): id is LayoutCardId => typeof id === "string" && LAYOUT_CARD_IDS.includes(id as LayoutCardId)) : [];
  return [...new Set(saved), ...DEFAULT_LAYOUT_ORDER.filter((id) => !saved.includes(id))];
}

export function initialMiniGameCooldowns(): MiniGameCooldowns {
  return { penalty: 0, dribble: 0, crossbar: 0, prediction: 0 };
}

export function normalizeMiniGameCooldowns(cooldowns: Partial<MiniGameCooldowns> | undefined): MiniGameCooldowns {
  const normalized = initialMiniGameCooldowns();
  for (const id of MINI_GAME_IDS) normalized[id] = Math.max(0, Number(cooldowns?.[id]) || 0);
  return normalized;
}

import { settleImportRestore } from "./import-recovery";

export function readStoredGame() {
  // A restore cut off before its copy moved is settled while the stored game is still exactly the one it wrote.
  settleImportRestore(localStorage);
  const safest = selectSafestStoredGame([
    { key: STORAGE_KEY, raw: localStorage.getItem(STORAGE_KEY) },
    { key: BACKUP_STORAGE_KEY, raw: localStorage.getItem(BACKUP_STORAGE_KEY) },
    { key: RECOVERY_STORAGE_KEY, raw: localStorage.getItem(RECOVERY_STORAGE_KEY) },
    ...LEGACY_STORAGE_KEYS.map((key) => ({ key, raw: localStorage.getItem(key) })),
  ]);
  // Progress a closed tab (or one that waits for the save lock) had on top of this very revision is newer than the stored game.
  const pending = newestPendingAt(readSaveRevision(localStorage), safest?.saved ?? null, null);
  if (pending) adoptedSlots.add(pending.raw);
  if (pending) return { saved: pending.saved as Partial<GameState>, recovered: false, adoptedPending: pending.key };
  return { saved: safest?.saved as Partial<GameState> | undefined, recovered: Boolean(safest && safest.key !== STORAGE_KEY) };
}

/**
 * The most advanced slot of this account that was written on top of `revision` and is ahead of `than`
 * (slots of the tab `exceptTab` left out). Nothing was committed after such a slot, so its game is the newest one there is.
 */
/** Slot texts this tab started from: they are this tab's own game now and never make it stale (no reload loop). */
const adoptedSlots = new Set<string>();

function newestPendingAt(revision: number, than: StoredGameLike | null, exceptTab: string | null) {
  let newest: { key: string; raw: string; slot: PendingSlot; saved: StoredGameLike } | null = null;
  try {
    const slots = readPendingSlots(localStorage);
    // Without slots (the usual case) nothing else is read: the autosave stays as cheap as before.
    if (!slots.length) return null;
    const owner = readSaveOwner(localStorage);
    for (const { key, slot } of slots) {
      if (slot.tab === exceptTab || slot.base !== revision || slot.owner !== owner) continue;
      const raw = localStorage.getItem(key) ?? "";
      if (exceptTab !== null && adoptedSlots.has(raw)) continue;
      const saved = parseStoredGame(slot.game);
      // Ahead means: `than` would be a regression of it (the same rule that keeps an autosave from going backwards).
      if (!saved || (than && !shouldRejectRegressedSave(saved, than))) continue;
      if (!newest || compareStoredGameProgress(saved, newest.saved) > 0) newest = { key, raw, slot, saved };
    }
  } catch {
    return null;
  }
  return newest;
}

import { localPersistenceSuspended } from "./persistence";
export { resumeLocalPersistence, suspendLocalPersistence } from "./persistence";

// Several tabs share one localStorage. Only one of them saves at a time (the one last used), and a tab that
// loaded an older revision than the stored one must load the newer save before it may write again.
export const TAB_ID = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const WRITER_FRESH_MS = 3 * 60_000;
let knownRevision = 0;
/**
 * The stored game text this tab wrote last (undefined: it has not written since it loaded). A stored game that differs while
 * the revision is still the same was written by a replacement that did not finish (it bumps the revision last): this tab
 * cannot know what is current then and does not write its own game over it.
 */
let knownRaw: string | null | undefined;

function changedWithoutRevision(revision: number, currentRaw: string | null) {
  return knownRaw !== undefined && revision === knownRevision && currentRaw !== knownRaw;
}

/**
 * What a save attempt did. "stale": another tab saved since this one loaded; it has to load that save first.
 * "outdated": the stored game comes from a newer version of the game; this page must not write over it.
 */
export type LocalSaveResult = "saved" | "kept" | "stale" | "other-tab" | "failed" | "suspended" | "outdated";

/** Remembers the revision this tab just loaded; call it right after reading the stored game at start. */
export function markLocalSaveLoaded() {
  try {
    knownRevision = readSaveRevision(localStorage);
    knownRaw = undefined;
  } catch {
    knownRevision = 0;
    knownRaw = undefined;
  }
}

function otherWriterActive(now: number) {
  try {
    const writer = JSON.parse(localStorage.getItem(SAVE_WRITER_KEY) ?? "null") as { id?: unknown; at?: unknown } | null;
    return Boolean(writer && writer.id !== TAB_ID && now - Number(writer.at) < WRITER_FRESH_MS);
  } catch {
    return false;
  }
}

function markWriter(now: number) {
  localStorage.setItem(SAVE_WRITER_KEY, JSON.stringify({ id: TAB_ID, at: now }));
}

/** Whether this tab is the one that saves right now. */
export function isLocalSaveWriter() {
  try {
    const writer = JSON.parse(localStorage.getItem(SAVE_WRITER_KEY) ?? "null") as { id?: unknown } | null;
    return writer?.id === TAB_ID;
  } catch {
    return false;
  }
}

/**
 * Whether another tab (or a cloud load) changed the stored game since this tab loaded or last wrote it. A revision that
 * cannot be read counts as changed: whoever is unsure loads the stored game first instead of writing over it.
 */
export function localSaveIsStale() {
  try {
    const revision = readSaveRevision(localStorage);
    return revision > knownRevision || changedWithoutRevision(revision, localStorage.getItem(STORAGE_KEY));
  } catch {
    return true;
  }
}

/** Makes this tab the one that saves, when the player uses it. "stale": it must load the newer save first. */
export function claimLocalSave(now = Date.now()): "ok" | "stale" {
  try {
    const revision = readSaveRevision(localStorage);
    const currentRaw = localStorage.getItem(STORAGE_KEY);
    if (revision > knownRevision || changedWithoutRevision(revision, currentRaw)) return "stale";
    // Another tab has progress on top of this revision that is not committed yet: this tab loads it first.
    if (newestPendingAt(revision, parseStoredGame(currentRaw), TAB_ID)) return "stale";
    markWriter(now);
  } catch {
    // Without storage there is nothing to coordinate.
  }
  return "ok";
}

/** Forgets every stored copy of the game, including backups and old save versions, so a reset stays a reset. */
export function clearStoredGames() {
  for (const key of [STORAGE_KEY, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY, ...LEGACY_STORAGE_KEYS]) localStorage.removeItem(key);
  resetLocalSaveCache();
  // Other tabs still hold the old game; the new revision keeps them from saving it back.
  try {
    knownRevision = bumpSaveRevision(localStorage);
    knownRaw = null;
    markWriter(Date.now());
  } catch {
    // The reset itself went through.
  }
}

/** Backup and recovery copies rotate at most this often; the main save is still written every time. */
export const BACKUP_ROTATION_INTERVAL_MS = 60_000;

/**
 * The save this tab wrote last, already parsed. While the stored text is still exactly this one (and no other tab
 * bumped the revision) the autosave does not parse it again.
 */
let lastWrite: { raw: string; revision: number; parsed: StoredGameLike | null } | null = null;
let lastRotationAt = Number.NEGATIVE_INFINITY;

/** Forgets the autosave caches (tests, and after anything else replaced the stored game). */
export function resetLocalSaveCache() {
  lastWrite = null;
  lastRotationAt = Number.NEGATIVE_INFINITY;
}

function storedSchemaVersion(game: StoredGameLike | null) {
  const features = game?.features;
  const version = Number(features && typeof features === "object" ? (features as { schemaVersion?: unknown }).schemaVersion : undefined);
  return Number.isSafeInteger(version) && version > 0 ? version : 0;
}

/**
 * Whether the backup holds a loadable game that is stored nowhere else (not the game, the recovery copy, the import copy or
 * the waiting copy). Such a backup is never overwritten by a kept save: it may be the only place newer progress survived.
 */
function backupIsOnlyCopy(currentRaw: string) {
  const backupRaw = localStorage.getItem(BACKUP_STORAGE_KEY);
  if (backupRaw === null || backupRaw === currentRaw || !parseStoredGame(backupRaw)) return false;
  if (localStorage.getItem(RECOVERY_STORAGE_KEY) === backupRaw) return false;
  for (const key of [IMPORT_RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY]) {
    try {
      const record = JSON.parse(localStorage.getItem(key) ?? "null") as { keys?: Record<string, unknown> } | null;
      if (record?.keys?.[STORAGE_KEY] === backupRaw) return false;
    } catch { /* not a copy of it */ }
  }
  return true;
}

let ownSlotSeq = 0;
function removeOwnPendingSlot() {
  try { localStorage.removeItem(pendingSaveKey(TAB_ID)); } catch { /* it stays; the next commit or a later start removes it */ }
}

/**
 * Keeps this tab's game under its own slot key, without touching the shared save (docs/save-coordination.md): used while the save
 * lock is taken, when the page hides or closes, and before a commit that may not finish. Only the tab that saves keeps a slot;
 * "pending" means the game is kept but not committed.
 */
export function writePendingProgress(state: GameState): LocalSaveResult | "pending" {
  if (localPersistenceSuspended()) return "suspended";
  const now = Date.now();
  try {
    if (otherWriterActive(now)) return "other-tab";
    if (readSaveRevision(localStorage) > knownRevision) return "stale";
    const slot: PendingSlot = { v: 1, tab: TAB_ID, base: knownRevision, owner: readSaveOwner(localStorage), at: now, game: JSON.stringify(state) };
    localStorage.setItem(pendingSaveKey(TAB_ID), JSON.stringify(slot));
    ownSlotSeq += 1;
    return "pending";
  } catch {
    setLocalSaveFailed(true);
    return "failed";
  }
}

/**
 * The game a replacement keeps as its restore copy: the game on screen, or a slot on top of the current revision that is ahead
 * of it (progress another tab could not commit yet). Call it inside the save lock.
 */
export function newestGameForCopy(screen: unknown): unknown {
  try {
    const pending = newestPendingAt(readSaveRevision(localStorage), parseStoredGame(JSON.stringify(screen)), null);
    return pending ? pending.saved : screen;
  } catch {
    return screen;
  }
}

/** Whether another tab saves right now (its writer claim is fresh); such a tab does not keep a slot or ask for the lock. */
export function otherTabSaves() {
  return otherWriterActive(Date.now());
}

export function persistLocalGame(state: GameState): LocalSaveResult {
  if (localPersistenceSuspended()) return "suspended";
  const slotSeqAtStart = ownSlotSeq;
  const now = Date.now();
  try {
    // A tab in the background leaves the save to the tab in use; it only catches up once it is used itself.
    if (otherWriterActive(now)) return "other-tab";
    const revision = readSaveRevision(localStorage);
    if (revision > knownRevision) return "stale";
    const currentRaw = localStorage.getItem(STORAGE_KEY);
    // Fast path: the stored game is the text this tab wrote last, so its parsed copy is still the right one.
    const ownWrite = lastWrite !== null && currentRaw !== null && lastWrite.revision === revision && lastWrite.raw === currentRaw;
    const current = ownWrite ? lastWrite!.parsed : parseStoredGame(currentRaw);
    // Normalizing would drop what the newer version stored; the stored game stays exactly as it is.
    if (!ownWrite && storedSchemaVersion(current) > GAME_FEATURES_SCHEMA_VERSION) return "outdated";
    // A stale tab cannot restore an already consumed reward receipt.
    // The merge goes into a copy: the React state passed in is never changed.
    let toStore = state;
    if(current?.features){const saved=normalizeSaveReceipts(current.features);const earnedPacks=state.features.earnedPacks.map(pack=>{const receipt=saved.earnedPacks.find(p=>p.id===pack.id);return receipt?.opening&&!pack.opening?{...pack,opening:receipt.opening}:pack;});for(const receipt of saved.earnedPacks)if(!earnedPacks.some(p=>p.id===receipt.id))earnedPacks.push(receipt);toStore={...state,features:{...state.features,earnedPacks,completedTournamentRuns:[...new Set([...state.features.completedTournamentRuns,...saved.completedTournamentRuns])]}};}
    const nextRaw = JSON.stringify(toStore);
    const next = parseStoredGame(nextRaw);
    // Another tab's uncommitted progress on top of this revision is ahead of this game: this tab loads it instead of writing over it.
    if (newestPendingAt(revision, next, TAB_ID)) return "stale";
    if (shouldRejectRegressedSave(current, next)) {
      // Another tab may have started a cloud replacement since this call began: nothing durable is written then.
      if (localPersistenceSuspended()) return "suspended";
      if (currentRaw && !backupIsOnlyCopy(currentRaw)) localStorage.setItem(BACKUP_STORAGE_KEY, currentRaw);
      setLocalSaveFailed(false);
      return "kept";
    }
    if (localPersistenceSuspended()) return "suspended";
    // A replacement that did not finish wrote the stored game: this tab's game does not win over it (the page loads it again).
    if (changedWithoutRevision(revision, currentRaw)) return "stale";
    // The backup (and the recovery copy behind it) only rotate once a minute: three 300 KB writes every few
    // seconds cost more than a backup that is a minute old.
    if (currentRaw && current && now - lastRotationAt >= BACKUP_ROTATION_INTERVAL_MS) {
      const backupRaw = localStorage.getItem(BACKUP_STORAGE_KEY);
      const backup = parseStoredGame(backupRaw);
      if (!backup || compareStoredGameProgress(current, backup) >= 0) {
        // A backup that already is the stored game is not rotated into the recovery slot (that would drop the older game there).
        if (backupRaw && backup && backupRaw !== currentRaw) localStorage.setItem(RECOVERY_STORAGE_KEY, backupRaw);
        if (backupRaw !== currentRaw) localStorage.setItem(BACKUP_STORAGE_KEY, currentRaw);
        lastRotationAt = now;
      }
    }
    lastWrite = null;
    // The last look before the durable write (the rotation above may have taken a moment).
    if (localPersistenceSuspended()) return "suspended";
    localStorage.setItem(STORAGE_KEY, nextRaw);
    knownRevision = bumpSaveRevision(localStorage);
    knownRaw = nextRaw;
    lastWrite = { raw: nextRaw, revision: knownRevision, parsed: next };
    markWriter(now);
    setLocalSaveFailed(false);
    // The slot this tab wrote before is in the stored game now (a slot written later has its own number and stays).
    if (ownSlotSeq === slotSeqAtStart) removeOwnPendingSlot();
    return "saved";
  } catch {
    // A full browser storage must never crash the game or replace a valid save, but it must not look saved either.
    lastWrite = null;
    setLocalSaveFailed(true);
    return "failed";
  }
}

export function pauseMiniGameCooldowns(cooldowns: Partial<MiniGameCooldowns> | undefined, pausedMs: number, pausedAt: number) {
  const shifted = normalizeMiniGameCooldowns(cooldowns);
  for (const id of MINI_GAME_IDS) if (shifted[id] > pausedAt) shifted[id] += pausedMs;
  return shifted;
}

/**
 * How much hidden time to pay out now. `hiddenAt` is the monotonic reading of the last payout (or of hiding the
 * tab), `budgetMs` what is left of this hidden period's MAX_BACKGROUND_CATCH_UP_MS. A tab hidden for days still
 * earns at most the budget in total, however often it saves in the background.
 */
export function takeBackgroundTime(hiddenAt: number | null, budgetMs: number, now: number) {
  if (hiddenAt === null || !Number.isFinite(hiddenAt) || !Number.isFinite(now)) return { elapsedMs: 0, budgetMs };
  const elapsedMs = Math.min(Math.max(0, budgetMs), Math.max(0, now - hiddenAt));
  return { elapsedMs, budgetMs: Math.max(0, budgetMs - elapsedMs) };
}

/** Adds the passive income of a hidden tab for `elapsedMs` (monotonic), at most MAX_BACKGROUND_CATCH_UP_MS. */
export function advanceLocalGameWhileOpen(state: GameState, elapsedMs: number, now = Date.now()): GameState {
  const durationMs = Math.min(MAX_BACKGROUND_CATCH_UP_MS, Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0));
  if (!durationMs) return { ...state, lastSaved: now };
  const passiveReward = getGoalBoostedPassiveReward(getPassiveIncomePower(state.upgrades, state.stars, state.features), state.features, now - durationMs, now);
  return {
    ...state,
    goals: state.goals + passiveReward,
    seasonGoals: state.seasonGoals + passiveReward,
    totalGoals: state.totalGoals + passiveReward,
    lastSaved: now,
  };
}

/** Written with the same session clock the cooldown is checked with (getCurrentTime), not the wall clock. */
export function getMiniGameCooldownUntil(id: MiniGameId, now = getCurrentTime()) {
  return now + MINI_GAME_COOLDOWN_SECONDS[id] * 1000;
}

export function normalizeAchievements(value: unknown) {
  if (!Array.isArray(value)) return [];
  const knownIds = new Set(ACHIEVEMENTS.map((achievement) => achievement.id));
  return [...new Set(value.filter((id): id is string => typeof id === "string" && knownIds.has(id)))];
}

export function initialGame(): GameState {
  return { goals: 0, totalGoals: 0, seasonGoals: 0, clicks: 0, upgrades: {}, achievements: [], stars: 0, seasons: 0, balanceVersion: BALANCE_VERSION, sound: true, lastSaved: Date.now(), miniGameCooldowns: initialMiniGameCooldowns(), minigameWins: 0, features: initialGameFeatures() };
}

/** `features`: already normalized features of this game (the co-op client reuses them while they are unchanged). */
export function normalizeRuntimeGame(value: unknown, soundFallback = true, features?: GameFeatures): GameState {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const nonNegative = (raw: unknown) => {
    const number = Number(raw);
    return Number.isFinite(number) ? Math.max(0, number) : 0;
  };
  return {
    goals: nonNegative(source.goals),
    totalGoals: nonNegative(source.totalGoals),
    seasonGoals: nonNegative(source.seasonGoals),
    clicks: Math.floor(nonNegative(source.clicks)),
    upgrades: normalizeUpgrades(source.upgrades),
    achievements: normalizeAchievements(source.achievements),
    stars: Math.min(MAX_SEASON_STARS, Math.floor(nonNegative(source.stars))),
    seasons: Math.floor(nonNegative(source.seasons)),
    balanceVersion: BALANCE_VERSION,
    sound: typeof source.sound === "boolean" ? source.sound : soundFallback,
    lastSaved: Number.isFinite(Number(source.lastSaved)) ? Number(source.lastSaved) : Date.now(),
    miniGameCooldowns: normalizeMiniGameCooldowns(source.miniGameCooldowns as Partial<MiniGameCooldowns> | undefined),
    minigameWins: Math.floor(nonNegative(source.minigameWins)),
    features: features ?? normalizeGameFeatures(source.features),
  };
}

export function normalizeNickname(value: string) {
  return value.trim().replace(/\s+/g, " ").slice(0, 18);
}
