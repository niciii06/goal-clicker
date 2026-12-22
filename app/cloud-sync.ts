"use client";
// Keeps the single player save of a signed in account in the cloud. The game itself only knows localStorage:
// before it starts, the save of the account is written there, and while it runs, every change is uploaded.
//
// Signing in is required, so the save in the profile always wins: a device never asks, it takes the newer
// cloud save. Only a cloud save from a device that merely collected passive goals (nobody clicked there)
// is overwritten by a device that is actually played, so an idle tab cannot wipe real progress.
import { BACKUP_STORAGE_KEY, COOP_ROOM_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, LEGACY_STORAGE_KEYS, PLAYER_NAME_KEY, RECOVERY_STORAGE_KEY, STORAGE_KEY } from "./game/constants";
import { cleanCloudSaveKeys, hashText, hasProgress, MAX_CLOUD_SAVE_REQUEST_BYTES, serializeCloudSaveKeys, summarizeSave, SYNCED_SAVE_KEYS } from "./cloud-save-rules";
import type { CloudSaveKeys } from "./cloud-save-rules";
import { REPLACE_EVIDENCE_KEY, REPLACE_PENDING_KEY, replacementMarkerState, suspendLocalPersistence } from "./game/persistence";
import { readEffectiveImportRecoveryRaw, settleImportRestore } from "./game/import-recovery";
import type { ImportOutcome } from "./game/save-export";
import type { LocalSaveResult } from "./game/storage";
import { bumpSaveRevision, localSaveFailed, readSaveRevision, SAVE_REVISION_KEY } from "./game/save-revision";
import { isSaveFromNewerVersion, NEWER_VERSION_MESSAGE, uploadSchemaVersion } from "./game/save-schema";
import { compareStoredGameProgress, parseStoredGame, shouldRejectRegressedSave } from "./save-safety";
import { isAway } from "./activity";
import { SOURCE_LOCALE } from "./i18n/locales";
import { translate } from "./i18n/translate";

/** Which account and save version this browser's localStorage belongs to, and whether it was played since. */
export const CLOUD_META_KEY = "goalClickerCloudMetaV1";
/** Asks the running game to write its current state to localStorage right now, before an upload reads it. */
export const FLUSH_SAVE_EVENT = "goalclicker:flush-save";
/** What the running game answers to a flush, right inside the event: the game on screen and the promise of its commit. */
export type FlushedGame = { snapshot: string | null; commit: Promise<LocalSaveResult | "pending"> };
export type FlushSaveRequest = { answer: (flushed: FlushedGame) => void };
/** A commit that never ends (a hanging IndexedDB) must not keep a sign out waiting for ever: it then counts as not saved. */
const FLUSH_TIMEOUT_MS = 15_000;

/** Asks the running game to save now. Null: no game runs on this page, so what is stored is all there is. */
function requestFlush(): FlushedGame | null {
  let flushed: FlushedGame | null = null;
  window.dispatchEvent(new CustomEvent<FlushSaveRequest>(FLUSH_SAVE_EVENT, { detail: { answer: (value) => { flushed = value; } } }));
  return flushed;
}

/**
 * Whether the stored save now holds the game on screen. "kept": the stored game is ahead of it. "other-tab": another tab saves,
 * this one has nothing of its own. Everything else (still pending, stale, refused) is not saved.
 */
async function flushCommitted({ commit }: FlushedGame) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const result = await Promise.race([commit.catch(() => "pending" as const), new Promise<"pending">((resolve) => { timer = setTimeout(() => resolve("pending"), FLUSH_TIMEOUT_MS); })]);
  clearTimeout(timer);
  return result;
}
/** `pending` lists the hashes of uploads that were sent but whose answer never arrived (the page closed or the
 * connection dropped), newest last; the cloud may hold any of them. */
export type CloudMeta = { userId: string; version: number; hash: string; played?: boolean; pending?: string[] };
const MAX_PENDING_UPLOADS = 6;
/** `activeVersion`: the last version a played device stored. Versions after it only collected passive goals. */
export type CloudSaveState = { version: number; updatedAt: string | null; active: boolean; activeVersion?: number; keys: CloudSaveKeys | null };

/**
 * Whether a played device that loaded `baseVersion` may replace this cloud save without loading it: only when
 * nothing was played elsewhere since then. A device that played once and then only collected passive goals still
 * protects what was played.
 */
export function cloudPlayedSince(cloud: CloudSaveState, baseVersion: number) {
  const activeVersion = Number.isSafeInteger(cloud.activeVersion) ? cloud.activeVersion! : cloud.active ? cloud.version : 0;
  return activeVersion > baseVersion;
}
export type SyncStatus = "saved" | "saving" | "offline" | "failed";

/** Shown with the "failed" status when the browser storage cannot hold the save from the cloud. */
export const STORAGE_FULL_MESSAGE = translate(SOURCE_LOCALE, "sync.storageFull");
/** Shown with the "failed" status when another tab held the save lock and the newer cloud save was not loaded. */
export const CLOUD_BUSY_MESSAGE = translate(SOURCE_LOCALE, "sync.cloudBusy");
/** Shown with the "failed" status when the save is larger than the cloud accepts. */
export const SAVE_TOO_LARGE_MESSAGE = translate(SOURCE_LOCALE, "sync.saveTooLarge");
/** Shown with the "failed" status when replacing the local save went wrong and the previous save could not be verified. */
export const REPLACE_UNRESOLVED_MESSAGE = translate(SOURCE_LOCALE, "sync.replaceUnresolved");
export { NEWER_VERSION_MESSAGE };

// Played progress is uploaded once a minute while the tab is visible and someone is at it (and always when the
// page is left or hidden). Passive income alone changes the save all the time; it is uploaded at most every
// 10 minutes, and not at all from a hidden or untouched tab (app/activity.ts), so a forgotten tab neither sends
// requests nor keeps the database awake. Hiding or closing the tab still uploads at once.
const UPLOAD_INTERVAL_MS = 60_000;
const PASSIVE_UPLOAD_INTERVAL_MS = 10 * 60_000;
// Browsers drop keepalive requests above 64 KB, the limit for the last upload while a page closes.
const KEEPALIVE_LIMIT = 60 * 1024;

export function readCloudMeta(userId: string): CloudMeta | null {
  try { return parseCloudMeta(localStorage.getItem(CLOUD_META_KEY), userId); } catch { return null; }
}
function parseCloudMeta(text: string | null, userId: string): CloudMeta | null {
  try {
    const meta = JSON.parse(text ?? "null") as Partial<CloudMeta> | null;
    if (!meta || meta.userId !== userId || !Number.isSafeInteger(meta.version) || typeof meta.hash !== "string") return null;
    // Older versions stored a single pending hash as a string.
    const raw: unknown = meta.pending, pending = (typeof raw === "string" ? [raw] : Array.isArray(raw) ? raw : []).filter((item): item is string => typeof item === "string").slice(-MAX_PENDING_UPLOADS);
    return { userId, version: meta.version!, hash: meta.hash, played: meta.played === true, ...(pending.length ? { pending } : {}) };
  } catch {
    return null;
  }
}

