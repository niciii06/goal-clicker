// "Spielstand als Datei sichern" without the game: the account screen in the page shell uses it (Audit P13).
import { collectSaveKeys, downloadSaveFile } from "./game/save-export";

/** Saves the game as it is on screen (it may be newer than the stored one when the browser storage is full). */
export function exportCurrentSave(currentGame: unknown) {
  try {
    return downloadSaveFile(collectSaveKeys(localStorage, currentGame));
  } catch {
    return false;
  }
}
