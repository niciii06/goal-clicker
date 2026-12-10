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

/** "unknown" when the marker cannot be read: an unknown state is never treated as safe. */
export function replacementMarkerState(): "none" | "pending" | "unknown" {
  try {
    return localStorage.getItem(REPLACE_PENDING_KEY) === null ? "none" : "pending";
  } catch {
    return "unknown";
  }
}

export function localPersistenceSuspended() {
  return persistenceSuspended || replacementMarkerState() !== "none";
}