/**
 * Whether this browser holds the save of another account (its session ended without the sign out button, for
 * example by expiring). That save must not become the save of the account signing in now.
 */
export function holdsOtherAccountSave(userId: string) {
  const owner = readCloudMetaOwner();
  return owner !== null && owner !== userId;
}

/** The account this browser's save belongs to, or null for a save without an account (a guest's). */
export function readCloudMetaOwner() {
  try {
    const meta = JSON.parse(localStorage.getItem(CLOUD_META_KEY) ?? "null") as { userId?: unknown } | null;
    return typeof meta?.userId === "string" ? meta.userId : null;
  } catch {
    return null;
  }
}

export function writeCloudMeta(meta: CloudMeta) {
  localStorage.setItem(CLOUD_META_KEY, JSON.stringify(meta));
}

/**
 * After the player replaced the game on purpose (a save file): the device counts as played, so the next upload
 * stores that game instead of quietly taking a cloud save that only collected passive goals.
 */
export function markCloudMetaPlayed(storage: Pick<Storage, "getItem" | "setItem"> = localStorage) {
  const text = storage.getItem(CLOUD_META_KEY);
  let owner: unknown;
  try { owner = (JSON.parse(text ?? "null") as { userId?: unknown } | null)?.userId; } catch { return; }
  const meta = typeof owner === "string" ? parseCloudMeta(text, owner) : null;
  if (meta) storage.setItem(CLOUD_META_KEY, JSON.stringify({ ...meta, played: true } satisfies CloudMeta));
}

export function readLocalSaveKeys(): CloudSaveKeys {
  const keys: CloudSaveKeys = {};
  for (const key of SYNCED_SAVE_KEYS) {
    const value = localStorage.getItem(key);
    if (value !== null) keys[key] = value;
  }
  return keys;
}

function holdsOwnImportRecovery(userId: string): boolean {
  if (!userId || readCloudMetaOwner() !== userId) return false;
  try {
    const record = JSON.parse(readEffectiveImportRecoveryRaw(localStorage) ?? "null") as { version?: unknown; owner?: unknown } | null;
    return record?.version === 1 && record.owner === userId;
  } catch { return false; }
}

export { REPLACE_PENDING_KEY };
/**
 * The keys every recovery record has always covered: the game and its companions, the recovery copies, the account meta
 * and the revision. Records written by earlier versions (v3) hold exactly these.
 */
const BASE_REPLACED_KEYS = [...SYNCED_SAVE_KEYS, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, ...LEGACY_STORAGE_KEYS, CLOUD_META_KEY, SAVE_REVISION_KEY];
/**
 * Every local key a replacement can change. The import copy (the verified screen copy of a save file import) is part
 * of new records. An older record has no such field: its omission does not prove the copy was absent, so recovering
 * from it neither writes, removes nor verifies that key (see `matches` and `restorePrevious`).
 */
/** Keys newer records hold and older ones may omit; an omitted one is neither written, removed nor verified on recovery. */
const OPTIONAL_REPLACED_KEYS = [IMPORT_RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY];
const REPLACED_KEYS = [...BASE_REPLACED_KEYS, ...OPTIONAL_REPLACED_KEYS];
export type StoredValues = Record<string, string | null>;
/**
 * Whose the previous save was: "account" (its meta names an account), "guest" (there is no meta at all: a save
 * without an account) or "unknown" (a meta is there but names nobody usable). Unknown is never a guest's.
 */
type Ownership = "account" | "guest" | "unknown";
/**
 * The recovery record: the exact previous values, committed and read back before anything is changed.
 * `by` is the account that started the replacement. The custodian (who may export or restore it) is the owner of an
 * account save, `by` for a guest's save, and nobody for an unknown owner: see replacementCustody.
 */
type ReplaceRecord = { v: 3; ownership: Ownership; owner: string | null; by: string; at: number; previous: StoredValues; sum: string; op?: "file"; intent?: Intent };
/**
 * Only in the record of a save file import or restore (`op: "file"`, see runFileReplacement): for every key the attempt
 * writes, the tokens of all values it writes there. Readers without this field see a normal record and never settle it on
 * their own. `by` is "" when a guest started it.
 */
type Intent = Record<string, string[]>;
/** Identifies a stored value without holding it twice: "-" for absent, otherwise two hashes (different starts) and the length. */
const valueToken = (value: string | null) => value === null ? "-" : `${hashText(value)}:${hashText(`#${value.length}#${value}`)}:${value.length}`;
const intentSum = (intent: Intent) => hashText(JSON.stringify(Object.keys(intent).sort().map((key) => [key, intent[key]])));

function parseIntent(raw: { intent?: unknown; intentSum?: unknown }): Intent | undefined {
  const value = raw.intent;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const intent: Intent = {};
  for (const [key, tokens] of Object.entries(value)) {
    if (!REPLACED_KEYS.includes(key) || !Array.isArray(tokens) || tokens.some((item) => typeof item !== "string")) return undefined;
    intent[key] = tokens as string[];
  }
  return raw.intentSum === intentSum(intent) ? intent : undefined;
}

/**
 * `restored` is true only when every key was read back with exactly its previous value (or still absent). When it is
 * false the recovery record stays in the storage (survives a reload) and nothing may start, save or upload.
 */
export class CloudApplyError extends Error {
  constructor(message: string, readonly restored: boolean, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CloudApplyError";
  }
}

// The import copy keys only enter the checksum where the record has the field, so records of earlier versions stay valid as written.
const recordSum = (previous: StoredValues, ownership: Ownership, owner: string | null, by: string) => hashText(JSON.stringify([ownership, owner, by, ...BASE_REPLACED_KEYS.map((key) => [key, previous[key] ?? null]), ...OPTIONAL_REPLACED_KEYS.filter((key) => Object.hasOwn(previous, key)).map((key) => [key, previous[key] ?? null])]));

/** No meta: a guest's save. A meta with a usable account: that account. Anything else that is present: unknown. */
function classifyOwner(metaText: string | null): { ownership: Ownership; owner: string | null } {
  if (metaText === null) return { ownership: "guest", owner: null };
  try {
    const userId = (JSON.parse(metaText) as { userId?: unknown } | null)?.userId;
    if (typeof userId === "string" && userId.length > 0) return { ownership: "account", owner: userId };
  } catch { /* unknown below */ }
  return { ownership: "unknown", owner: null };
}

