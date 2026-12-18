// One save replacement (file import or restore) at a time across the tabs of this browser.
import type { ImportOutcome } from "./save-export";

/** The Web Lock every replacement holds. Rewards use their own lock ("goal-clicker-reward"). */
export const SAVE_REPLACE_LOCK = "goal-clicker-save";
/** How long a replacement waits for another tab's replacement to finish before it gives up (nothing written). */
export const SAVE_REPLACE_LOCK_WAIT_MS = 10_000;

type LockManagerLike = { request: (name: string, options: { mode: "exclusive"; signal?: AbortSignal }, callback: (lock: unknown) => unknown) => Promise<unknown> };
/**
 * Refusals before anything is written (not even this tab's writer claim):
 * `locks-unavailable`: the browser has no Web Locks, or the lock request failed. `locks-busy`: another tab held the lock too long.
 */
export type SerializedOutcome = ImportOutcome | { ok: false; reason: "locks-unavailable" | "locks-busy"; restored: true };

const STALE: ImportOutcome = { ok: false, reason: "stale", restored: true };
const UNAVAILABLE: SerializedOutcome = { ok: false, reason: "locks-unavailable", restored: true };
const BUSY: SerializedOutcome = { ok: false, reason: "locks-busy", restored: true };

/**
 * Runs `run` only while this tab holds the exclusive Web Lock "goal-clicker-save", so replacements from several tabs never
 * overlap. Inside the lock `claim` first makes this tab the one that saves (the existing writer key: other tabs' autosaves
 * then wait, see storage.persistLocalGame); a stale claim replaces nothing.
 * Fail closed: without Web Locks, when the request fails, or when the lock is not granted within `waitMs`, nothing runs and
 * nothing is written. A replacement already running is never repeated.
 */
export async function runSerializedReplacement(run: () => ImportOutcome, claim: () => "ok" | "stale", locks: LockManagerLike | undefined = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks, waitMs = SAVE_REPLACE_LOCK_WAIT_MS): Promise<SerializedOutcome> {
  if (!locks || typeof locks.request !== "function" || typeof AbortController !== "function") return UNAVAILABLE;
  const controller = new AbortController();
  let started = false;
  let timedOut = false;
  const timer = setTimeout(() => { if (!started) { timedOut = true; controller.abort(); } }, waitMs);
  try {
    return await locks.request(SAVE_REPLACE_LOCK, { mode: "exclusive", signal: controller.signal }, (lock) => {
      // Too late (the wait is over) or no lock object: this tab does not hold the lock, so it writes nothing.
      if (timedOut || !lock) return BUSY;
      started = true;
      return claim() === "stale" ? STALE : run();
    }) as SerializedOutcome;
  } catch (error) {
    if (started) throw error;
    return timedOut ? BUSY : UNAVAILABLE;
  } finally {
    clearTimeout(timer);
  }
}
