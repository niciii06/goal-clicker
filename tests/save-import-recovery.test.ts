// Save file import: the game on screen stays recoverable, the replacement is one outcome, and an accepted file really loads at the next start.
// Function level on an in memory localStorage with the real save code (app/game/save-export.ts, app/cloud-sync.ts, app/game/storage.ts); the browser
// side is tests/browser/save-import-recovery.test.ts. Synthetic saves only.
import assert from 'node:assert/strict';
import test from 'node:test';
// Node 24 has its own Web Locks: a test passes the locks it means, and «no Web Locks» has to mean none.
if (globalThis.navigator) Object.defineProperty(globalThis.navigator, 'locks', { value: undefined, configurable: true });

const store = new Map<string, string>();
let failWrite: ((key: string, value: string) => boolean) | null = null;
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (failWrite?.(k, String(v))) throw new DOMException('Quota exceeded', 'QuotaExceededError'); store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
});
const { STORAGE_KEY, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, LAYOUT_STORAGE_KEY, ALBUM_MILESTONES_STORAGE_KEY, TUTORIAL_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY } = await import('../app/game/constants.ts');
const { initialGame, readStoredGame, persistLocalGame, markLocalSaveLoaded, resumeLocalPersistence, localSaveIsStale } = await import('../app/game/storage.ts');
const { buildSaveFile, collectSaveKeys, importSaveKeys, parseSaveFile, readImportRecovery, readImportRecoveryRaw, replaceLocalSave, restoreImportRecovery, runReplacement } = await import('../app/game/save-export.ts');
const { CLOUD_META_KEY, markCloudMetaPlayed, readCloudMeta, readCloudMetaOwner } = await import('../app/cloud-sync.ts');
const { SAVE_REVISION_KEY, readSaveRevision } = await import('../app/game/save-revision.ts');

const game = (totalGoals: number, extra: Record<string, unknown> = {}) => ({ ...initialGame(), goals: totalGoals, totalGoals, clicks: Math.max(1, Math.floor(totalGoals / 10)), ...extra });
const raw = (value: unknown) => JSON.stringify(value);
const dump = () => JSON.stringify([...store.entries()].sort());
const mainGoals = () => (JSON.parse(store.get(STORAGE_KEY) ?? 'null') as { totalGoals?: number } | null)?.totalGoals;
const reset = (entries: Record<string, string> = {}) => { store.clear(); failWrite = null; resumeLocalPersistence(); for (const [k, v] of Object.entries(entries)) store.set(k, v); };
const account = { owner: 'user-1' as string | null, extraKeys: [CLOUD_META_KEY], afterWrite: markCloudMetaPlayed };

// A: persisted. B: newer, only on screen (autosave could not write it). C: unrelated file.
const A = game(1000, { seasons: 3 }), B = game(5000, { seasons: 4, clicks: 777 }), C = game(40, { seasons: 1 });
const companionA = { [LAYOUT_STORAGE_KEY]: '["a"]', [ALBUM_MILESTONES_STORAGE_KEY]: '{"claimed":["a"]}', [TUTORIAL_STORAGE_KEY]: '{"status":"done"}' };
const importFile = (keys: Record<string, string>) => { const parsed = parseSaveFile(JSON.stringify(buildSaveFile(keys))); assert.ok(parsed.ok, parsed.ok ? '' : parsed.error); return parsed.keys; };

test('1: what was on screen (B, with its companion keys) is recoverable after an import, A is not mistaken for B, even with no file download', () => {
  reset({ [STORAGE_KEY]: raw(A), [BACKUP_STORAGE_KEY]: raw(game(900)), ...companionA });
  const incoming = importFile({ [STORAGE_KEY]: raw(C), [LAYOUT_STORAGE_KEY]: '["c"]' });
  const outcome = importSaveKeys(localStorage, incoming, { currentGame: B, owner: null });
  assert.deepEqual(outcome, { ok: true });
  assert.equal(mainGoals(), 40, 'C is the game now');
  assert.equal(store.get(LAYOUT_STORAGE_KEY), '["c"]'); assert.equal(store.has(ALBUM_MILESTONES_STORAGE_KEY), false, 'companion keys follow the file');
  // The rotating local copy holds A; it is no proof for B.
  assert.equal((JSON.parse(store.get(BACKUP_STORAGE_KEY)!) as { totalGoals: number }).totalGoals, 1000);
  const copy = readImportRecovery(localStorage, null)!;
  assert.ok(copy, 'a stored copy of the screen');
  assert.equal(copy.summary.totalGoals, 5000, 'the copy is B, not A');
  assert.equal(copy.keys[LAYOUT_STORAGE_KEY], '["a"]'); assert.equal(copy.keys[ALBUM_MILESTONES_STORAGE_KEY], '{"claimed":["a"]}'); assert.equal(copy.keys[TUTORIAL_STORAGE_KEY], '{"status":"done"}');
  // Autosave rotations (backup, recovery) never touch the copy.
  store.set(BACKUP_STORAGE_KEY, raw(game(1))); store.set(RECOVERY_STORAGE_KEY, raw(game(2)));
  assert.equal(readImportRecovery(localStorage, null)!.summary.totalGoals, 5000);
  // Restoring brings B and its companions back, and keeps C as the new copy (so it can be undone).
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, owner: null }), { ok: true });
  assert.equal(mainGoals(), 5000);
  assert.equal(store.get(LAYOUT_STORAGE_KEY), '["a"]'); assert.equal(store.get(ALBUM_MILESTONES_STORAGE_KEY), '{"claimed":["a"]}'); assert.equal(store.get(TUTORIAL_STORAGE_KEY), '{"status":"done"}');
  assert.equal(readImportRecovery(localStorage, null)!.summary.totalGoals, 40, 'the restore is reversible');
  assert.equal(readStoredGame().saved?.totalGoals, 5000, 'B is what the start reads');
});

