"use client";
// "Spielstand als Datei sichern" and "Spielstand aus Datei laden" (Club tab, and the save failed banner).
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ChangeEvent } from "react";
import { ConfirmDialog } from "./confirm-dialog";
import { CLOUD_META_KEY, markCloudMetaPlayed, readCloudMetaOwner, REPLACE_UNRESOLVED_MESSAGE, reportSyncProblem, runFileReplacement, settleFileReplacement } from "./cloud-sync";
import { summarizeSave } from "./cloud-save-rules";
import type { CloudSaveKeys, SaveSummary } from "./cloud-save-rules";
import { STORAGE_KEY } from "./game/constants";
import { collectSaveKeys, importSaveKeys, parseSaveFile, readImportRecovery, readImportRecoveryRaw, restoreImportRecovery, runReplacement } from "./game/save-export";
import type { ImportOutcome } from "./game/save-export";
import { resumeLocalPersistence, suspendLocalPersistence } from "./game/persistence";
import { claimLocalSave, localSaveIsStale, newestGameForCopy, TAB_ID, writePendingProgress } from "./game/storage";
import type { GameState } from "./game/types";
import { readSaveRevision } from "./game/save-revision";
import { runSerializedReplacement } from "./game/save-lock";
import { exportCurrentSave } from "./save-file-export";
import { currentIntlTag, localizeText, t } from "./i18n/runtime";

const number = (value: number) => Math.floor(value).toLocaleString("de-CH");
const describe = (summary: SaveSummary | null) => summary ? t("saveFile.summary", { goals: number(summary.totalGoals), seasons: number(summary.seasons), stars: number(summary.stars) }) : t("saveFile.none");

export { exportCurrentSave };

type PendingImport = { keys: CloudSaveKeys; summary: SaveSummary; exportedAt: string | null; current: SaveSummary | null };

/** Replaces the game, or says why nothing changed. A replacement that went through reloads once; nothing runs after the reload call. */
async function replaceGame(getGame: () => unknown, run: () => ImportOutcome, onMessage: (text: string) => void, restoring = false) {
  // One replacement at a time across tabs; this tab becomes the one that saves first. Asked again once the lock is held.
  let unresolved = false;
  const outcome = await runSerializedReplacement(() => {
    // A replacement that is not settled (here or in another tab) owns this storage: nothing is imported or restored over it.
    // An unfinished import or restore is settled first, if the storage allows it now.
    const earlier = settleFileReplacement();
    if (earlier === "pending") { unresolved = true; return { ok: false, reason: "pending", restored: true }; }
    if (earlier === "settled") resumeLocalPersistence();
    // An attempt that is cut off goes back to the stored save, which the game on screen may be ahead of: this tab's own slot keeps
    // it, the next start loads it from there (docs/save-coordination.md, rule 4). No slot, no replacement.
    const kept = writePendingProgress(getGame() as GameState);
    if (kept === "failed" || kept === "suspended") return { ok: false, reason: "recovery", restored: true };
    return runReplacement(run, { suspend: suspendLocalPersistence, resume: resumeLocalPersistence });
  }, claimLocalSave, undefined, undefined, undefined, TAB_ID);
  // Not settled: the recovery record stays, nothing saves or uploads, and the next start shows the recovery screen. The game stays
  // on screen so it can still be saved as a file; the notice has to be confirmed, a passing message could be missed.
  if (unresolved || (!outcome.ok && outcome.reason === "pending")) { reportSyncProblem(REPLACE_UNRESOLVED_MESSAGE); window.alert(localizeText(REPLACE_UNRESOLVED_MESSAGE)); return; }
  // Nothing was written: the game and the restore copy are exactly as before.
  if (!outcome.ok && outcome.reason === "locks-unavailable") { onMessage(t("saveFile.locksUnavailable")); return; }
  if (!outcome.ok && outcome.reason === "locks-busy") { onMessage(t("saveFile.locksBusy")); return; }
  if (outcome.ok) { window.location.reload(); return; }
  // Another tab saved newer progress: nothing was written. This tab loads the stored game, then the player can try again.
  if (outcome.reason === "stale") { suspendLocalPersistence(); window.alert(t("saveFile.staleTab")); window.location.reload(); return; }
  onMessage(outcome.reason === "same" ? t("saveFile.copySame") : outcome.reason === "changed" ? t("saveFile.copyChanged") : outcome.reason === "recovery" ? t("saveFile.backupFailed") : outcome.restored ? t("saveFile.storageFull") : restoring ? t("saveFile.restoreRollbackFailed") : t("saveFile.rollbackFailed"));
}

function subscribeStorage(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}
function readStoredCopy() {
  try { return readImportRecoveryRaw(localStorage); } catch { return null; }
}
/** The copy is the stored game itself (nothing to restore): the button is not offered. */
function copyIsStoredGame(copy: CloudSaveKeys) {
  try { return copy[STORAGE_KEY] !== undefined && copy[STORAGE_KEY] === localStorage.getItem(STORAGE_KEY); } catch { return false; }
}