function parseRecord(text: string | null): ReplaceRecord | null {
  try {
    const raw = JSON.parse(text ?? "null") as { v?: unknown; ownership?: unknown; owner?: unknown; by?: unknown; at?: unknown; previous?: unknown; sum?: unknown } | null;
    if (!raw || raw.v !== 3 || typeof raw.by !== "string" || !raw.previous || typeof raw.previous !== "object") return null;
    const ownership = raw.ownership;
    if (ownership !== "account" && ownership !== "guest" && ownership !== "unknown") return null;
    if (ownership === "account" ? typeof raw.owner !== "string" || raw.owner.length === 0 : raw.owner !== null) return null;
    const previous: StoredValues = {};
    for (const key of BASE_REPLACED_KEYS) {
      const value = (raw.previous as Record<string, unknown>)[key];
      if (value !== null && typeof value !== "string") return null;
      previous[key] = value;
    }
    // Optional: a record without an import copy field says nothing about that key.
    for (const key of OPTIONAL_REPLACED_KEYS) {
      if (!Object.hasOwn(raw.previous, key)) continue;
      const value = (raw.previous as Record<string, unknown>)[key];
      if (value !== null && typeof value !== "string") return null;
      previous[key] = value;
    }
    const owner = raw.owner as string | null;
    if (raw.sum !== recordSum(previous, ownership, owner, raw.by)) return null;
    const file = raw as { op?: unknown; intent?: unknown; intentSum?: unknown };
    // A file record without a valid intent stays a file record that is never settled automatically.
    return { v: 3, ownership, owner, by: raw.by, at: Number(raw.at) || 0, previous, sum: raw.sum, ...(file.op === "file" ? { op: "file" as const, intent: parseIntent(file) } : {}) };
  } catch {
    return null;
  }
}

/** One read of the marker; validity, custody and the previous values all come from this same text. */
type Snapshot = { state: "none" | "pending" | "unreadable"; text: string | null; record: ReplaceRecord | null };
function snapshotRecord(): Snapshot {
  let text: string | null;
  try {
    text = localStorage.getItem(REPLACE_PENDING_KEY);
    // The marker is gone but its evidence copy is not: the removal was never verified as settled. Put the record back.
    if (text === null) {
      const evidence = localStorage.getItem(REPLACE_EVIDENCE_KEY);
      if (evidence !== null) {
        try { localStorage.setItem(REPLACE_PENDING_KEY, evidence); } catch { /* the evidence alone keeps everything locked */ }
        text = evidence;
      }
    }
  } catch { return { state: "unreadable", text: null, record: null }; }
  return text === null ? { state: "none", text: null, record: null } : { state: "pending", text, record: parseRecord(text) };
}
/** Still exactly the text the decision was made on. */
function markerIs(text: string) {
  try { return localStorage.getItem(REPLACE_PENDING_KEY) === text; } catch { return false; }
}

/**
 * Whether a replacement is not settled: in this page, in another tab or before a reload. A marker that cannot be
 * read counts as unsettled, an unknown state is never treated as safe.
 */
export function cloudReplacementUnresolved() {
  return replacementMarkerState() !== "none";
}

/**
 * Who may deal with an unsettled replacement. `userId` is the verified account of the current session, or null for a
 * guest or nobody. The custodian is the record's owner (an account save), or for a guest's save the account that
 * started the replacement. A record that cannot be read or validated, and an unknown owner, have no custodian: they
 * are "other" for everyone, so no signed in user inherits something nobody can vouch for.
 */
export type ReplacementCustody = "none" | "custodian" | "other";
function custodyOf(snapshot: Snapshot, userId: string | null): ReplacementCustody {
  if (snapshot.state === "none") return "none";
  const record = snapshot.record;
  // A guest's own file import: nobody else started it and the save is the guest's, so the guest may restore it.
  if (record?.op === "file" && record.ownership === "guest" && record.by === "" && userId === null) return "custodian";
  if (!record || !userId) return "other";
  const custodian = record.ownership === "account" ? record.owner : record.ownership === "guest" ? record.by : null;
  return custodian !== null && custodian === userId ? "custodian" : "other";
}
export function replacementCustody(userId: string | null): ReplacementCustody {
  return custodyOf(snapshotRecord(), userId);
}

/**
 * What the recovery screen may show, from one single read of the record: the custody, the previous save (only from
 * the validated record, never from what is in the storage now) and whether a restore can be tried (not over a newer save:
 * then only the export is left).
 */
export type ReplacementView = { custody: ReplacementCustody; previous: CloudSaveKeys | null; canRestore: boolean };
export function replacementView(userId: string | null): ReplacementView {
  const snapshot = snapshotRecord();
  const custody = custodyOf(snapshot, userId);
  if (custody !== "custodian" || !snapshot.record) return { custody, previous: null, canRestore: false };
  const keys: CloudSaveKeys = {};
  for (const key of SYNCED_SAVE_KEYS) { const value = snapshot.record.previous[key]; if (typeof value === "string") keys[key] = value; }
  return { custody, previous: cleanCloudSaveKeys(keys), canRestore: snapshot.record.op !== "file" || onlyOwnValues(snapshot.record) };
}
export function unresolvedPreviousSave(userId: string | null): CloudSaveKeys | null {
  return replacementView(userId).previous;
}

/** Every key the values cover reads back exactly as expected (absent where null). A key a record omits is not checked. */
function matches(expected: StoredValues) {
  try { return Object.keys(expected).every((key) => localStorage.getItem(key) === expected[key]); } catch { return false; }
}

/** Writes the previous values in place (nothing is removed first) and reads every key back. */
function restorePrevious(previous: StoredValues) {
  for (const key of Object.keys(previous)) {
    try {
      const value = previous[key];
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    } catch { /* verified below */ }
  }
  return matches(previous);
}

function removeMarker() {
  try {
    localStorage.removeItem(REPLACE_PENDING_KEY);
    return localStorage.getItem(REPLACE_PENDING_KEY) === null;
  } catch {
    return false;
  }
}

/**
 * Makes sure this transaction's record is in the storage: already there, or written back where the marker is absent.
 * A different record is never overwritten (and never removed): then this transaction no longer owns the lock and
 * false is returned.
 */
function ensureMarker(text: string) {
  try {
    const current = localStorage.getItem(REPLACE_PENDING_KEY);
    if (current === text) return true;
    if (current !== null) return false;
    localStorage.setItem(REPLACE_PENDING_KEY, text);
    return localStorage.getItem(REPLACE_PENDING_KEY) === text;
  } catch {
    return false;
  }
}

/**
 * Cleanup of a record this call tried to install, and only of that. The marker may be removed only when it was read
 * back right now and is (a) exactly this call's record text, or (b) a non-empty strict prefix of it (a write cut off by
 * the browser; a different transaction's complete record can never be a strict prefix of ours, because a cut off JSON
 * object is not a valid record). An absent marker needs nothing. A different, empty, unreadable or unknown marker is
 * never touched. Returns true when no marker of ours remains (absent, or removed and read back as absent); false when
 * a marker stays, which then keeps everything locked.
 */
function clearOwnPartialRecord(text: string) {
  try {
    const current = localStorage.getItem(REPLACE_PENDING_KEY);
    if (current === null) return true;
    if (current !== text && !(current.length > 0 && text.startsWith(current))) return false;
    localStorage.removeItem(REPLACE_PENDING_KEY);
    return localStorage.getItem(REPLACE_PENDING_KEY) === null;
  } catch {
    return false;
  }
}