test('1: when the copy cannot be stored (storage full) nothing is replaced and nothing changes', () => {
  reset({ [STORAGE_KEY]: raw(A), ...companionA });
  const before = dump();
  failWrite = (key) => key === IMPORT_RECOVERY_STORAGE_KEY;
  const outcome = importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(C) }), { currentGame: B, owner: null });
  assert.deepEqual(outcome, { ok: false, reason: 'recovery', restored: true });
  assert.equal(dump(), before, 'every key exactly as before');
  // A write that is accepted but does not read back is no copy either.
  failWrite = null;
  const real = localStorage.setItem.bind(localStorage);
  (localStorage as Storage).setItem = (k: string, v: string) => { if (k === IMPORT_RECOVERY_STORAGE_KEY) return; real(k, v); };
  assert.equal(importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(C) }), { currentGame: B, owner: null }).ok, false);
  assert.equal(dump(), before);
  (localStorage as Storage).setItem = real;
});

test('1: a failing write of the game itself puts everything back, including the stored copy', () => {
  reset({ [STORAGE_KEY]: raw(A), [IMPORT_RECOVERY_STORAGE_KEY]: 'previous-copy-text', ...companionA });
  const before = dump();
  failWrite = (key, value) => key === STORAGE_KEY && value.includes('"totalGoals":40');
  const outcome = importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(C), [LAYOUT_STORAGE_KEY]: '["c"]' }), { currentGame: B, owner: null });
  assert.deepEqual(outcome, { ok: false, reason: 'storage', restored: true });
  failWrite = null;
  assert.equal(dump(), before);
});

test('1: another account or a guest does not see the copy; sign out and cloud load remove it', async () => {
  reset({ [STORAGE_KEY]: raw(A) });
  assert.equal(importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(C) }), { currentGame: B, owner: null }).ok, true);
  assert.ok(readImportRecovery(localStorage, null));
  assert.equal(readImportRecovery(localStorage, 'user-1'), null, 'a guest copy is not offered to an account');
  assert.equal(restoreImportRecovery(localStorage, { currentGame: C, owner: 'user-1' }).ok, false);
  const { applyCloudSave } = await import('../app/cloud-sync.ts');
  applyCloudSave('user-2', { version: 1, updatedAt: null, active: true, keys: { [STORAGE_KEY]: raw(game(7)) } });
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false, 'a cloud save of an account replaces everything of the previous owner');
});

// ---- same-owner cloud reload keeps the verified screen copy ---------------------------------------------------------------

const cloudV4 = (n: number) => ({ version: 4, updatedAt: null, active: true, keys: { [STORAGE_KEY]: raw(game(n)) } });

async function importThenCloud(metaOwner: string | null, copyOwner: string | null, cloudUser: string) {
  reset({ [STORAGE_KEY]: raw(A), [SAVE_REVISION_KEY]: '8', ...companionA });
  if (metaOwner) store.set(CLOUD_META_KEY, raw({ userId: metaOwner, version: 3, hash: 'h', played: false }));
  assert.equal(importSaveKeys(localStorage, incomingC(), { currentGame: B, owner: copyOwner, extraKeys: [CLOUD_META_KEY], afterWrite: metaOwner ? markCloudMetaPlayed : undefined }).ok, true);
  assert.ok(store.has(IMPORT_RECOVERY_STORAGE_KEY), 'the copy exists before the cloud load');
  const { applyCloudSave } = await import('../app/cloud-sync.ts');
  applyCloudSave(cloudUser, cloudV4(7));
  return applyCloudSave;
}