export function SaveFileControls({ getGame, onMessage }: { getGame: () => unknown; onMessage: (text: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);
  // The stored copy the restore dialog showed; restoring applies exactly this one or nothing.
  const [restoring, setRestoring] = useState<string | null>(null);
  // The copy from before the last import lives in this browser's storage (nothing on the server), read as an external value.
  const storedCopy = useSyncExternalStore(subscribeStorage, readStoredCopy, () => null);
  const recovery = useMemo(() => (storedCopy === null ? null : readImportRecovery({ getItem: () => storedCopy }, readCloudMetaOwner())), [storedCopy]);

  function exportSave() {
    // A download is a request to the browser; whether the file really lands in a folder is not known here.
    onMessage(exportCurrentSave(getGame()) ? t("saveFile.saved") : t("saveFile.failed"));
  }

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      onMessage(t("saveFile.unreadable"));
      return;
    }
    const parsed = parseSaveFile(text);
    if (!parsed.ok) { onMessage(parsed.error); return; }
    setPending({ keys: parsed.keys, summary: parsed.summary, exportedAt: parsed.exportedAt, current: summarizeSave(collectSaveKeys(localStorage, getGame())) });
  }

  // Called inside the save lock: the copy keeps the newest game there is, and the revision it replaces.
  const options = () => ({ currentGame: newestGameForCopy(getGame()), owner: readCloudMetaOwner(), extraKeys: [CLOUD_META_KEY], isStale: localSaveIsStale, revision: readSaveRevision(localStorage), now: new Date() });
  /** One set of options for the rehearsal and the real run (runFileReplacement), so both write exactly the same. */
  function journaled(run: (storage: Pick<Storage, "getItem" | "setItem" | "removeItem">, given: ReturnType<typeof options> & { markerChecked: true; afterWrite: () => void }) => ImportOutcome) {
    const fixed = options();
    return runFileReplacement(fixed.owner, (storage) => run(storage, { ...fixed, markerChecked: true, afterWrite: () => markCloudMetaPlayed(storage) }));
  }

  function confirmImport() {
    if (!pending) return;
    const keys = pending.keys;
    setPending(null);
    // The game on screen is stored in this browser first and read back; without that copy nothing is replaced.
    void replaceGame(getGame, () => journaled((storage, given) => importSaveKeys(storage, keys, given)), onMessage);
  }

  function confirmRestore() {
    const confirmedRaw = restoring;
    setRestoring(null);
    if (confirmedRaw === null) return;
    void replaceGame(getGame, () => journaled((storage, given) => restoreImportRecovery(storage, { ...given, confirmedRaw })), onMessage, true);
  }

  const exportedAt = pending?.exportedAt ? new Date(pending.exportedAt) : null;
  const shown = useMemo(() => (restoring === null ? null : readImportRecovery({ getItem: () => restoring }, readCloudMetaOwner())), [restoring]);
  const recoveredAt = shown ? new Date(shown.savedAt) : null;
  return <div className="save-file-controls" style={{ display: "flex", flexWrap: "wrap", gap: 9 }}>
    <button type="button" className="mode-secondary" onClick={exportSave}>{t("saveFile.saveAs")}</button>
    <button type="button" className="mode-secondary" onClick={() => inputRef.current?.click()}>{t("saveFile.load")}</button>
    {recovery && !copyIsStoredGame(recovery.keys) && <button type="button" className="mode-secondary" onClick={() => setRestoring(storedCopy)}>{t("saveFile.restore")}</button>}
    <input ref={inputRef} type="file" accept="application/json,.json" hidden onChange={(event) => void chooseFile(event)} />
    {pending && <ConfirmDialog title={t("saveFile.loadTitle")} confirmLabel={t("saveFile.replace")} onCancel={() => setPending(null)} onConfirm={confirmImport}>
      <p>{t("saveFile.file")}{exportedAt && !Number.isNaN(exportedAt.getTime()) ? t("saveFile.from", { date: exportedAt.toLocaleString(currentIntlTag()) }) : ""}: {describe(pending.summary)}.</p>
      <p>{t("saveFile.current")} {describe(pending.current)}.</p>
      <p>{t("saveFile.loadBody")}</p>
    </ConfirmDialog>}
    {shown && <ConfirmDialog title={t("saveFile.restoreTitle")} confirmLabel={t("saveFile.restoreConfirm")} onCancel={() => setRestoring(null)} onConfirm={confirmRestore}>
      <p>{t("saveFile.restoreCopy")}{recoveredAt && !Number.isNaN(recoveredAt.getTime()) ? t("saveFile.from", { date: recoveredAt.toLocaleString(currentIntlTag()) }) : ""}: {describe(shown.summary)}.</p>
      <p>{t("saveFile.current")} {describe(summarizeSave(collectSaveKeys(localStorage, getGame())))}.</p>
      <p>{t("saveFile.restoreBody")}</p>
    </ConfirmDialog>}
  </div>;
}