/**
 * The one way a replacement ends, for the successful exchange, the automatic rollback and the explicit recovery:
 * 1. At the boundary the marker must still be exactly this transaction's record and every affected key must read back
 *    as `expected`. Otherwise nothing is removed (a different record is never touched).
 * 2. Only then this transaction's marker is removed, and the state is read back once more after the removal.
 * 3. If that later verification cannot establish completion (the removal did not show, the state changed, a read
 *    failed), the record is put back where the marker is absent and play and uploads stay locked: in the storage
 *    (also after a reload) and, if even that cannot be written, in this page.
 * Returns true only when the marker is gone and the expected state is verified after that.
 */
function writeEvidence(text: string) {
  try {
    if (localStorage.getItem(REPLACE_EVIDENCE_KEY) !== text) localStorage.setItem(REPLACE_EVIDENCE_KEY, text);
    return localStorage.getItem(REPLACE_EVIDENCE_KEY) === text;
  } catch { return false; }
}
function removeEvidence() {
  try {
    localStorage.removeItem(REPLACE_EVIDENCE_KEY);
    return localStorage.getItem(REPLACE_EVIDENCE_KEY) === null;
  } catch { return false; }
}

function finalize(text: string, expected: StoredValues) {
  if (!markerIs(text) || !matches(expected)) return false;
  // The evidence copy first: if it cannot be kept, the marker stays and so does the lock.
  if (!writeEvidence(text)) return false;
  if (removeMarker() && matches(expected) && removeEvidence()) return true;
  if (!ensureMarker(text)) suspendLocalPersistence();
  return false;
}

/**
 * Puts the previous save back from the recovery record. The record is only removed, and play and uploads only
 * unlocked, after every affected key was read back as exactly the previous value; if anything changed under it the
 * marker stays. Custodian only; there is no way to just drop the record.
 */
export function recoverReplacement(userId: string | null) {
  const snapshot = snapshotRecord();
  if (custodyOf(snapshot, userId) !== "custodian" || !snapshot.record || snapshot.text === null) return false;
  const { record, text } = snapshot;
  // A file import or restore: never over a value that neither the record nor the attempt knows (a newer save).
  if (record.op === "file") return settleFileReplacement() === "settled";
  if (!markerIs(text) || !restorePrevious(record.previous)) return false;
  return finalize(text, record.previous);
}

// ---- A save file import or restore under the same record -------------------------------------------------------------------------------

type RunStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const FILE_PENDING: ImportOutcome = { ok: false, reason: "pending", restored: true };

/** Every affected key holds its previous value or one this very attempt writes. Anything else is somebody's newer save. */
function onlyOwnValues(record: ReplaceRecord) {
  if (!record.intent) return false;
  try {
    return REPLACED_KEYS.every((key) => {
      if (!Object.hasOwn(record.previous, key)) return false;
      const value = localStorage.getItem(key);
      return value === record.previous[key] || (record.intent![key] ?? []).includes(valueToken(value));
    });
  } catch { return false; }
}

/** Writes the previous values back, shrinking values first, so the storage never needs more room than the previous state. */
function restoreInPlace(previous: StoredValues) {
  let keys: string[];
  try {
    const grow = (key: string) => (previous[key]?.length ?? 0) - (localStorage.getItem(key)?.length ?? 0);
    keys = Object.keys(previous).filter((key) => localStorage.getItem(key) !== previous[key]).sort((a, b) => grow(a) - grow(b));
  } catch { return false; }
  for (const key of keys) {
    try {
      const value = previous[key];
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    } catch { /* verified below */ }
  }
  return matches(previous);
}

/**
 * Ends a file record once every affected key reads back as `expected`: the marker goes and the state is read once more. No
 * evidence copy is written here (a full storage would refuse it and keep a finished rollback locked): the state is verified
 * before the marker is removed. If that cannot be confirmed the record is put back and everything stays locked.
 */
function closeFileRecord(text: string, expected: StoredValues) {
  if (!markerIs(text) || !matches(expected)) return false;
  if (removeMarker() && matches(expected)) return true;
  if (!ensureMarker(text)) suspendLocalPersistence();
  return false;
}

/**
 * Settles the record of a file import or restore that was not finished: back to exactly the previous state (also after a
 * complete but unconfirmed replacement; the player imports again). "pending": it is a cloud record (settled only by the
 * player), the storage refuses, or some key holds a value that is neither the previous one nor one of the attempt (a newer
 * save written by an older version of the game, which does not know the record). In all three cases nothing is changed, the
 * record stays and nothing saves, loads or uploads. Runs under the save lock (account-gate.tsx, save-file-controls.tsx).
 */
export function settleFileReplacement(): "none" | "settled" | "pending" {
  const { state, text, record } = snapshotRecord();
  if (state === "none") return "none";
  if (text === null || record?.op !== "file" || !onlyOwnValues(record) || !markerIs(text)) return "pending";
  if (!matches(record.previous) && !restoreInPlace(record.previous)) return "pending";
  return closeFileRecord(text, record.previous) ? "settled" : "pending";
}

/**
 * Runs a save file import or restore under the recovery record of the cloud replacement, so a copy that the replacement
 * overwrites before it is done (the import copy, the recovery slot) stays in the storage until everything is settled:
 * 1. An unfinished earlier replacement is settled first; if that is not possible now, nothing happens ("pending").
 * 2. `run` rehearses on an in-memory view of the storage. That gives the exact new state and every value the attempt writes.
 * 3. The record with the exact previous values of every affected key is written and read back: each previous value in it is
 *    compared with the storage. If that fails, no existing key was touched and nothing is replaced.
 * 4. Only then `run` writes. Done means every affected key reads back as rehearsed; only then the record goes.
 * 5. Otherwise the previous state is put back and read back; if that is not possible now, the record stays and the outcome
 *    is "pending": nothing saves, loads or uploads until it is settled (at the next start, or before the next import).
 * `run` gets the storage to work on and whether this is the rehearsal.
 */