test('same owner: a newer cloud save wins, but the verified copy B survives and can be restored', async () => {
  await importThenCloud('user-1', 'user-1', 'user-1');
  assert.equal(mainGoals(), 7, 'the cloud save won, selection rules unchanged');
  assert.equal(readCloudMeta('user-1')!.version, 4);
  const copy = readImportRecovery(localStorage, 'user-1');
  assert.ok(copy, 'copy of B still offered to the same account');
  assert.equal(restoreImportRecovery(localStorage, { currentGame: game(7), owner: 'user-1', extraKeys: [CLOUD_META_KEY], afterWrite: markCloudMetaPlayed }).ok, true);
  assert.equal(mainGoals(), 5000);
});

test('same owner control: another owner, missing metadata, a guest copy and a mismatched copy are all removed', async () => {
  await importThenCloud('user-1', 'user-1', 'user-2');
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false, 'other account signs in');
  await importThenCloud(null, null, 'user-1');
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false, 'no metadata: a guest copy never crosses into an account');
  reset({ [STORAGE_KEY]: raw(A), [CLOUD_META_KEY]: raw({ userId: 'user-1', version: 3, hash: 'h', played: false }), [IMPORT_RECOVERY_STORAGE_KEY]: raw({ version: 1, savedAt: 1, owner: 'user-1', keys: { [STORAGE_KEY]: raw(B) } }) });
  const { applyCloudSave } = await import('../app/cloud-sync.ts');
  store.delete(CLOUD_META_KEY);
  applyCloudSave('user-1', cloudV4(7));
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false, 'copy with the right owner but no metadata is removed');
  reset({ [STORAGE_KEY]: raw(A), [CLOUD_META_KEY]: raw({ userId: 'user-1', version: 3, hash: 'h', played: false }), [IMPORT_RECOVERY_STORAGE_KEY]: raw({ version: 1, savedAt: 1, owner: null, keys: { [STORAGE_KEY]: raw(B) } }) });
  applyCloudSave('user-1', cloudV4(7));
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false, 'guest copy beside account metadata is removed');
  reset({ [STORAGE_KEY]: raw(A), [CLOUD_META_KEY]: raw({ userId: 'user-1', version: 3, hash: 'h', played: false }), [IMPORT_RECOVERY_STORAGE_KEY]: 'not json' });
  applyCloudSave('user-1', cloudV4(7));
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false, 'unreadable copy is removed');
});

test('same owner: sign out and account deletion still forget the copy', async () => {
  await importThenCloud('user-1', 'user-1', 'user-1');
  assert.ok(store.has(IMPORT_RECOVERY_STORAGE_KEY));
  const { clearLocalAccountData } = await import('../app/cloud-sync.ts');
  clearLocalAccountData();
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false);
});

test('same owner: a cloud load that fails on storage puts the previous game and the copy back', async () => {
  reset({ [STORAGE_KEY]: raw(A), [SAVE_REVISION_KEY]: '8', [CLOUD_META_KEY]: raw({ userId: 'user-1', version: 3, hash: 'h', played: false }), ...companionA });
  assert.equal(importSaveKeys(localStorage, incomingC(), { currentGame: B, ...account }).ok, true);
  const before = dump();
  const { applyCloudSave } = await import('../app/cloud-sync.ts');
  failWrite = (key, value) => key === STORAGE_KEY && value.includes('"totalGoals":7');
  assert.throws(() => applyCloudSave('user-1', cloudV4(7)));
  failWrite = null;
  assert.equal(dump(), before, 'copy B and the imported game exactly as before');
});

// ---- 2: account: the replacement and its bookkeeping are one outcome ----------------------------------------------------------

function accountSetup() {
  reset({ [STORAGE_KEY]: raw(A), [SAVE_REVISION_KEY]: '8', [CLOUD_META_KEY]: raw({ userId: 'user-1', version: 3, hash: 'h', played: false }), ...companionA });
  markLocalSaveLoaded();
}
const incomingC = () => importFile({ [STORAGE_KEY]: raw(C) });

test('2: success: game, revision and played flag change together, the replacement is reported', () => {
  accountSetup();
  assert.deepEqual(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...account }), { ok: true });
  assert.equal(mainGoals(), 40); assert.equal(readSaveRevision(localStorage), 9); assert.equal(readCloudMeta('user-1')!.played, true);
  assert.equal(readCloudMetaOwner(), 'user-1');
});

