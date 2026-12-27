// The one way to change the shared save while Web Locks exist (docs/save-coordination.md): hold the lock "goal-clicker-save",
// make sure this tab's view of the storage shows the last commit's ticket, store a new intent (save-fence.ts), change the save,
// and write the ticket last.
// File import and restore, autosave, saving when the page hides or closes: all of them commit through here.
import type { ImportOutcome } from "./save-export";
import { browserSaveFence, SAVE_TICKET_KEY, storageShowsTicket } from "./save-fence";
import type { SaveFence, SaveIntent } from "./save-fence";
import { readSaveRevision } from "./save-revision";
import { PAGE_TAB_ID } from "./tab-id";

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

type LockedOptions = { locks?: LockManagerLike; fence?: SaveFence | null; wait: number | "now"; requireFence: boolean; storage?: Pick<Storage, "getItem" | "setItem">; fenceWaitMs?: number; tab?: string };

/** Whether the tab of an intent is still open (it holds its presence lock). Unknown counts as open: nothing is assumed. */
async function tabStillOpen(locks: LockManagerLike, tab: string) {
  if (typeof locks.query !== "function") return true;
  try { return ((await locks.query()).held ?? []).some((lock) => lock.name === TAB_LOCK_PREFIX + tab); } catch { return true; }
}

/**
 * Runs `body` inside the save lock once this tab's storage shows the previous commit (its ticket). Before `body` writes anything a
 * new intent is stored in IndexedDB; if that fails, `body` does not run. `body` decides synchronously right at its start (nothing
 * else can run in this tab in between) and may then await follow-up work. Its ticket is the last write, also when `body` throws.
 * A body that already started is never repeated.
 *
 * Without a readable fence (no IndexedDB, or reading it fails) a replacement (`requireFence`) does not run; an ordinary save runs
 * under the lock without the freshness proof. The previous intent's tab is closed and its ticket never arrived: when the revision
 * moved past the intent's start its commit did arrive; otherwise a replacement does not run and an ordinary save runs after the
 * wait (docs/save-coordination.md, open cases).
 */
export async function runUnderSaveLock<T>(body: () => T | Promise<T>, options: LockedOptions): Promise<LockedRun<T>> {
  const { locks, fence = null, wait, requireFence } = options;
  if (!locks || typeof locks.request !== "function") return { status: "unavailable" };
  if (requireFence && !fence) return { status: "unavailable" };
  if (wait !== "now" && typeof AbortController !== "function") return { status: "unavailable" };
  const storage = options.storage ?? globalThis.localStorage;
  // The writer's tab id (the game passes its own); a caller without the game uses the light page id.
  const TAB_ID = options.tab ?? PAGE_TAB_ID;
  const controller = wait === "now" ? null : new AbortController();
  let started = false;
  let timedOut = false;
  const timer = controller ? setTimeout(() => { if (!started) { timedOut = true; controller.abort(); } }, wait as number) : null;
  try {
    return await locks.request(SAVE_REPLACE_LOCK, wait === "now" ? { mode: "exclusive", ifAvailable: true } : { mode: "exclusive", signal: controller!.signal }, async (lock) => {
      // Too late (the wait is over) or no lock object: this tab does not hold the lock, so it writes nothing.
      if (timedOut || !lock) return { status: "busy" } as const;
      started = true;
      let intent: SaveIntent | null = null;
      if (fence) {
        let previous: SaveIntent | null | undefined;
        try { previous = await fence.read(); } catch { if (requireFence) return { status: "unconfirmed" } as const; previous = undefined; }
        if (previous !== undefined) {
          if (previous && previous.tab !== TAB_ID) {
            const events = typeof window === "undefined" ? undefined : window;
            if (!(await storageShowsTicket(previous.ticket, storage, events, options.fenceWaitMs))) {
              if (await tabStillOpen(locks, previous.tab)) return { status: "unconfirmed" } as const;
              let moved = false;
              try { moved = readSaveRevision(storage) > previous.base; } catch { moved = false; }
              if (!moved && requireFence) return { status: "unconfirmed" } as const;
            }
          }
          let base = 0;
          try { base = readSaveRevision(storage); } catch { /* counted as 0 */ }
          const next: SaveIntent = { ticket: globalThis.crypto?.randomUUID?.() ?? `${TAB_ID}-${Date.now()}-${Math.random()}`, tab: TAB_ID, base };
          // Stored before the first write: a failed IndexedDB write leaves the shared save exactly as it is.
          try { await fence.write(next); } catch { return { status: "unconfirmed" } as const; }
          intent = next;
        }
      }
      try {
        const value = await body();
        return { status: "ran", value } as const;
      } finally {
        if (intent) { try { storage.setItem(SAVE_TICKET_KEY, intent.ticket); } catch { /* the next holder waits for this tab instead */ } }
      }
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
export async function runSerializedReplacement(run: () => ImportOutcome, claim: () => "ok" | "stale", locks: LockManagerLike | undefined = browserLocks(), waitMs = SAVE_REPLACE_LOCK_WAIT_MS, fence: SaveFence | null = browserSaveFence(), tab?: string): Promise<SerializedOutcome> {
  const outcome = await runUnderSaveLock(() => (claim() === "stale" ? STALE : run()), { locks, fence, wait: waitMs, requireFence: true, tab });
  if (outcome.status === "ran") return outcome.value;
  return outcome.status === "unavailable" ? UNAVAILABLE : BUSY;
}
