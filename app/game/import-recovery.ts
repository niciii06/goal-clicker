// The copy of the game from before the last import or restore lives under IMPORT_RECOVERY_STORAGE_KEY. While a restore runs,
// the game that was on screen when it started waits under IMPORT_RECOVERY_NEXT_STORAGE_KEY until the restored game is written:
// only then does it become the copy. Browser storage has no transaction over two keys, so a restore cut off between writing the
// game and moving the copy (a crash, a reload, a refused write) leaves both. The stored game itself decides what happened: when
// it is exactly the game of the copy, the restore went through and the waiting game becomes the copy. Otherwise it did not, the
// copy stays, and the waiting game is the game on screen (or what it was saved as). Settling runs at the start, before autosave
// can change the stored game, and before every import or restore.
import { IMPORT_RECOVERY_NEXT_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, STORAGE_KEY } from "./constants";
import { replacementMarkerState } from "./persistence";

type ReadStorage = Pick<Storage, "getItem">;
type WriteStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The raw copy the restore button offers: the settled copy, or the waiting one when the copy key was already moved away. */
export function readEffectiveImportRecoveryRaw(storage: ReadStorage): string | null {
  const copy = storage.getItem(IMPORT_RECOVERY_STORAGE_KEY);
  return copy !== null ? copy : storage.getItem(IMPORT_RECOVERY_NEXT_STORAGE_KEY);
}

function copyGame(raw: string): unknown {
  try { return (JSON.parse(raw) as { keys?: Record<string, unknown> } | null)?.keys?.[STORAGE_KEY]; } catch { return undefined; }
}

/**
 * Finishes a restore that went through but was cut off before its copy moved. Never touches anything while a cloud
 * replacement is unsettled (those keys belong to its recovery). Only removals and one write of a record that is already
 * stored; a refused write leaves the waiting copy as the one that is offered.
 */
export function settleImportRestore(storage: WriteStorage, options: { markerChecked?: boolean } = {}) {
  try {
    // `markerChecked`: the caller has just read the cloud replacement marker as absent (one read, one decision).
    if (!options.markerChecked && replacementMarkerState() !== "none") return;
    const next = storage.getItem(IMPORT_RECOVERY_NEXT_STORAGE_KEY);
    if (next === null) return;
    const copy = storage.getItem(IMPORT_RECOVERY_STORAGE_KEY);
    if (copy !== null && copy !== next) {
      const game = storage.getItem(STORAGE_KEY);
      // The restore did not write the game: the copy stays the way back, the waiting game is the game.
      if (game === null || copyGame(copy) !== game) return;
      // The game is the copy's game: the restore went through. The waiting game is the copy from now on.
      storage.removeItem(IMPORT_RECOVERY_STORAGE_KEY);
    }
    if (copy !== next) storage.setItem(IMPORT_RECOVERY_STORAGE_KEY, next);
    if (storage.getItem(IMPORT_RECOVERY_STORAGE_KEY) === next) storage.removeItem(IMPORT_RECOVERY_NEXT_STORAGE_KEY);
  } catch { /* the waiting copy stays and is offered; the next start tries again */ }
}