test('2: only the last write of the cloud metadata fails: the replacement is undone completely, revision and metadata are as before', () => {
  accountSetup();
  const before = dump();
  failWrite = (key, value) => key === CLOUD_META_KEY && value.includes('"played":true');
  const outcome = importSaveKeys(localStorage, incomingC(), { currentGame: A, ...account });
  assert.deepEqual(outcome, { ok: false, reason: 'storage', restored: true }, 'reported as an abort, and it is one');
  failWrite = null;
  assert.equal(dump(), before, 'game A, revision 8 and played=false exactly as before');
  assert.equal(mainGoals(), 1000); assert.equal(readSaveRevision(localStorage), 8); assert.equal(readCloudMeta('user-1')!.played, false);
});

test('2: the primary write fails: also one coherent abort', () => {
  accountSetup();
  const before = dump();
  failWrite = (key, value) => key === STORAGE_KEY && value.includes('"totalGoals":40');
  assert.deepEqual(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...account }), { ok: false, reason: 'storage', restored: true });
  failWrite = null;
  assert.equal(dump(), before);
});

test('2: a second tab that loaded revision 8 cannot save its old game over the imported one; after an undone import it saves as before', () => {
  accountSetup();
  const staleTab = game(1000, { lastSaved: Date.now() });
  assert.equal(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...account }).ok, true);
  assert.equal(persistLocalGame(staleTab as never), 'stale');
  assert.equal(mainGoals(), 40, 'the imported game stays');
  accountSetup();
  failWrite = (key, value) => key === CLOUD_META_KEY && value.includes('"played":true');
  assert.equal(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...account }).ok, false);
  failWrite = null;
  assert.notEqual(persistLocalGame(game(1001, { lastSaved: Date.now() }) as never), 'stale', 'nothing happened to revision 8');
});

// ---- 3: an accepted file must load at the next start --------------------------------------------------------------------------

test('3: two seasons with no lifetime goals and no clicks is refused before anything is replaced, an ordinary older file loads', () => {
  const sevenSeasons = game(9e6, { seasons: 7 });
  const zeroForm = { ...game(0), seasons: 2, totalGoals: 0, clicks: 0, goals: 0 };
  const file = JSON.stringify(buildSaveFile({ [STORAGE_KEY]: raw(zeroForm) }));
  const parsed = parseSaveFile(file);
  assert.equal(parsed.ok, false, 'refused when chosen');
  // Even when such a file reached the replacement (an older build, a hand made file), it is undone, so the old game stays.
  reset({ [STORAGE_KEY]: raw(sevenSeasons), [BACKUP_STORAGE_KEY]: raw(sevenSeasons) });
  const before = dump();
  assert.throws(() => replaceLocalSave(localStorage, { [STORAGE_KEY]: raw(zeroForm) }));
  assert.equal(dump(), before);
  assert.equal(importSaveKeys(localStorage, { [STORAGE_KEY]: raw(zeroForm) }, { currentGame: sevenSeasons, owner: null }).ok, false);
  assert.equal(dump(), before);
  // Ordinary older import: 20 goals, 3 clicks, loads although the backup holds seven seasons.
  const older = { ...game(20), totalGoals: 20, goals: 20, clicks: 3, seasons: 2 };
  assert.equal(importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(older) }), { currentGame: sevenSeasons, owner: null }).ok, true);
  assert.equal(readStoredGame().saved?.totalGoals, 20); assert.equal(readStoredGame().recovered, false);
  // Zero progress is refused too.
  assert.equal(parseSaveFile(JSON.stringify(buildSaveFile({ [STORAGE_KEY]: raw({ ...game(0), totalGoals: 0, clicks: 0, seasons: 0 }) }))).ok, false);
});

test('3: genuine recovery at start stays: a missing or corrupt main save still falls back to the best backup', () => {
  reset({ [STORAGE_KEY]: '{broken', [BACKUP_STORAGE_KEY]: raw(game(500)), [RECOVERY_STORAGE_KEY]: raw(game(300)) });
  assert.equal(readStoredGame().saved?.totalGoals, 500); assert.equal(readStoredGame().recovered, true);
  reset({ [BACKUP_STORAGE_KEY]: raw(game(500)) });
  assert.equal(readStoredGame().saved?.totalGoals, 500);
  const keys = collectSaveKeys(localStorage); assert.equal(keys[STORAGE_KEY], undefined);
});

// ---- Review of 3ff1efe: a partial undo must not drop the stored copy of what was on screen --------------------------------------

