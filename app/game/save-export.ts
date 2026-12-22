// "Spielstand als Datei sichern" and loading such a file again. The file holds the same keys the cloud save holds
// (app/cloud-save-rules.ts), so it works with and without an account. An import never replaces the game silently:
// the file is checked first, the player sees what it holds and confirms, and the game as it is on screen is
// stored in this browser (own key, read back and compared, never rotated by autosave) before anything is replaced.
// A file download is only a request to the browser and proves nothing, so it is no part of that guarantee.
import { BACKUP_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, LEGACY_STORAGE_KEYS, RECOVERY_STORAGE_KEY, STORAGE_KEY } from "./constants";
import { cleanCloudSaveKeys, hasProgress, readSaveSchemaVersion, serializeCloudSaveKeys, summarizeSave, SYNCED_SAVE_KEYS } from "../cloud-save-rules";
import type { CloudSaveKeys, SaveSummary } from "../cloud-save-rules";
import { isSaveFromNewerVersion } from "./save-schema";
import { bumpSaveRevision, SAVE_REVISION_KEY } from "./save-revision";
import { hasStoredProgress, parseStoredGame, selectSafestStoredGame } from "../save-safety";
import { readEffectiveImportRecoveryRaw, settleImportRestore } from "./import-recovery";

export { settleImportRestore };

export const SAVE_FILE_FORMAT = "goal-clicker-save";
export const SAVE_FILE_FORMAT_VERSION = 1;
/** A save file is a few hundred KB; anything far larger is not one. */
export const MAX_SAVE_FILE_BYTES = 8 * 1024 * 1024;

export type SaveFile = { format: typeof SAVE_FILE_FORMAT; formatVersion: number; exportedAt: string; schemaVersion: number; keys: CloudSaveKeys };
export type ParsedSaveFile = { ok: true; keys: CloudSaveKeys; summary: SaveSummary; exportedAt: string | null } | { ok: false; error: string };

type KeyStorage = Pick<Storage, "getItem">;

/**
 * The synced keys of this browser. `currentGame` is the game as the running page holds it: when the browser
 * storage is full, the stored game is older than what is on screen, and the file must hold the newer one.
 */
export function collectSaveKeys(storage: KeyStorage, currentGame?: unknown): CloudSaveKeys {
  const keys: CloudSaveKeys = {};
  for (const key of SYNCED_SAVE_KEYS) {
    const value = storage.getItem(key);
    if (value !== null) keys[key] = value;
  }
  if (currentGame && typeof currentGame === "object") keys[STORAGE_KEY] = JSON.stringify(currentGame);
  return keys;
}

export function buildSaveFile(keys: CloudSaveKeys, now = new Date()): SaveFile {
  const clean = cleanCloudSaveKeys(keys) ?? {};
  return { format: SAVE_FILE_FORMAT, formatVersion: SAVE_FILE_FORMAT_VERSION, exportedAt: now.toISOString(), schemaVersion: readSaveSchemaVersion(clean), keys: JSON.parse(serializeCloudSaveKeys(clean)) as CloudSaveKeys };
}