export function runFileReplacement(owner: string | null, run: (storage: RunStorage, rehearsal: boolean) => ImportOutcome): ImportOutcome {
  if (settleFileReplacement() === "pending") return FILE_PENDING;
  // A restore cut off before its copy moved is a finished step of its own; the record below would block settling it.
  settleImportRestore(localStorage, { markerChecked: true });
  const previous: StoredValues = {}, expected: StoredValues = {};
  let text: string;
  try {
    const changed = new Map<string, string | null>();
    const intent: Intent = {};
    const note = (key: string, value: string | null) => {
      changed.set(key, value);
      const tokens = (intent[key] ??= []), token = valueToken(value);
      if (!tokens.includes(token)) tokens.push(token);
    };
    const view: RunStorage = { getItem: (key) => changed.has(key) ? changed.get(key)! : localStorage.getItem(key), setItem: (key, value) => note(key, String(value)), removeItem: (key) => note(key, null) };
    const rehearsal = run(view, true);
    if (!rehearsal.ok) return rehearsal;
    // A key the record would not cover: never write it.
    if (Object.keys(intent).some((key) => !REPLACED_KEYS.includes(key))) return { ok: false, reason: "recovery", restored: true };
    for (const key of REPLACED_KEYS) { previous[key] = localStorage.getItem(key); expected[key] = view.getItem(key); }
    const { ownership, owner: savedOwner } = classifyOwner(previous[CLOUD_META_KEY] ?? null);
    const by = owner ?? "";
    text = JSON.stringify({ v: 3, ownership, owner: savedOwner, by, at: Date.now(), previous, sum: recordSum(previous, ownership, savedOwner, by), op: "file", intent, intentSum: intentSum(intent) });
  } catch {
    return { ok: false, reason: "recovery", restored: true };
  }
  let staged = false;
  try {
    if (localStorage.getItem(REPLACE_PENDING_KEY) !== null || localStorage.getItem(REPLACE_EVIDENCE_KEY) !== null) return FILE_PENDING;
    localStorage.setItem(REPLACE_PENDING_KEY, text);
    // Every copy and the original save must be in the record byte for byte, and still be in the storage exactly like that.
    const back = parseRecord(localStorage.getItem(REPLACE_PENDING_KEY));
    staged = markerIs(text) && back?.op === "file" && back.intent !== undefined && REPLACED_KEYS.every((key) => Object.hasOwn(back.previous, key) && back.previous[key] === localStorage.getItem(key));
  } catch { staged = false; }
  // Nothing but the record itself was written; a rest of it that cannot be removed keeps everything locked.
  if (!staged) return clearOwnPartialRecord(text) ? { ok: false, reason: "recovery", restored: true } : FILE_PENDING;
  let outcome: ImportOutcome;
  try { outcome = run(localStorage, false); } catch { outcome = { ok: false, reason: "storage", restored: false }; }
  if (outcome.ok && closeFileRecord(text, expected)) return outcome;
  if (ensureMarker(text) && settleFileReplacement() === "settled") return outcome.ok ? { ok: false, reason: "storage", restored: true } : { ...outcome, restored: true };
  suspendLocalPersistence();
  return { ok: false, reason: "pending", restored: false };
}

/**
 * Replaces this browser's save with the cloud save, all or nothing. First a recovery record with the exact previous
 * values of every affected key (game, companions, recovery copies, account meta and revision) is committed and read
 * back; if that is not possible nothing is changed. The new revision is written last, because it is what tells other
 * tabs the replacement is complete, and the marker is removed (play and uploads unlocked) only after every affected
 * key read back as exactly the new state. When anything fails the previous values are written back in place and read
 * back; if that cannot be verified the record stays, and nothing may start, save or upload (fail closed).
 * Backups and old save versions go too on success, otherwise the game would pick an older local backup that looks
 * more advanced; on failure they are part of what is restored.
 */
export function applyCloudSave(userId: string, save: CloudSaveState) {
  // A cloud answer without a game (a missing or broken row) must never wipe the game in this browser.
  const incoming = cleanCloudSaveKeys(save.keys);
  if (!incoming) throw new CloudApplyError("Der Cloud Spielstand ist leer und wird nicht geladen.", true);
  if (cloudReplacementUnresolved()) throw new CloudApplyError("Ein früherer Austausch ist nicht abgeschlossen.", false);
  // A restore of a file import cut off before its copy moved is finished first, while the stored game still shows what it wrote.
  settleImportRestore(localStorage, { markerChecked: true });
  const previous: StoredValues = {};
  let recordText: string;
  // The verified screen copy of an import survives only for the very same account: the account metadata that was
  // there before this call and the copy itself both name this authenticated owner. Guest or foreign copies go
  // (they stay in the recovery record below).
  let keepImportCopy = false;
  // 1. Only reads: nothing in the storage is touched, so a failure here has nothing to clean up.
  try {
    for (const key of REPLACED_KEYS) previous[key] = localStorage.getItem(key);
    keepImportCopy = holdsOwnImportRecovery(userId);
    const { ownership, owner } = classifyOwner(previous[CLOUD_META_KEY] ?? null);
    recordText = JSON.stringify({ v: 3, ownership, owner, by: userId, at: Date.now(), previous, sum: recordSum(previous, ownership, owner, userId) } satisfies ReplaceRecord);
  } catch (error) {
    throw new CloudApplyError("Der Speicher ist nicht lesbar oder voll.", true, { cause: error });
  }
  // 2. Install the record only into a marker that is verifiably absent right now (another tab may have written one since
  // the check above). A present or unreadable marker is somebody else's: it is left exactly as it is.
  let absent = false;
  try { absent = localStorage.getItem(REPLACE_PENDING_KEY) === null; } catch { /* unknown: not absent */ }
  if (!absent) throw new CloudApplyError("Ein früherer Austausch ist nicht abgeschlossen.", false);
  try {
    localStorage.setItem(REPLACE_PENDING_KEY, recordText);
    if (!markerIs(recordText)) throw new Error("Die Sicherungskopie ließ sich nicht prüfen.");
  } catch (error) {
    // Cleanup only of what is provably ours; otherwise the storage stays as it is (and, if a marker is there, locked).
    throw new CloudApplyError("Der Speicher ist nicht lesbar oder voll.", clearOwnPartialRecord(recordText), { cause: error });
  }
  try {
    for (const key of [...SYNCED_SAVE_KEYS, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, ...(keepImportCopy ? [] : [IMPORT_RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY]), ...LEGACY_STORAGE_KEYS]) localStorage.removeItem(key);
    for (const [key, value] of Object.entries(incoming)) if (value !== undefined) localStorage.setItem(key, value);
    const meta: CloudMeta = { userId, version: save.version, hash: hashText(serializeCloudSaveKeys(incoming)), played: false };
    writeCloudMeta(meta);
    // Last: other open tabs still hold the replaced game and must not save it back until everything else is in place.
    const revision = bumpSaveRevision(localStorage);
    // The new state, complete and as written (a tab that wrote in between would show here), before anything unlocks.
    const expected: StoredValues = {};
    for (const key of REPLACED_KEYS) expected[key] = (incoming as Record<string, string | undefined>)[key] ?? null;
    for (const key of OPTIONAL_REPLACED_KEYS) expected[key] = keepImportCopy ? previous[key] ?? null : null;
    expected[CLOUD_META_KEY] = JSON.stringify(meta);
    expected[SAVE_REVISION_KEY] = String(revision);
    if (!finalize(recordText, expected)) throw new Error("Der neue Stand ließ sich nicht verifiziert abschließen.");
  } catch (error) {
    // The rollback only runs under this transaction's own record: put back if it was lost, never over a different one.
    if (ensureMarker(recordText) && restorePrevious(previous) && finalize(recordText, previous)) {
      throw new CloudApplyError("Der Austausch ging nicht durch; der bisherige Spielstand ist verifiziert zurück.", true, { cause: error });
    }
    // Not verifiable: the record stays (also after a reload); nothing saves, loads or uploads until it is dealt with.
    suspendLocalPersistence();
    throw new CloudApplyError("Der bisherige Spielstand konnte nicht verifiziert zurückgeschrieben werden.", false, { cause: error });
  }
}