test('partial undo: the metadata write and the restoring write of a companion key fail; the copy of B stays and is no longer called restored', () => {
  accountSetup();
  const incoming = importFile({ [STORAGE_KEY]: raw(C), [LAYOUT_STORAGE_KEY]: '["c"]' });
  failWrite = (key, value) => (key === CLOUD_META_KEY && value.includes('"played":true')) || (key === LAYOUT_STORAGE_KEY && value === '["a"]');
  const outcome = importSaveKeys(localStorage, incoming, { currentGame: B, ...account });
  assert.deepEqual(outcome, { ok: false, reason: 'storage', restored: false }, 'the undo did not complete, so it says so');
  failWrite = null;
  assert.equal(mainGoals(), 1000, 'the game is A');
  assert.equal(store.get(LAYOUT_STORAGE_KEY), '["c"]', 'the layout is the one that could not be put back');
  assert.equal(readSaveRevision(localStorage), 8); assert.equal(readCloudMeta('user-1')!.played, false);
  const copy = readImportRecovery(localStorage, 'user-1');
  assert.ok(copy, 'the verified copy of the screen is still stored');
  assert.equal(copy.summary.totalGoals, 5000, 'it is B');
  assert.equal(copy.keys[LAYOUT_STORAGE_KEY], '["a"]');
  // And it works: restoring brings B and its layout back.
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: A, ...account }), { ok: true });
  assert.equal(mainGoals(), 5000); assert.equal(store.get(LAYOUT_STORAGE_KEY), '["a"]');
});

test('partial undo: a refusing key that accepts the second attempt still counts as fully restored (verified by reading every key back)', () => {
  accountSetup();
  const before = dump();
  let refused = 0;
  failWrite = (key, value) => { if (key === CLOUD_META_KEY && value.includes('"played":true')) return true; if (key === LAYOUT_STORAGE_KEY && value === '["a"]' && refused++ < 1) return true; return false; };
  const outcome = importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(C), [LAYOUT_STORAGE_KEY]: '["c"]' }), { currentGame: A, ...account });
  failWrite = null;
  assert.deepEqual(outcome, { ok: false, reason: 'storage', restored: true });
  assert.equal(dump(), before);
});

test('early exceptions (unreadable storage, a game that cannot be serialized) replace nothing and never leave autosave suspended', () => {
  accountSetup();
  const before = dump();
  const circular: Record<string, unknown> = { totalGoals: 5 }; circular.self = circular;
  assert.deepEqual(importSaveKeys(localStorage, incomingC(), { currentGame: circular, ...account }), { ok: false, reason: 'recovery', restored: true });
  const real = localStorage.getItem.bind(localStorage);
  (localStorage as Storage).getItem = () => { throw new Error('SecurityError'); };
  assert.equal(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...account }).ok, false);
  (localStorage as Storage).getItem = real;
  assert.equal(dump(), before);
  const calls: string[] = [];
  const hooks = { suspend: () => calls.push('suspend'), resume: () => calls.push('resume') };
  assert.equal(runReplacement(() => { throw new Error('before the first write'); }, hooks).ok, false);
  assert.deepEqual(calls, ['suspend', 'resume'], 'resumed after a throw');
  calls.length = 0;
  assert.equal(runReplacement(() => ({ ok: false, reason: 'storage', restored: false }), hooks).ok, false);
  assert.deepEqual(calls, ['suspend', 'resume'], 'resumed after a failed replacement');
  calls.length = 0;
  assert.equal(runReplacement(() => ({ ok: true }), hooks).ok, true);
  assert.deepEqual(calls, ['suspend'], 'stays suspended only when the replacement happened (the page reloads)');
});

test('a restore applies only the copy that was confirmed; a copy changed meanwhile applies nothing', () => {
  reset({ [STORAGE_KEY]: raw(A) });
  assert.equal(importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(C) }), { currentGame: B, owner: null }).ok, true);
  const confirmed = readImportRecoveryRaw(localStorage)!; // the dialog showed B
  // Another tab imports again meanwhile: the stored copy is now C.
  assert.equal(importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(game(70)) }), { currentGame: C, owner: null }).ok, true);
  assert.notEqual(readImportRecoveryRaw(localStorage), confirmed);
  const before = dump();
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: game(70), owner: null, confirmedRaw: confirmed }), { ok: false, reason: 'changed', restored: true });
  assert.equal(dump(), before, 'nothing applied');
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: game(70), owner: null, confirmedRaw: readImportRecoveryRaw(localStorage)! }), { ok: true });
  assert.equal(mainGoals(), 40, 'the confirmed copy (C) is applied');
});

// ---- stale tab: import and restore never replace progress another tab saved meanwhile ------------------------------------------

/** This tab loaded A at revision 8 (account user-1); another tab then saved B (more progress) and bumped the revision. */
function staleTabSetup() {
  accountSetup();
  store.set(STORAGE_KEY, raw(B));
  store.set(SAVE_REVISION_KEY, '9');
}
const staleOptions = { ...account, isStale: localSaveIsStale };

