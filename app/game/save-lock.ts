// The one way to change the shared save while Web Locks exist (docs/save-coordination.md): hold the lock "goal-clicker-save",
// make sure this tab's view of the storage shows the last commit (save-fence.ts), change the save in one go, record its revision.
// File import and restore, autosave, saving when the page hides or closes: all of them commit through here.
import type { ImportOutcome } from "./save-export";
import { browserSaveFence, storageShowsRevision } from "./save-fence";
import type { SaveFence } from "./save-fence";
import { readSaveRevision } from "./save-revision";

/** The Web Lock every commit holds. Rewards use their own lock ("goal-clicker-reward") around their commit. */
export const SAVE_REPLACE_LOCK = "goal-clicker-save";
/** Held by every open tab for as long as it lives: a slot whose tab does not hold it belongs to a closed tab. */
export const TAB_LOCK_PREFIX = "goal-clicker-tab:";
/** How long a replacement waits for another tab's commit to finish before it gives up (nothing written). */
export const SAVE_REPLACE_LOCK_WAIT_MS = 10_000;

export type LockManagerLike = {
  request: (name: string, options: { mode: "exclusive"; signal?: AbortSignal; ifAvailable?: boolean }, callback: (lock: unknown) => unknown) => Promise<unknown>;
  query?: () => Promise<{ held?: { name?: string }[] }>;
};

export function browserLocks(): LockManagerLike | undefined {
  const locks = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks;
  return locks && typeof locks.request === "function" ? locks : undefined;
}

/**
 * `unavailable`: no Web Locks, the request failed, or (`requireFence`) no fence. `busy`: another tab holds the lock (right now,
 * or longer than the wait). `unconfirmed`: the lock is held but this tab's storage does not show the last commit yet, or the
 * fence cannot be read: nothing ran. `ran`: the body ran inside the lock.
 */
export type LockedRun<T> = { status: "unavailable" | "busy" | "unconfirmed" } | { status: "ran"; value: T };

type LockedOptions = { locks?: LockManagerLike; fence?: SaveFence | null; wait: number | "now"; requireFence: boolean; storage?: Pick<Storage, "getItem">; fenceWaitMs?: number };

/**
 * Runs `body` inside the save lock once this tab's storage shows the fenced revision. `body` decides synchronously right at the
 * start (nothing else can run in this tab in between) and may then await follow-up work. Afterwards the storage revision goes
 * into the fence before the lock is let go. A body that already started is never repeated.
 */
export async function runUnderSaveLock<T>(body: () => T | Promise<T>, options: LockedOptions): Promise<LockedRun<T>> {
  const { locks, fence = null, wait, requireFence } = options;
  if (!locks || typeof locks.request !== "function") return { status: "unavailable" };
  if (requireFence && !fence) return { status: "unavailable" };
  if (wait !== "now" && typeof AbortController !== "function") return { status: "unavailable" };
  const storage = options.storage ?? globalThis.localStorage;
  const controller = wait === "now" ? null : new AbortController();
  let started = false;
  let timedOut = false;
  const timer = controller ? setTimeout(() => { if (!started) { timedOut = true; controller.abort(); } }, wait as number) : null;
  try {
    return await locks.request(SAVE_REPLACE_LOCK, wait === "now" ? { mode: "exclusive", ifAvailable: true } : { mode: "exclusive", signal: controller!.signal }, async (lock) => {
      // Too late (the wait is over) or no lock object: this tab does not hold the lock, so it writes nothing.
      if (timedOut || !lock) return { status: "busy" } as const;
      started = true;
      let fenced = false;
      if (fence) {
        let target: number;
        try { target = await fence.read(); } catch { if (requireFence) return { status: "unconfirmed" } as const; target = -1; }
        if (target >= 0) {
          if (!(await storageShowsRevision(target, storage, typeof window === "undefined" ? undefined : window, options.fenceWaitMs))) return { status: "unconfirmed" } as const;
          fenced = true;
        }
      }
      let before = 0;
      try { before = readSaveRevision(storage); } catch { /* counted as unchanged */ }
      const value = await body();
      if (fenced && fence) {
        let after = before;
        try { after = readSaveRevision(storage); } catch { /* nothing to record */ }
        // The next holder must see this commit before it decides anything. A fence that cannot be written is reported to the next
        // holder only indirectly (it may wait for nothing); the commit itself is already in the storage.
        if (after > before) { try { await fence.write(after); } catch { /* see docs/save-coordination.md, open cases */ } }
      }
      return { status: "ran", value } as const;
    }) as LockedRun<T>;
  } catch (error) {
    if (started) throw error;
    return { status: timedOut ? "busy" : "unavailable" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Refusals before anything is written (not even this tab's writer claim):
 * `locks-unavailable`: no Web Locks or no IndexedDB fence, or the lock request failed. `locks-busy`: another tab held the lock too
 * long, or this tab's storage did not show the other tab's last commit in time.
 */
export type SerializedOutcome = ImportOutcome | { ok: false; reason: "locks-unavailable" | "locks-busy"; restored: true };

const STALE: ImportOutcome = { ok: false, reason: "stale", restored: true };
const UNAVAILABLE: SerializedOutcome = { ok: false, reason: "locks-unavailable", restored: true };
const BUSY: SerializedOutcome = { ok: false, reason: "locks-busy", restored: true };

/**
 * A file import or restore: only inside the lock, only with a fence (fail closed otherwise), and only after this tab became the one
 * that saves (`claim`; a stale claim replaces nothing). A replacement already running is never repeated.
 */
export async function runSerializedReplacement(run: () => ImportOutcome, claim: () => "ok" | "stale", locks: LockManagerLike | undefined = browserLocks(), waitMs = SAVE_REPLACE_LOCK_WAIT_MS, fence: SaveFence | null = browserSaveFence()): Promise<SerializedOutcome> {
  const outcome = await runUnderSaveLock(() => (claim() === "stale" ? STALE : run()), { locks, fence, wait: waitMs, requireFence: true });
  if (outcome.status === "ran") return outcome.value;
  return outcome.status === "unavailable" ? UNAVAILABLE : BUSY;
}