/** Forgets the account's save on this device, after signing out or deleting the profile. */
export function clearLocalAccountData() {
  // While a replacement is unsettled, the keys in this browser belong to its recovery: nobody clears them, whoever signs out.
  // That includes the import copy; a normal sign out after the lock has cleared removes it as before.
  if (cloudReplacementUnresolved()) return;
  for (const key of [...SYNCED_SAVE_KEYS, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY, ...LEGACY_STORAGE_KEYS, CLOUD_META_KEY, COOP_ROOM_KEY, PLAYER_NAME_KEY]) localStorage.removeItem(key);
  // The recovery record of an unsettled replacement is deliberately not part of this: only a verified recoverReplacement
  // (or the replacement itself, once it is verified) ever removes it.
}

/**
 * What to do when a signed in device starts:
 * - "use-local": the device continues the cloud version it last synced (or the cloud has nothing yet).
 * - "use-cloud": the device has nothing of its own, or was not played since its last sync.
 * - "keep-local": both changed, but the cloud save only collected passive goals; this device overwrites it. Also
 *   when the cloud went back to an older version than this device last synced (a database restore) and this
 *   device holds at least as much progress: the restore must not roll the device back.
 * - "choose": a save without an account (a guest's) meets an account that already has a different save with
 *   progress. Neither is replaced without the player choosing.
 * Otherwise the cloud save wins.
 */
export type InitialSyncPlan = "use-local" | "use-cloud" | "keep-local" | "fresh" | "choose";

/** Whether the local game holds at least as much progress as the cloud game (save-safety ranking). */
export function localAtLeastAsAdvanced(local: CloudSaveKeys, cloud: CloudSaveKeys) {
  return compareStoredGameProgress(parseStoredGame(local[STORAGE_KEY] ?? null), parseStoredGame(cloud[STORAGE_KEY] ?? null)) >= 0;
}

/**
 * When the cloud holds exactly a save this device sent, that upload went through even though its answer was
 * lost (the page closed, the connection dropped, a retry followed). The device then simply is at that cloud
 * version, instead of mistaking its own save for one from another device. Returns the corrected meta, or null.
 */
export function adoptOwnUpload(meta: CloudMeta | null, cloud: CloudSaveState): CloudMeta | null {
  if (!meta?.pending?.length || !cloud.keys || cloud.version <= meta.version) return null;
  const cloudHash = hashText(serializeCloudSaveKeys(cloud.keys));
  if (!meta.pending.includes(cloudHash)) return null;
  return { userId: meta.userId, version: cloud.version, hash: cloudHash, played: meta.played };
}

export function planInitialSync(meta: CloudMeta | null, cloud: CloudSaveState, local: CloudSaveKeys): InitialSyncPlan {
  const localGame = cleanCloudSaveKeys(local);
  if (!cloud.keys) return localGame ? "use-local" : "fresh";
  // Continuing the synced version needs a game here: without one, a fresh game would replace the cloud save.
  if (meta && meta.version === cloud.version && localGame) return "use-local";
  if (!localGame || !hasProgress(summarizeSave(localGame))) return "use-cloud";
  const localText = serializeCloudSaveKeys(localGame);
  if (localText === serializeCloudSaveKeys(cloud.keys)) return "use-cloud";
  // The cloud is older than what this device last synced (restored database): keep the more advanced game.
  if (meta && cloud.version < meta.version) return localAtLeastAsAdvanced(localGame, cloud.keys) ? "keep-local" : "use-cloud";
  // A guest's save and the account's save both hold progress: the player decides, nothing is replaced silently.
  // A guest's save and an account save without progress: the guest's game moves into the account.
  if (!meta) return hasProgress(summarizeSave(cloud.keys)) ? "choose" : "keep-local";
  if (meta && (meta.hash === hashText(localText) || !meta.played)) return "use-cloud";
  if (meta && meta.played && !cloudPlayedSince(cloud, meta.version)) return "keep-local";
  return "use-cloud";
}

export async function fetchCloudSave(since?: number): Promise<CloudSaveState & { unchanged?: boolean }> {
  const response = await fetch(since === undefined ? "/api/save" : `/api/save?since=${since}`, { cache: "no-store" });
  const data = await response.json() as CloudSaveState & { error?: string; unchanged?: boolean };
  if (!response.ok) throw Object.assign(new Error(data.error ?? "Der Spielstand konnte nicht geladen werden."), { status: response.status });
  return { version: data.version, updatedAt: data.updatedAt, active: data.active !== false, activeVersion: data.activeVersion, keys: cleanCloudSaveKeys(data.keys), unchanged: data.unchanged };
}