test('stale tab: an import from a tab that still shows A writes nothing at all; B stays the game', () => {
  staleTabSetup();
  const before = dump();
  assert.deepEqual(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...staleOptions }), { ok: false, reason: 'stale', restored: true });
  assert.equal(dump(), before, 'no copy, no backup rotation, no game write');
  // After the refresh (the tab loads B) the same import goes through, and the copy is B, the newest progress.
  markLocalSaveLoaded();
  assert.deepEqual(importSaveKeys(localStorage, incomingC(), { currentGame: B, ...staleOptions }), { ok: true });
  assert.equal(mainGoals(), 40);
  assert.equal(readImportRecovery(localStorage, 'user-1')?.summary.totalGoals, 5000, 'the restore offers B');
});

test('stale tab: a restore from a tab that still shows the imported game writes nothing; the newer stored game stays', () => {
  accountSetup();
  assert.equal(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...staleOptions }).ok, true);
  markLocalSaveLoaded(); // this tab reloaded after the import and shows C
  const confirmed = readImportRecoveryRaw(localStorage)!;
  // Another tab plays C on and saves it.
  const playedOn = game(90, { seasons: 1 });
  store.set(STORAGE_KEY, raw(playedOn));
  store.set(SAVE_REVISION_KEY, String(readSaveRevision(localStorage) + 1));
  const before = dump();
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...staleOptions, confirmedRaw: confirmed }), { ok: false, reason: 'stale', restored: true });
  assert.equal(dump(), before);
  markLocalSaveLoaded();
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: playedOn, ...staleOptions, confirmedRaw: confirmed }), { ok: true });
  assert.equal(mainGoals(), 1000, 'A is back');
  assert.equal(readImportRecovery(localStorage, 'user-1')?.summary.totalGoals, 90, 'the copy is the played on game, not the stale screen');
});

test('stale tab: an unknown freshness (revision unreadable, or the check throws) counts as stale and writes nothing', () => {
  staleTabSetup();
  markLocalSaveLoaded();
  const before = dump();
  assert.deepEqual(importSaveKeys(localStorage, incomingC(), { currentGame: B, ...account, isStale: () => { throw new Error('unknown'); } }), { ok: false, reason: 'stale', restored: true });
  assert.equal(dump(), before);
  const getItem = localStorage.getItem;
  localStorage.getItem = (k: string) => { if (k === SAVE_REVISION_KEY) throw new Error('unreadable'); return getItem(k); };
  try {
    assert.equal(localSaveIsStale(), true);
    assert.deepEqual(importSaveKeys(localStorage, incomingC(), { currentGame: B, ...staleOptions }), { ok: false, reason: 'stale', restored: true });
  } finally { localStorage.getItem = getItem; }
  assert.equal(dump(), before);
  assert.equal(localSaveIsStale(), false, 'readable again and unchanged: fresh');
});

test('stale tab: a fresh tab is not held up, and a guest copy still never shows up in an account', () => {
  reset({ [STORAGE_KEY]: raw(A), [SAVE_REVISION_KEY]: '3' });
  markLocalSaveLoaded();
  assert.equal(localSaveIsStale(), false);
  assert.deepEqual(importSaveKeys(localStorage, incomingC(), { currentGame: A, owner: null, isStale: localSaveIsStale }), { ok: true });
  assert.equal(readImportRecovery(localStorage, null)?.summary.totalGoals, 1000);
  assert.equal(readImportRecovery(localStorage, 'user-1'), null, 'a guest copy is not offered to an account');
  // The import bumped the revision; this page reloads after a replacement, an old page that did not is stale now.
  assert.equal(localSaveIsStale(), true);
});

// ---- save writers in turn: a save in between, an unfinished replacement, the only copy in the backup, the replacement lock --------

const { IMPORT_RECOVERY_NEXT_STORAGE_KEY } = await import('../app/game/constants.ts');
const { claimLocalSave, resetLocalSaveCache } = await import('../app/game/storage.ts');
const { runSerializedReplacement } = await import('../app/game/save-lock.ts');
/** A fence in memory (IndexedDB in the browser): the revision of the last commit. */
type Intent = import('../app/game/save-fence.ts').SaveIntent;
const memoryFence = () => { let intent: Intent | null = null; return { read: async () => intent, write: async (next: Intent) => { intent = next; } }; };

/** Another tab saves `value` (and bumps the revision) the moment this tab writes `key`. */
function otherTabSavesOn(key: string, value: string) {
  let done = false;
  failWrite = (k) => {
    if (k === key && !done) { done = true; store.set(STORAGE_KEY, value); store.set(SAVE_REVISION_KEY, String(readSaveRevision(localStorage) + 1)); }
    return false;
  };
}

