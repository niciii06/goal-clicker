// The cloud replacement (applyCloudSave) as a writer of the save contract (docs/save-coordination.md). Light: the account
// screen in the page shell uses it without the game (Audit P13).
import { BACKUP_STORAGE_KEY, LEGACY_STORAGE_KEYS, RECOVERY_STORAGE_KEY, STORAGE_KEY } from "./game/constants";
import { newestPendingSlot } from "./game/pending-save";
import { browserSaveFence } from "./game/save-fence";
import type { SaveFence } from "./game/save-fence";
import { browserLocks, runUnderSaveLock, SAVE_REPLACE_LOCK_WAIT_MS } from "./game/save-lock";
import type { LockManagerLike } from "./game/save-lock";
import { readSaveRevision } from "./game/save-revision";
import { selectSafestStoredGame } from "./save-safety";
import type { CloudSaveKeys } from "./cloud-save-rules";

export type CloudLockDeps = { locks?: LockManagerLike; fence?: SaveFence | null; wait?: number; storage?: Storage };

/**
 * Runs `body` (which reads the local save, decides and may replace it with the cloud save) inside the save lock, after this tab's
 * storage shows the last commit of any other tab. `busy`: another tab held the lock too long, its last commit did not arrive, or
 * the intent could not be stored in IndexedDB; then `body` did not run and nothing was written. Without Web Locks (or when the
 * browser refuses the request) `body` runs as before the contract. Without IndexedDB it runs under the lock without the freshness
 * proof: account sign in stays possible there, as before (docs, open cases). Errors of `body` propagate unchanged.
 */
export async function runCloudWriter<T>(body: () => T, deps: CloudLockDeps = {}): Promise<{ status: "ran"; value: T } | { status: "busy" }> {
  const locks = "locks" in deps ? deps.locks : browserLocks();
  const fence = "fence" in deps ? deps.fence ?? null : browserSaveFence();
  const outcome = await runUnderSaveLock(body, { locks, fence, wait: deps.wait ?? SAVE_REPLACE_LOCK_WAIT_MS, requireFence: false, storage: deps.storage });
  if (outcome.status === "ran") return outcome;
  if (outcome.status === "unavailable") return { status: "ran", value: body() };
  return { status: "busy" };
}

/**
 * The local save as the start of the game would load it, for the sign in decision: when a closed tab left newer progress in its
 * pending slot on top of the current revision (the start adopts it), that game stands in for the stored one. Only the decision
 * reads this; uploads keep reading the stored save.
 */
export function withAdoptablePendingGame(keys: CloudSaveKeys, storage: Storage = localStorage): CloudSaveKeys {
  try {
    const safest = selectSafestStoredGame([STORAGE_KEY, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, ...LEGACY_STORAGE_KEYS].map((key) => ({ key, raw: storage.getItem(key) })));
    const pending = newestPendingSlot(storage, readSaveRevision(storage), safest?.saved ?? null, null);
    return pending ? { ...keys, [STORAGE_KEY]: pending.slot.game } : keys;
  } catch {
    return keys;
  }
}