/** The save as gzip (about a tenth of the JSON), or null where the browser cannot compress. */
async function gzipText(text: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

type SyncStatusListener = (status: SyncStatus, message: string | null) => void;
let statusListeners: SyncStatusListener[] = [];
let currentStatus: SyncStatus = "saved";
let currentMessage: string | null = null;

function setStatus(status: SyncStatus, message: string | null = null) {
  currentStatus = status;
  currentMessage = status === "failed" ? message : null;
  for (const listener of statusListeners) listener(status, currentMessage);
}

/** Marks the save as not saved with a clear reason, for problems found outside an upload (storage full). */
export function reportSyncProblem(message: string) {
  setStatus("failed", message);
}

/**
 * For the small save indicator next to the account name. `message` explains a "failed" status when the reason is
 * not the usual full local storage.
 */
export function subscribeSyncStatus(listener: SyncStatusListener) {
  statusListeners.push(listener);
  listener(currentStatus, currentMessage);
  return () => { statusListeners = statusListeners.filter((item) => item !== listener); };
}

function byteLength(text: string) {
  return typeof TextEncoder === "undefined" ? text.length * 3 : new TextEncoder().encode(text).byteLength;
}

/** How often one upload may follow a conflict with an overwrite before it waits for the next regular upload. */
const MAX_OVERWRITE_ATTEMPTS = 3;
/** How often one upload starts over because the save changed while it was prepared, before it waits for the next regular upload. */
const MAX_UPLOAD_RESTARTS = 3;
type UploadOptions = {
  /** The page is going away: send with keepalive where the body fits. */
  keepalive?: boolean;
  /** The page is closing right now: do not wait behind a running upload. */
  immediate?: boolean;
  overwriteVersion?: number;
  attempt?: number;
  restart?: number;
};

type SyncHandlers = {
  /** Another device saved something newer: load it (the page reloads). */
  onNewerSave: (cloud: CloudSaveState) => void;
};

/**
 * Uploads the save whenever it changed: every few seconds, when the tab goes to the background and when it
 * closes. When the tab comes back it first looks for a newer save from another device.
 */
/** The hash of the save as this browser holds it now, as an upload would send it (null without a game). */
function savedKeysHash() {
  const keys = cleanCloudSaveKeys(readLocalSaveKeys());
  return keys ? hashText(serializeCloudSaveKeys(keys)) : null;
}

/**
 * The stored save with the game a closing page just kept in its slot, or null when the stored game is the one to send: no
 * snapshot, a newer version's save, or a stored game that is ahead of it. `current`: nothing replaced the save it builds on.
 */
function closingSnapshot(game: string | null) {
  if (game === null) return null;
  const stored = readLocalSaveKeys();
  const saved = parseStoredGame(game);
  if (!saved || isSaveFromNewerVersion(cleanCloudSaveKeys(stored)) || shouldRejectRegressedSave(parseStoredGame(stored[STORAGE_KEY] ?? null), saved)) return null;
  const revision = readSaveRevision(localStorage);
  const keys = () => cleanCloudSaveKeys({ ...readLocalSaveKeys(), [STORAGE_KEY]: game });
  return {
    keys,
    current: (hash: string) => {
      const now = keys();
      return readSaveRevision(localStorage) === revision && now !== null && hashText(serializeCloudSaveKeys(now)) === hash;
    },
  };
}

export class CloudSync {
  private timer: number | null = null;
  private running: Promise<boolean> | null = null;
  private stopped = true;
  // Counts clicks and key presses; an upload knows whether the player did anything since the last one.
  private inputs = 0;
  private inputsAtLastSave = 0;
  private playedMarked = false;
  // Raised by stop(): an answer that arrives later belongs to a finished sync and must not touch this browser.
  private generation = 0;

  constructor(private readonly userId: string, private readonly handlers: SyncHandlers) {}

  start() {
    if (!this.stopped || cloudReplacementUnresolved()) return;
    this.stopped = false;
    this.inputsAtLastSave = this.inputs - (readCloudMeta(this.userId)?.played ? 1 : 0);
    this.timer = window.setInterval(() => this.periodicUpload(), UPLOAD_INTERVAL_MS);
    document.addEventListener("visibilitychange", this.handleVisibility);
    window.addEventListener("pagehide", this.handlePageHide);
    window.addEventListener("pointerdown", this.handleInput, { capture: true, passive: true });
    window.addEventListener("keydown", this.handleInput, { capture: true, passive: true });
    void this.upload();
  }

  stop() {
    this.stopped = true;
    this.generation += 1;
    if (this.timer) window.clearInterval(this.timer);
    this.timer = null;
    document.removeEventListener("visibilitychange", this.handleVisibility);
    window.removeEventListener("pagehide", this.handlePageHide);
    window.removeEventListener("pointerdown", this.handleInput, { capture: true });
    window.removeEventListener("keydown", this.handleInput, { capture: true });
  }

  private get played() {
    return this.inputs !== this.inputsAtLastSave;
  }

  private lastUploadAt = Date.now();

  /** The once a minute upload: skipped while away, and for passive goals only every PASSIVE_UPLOAD_INTERVAL_MS. */
  private periodicUpload() {
    if (isAway()) return;
    if (!this.played && Date.now() - this.lastUploadAt < PASSIVE_UPLOAD_INTERVAL_MS) return;
    void this.upload();
  }

  private handleInput = () => {
    this.inputs += 1;
    if (this.playedMarked) return;
    // Remembered across reloads, so a device that was played is not silently replaced on its next start.
    this.playedMarked = true;
    const meta = readCloudMeta(this.userId);
    // Without room for the mark the next input tries again; until then this page itself still counts as played.
    if (meta && !meta.played) { try { writeCloudMeta({ ...meta, played: true }); } catch { this.playedMarked = false; } }
  };

  private handleVisibility = () => {
    // Hiding is usually the last moment before a tab closes, so this upload also uses keepalive when it fits.
    if (document.visibilityState === "hidden") void this.upload({ keepalive: true });
    else void this.checkForNewerSave();
  };

  private handlePageHide = () => {
    void this.upload({ keepalive: true, immediate: true });
  };

  // A save the cloud refused as too large; the same save is not sent again every minute.
  private tooLargeHash: string | null = null;

  /** This device or the cloud holds a save from a newer version of the game: nothing more is uploaded. */
  private blockForNewerVersion() {
    this.stop();
    setStatus("failed", NEWER_VERSION_MESSAGE);
  }

  /** A tab that comes back to the front first takes over what another device saved in the meantime. */
  async checkForNewerSave() {
    const meta = readCloudMeta(this.userId);
    if (this.stopped || !meta || cloudReplacementUnresolved()) return;
    try {
      const cloud = await fetchCloudSave(meta.version);
      if (cloud.unchanged || cloud.version <= meta.version) return;
      const own = adoptOwnUpload(meta, cloud);
      if (own) { writeCloudMeta(own); void this.upload(); return; }
      if (this.resolve(cloud, meta) === "overwrite") void this.upload({ overwriteVersion: cloud.version });
    } catch {
      setStatus("offline");
    }
  }

  /**
   * A newer save from another device: take it, or overwrite it when it only collected passive goals. Never
   * applied: an answer without a game (missing or broken row: re-created from this device), a cloud that went back
   * behind this device's version with less progress (database restore), and a save from a newer game version.
   */
  private resolve(cloud: CloudSaveState, knownMeta?: CloudMeta | null): "overwrite" | "handled" | "blocked" {
    const meta = readCloudMeta(this.userId) ?? knownMeta ?? null;
    if (isSaveFromNewerVersion(cloud.keys)) { this.blockForNewerVersion(); return "blocked"; }
    if (!cloud.keys) return "overwrite";
    const local = cleanCloudSaveKeys(readLocalSaveKeys());
    if (meta && cloud.version < meta.version && local && localAtLeastAsAdvanced(local, cloud.keys)) return "overwrite";
    const baseVersion = meta?.version ?? 0;
    if ((this.played || meta?.played === true) && !cloudPlayedSince(cloud, baseVersion)) return "overwrite";
    this.stop();
    this.handlers.onNewerSave(cloud);
    return "handled";
  }

  /** Uploads now if the save changed; resolves true once the cloud has this device's save. */
  upload(options: UploadOptions = {}): Promise<boolean> {
    if (cloudReplacementUnresolved()) return Promise.resolve(false);
    if (this.running && !options.immediate) return this.running.then(() => this.upload(options));
    const run = this.uploadOnce(options).finally(() => { if (this.running === run) this.running = null; });
    this.running = run;
    return run;
  }

  private async uploadOnce({ keepalive = false, immediate = false, overwriteVersion, attempt = 0, restart = 0 }: UploadOptions): Promise<boolean> {
    if (this.stopped && overwriteVersion === undefined) return false;
    // The game saves every few seconds on its own; the upload must not miss the clicks since then.
    // It is saved under the save lock, so a moment later: the upload waits for that commit instead of sending the game before it.
    const flushed = requestFlush();
    const generation = this.generation;
    if (flushed && !immediate) {
      const result = await flushCommitted(flushed);
      // Signed out or replaced meanwhile: this upload belongs to a finished sync, or the save to a recovery.
      if (generation !== this.generation || cloudReplacementUnresolved()) return false;
      if (result === "pending" || result === "stale" || result === "suspended") {
        // Not saved here, so not "saved" in the cloud either: the next upload tries again, and a sign out asks first.
        setStatus("offline");
        return false;
      }
    }
    // The browser storage refused the current game: what it still holds is older, so nothing counts as saved.
    if (localSaveFailed()) {
      setStatus("failed");
      return false;
    }
    // A closing page cannot wait for the commit: it sends the game it just kept in its slot, which the next start loads.
    const snapshot = immediate ? closingSnapshot(flushed?.snapshot ?? null) : null;
    const keys = snapshot ? snapshot.keys() : cleanCloudSaveKeys(readLocalSaveKeys());
    // Without a game in this browser there is nothing to save, and an empty save must never replace a real one.
    if (!keys) return true;
    // A newer version of the game wrote this save: this older client must not upload it (or anything over it).
    if (isSaveFromNewerVersion(keys)) {
      this.blockForNewerVersion();
      return false;
    }
    const text = serializeCloudSaveKeys(keys);
    const hash = hashText(text);
    const meta = readCloudMeta(this.userId) ?? { userId: this.userId, version: 0, hash: "" };
    if (overwriteVersion === undefined && meta.hash === hash) {
      setStatus("saved");
      return true;
    }
    if (hash === this.tooLargeHash) {
      setStatus("failed", SAVE_TOO_LARGE_MESSAGE);
      return false;
    }
    const inputs = this.inputs;
    const active = this.played || meta.played === true;
    // The schema version lets the server refuse an upload from an older game version than the stored save.
    const json = JSON.stringify({ baseVersion: overwriteVersion ?? meta.version, keys, active, schemaVersion: uploadSchemaVersion(keys) });
    const jsonBytes = byteLength(json);
    if (jsonBytes > MAX_CLOUD_SAVE_REQUEST_BYTES) {
      this.tooLargeHash = hash;
      setStatus("failed", SAVE_TOO_LARGE_MESSAGE);
      return false;
    }
    // A closing page sends a small save at once (compression is asynchronous and the page may be gone before it
    // ends). A larger one is compressed first: uncompressed it would never fit into a keepalive request.
    const sendNow = immediate && jsonBytes < KEEPALIVE_LIMIT;
    const gzipped = sendNow ? null : await gzipText(json);
    // Signed out or replaced while compressing: this upload belongs to a finished sync.
    if (generation !== this.generation) return false;
    // A replacement (here or in another tab) began while this save was read or compressed: it is no longer the save.
    if (cloudReplacementUnresolved()) return false;
    // The save may have changed while it was read and compressed (a file import or restore, an autosave): an older state is not sent.
    // The upload starts over with the save as it is now, so nothing newer is dropped; a bare new revision with the same save is no change.
    const latest = readCloudMeta(this.userId) ?? { userId: this.userId, version: 0, hash: "" };
    if ((savedKeysHash() !== hash && !snapshot?.current(hash)) || (overwriteVersion === undefined && latest.version !== meta.version)) {
      if (restart >= MAX_UPLOAD_RESTARTS) { setStatus("offline"); return false; }
      return this.uploadOnce({ keepalive, immediate, overwriteVersion, attempt, restart: restart + 1 });
    }
    const body = gzipped ?? json;
    setStatus("saving");
    // Remembered until an answer arrives: if the page closes or the request fails first, the next start or
    // retry recognises this save in the cloud. Earlier unanswered uploads stay on the list. Written onto the metadata as it is now.
    try {
      writeCloudMeta({ ...latest, pending: [...(latest.pending ?? []).filter((item) => item !== hash), hash].slice(-MAX_PENDING_UPLOADS) });
    } catch {
      // The game fits, this note about it does not: without it the upload could later pass for another device's, so it is not sent.
      setStatus("failed");
      return false;
    }
    try {
      const headers: Record<string, string> = { "content-type": "application/json", ...(gzipped ? { "content-encoding": "gzip" } : {}) };
      const size = typeof body === "string" ? jsonBytes : body.byteLength;
      const response = await fetch("/api/save", { method: "PUT", headers, body, keepalive: keepalive && size < KEEPALIVE_LIMIT });
      const data = await response.json() as { version?: number; errorCode?: string } & Partial<CloudSaveState>;
      if (generation !== this.generation) return response.ok;
      if (response.ok && typeof data.version === "number") {
        this.inputsAtLastSave = inputs;
        this.playedMarked = this.played;
        // The save changed while this one was on its way (an import marks the device as played): that mark stays until the newer save is uploaded.
        const keepPlayed = savedKeysHash() !== hash && readCloudMeta(this.userId)?.played === true;
        writeCloudMeta({ userId: this.userId, version: data.version, hash, played: this.played || keepPlayed });
        this.lastUploadAt = Date.now();
        setStatus("saved");
        return true;
      }
      if (response.status === 409 && data.errorCode === "SAVE_SCHEMA_NEWER") {
        this.blockForNewerVersion();
        return false;
      }
      if (response.status === 409 && data.errorCode === "SAVE_CONFLICT") {
        const cloud = { version: data.version ?? 0, updatedAt: data.updatedAt ?? null, active: data.active !== false, activeVersion: data.activeVersion, keys: cleanCloudSaveKeys(data.keys) };
        // A conflict that keeps coming back (another device racing) is left for the next regular upload.
        if (attempt >= MAX_OVERWRITE_ATTEMPTS) { setStatus("offline"); return false; }
        // The cloud is ahead only by this device's own earlier upload: continue on top of it.
        const own = adoptOwnUpload(readCloudMeta(this.userId) ?? meta, cloud);
        if (own) { writeCloudMeta(own); return this.uploadOnce({ keepalive, immediate, overwriteVersion: cloud.version, attempt: attempt + 1 }); }
        // Overwriting belongs to this same upload, so whoever waits for it (signing out) waits for the overwrite too.
        // Without a cloud game (version 0: the row is missing) the overwrite creates it again on base version 0.
        if (this.resolve(cloud, meta) === "overwrite") return this.uploadOnce({ keepalive, immediate, overwriteVersion: cloud.version, attempt: attempt + 1 });
        return false;
      }
      if (response.status === 413) {
        this.tooLargeHash = hash;
        setStatus("failed", SAVE_TOO_LARGE_MESSAGE);
        return false;
      }
      setStatus("offline");
      return false;
    } catch {
      if (generation === this.generation) setStatus("offline");
      return false;
    }
  }

  /** Waits for an upload that is still on its way, for example before the account is deleted. */
  async settle() {
    await this.running?.catch(() => false);
  }
}