test('writers in turn: another tab saves right after the copy of an import is written: nothing is replaced, the copy is put back', () => {
  accountSetup();
  const before = dump();
  otherTabSavesOn(IMPORT_RECOVERY_STORAGE_KEY, raw(B));
  const outcome = importSaveKeys(localStorage, incomingC(), { currentGame: A, ...staleOptions });
  failWrite = null;
  assert.deepEqual(outcome, { ok: false, reason: 'stale', restored: true });
  assert.equal(mainGoals(), 5000, 'the other tab\'s save stays the game');
  assert.equal(store.get(IMPORT_RECOVERY_STORAGE_KEY), undefined, 'no copy of the stale screen is left');
  assert.equal(store.get(BACKUP_STORAGE_KEY), JSON.parse(before).find(([k]: [string]) => k === BACKUP_STORAGE_KEY)?.[1], 'backup untouched');
});

test('writers in turn: another tab saves right after a restore stored the game from the screen: nothing is replaced, the waiting key is put back', () => {
  accountSetup();
  assert.equal(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...staleOptions }).ok, true);
  markLocalSaveLoaded();
  const confirmed = readImportRecoveryRaw(localStorage)!;
  otherTabSavesOn(IMPORT_RECOVERY_NEXT_STORAGE_KEY, raw(game(90)));
  const outcome = restoreImportRecovery(localStorage, { currentGame: C, ...staleOptions, confirmedRaw: confirmed });
  failWrite = null;
  assert.deepEqual(outcome, { ok: false, reason: 'stale', restored: true });
  assert.equal(mainGoals(), 90);
  assert.equal(store.get(IMPORT_RECOVERY_NEXT_STORAGE_KEY), undefined);
  assert.equal(readImportRecoveryRaw(localStorage), confirmed, 'the copy is unchanged');
});

test('writers in turn: after an unfinished replacement (game written, revision not bumped) a tab never overwrites the only copy in the backup, nor wins with its own game', () => {
  reset({ [SAVE_REVISION_KEY]: '4' });
  markLocalSaveLoaded(); resetLocalSaveCache();
  const own = game(180, { lastSaved: Date.now() });
  assert.equal(persistLocalGame(own as never), 'saved');
  const ownRaw = store.get(STORAGE_KEY)!;
  // Another tab's restore wrote A over it and moved 180 into the backup, then stopped before bumping the revision.
  store.set(STORAGE_KEY, raw(A)); store.set(BACKUP_STORAGE_KEY, ownRaw); store.set(RECOVERY_STORAGE_KEY, raw(A));
  assert.equal(persistLocalGame(game(185, { lastSaved: Date.now() }) as never), 'kept', 'A has more progress: kept as before');
  assert.equal(store.get(BACKUP_STORAGE_KEY), ownRaw, 'the backup was the only copy of 180: it stays');
  // A duplicate backup is still refreshed as before.
  store.set(BACKUP_STORAGE_KEY, raw(A));
  assert.equal(persistLocalGame(game(185, { lastSaved: Date.now() }) as never), 'kept');
  assert.equal(store.get(BACKUP_STORAGE_KEY), raw(A));
  // An unfinished replacement with less progress: this tab does not write its game over it, it loads it again.
  store.set(STORAGE_KEY, raw(game(100)));
  assert.equal(persistLocalGame(game(185, { lastSaved: Date.now() }) as never), 'stale');
  assert.equal(mainGoals(), 100);
  assert.equal(claimLocalSave(), 'stale');
  assert.equal(localSaveIsStale(), true);
  // After the reload (start) the tab saves again.
  markLocalSaveLoaded(); resetLocalSaveCache();
  assert.equal(persistLocalGame(game(185, { lastSaved: Date.now() }) as never), 'saved');
});

test('replacement lock: with Web Locks the claim and the run happen inside the lock, one after the other', async () => {
  const ok = { ok: true } as const;
  const log: string[] = [];
  let tail = Promise.resolve();
  const locks = { request: (name: string, options: { mode: string }, cb: (lock: unknown) => unknown) => { log.push(`req ${name} ${options.mode}`); const run = tail.then(() => cb({ name })); tail = run.then(() => undefined, () => undefined); return run; } };
  let staleAfterFirst = false;
  const claim = () => { log.push('claim'); return staleAfterFirst ? 'stale' as const : 'ok' as const; };
  const fence = memoryFence();
  const first = runSerializedReplacement(() => { log.push('run 1'); staleAfterFirst = true; return ok; }, claim, locks, 10_000, fence);
  const second = runSerializedReplacement(() => { log.push('run 2'); return ok; }, claim, locks, 10_000, fence);
  assert.deepEqual(await first, ok);
  assert.deepEqual(await second, { ok: false, reason: 'stale', restored: true }, 'the second tab finds the first one\'s replacement');
  assert.deepEqual(log, ['req goal-clicker-save exclusive', 'req goal-clicker-save exclusive', 'claim', 'run 1', 'claim']);
  // A run that throws inside the lock is not repeated.
  let runs = 0;
  await assert.rejects(runSerializedReplacement(() => { runs++; throw new Error('boom'); }, () => 'ok', { request: (_n: string, _o: unknown, cb: (lock: unknown) => unknown) => Promise.resolve().then(() => cb({})) }, 10_000, memoryFence()), /boom/);
  assert.equal(runs, 1);
});

