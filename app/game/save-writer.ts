// Ordinary saves (every few seconds, when the page hides or comes back, when it closes, after a reward) under the same contract
// as a file import (docs/save-coordination.md): the shared save changes only inside the save lock. Whatever cannot be committed
// right now stays in this tab's own slot, which a later commit, the next start or the next replacement's copy takes over.
import { BACKUP_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, RECOVERY_STORAGE_KEY, STORAGE_KEY } from "./constants";
import { parseStoredGame, shouldRejectRegressedSave } from "../save-safety";
import { readPendingSlots, readSaveOwner } from "./pending-save";
import { browserSaveFence } from "./save-fence";
import type { SaveFence } from "./save-fence";
import { browserLocks, runUnderSaveLock, TAB_LOCK_PREFIX } from "./save-lock";
import type { LockManagerLike } from "./save-lock";
import { readSaveRevision } from "./save-revision";
import { otherTabSaves, persistLocalGame, TAB_ID, writePendingProgress } from "./storage";
import type { GameState } from "./types";
import { localPersistenceSuspended } from "./persistence";
import type { LocalSaveResult } from "./storage";

type Deps = { locks?: LockManagerLike; fence?: SaveFence | null };
let deps: Deps | null = null;
const current = (): Required<Deps> => ({ locks: deps?.locks ?? browserLocks()!, fence: deps && "fence" in deps ? deps.fence ?? null : browserSaveFence() });

/** Tests swap the browser's lock manager and fence; null goes back to the browser's own. */
export function setSaveWriterDeps(next: Deps | null) {
  deps = next;
  presence = false;
  committing = false;
  inFlight = Promise.resolve();
}

let presence = false;
/** Holds this tab's presence lock for as long as the page lives (closed tabs' slots are recognised by its absence). */
export function startSaveCoordination() {
  const { locks } = current();
  if (presence || !locks) return;
  presence = true;
  locks.request(TAB_LOCK_PREFIX + TAB_ID, { mode: "exclusive" }, () => new Promise<never>(() => {})).catch(() => { presence = false; });
}

let committing = false;
/** The commit that runs now (never rejects); a flush waits for it and then commits its own, newer game. */
let inFlight: Promise<void> = Promise.resolve();
/** How long a flush before an upload waits for another tab's commit; then the game stays pending. */
export const FLUSH_LOCK_WAIT_MS = 5_000;

function commitUnderLock(state: GameState, locks: LockManagerLike, fence: SaveFence | null, wait: number | "now") {
  return runUnderSaveLock(async () => {
    const result = persistLocalGame(state);
    await settleClosedTabSlots(locks);
    return result;
  }, { locks, fence, wait, requireFence: false, tab: TAB_ID });
}

export type FlushedSave = {
  /** The game as this tab's slot keeps it on top of the current revision, for a page that closes and cannot wait for the commit. */
  snapshot: string | null;
  /** What became of the game: "pending" means it is kept (or only on screen) but not committed. Never rejects. */
  commit: Promise<LocalSaveResult | "pending">;
};

/**
 * Before an upload: keeps `state` in this tab's slot at once and commits it under the save lock, after a commit that already
 * runs. Whoever uploads waits for `commit`, so the upload reads this game and not the one before it.
 */
export function flushDurably(state: GameState): FlushedSave {
  const { locks, fence } = current();
  if (!locks) return { snapshot: null, commit: Promise.resolve(persistLocalGame(state)) };
  if (otherTabSaves()) return { snapshot: null, commit: Promise.resolve("other-tab") };
  const kept = writePendingProgress(state);
  // Without room for the slot the commit may still fit: it replaces a stored game of about the same size.
  if (kept !== "pending" && kept !== "failed") return { snapshot: null, commit: Promise.resolve(kept) };
  const before = inFlight;
  const commit = before.then(async (): Promise<LocalSaveResult | "pending"> => {
    committing = true;
    try {
      const outcome = await commitUnderLock(state, locks, fence, FLUSH_LOCK_WAIT_MS);
      const result = outcome.status === "ran" ? outcome.value : outcome.status === "unavailable" ? persistLocalGame(state) : "pending";
      // Another tab became the one that saves in between: this game only waits in the slot.
      return result === "other-tab" ? "pending" : result;
    } catch {
      return "pending";
    } finally {
      committing = false;
    }
  });
  inFlight = commit.then(() => undefined);
  return { snapshot: kept === "pending" ? JSON.stringify(state) : null, commit };
}

/**
 * Saves `state`. Without Web Locks the save is written right away as before (no replacement can run there: it fails closed).
 * With Web Locks: `keepFirst` (page hides or closes, rewards) first keeps the game in this tab's slot, so it
 * survives even when the page is gone before the lock is granted. Then the commit runs only if the lock is free right now;
 * otherwise the game waits in the slot and the next save tries again. `onResult` never hears "saved" for a game that is
 * not committed.
 */
