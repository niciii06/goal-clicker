// Whether autosaves may write. Its own small module, so the account screen can use it without loading the game
// (the game and its card data load as a separate chunk, audit P13). game/storage.ts reads and re-exports it.
let persistenceSuspended = false;

/** Stops all autosaves until the page reloads, so an imported save file is not overwritten on the way out. */
export function suspendLocalPersistence() {
  persistenceSuspended = true;
}

/** Saves again after an import that did not go through; the previous game is still the one in storage. */
export function resumeLocalPersistence() {
  persistenceSuspended = false;
}

/**
 * Written (with the recovery record in it) by a cloud save replacement before it touches anything and removed once
 * it is settled. It lives in the shared storage on purpose: every tab sees it, so no document keeps saving its
 * old game into a replacement in progress.
 */
export const REPLACE_PENDING_KEY = "goalClickerCloudReplacePendingV1";

/**
 * A second copy of the very same record, written and read back before the marker is removed and removed only after
 * the settled state was verified. If the storage fails right after the marker went, this copy still proves the
 * replacement was not verified (also after a reload); it is put back as the marker as soon as the storage allows.
 */
export const REPLACE_EVIDENCE_KEY = "goalClickerCloudReplaceEvidenceV1";

/** "unknown" when the marker cannot be read: an unknown state is never treated as safe. */
export function replacementMarkerState(): "none" | "pending" | "unknown" {
  try {
    return localStorage.getItem(REPLACE_PENDING_KEY) === null && localStorage.getItem(REPLACE_EVIDENCE_KEY) === null ? "none" : "pending";
  } catch {
    return "unknown";
  }
}

export function localPersistenceSuspended() {
  return persistenceSuspended || replacementMarkerState() !== "none";
}

/**
 * Writes a key that belongs to the save next to the game itself (layout, tutorial, vibration and so on). Same rule as the autosave:
 * nothing while a replacement is unsettled, where such a write would look like somebody's newer save and keep it locked for good.
 */
export function setSavedKey(key: string, value: string) {
  if (!localPersistenceSuspended()) localStorage.setItem(key, value);
}
