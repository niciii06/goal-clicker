// Save file import: the game on screen stays recoverable, the replacement is one outcome, and an accepted file really loads at the next start.
// Function level on an in memory localStorage with the real save code (app/game/save-export.ts, app/cloud-sync.ts, app/game/storage.ts); the browser
// side is tests/browser/save-import-recovery.test.ts. Synthetic saves only.
import assert from 'node:assert/strict';
import test from 'node:test';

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
const { initialGame, readStoredGame, persistLocalGame, markLocalSaveLoaded, resumeLocalPersistence } = await import('../app/game/storage.ts');
const { buildSaveFile, collectSaveKeys, importSaveKeys, parseSaveFile, readImportRecovery, replaceLocalSave, restoreImportRecovery } = await import('../app/game/save-export.ts');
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