export function saveFileName(now = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `goal-clicker-spielstand-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
}

/** Checks a chosen file before anything is replaced; the answer says in German what is wrong with it. */
export function parseSaveFile(text: string): ParsedSaveFile {
  if (text.length > MAX_SAVE_FILE_BYTES) return { ok: false, error: "Die Datei ist zu gross für einen Spielstand." };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: "Die Datei ist kein Goal Clicker Spielstand." };
  }
  const file = value && typeof value === "object" && !Array.isArray(value) ? value as Partial<SaveFile> : null;
  if (!file || file.format !== SAVE_FILE_FORMAT) return { ok: false, error: "Die Datei ist kein Goal Clicker Spielstand." };
  if (Number(file.formatVersion) > SAVE_FILE_FORMAT_VERSION) return { ok: false, error: "Diese Datei stammt aus einer neueren Version. Bitte lade die Seite neu und versuche es nochmal." };
  const keys = cleanCloudSaveKeys(file.keys);
  if (!keys) return { ok: false, error: "In der Datei fehlt der Spielstand oder er ist beschädigt." };
  if (isSaveFromNewerVersion(keys)) return { ok: false, error: "Dieser Spielstand stammt aus einer neueren Version. Bitte lade die Seite neu und versuche es nochmal." };
  const summary = summarizeSave(keys);
  if (!summary || !hasProgress(summary)) return { ok: false, error: "Die Datei enthält keinen Fortschritt." };
  // The game that reads the save at start only trusts a main save with goals or clicks and would pick an older backup over this one.
  if (!isLoadableGame(keys[STORAGE_KEY])) return { ok: false, error: "Dieser Spielstand hat weder Tore noch Klicks. Das Spiel könnte ihn nach dem Neuladen nicht verwenden." };
  return { ok: true, keys, summary, exportedAt: typeof file.exportedAt === "string" ? file.exportedAt : null };
}

type ReplaceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Whether the start of the game reads this main save as the game (the same test as app/save-safety.ts). */
export function isLoadableGame(raw: string | null | undefined) {
  const parsed = parseStoredGame(raw ?? null);
  return Boolean(parsed && hasStoredProgress(parsed));
}

export type ReplaceOptions = {
  /** Further keys that change as part of this replacement (the account's cloud metadata); they are put back on a failure. */
  extraKeys?: readonly string[];
  /** Runs after the game is written and before the revision moves: a failure here undoes the whole replacement. */
  afterWrite?: () => void;
};

/**
 * Replaces this browser's game with an imported one. The previous main game becomes the local backup (and the
 * previous backup the recovery copy), so it stays in this browser as long as the imported game is not further
 * along. It is one outcome: either everything (game, companion keys, revision, `extraKeys`) is replaced, or
 * everything is put back and the error is thrown. Before it counts as done, the game that the start of the game
 * would read from this storage is checked to be the imported one.
 */
export function replaceLocalSave(storage: ReplaceStorage, keys: CloudSaveKeys, options: ReplaceOptions = {}) {
  const incoming = cleanCloudSaveKeys(keys);
  if (!incoming) throw new Error("Der Spielstand ist unvollständig.");
  const touched = [...SYNCED_SAVE_KEYS, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, ...LEGACY_STORAGE_KEYS, SAVE_REVISION_KEY, ...(options.extraKeys ?? [])];
  const previous = new Map(touched.map((key) => [key, storage.getItem(key)] as const));
  const previousGame = previous.get(STORAGE_KEY) ?? null;
  const previousBackup = previous.get(BACKUP_STORAGE_KEY) ?? null;
  // Nothing is removed before the new values are in: a write the storage refuses leaves that key as it was, and
  // the main game is written last, so a failure part way never loses the previous game.
  // A backup that is already the main game (left by an earlier attempt that was cut off after writing it, or by a rotation) holds
  // nothing new: rotating it would push the intact older game out of the recovery slot. The recovery slot then stays as it is.
  const rotateBackup = previousBackup !== null && previousBackup !== previousGame;
  const writes: [string, string | null][] = [
    ...(rotateBackup ? [[RECOVERY_STORAGE_KEY, previousBackup!] as [string, string]] : []),
    ...(previousGame !== null ? [[BACKUP_STORAGE_KEY, previousGame] as [string, string]] : []),
    ...SYNCED_SAVE_KEYS.filter((key) => key !== STORAGE_KEY).map((key) => [key, incoming[key] ?? null] as [string, string | null]),
    [STORAGE_KEY, incoming[STORAGE_KEY]!],
  ];
  try {
    for (const [key, value] of writes) {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
    }
    // Old save versions could look more advanced than an imported game with less progress; they go.
    for (const key of LEGACY_STORAGE_KEYS) storage.removeItem(key);
    options.afterWrite?.();
    // What the start of the game reads must be the imported game, not an older backup that looks further along.
    const startup = selectSafestStoredGame([STORAGE_KEY, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, ...LEGACY_STORAGE_KEYS].map((key) => ({ key, raw: storage.getItem(key) })));
    if (startup?.key !== STORAGE_KEY) throw new Error("Der Spielstand würde beim Start nicht geladen.");
    // Every key of the new game reads back as written (a storage that accepts a write but keeps something else counts as a failure).
    if (SYNCED_SAVE_KEYS.some((key) => storage.getItem(key) !== (incoming[key] ?? null))) throw new Error("Der Spielstand liess sich nicht prüfen.");
    // Other open tabs still hold the replaced game and must not save it back. Last, so a failure before leaves the revision alone.
    bumpSaveRevision(storage);
  } catch (error) {
    // Put every touched key back; one that refuses is tried once more. Only when each of them reads back as before is it "restored".
    const differing = () => [...previous].filter(([key, value]) => { try { return storage.getItem(key) !== value; } catch { return true; } });
    for (let attempt = 0; attempt < 2; attempt++) {
      for (const [key, value] of differing()) {
        try {
          if (value === null) storage.removeItem(key);
          else storage.setItem(key, value);
        } catch { /* keep restoring the rest */ }
      }
    }
    throw new ReplaceFailed(error, differing().length === 0);
  }
}

/** The replacement failed. `restored`: every touched key reads back exactly as it was before. */
export class ReplaceFailed extends Error {
  constructor(readonly original: unknown, readonly restored: boolean) { super(original instanceof Error ? original.message : "Der Spielstand konnte nicht geladen werden."); }
}

// ---- The game as it was on screen, kept in this browser before a file replaces it -------------------------------------------------------

/** `revision`: the save revision this replacement replaced (slots of closed tabs on top of it can still become this copy, save-writer.ts). */
type RecoveryRecord = { version: 1; savedAt: string; owner: string | null; keys: CloudSaveKeys; revision?: number };
export type ImportRecovery = { savedAt: string; keys: CloudSaveKeys; summary: SaveSummary };

/**
 * The stored game from before the last import (or restore) of this browser and account, or null: nothing stored, not
 * readable, from another account or a guest, or a game the start could not load. `owner` is the account the browser's save
 * belongs to (null for a guest), so a guest copy never shows up in an account and the other way round.
 */
export function readImportRecovery(storage: Pick<Storage, "getItem">, owner: string | null): ImportRecovery | null {
  try {
    const record = JSON.parse(readEffectiveImportRecoveryRaw(storage) ?? "null") as Partial<RecoveryRecord> | null;
    if (!record || record.version !== 1 || (record.owner ?? null) !== owner || typeof record.savedAt !== "string") return null;
    const keys = cleanCloudSaveKeys(record.keys);
    const summary = summarizeSave(keys);
    return keys && summary && isLoadableGame(keys[STORAGE_KEY]) ? { savedAt: record.savedAt, keys, summary } : null;
  } catch {
    return null;
  }
}

export type ImportOutcome =
  | { ok: true }
  /** `recovery`: the game on screen could not be stored first. `storage`: the replacement failed and was undone (`restored`: every key is exactly as before; false: part of the undo failed and the stored copy stays). `changed`: the copy to restore is no longer the confirmed one. `same`: the copy is the game itself, there is nothing to restore. `stale`: another tab saved since this one loaded (or this is not known), the game on screen is older than the stored one; nothing was written at all. Nothing was replaced in all five cases. `pending`: an import or restore is not settled (runFileReplacement in app/cloud-sync.ts): its recovery record stays, and nothing saves, loads or uploads until it is settled. */
  | { ok: false; reason: "recovery" | "storage" | "changed" | "same" | "stale" | "pending"; restored: boolean };

/**
 * `isStale`: whether the stored game changed since this tab loaded it (storage.localSaveIsStale). Asked before anything is
 * written, also before a cut off restore is settled: the game on screen would otherwise become the copy and the newer stored
 * game would only stay in the backup. An answer that throws counts as stale.
 */
type ImportOptions = ReplaceOptions & { currentGame?: unknown; owner: string | null; now?: Date; isStale?: () => boolean; revision?: number; /** The unsettled record in the storage is this attempt's own (runFileReplacement), so moving the waiting copy is part of it. */ markerChecked?: boolean };

const STALE: ImportOutcome = { ok: false, reason: "stale", restored: true };
function staleTab(options: ImportOptions) {
  if (!options.isStale) return false;
  try { return options.isStale() !== false; } catch { return true; }
}
/**
 * Asked once more right before the game is replaced (the copy is written by then): another tab may have saved in between.
 * The key this call wrote is put back; `restored` says whether it reads back exactly as before.
 */
function staleAfterCopy(storage: ReplaceStorage, options: ImportOptions, key: string, previous: string | null): ImportOutcome | null {
  if (!staleTab(options)) return null;
  putKeyBack(storage, key, previous);
  let restored = false;
  try { restored = storage.getItem(key) === previous; } catch { restored = false; }
  return { ok: false, reason: "stale", restored };
}

/**
 * Replaces the game with `incoming`. The game on screen (with its companion keys) is stored under its own key first and read
 * back; if that fails (or the game cannot even be read or serialized) nothing is replaced. Then the replacement is one outcome (see
 * replaceLocalSave). The copy stays after a success, so the import can be taken back (restoreImportRecovery). After an undone
 * replacement the previous copy is put back only when every key was verified to be as before; otherwise the new copy stays, it is the way back.
 */
export function importSaveKeys(storage: ReplaceStorage, incoming: CloudSaveKeys, options: ImportOptions): ImportOutcome {
  if (staleTab(options)) return STALE;
  // A restore cut off before its copy moved is finished first, so the copy this import replaces is the settled one.
  settleImportRestore(storage, options);
  let previousRecovery: string | null;
  try {
    const current = collectSaveKeys(storage, options.currentGame);
    previousRecovery = storage.getItem(IMPORT_RECOVERY_STORAGE_KEY);
    // Only a game that the start would load needs protecting; an empty main save loses nothing.
    if (isLoadableGame(current[STORAGE_KEY])) {
      const record: RecoveryRecord = { version: 1, savedAt: (options.now ?? new Date()).toISOString(), owner: options.owner, keys: JSON.parse(serializeCloudSaveKeys(current)) as CloudSaveKeys, ...(options.revision === undefined ? {} : { revision: options.revision }) };
      const text = JSON.stringify(record);
      let stored = false;
      try { storage.setItem(IMPORT_RECOVERY_STORAGE_KEY, text); stored = storage.getItem(IMPORT_RECOVERY_STORAGE_KEY) === text; } catch { stored = false; }
      if (!stored) { putRecoveryBack(storage, previousRecovery); return { ok: false, reason: "recovery", restored: true }; }
    }
  } catch {
    return { ok: false, reason: "recovery", restored: true };
  }
  const staleNow = staleAfterCopy(storage, options, IMPORT_RECOVERY_STORAGE_KEY, previousRecovery);
  if (staleNow) return staleNow;
  try {
    replaceLocalSave(storage, incoming, options);
  } catch (error) {
    const restored = error instanceof ReplaceFailed && error.restored;
    if (restored) putRecoveryBack(storage, previousRecovery);
    return { ok: false, reason: "storage", restored };
  }
  // A copy still waiting from an earlier cut off restore belongs to a game that is not on screen any more.
  try { storage.removeItem(IMPORT_RECOVERY_NEXT_STORAGE_KEY); } catch { /* it is never offered next to a settled copy */ }
  return { ok: true };
}

function putKeyBack(storage: ReplaceStorage, key: string, previous: string | null) {
  try { if (previous === null) storage.removeItem(key); else storage.setItem(key, previous); } catch { /* keep going */ }
}
function putRecoveryBack(storage: ReplaceStorage, previous: string | null) {
  putKeyBack(storage, IMPORT_RECOVERY_STORAGE_KEY, previous);
}

/** The raw text of the stored copy, to remember which copy a confirmation dialog showed. */
export function readImportRecoveryRaw(storage: Pick<Storage, "getItem">) {
  try { return readEffectiveImportRecoveryRaw(storage); } catch { return null; }
}

/**
 * Takes the last import back: the stored copy becomes the game again, and the game it replaces becomes the new copy (so this can be
 * undone too). `confirmedRaw` is the copy the player confirmed; if the stored copy is another one by now (another tab imported or restored),
 * nothing is applied. A copy that is the game itself is not restored (`same`).
 *
 * The copy is the only place of the game from before the import, so it stays until the restore is verified. First the game on screen is
 * stored under its own waiting key and read back; then the replacement runs; only when it went through does the copy key go and the
 * waiting game take its place. A crash after any write, a refused last write or an undo that only partly worked leaves the copy's game as
 * the game or as the copy, and the game from the screen as the game or waiting; the next start settles the waiting game into the copy
 * when the stored game is the copy's game (app/game/import-recovery.ts), before autosave can change it.
 */
export function restoreImportRecovery(storage: ReplaceStorage, options: ImportOptions & { confirmedRaw?: string }): ImportOutcome {
  if (staleTab(options)) return STALE;
  settleImportRestore(storage, options);
  const original = readImportRecoveryRaw(storage);
  if (options.confirmedRaw !== undefined && original !== options.confirmedRaw) return { ok: false, reason: "changed", restored: true };
  const recovery = readImportRecovery(storage, options.owner);
  if (!recovery || original === null) return { ok: false, reason: "recovery", restored: true };
  let current: CloudSaveKeys;
  let waiting: string | null;
  try {
    // The copy has to be in its own key (settled), so the waiting key is free for the game on screen.
    if (storage.getItem(IMPORT_RECOVERY_STORAGE_KEY) !== original) return { ok: false, reason: "recovery", restored: true };
    current = collectSaveKeys(storage, options.currentGame);
    waiting = storage.getItem(IMPORT_RECOVERY_NEXT_STORAGE_KEY);
  } catch {
    return { ok: false, reason: "recovery", restored: true };
  }
  if (current[STORAGE_KEY] !== undefined && current[STORAGE_KEY] === recovery.keys[STORAGE_KEY]) return { ok: false, reason: "same", restored: true };
  let next: string | null = null;
  try {
    if (isLoadableGame(current[STORAGE_KEY])) {
      const keys = JSON.parse(serializeCloudSaveKeys(current)) as CloudSaveKeys;
      next = JSON.stringify({ version: 1, savedAt: (options.now ?? new Date()).toISOString(), owner: options.owner, keys, ...(options.revision === undefined ? {} : { revision: options.revision }) } satisfies RecoveryRecord);
      let stored = false;
      try { storage.setItem(IMPORT_RECOVERY_NEXT_STORAGE_KEY, next); stored = storage.getItem(IMPORT_RECOVERY_NEXT_STORAGE_KEY) === next; } catch { stored = false; }
      if (!stored) { putKeyBack(storage, IMPORT_RECOVERY_NEXT_STORAGE_KEY, waiting); return { ok: false, reason: "recovery", restored: true }; }
    }
  } catch {
    putKeyBack(storage, IMPORT_RECOVERY_NEXT_STORAGE_KEY, waiting);
    return { ok: false, reason: "recovery", restored: true };
  }
  const staleNow = staleAfterCopy(storage, options, IMPORT_RECOVERY_NEXT_STORAGE_KEY, waiting);
  if (staleNow) return staleNow;
  try {
    replaceLocalSave(storage, recovery.keys, options);
  } catch (error) {
    const restored = error instanceof ReplaceFailed && error.restored;
    // Fully undone: everything is exactly as before (the copy too, in case another tab's start settled it while the game was written).
    // Otherwise the copy stays unchanged and the game from the screen keeps waiting.
    if (restored) { putRecoveryBack(storage, original); putKeyBack(storage, IMPORT_RECOVERY_NEXT_STORAGE_KEY, waiting); }
    return { ok: false, reason: "storage", restored };
  }
  // The copy's game is the game now (replaceLocalSave read it back). The game from the screen becomes the copy: the old copy key goes
  // (a removal, which a full storage does not refuse), then the waiting record moves into it. Whatever of this does not happen now, the
  // next start does.
  if (next !== null) {
    try { storage.removeItem(IMPORT_RECOVERY_STORAGE_KEY); } catch { /* settled at the next start: the game is the copy's game */ }
    settleImportRestore(storage, options);
  }
  return { ok: true };
}

/** Runs a replacement with autosave suspended. It is resumed whenever the replacement did not happen, also when running it threw. */
export function runReplacement(run: () => ImportOutcome, hooks: { suspend: () => void; resume: () => void }): ImportOutcome {
  hooks.suspend();
  let outcome: ImportOutcome;
  try { outcome = run(); } catch { outcome = { ok: false, reason: "recovery", restored: true }; }
  // An unsettled replacement keeps this page from saving, also where the record itself could not be put back.
  if (!outcome.ok && outcome.reason !== "pending") hooks.resume();
  return outcome;
}

/** Offers the save as a file download in the browser. Returns false where the browser refused. */
export function downloadSaveFile(keys: CloudSaveKeys, now = new Date()) {
  try {
    const blob = new Blob([JSON.stringify(buildSaveFile(keys, now))], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = saveFileName(now);
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return true;
  } catch {
    return false;
  }
}