test('replacement lock fails closed: no Web Locks, a failed request, no lock object or a lock held too long by another tab write nothing at all', async () => {
  for (const kind of ['guest', 'account'] as const) {
    if (kind === 'guest') reset({ [STORAGE_KEY]: raw(A), [BACKUP_STORAGE_KEY]: raw(game(900)), [SAVE_REVISION_KEY]: '4' }); else accountSetup();
    markLocalSaveLoaded();
    // A copy from an earlier import, so restore has something to refuse.
    const owner = kind === 'guest' ? null : 'user-1';
    const opts = kind === 'guest' ? { owner, isStale: localSaveIsStale } : { ...account, isStale: localSaveIsStale };
    assert.equal(importSaveKeys(localStorage, incomingC(), { currentGame: A, ...opts }).ok, true);
    markLocalSaveLoaded();
    const before = dump();
    const copy = readImportRecoveryRaw(localStorage);
    let runs = 0;
    const doImport = () => { runs++; return importSaveKeys(localStorage, importFile({ [STORAGE_KEY]: raw(game(70)) }), { currentGame: C, ...opts }); };
    const doRestore = () => { runs++; return restoreImportRecovery(localStorage, { currentGame: C, ...opts, confirmedRaw: copy! }); };
    const never = { request: () => new Promise<unknown>(() => {}) };
    const aborting = { request: (_n: string, o: { signal?: AbortSignal }) => new Promise<unknown>((_r, reject) => o.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) };
    const cases: [string, unknown, number | undefined, string][] = [
      ['no Web Locks', undefined, undefined, 'locks-unavailable'],
      ['request without request()', {}, undefined, 'locks-unavailable'],
      ['request rejects', { request: () => Promise.reject(new DOMException('denied', 'SecurityError')) }, undefined, 'locks-unavailable'],
      ['granted without a lock', { request: (_n: string, _o: unknown, cb: (lock: unknown) => unknown) => Promise.resolve().then(() => cb(null)) }, undefined, 'locks-busy'],
      ['held by another tab (abortable)', aborting, 20, 'locks-busy'],
      ['held by another tab (abort ignored, granted later)', { request: (_n: string, _o: unknown, cb: (lock: unknown) => unknown) => new Promise<unknown>((resolve) => setTimeout(() => resolve(cb({})), 40)) }, 10, 'locks-busy'],
    ];
    const granting = { request: (_n: string, _o: unknown, cb: (lock: unknown) => unknown) => Promise.resolve().then(() => cb({})) };
    // The lock alone is not enough: without a fence, or with a fence this tab's storage does not show yet, nothing runs.
    const fenceCases: [string, unknown, string][] = [
      ['no fence (no IndexedDB)', null, 'locks-unavailable'],
      ['fence cannot be read', { read: () => Promise.reject(new Error('idb')), write: async () => {} }, 'locks-busy'],
      ['the last commit (an open tab) has not reached this tab\'s storage', { read: async () => ({ ticket: 'not-here', tab: 'tab-x', base: readSaveRevision(localStorage) }), write: async () => {} }, 'locks-busy'],
      ['the intent cannot be stored in IndexedDB', { read: async () => null, write: () => Promise.reject(new DOMException('quota', 'QuotaExceededError')) }, 'locks-busy'],
    ];
    for (const [label, fence, reason] of fenceCases) for (const op of [doImport, doRestore]) {
      const outcome = await runSerializedReplacement(op, claimLocalSave, granting as never, 10_000, fence as never);
      assert.deepEqual(outcome, { ok: false, reason, restored: true }, `${kind}: ${label}`);
      assert.equal(dump(), before, `${kind}: ${label}: not one write`);
    }
    for (const [label, locks, wait, reason] of cases) for (const op of [doImport, doRestore]) {
      const outcome = await Promise.race([runSerializedReplacement(op, claimLocalSave, locks as never, wait ?? 10_000, memoryFence()), new Promise((resolve) => setTimeout(() => resolve('pending'), 200))]);
      assert.deepEqual(outcome, { ok: false, reason, restored: true }, `${kind}: ${label}`);
      assert.equal(dump(), before, `${kind}: ${label}: not one write, not even the writer claim`);
    }
    assert.equal(runs, 0);
    assert.equal(readImportRecoveryRaw(localStorage), copy, 'the restore copy is unchanged');
    void never;
  }
});