export function saveDurably(state: GameState, onResult: (result: LocalSaveResult) => void = () => {}, { keepFirst = false }: { keepFirst?: boolean } = {}) {
  const { locks, fence } = current();
  if (!locks) { onResult(persistLocalGame(state)); return; }
  if (otherTabSaves()) { onResult("other-tab"); return; }
  const keep = () => {
    const kept = writePendingProgress(state);
    if (kept !== "pending") onResult(kept);
  };
  if (keepFirst) {
    const kept = writePendingProgress(state);
    if (kept !== "pending") { onResult(kept); return; }
  }
  // One commit at a time per tab; the next tick brings the newer game anyway.
  if (committing) { if (!keepFirst) keep(); return; }
  committing = true;
  inFlight = commitUnderLock(state, locks, fence, "now").then((outcome) => {
    if (outcome.status === "ran") onResult(outcome.value);
    // The browser refused the lock request: saving must still work (replacements stay refused in such a browser).
    else if (outcome.status === "unavailable") onResult(persistLocalGame(state));
    else if (!keepFirst) keep();
  }, () => { if (!keepFirst) keep(); }).finally(() => { committing = false; });
}

/**
 * Inside the save lock: slots of closed tabs. On top of the current revision: removed once the stored game holds it (until then
 * the next start loads it). Overtaken by a file import or restore (written on top of exactly the revision that replacement
 * replaced): becomes that replacement's restore copy when it is ahead of it, otherwise removed. Overtaken by an ordinary commit:
 * removed only when a stored copy holds it, otherwise it stays (docs/save-coordination.md, open cases).
 */
export async function settleClosedTabSlots(locks: LockManagerLike, storage: Storage = localStorage) {
  // An unsettled replacement owns the restore copy and the revision (its recovery record): nothing here moves them meanwhile.
  if (localPersistenceSuspended()) return;
  let slots: ReturnType<typeof readPendingSlots>;
  try { slots = readPendingSlots(storage).filter(({ slot }) => slot.tab !== TAB_ID); } catch { return; }
  if (!slots.length || typeof locks.query !== "function") return;
  let held: Set<string>;
  try { held = new Set(((await locks.query()).held ?? []).map((lock) => lock.name ?? "")); } catch { return; }
  try {
    const revision = readSaveRevision(storage);
    const owner = readSaveOwner(storage);
    for (const { key, slot } of slots) {
      if (held.has(TAB_LOCK_PREFIX + slot.tab) || slot.owner !== owner || slot.base > revision) continue;
      const game = parseStoredGame(slot.game);
      if (!game) continue;
      const recordRaw = storage.getItem(IMPORT_RECOVERY_STORAGE_KEY);
      let record: { revision?: unknown; owner?: unknown; keys?: Record<string, unknown> } | null = null;
      try { record = JSON.parse(recordRaw ?? "null"); } catch { record = null; }
      const isAhead = (raw: string | null) => { const copy = parseStoredGame(raw); return copy === null || shouldRejectRegressedSave(game, copy); };
      if (slot.base === revision) {
        // Nothing was committed on top of it: the next start loads it unless the stored game already has it.
        if (!isAhead(storage.getItem(STORAGE_KEY))) storage.removeItem(key);
        continue;
      }
      // Overtaken by the import or restore that replaced exactly this revision: the slot belongs to the game that replacement
      // replaced, so it is that replacement's restore copy when it is ahead of it (a bigger game elsewhere is another game).
      const recordGame = typeof record?.keys?.[STORAGE_KEY] === "string" ? record.keys[STORAGE_KEY] as string : null;
      if (record && recordRaw && record.revision === slot.base && (record.owner ?? null) === slot.owner && record.keys) {
        if (!isAhead(recordGame)) { storage.removeItem(key); continue; }
        if (storage.getItem(IMPORT_RECOVERY_NEXT_STORAGE_KEY) !== null) continue;
        const next = JSON.stringify({ ...record, keys: { ...record.keys, [STORAGE_KEY]: slot.game } });
        storage.setItem(IMPORT_RECOVERY_STORAGE_KEY, next);
        if (storage.getItem(IMPORT_RECOVERY_STORAGE_KEY) === next) storage.removeItem(key);
        continue;
      }
      // Overtaken by an ordinary commit: removed only when a stored copy holds it; otherwise it stays (docs, open cases).
      if ([storage.getItem(STORAGE_KEY), storage.getItem(BACKUP_STORAGE_KEY), storage.getItem(RECOVERY_STORAGE_KEY), recordGame].some((raw) => raw !== null && !isAhead(raw))) storage.removeItem(key);
    }
  } catch { /* what is not settled now stays for the next commit */ }
}
