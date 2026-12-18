// One save replacement (file import or restore) at a time across the tabs of this browser.
import type { ImportOutcome } from "./save-export";

/** The Web Lock every replacement holds. Rewards use their own lock ("goal-clicker-reward"). */
export const SAVE_REPLACE_LOCK = "goal-clicker-save";

type LockManagerLike = { request: (name: string, callback: () => unknown) => Promise<unknown> };

const STALE: ImportOutcome = { ok: false, reason: "stale", restored: true };

/**
 * Runs `run` while this tab holds the replacement lock, where the browser has Web Locks, after `claim` made this tab the one
 * that saves (the existing writer key: other tabs' autosaves then wait, see storage.persistLocalGame). A claim that finds
 * the stored game changed since this tab loaded it ("stale") replaces nothing. Without Web Locks (older browsers), or when
 * the lock request itself fails before `run` started, the same claim and the freshness checks inside `run` still apply;
 * `run` never runs twice.
 */
export async function runSerializedReplacement(run: () => ImportOutcome, claim: () => "ok" | "stale", locks: LockManagerLike | undefined = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks): Promise<ImportOutcome> {
  const exclusive = (): ImportOutcome => (claim() === "stale" ? STALE : run());
  if (!locks || typeof locks.request !== "function") return exclusive();
  let started = false;
  try {
    return await locks.request(SAVE_REPLACE_LOCK, () => { started = true; return exclusive(); }) as ImportOutcome;
  } catch (error) {
    if (started) throw error;
    return exclusive();
  }
}
