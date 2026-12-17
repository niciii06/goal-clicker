// «Vorherigen Stand wiederherstellen»: the game from before the import (B, with its companion keys) stays recoverable until the restore
// is verified. Function level on an in memory localStorage with the real save code (app/game/save-export.ts); synthetic saves only.
// A crash can keep only the first writes of a sequence: every prefix of a restore and of an import is checked.
import assert from 'node:assert/strict';
import test from 'node:test';

const store = new Map<string, string>();
let failWrite: ((key: string, value: string) => boolean) | null = null;
let log: [string, string | null][] | null = null;
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (failWrite?.(k, String(v))) throw new DOMException('Quota exceeded', 'QuotaExceededError'); store.set(k, String(v)); log?.push([k, String(v)]); },
    removeItem: (k: string) => { store.delete(k); log?.push([k, null]); },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
});
const { STORAGE_KEY, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, LAYOUT_STORAGE_KEY, ALBUM_MILESTONES_STORAGE_KEY, TUTORIAL_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY } = await import('../app/game/constants.ts');
const { initialGame, readStoredGame, resumeLocalPersistence } = await import('../app/game/storage.ts');
const { buildSaveFile, importSaveKeys, parseSaveFile, readImportRecovery, restoreImportRecovery } = await import('../app/game/save-export.ts');
const { CLOUD_META_KEY, markCloudMetaPlayed } = await import('../app/cloud-sync.ts');
const { SAVE_REVISION_KEY, readSaveRevision } = await import('../app/game/save-revision.ts');

const game = (totalGoals: number, extra: Record<string, unknown> = {}) => ({ ...initialGame(), goals: totalGoals, totalGoals, clicks: Math.max(1, Math.floor(totalGoals / 10)), ...extra });
const raw = (value: unknown) => JSON.stringify(value);
const account = { owner: 'user-1' as string | null, extraKeys: [CLOUD_META_KEY], afterWrite: markCloudMetaPlayed };
// A: stored. B: newer, only on screen. C: the imported file.
const A = game(1000, { seasons: 3 }), B = game(5000, { seasons: 4, clicks: 777 }), C = game(40, { seasons: 1 });
const COMPANIONS_B = { [LAYOUT_STORAGE_KEY]: '["b"]', [ALBUM_MILESTONES_STORAGE_KEY]: '{"claimed":["b"]}', [TUTORIAL_STORAGE_KEY]: '{"status":"done"}' };
const fileC = () => { const parsed = parseSaveFile(JSON.stringify(buildSaveFile({ [STORAGE_KEY]: raw(C), [LAYOUT_STORAGE_KEY]: '["c"]' }))); assert.ok(parsed.ok); return parsed.keys; };
const goalsOf = (text: string | null | undefined) => { try { return (JSON.parse(text ?? 'null') as { totalGoals?: number } | null)?.totalGoals ?? null; } catch { return null; } };

function setup() {
  store.clear(); failWrite = null; log = null; resumeLocalPersistence();
  store.set(STORAGE_KEY, raw(A)); store.set(BACKUP_STORAGE_KEY, raw(game(900)));
  for (const [k, v] of Object.entries(COMPANIONS_B)) store.set(k, v);
  store.set(CLOUD_META_KEY, raw({ userId: 'user-1', version: 3, hash: 'h', played: false })); store.set(SAVE_REVISION_KEY, '8');
}
/** Import C while B (with the companion keys above) is on screen: the copy is B. */
function importC() {
  assert.deepEqual(importSaveKeys(localStorage, fileC(), { currentGame: B, ...account }), { ok: true });
  assert.equal(readImportRecovery(localStorage, 'user-1')?.summary.totalGoals, 5000, 'the copy is B');
}
const isB = (keys: Record<string, string | null | undefined>) => goalsOf(keys[STORAGE_KEY]) === 5000 && Object.entries(COMPANIONS_B).every(([k, v]) => keys[k] === v);
const storeKeys = () => Object.fromEntries(store);
/** B whole (game and companion keys) is either the game or the copy the screen offers. */
const bRecoverable = () => isB(storeKeys()) || isB(readImportRecovery(localStorage, 'user-1')?.keys ?? {});
/** C's game is kept somewhere in this browser (the game, a backup slot or the copy record). */
const cKept = () => {
  const recordGame = (key: string) => { try { return (JSON.parse(store.get(key) ?? 'null') as { keys?: Record<string, string> } | null)?.keys?.[STORAGE_KEY]; } catch { return undefined; } };
  return [store.get(STORAGE_KEY), store.get(BACKUP_STORAGE_KEY), store.get(RECOVERY_STORAGE_KEY), recordGame(IMPORT_RECOVERY_STORAGE_KEY), recordGame('goalClickerImportRecoveryNextV1')].some((text) => goalsOf(text) === 40);
};

test('restore with a partly failed rollback: B and its companion keys stay the copy, the outcome says so, and a second attempt restores B', () => {
  setup(); importC();
  failWrite = (key, value) => key === SAVE_REVISION_KEY || (key === LAYOUT_STORAGE_KEY && value === '["c"]');
  const outcome = restoreImportRecovery(localStorage, { currentGame: C, ...account });
  failWrite = null;
  assert.deepEqual(outcome, { ok: false, reason: 'storage', restored: false });
  const copy = readImportRecovery(localStorage, 'user-1');
  assert.ok(copy && isB(copy.keys), 'the copy is still B with its companion keys');
  assert.ok(cKept(), 'the game that was on screen (C) is kept as well');
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...account }), { ok: true });
  assert.ok(isB(storeKeys()), 'B is the game, with its companion keys');
  assert.equal(readStoredGame().saved?.totalGoals, 5000);
});

test('a crash that keeps only the first writes of a restore: at every prefix B is the game or the copy, and C is kept', () => {
  setup(); importC();
  const before = new Map(store);
  log = [];
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...account }), { ok: true });
  const ops = log; log = null;
  assert.ok(ops.length > 5, `a restore is several writes (${ops.length})`);
  const lost: number[] = [];
  for (let k = 0; k <= ops.length; k++) {
    store.clear(); for (const [key, value] of before) store.set(key, value);
    for (const [key, value] of ops.slice(0, k)) { if (value === null) store.delete(key); else store.set(key, value); }
    if (!bRecoverable() || !cKept()) lost.push(k);
  }
  assert.deepEqual(lost, [], `prefixes of ${ops.length} writes (${ops.map(([key, value]) => (value === null ? '-' : '') + key).join(', ')}) that lose B or C`);
});

test('a crash that keeps only the first writes of an import: once anything was written, B is the copy at every prefix', () => {
  setup();
  const before = new Map(store);
  log = [];
  importC();
  const ops = log; log = null;
  const lost: number[] = [];
  for (let k = 1; k <= ops.length; k++) {
    store.clear(); for (const [key, value] of before) store.set(key, value);
    for (const [key, value] of ops.slice(0, k)) { if (value === null) store.delete(key); else store.set(key, value); }
    if (!bRecoverable()) lost.push(k);
  }
  assert.deepEqual(lost, []);
});

test('a successful restore is verified, can be undone, and repeats symmetrically: B, C, B', () => {
  setup(); importC();
  const revision = readSaveRevision(localStorage);
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...account }), { ok: true });
  assert.ok(isB(storeKeys()), 'B and its companion keys are the game');
  assert.equal(readStoredGame().saved?.totalGoals, 5000, 'and what the start reads');
  assert.ok(readSaveRevision(localStorage) > revision, 'other tabs are told');
  const copy = readImportRecovery(localStorage, 'user-1')!;
  assert.equal(copy.summary.totalGoals, 40, 'C is the copy now, so the restore can be undone');
  assert.equal(copy.keys[LAYOUT_STORAGE_KEY], '["c"]');
  assert.equal(Object.hasOwn(JSON.parse(store.get(IMPORT_RECOVERY_STORAGE_KEY)!) as object, 'replaced'), false, 'a settled copy holds one game only');
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: B, ...account }), { ok: true });
  assert.equal(goalsOf(store.get(STORAGE_KEY)), 40); assert.equal(store.get(LAYOUT_STORAGE_KEY), '["c"]');
  assert.ok(isB(readImportRecovery(localStorage, 'user-1')!.keys), 'B is the copy again');
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...account }), { ok: true });
  assert.ok(isB(storeKeys()));
});

test('a restore that cannot keep both games first changes nothing', () => {
  setup(); importC();
  const before = JSON.stringify([...store].sort());
  // The game on screen cannot be stored next to the copy, under whichever copy key the restore uses.
  failWrite = (key) => key === IMPORT_RECOVERY_STORAGE_KEY || key === 'goalClickerImportRecoveryNextV1';
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...account }), { ok: false, reason: 'recovery', restored: true });
  failWrite = null;
  assert.equal(JSON.stringify([...store].sort()), before);
});

test('when only the last step (C becomes the copy) fails, B is the game and nothing is lost', () => {
  setup(); importC();
  let records = 0;
  failWrite = (key) => (key === IMPORT_RECOVERY_STORAGE_KEY || key === 'goalClickerImportRecoveryNextV1') && ++records > 1;
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...account }), { ok: true });
  failWrite = null;
  assert.ok(isB(storeKeys()), 'B is the game');
  assert.ok(bRecoverable() && cKept(), 'C stays in the record next to B');
  assert.equal(readImportRecovery(localStorage, 'user-1')?.summary.totalGoals, 40, 'and C is the copy the button offers');
});

// ---- The game that was on screen at a restore (C, played on after the import: C2) stays visible and restorable ------------------------
// A restore that went through but could not finish its last step (the copy write refused, or a crash/reload right after the game was
// written) must not leave C2 hidden: after the next start B is the game and C2 is the copy the button offers, also after autosave and
// another restore. Every persisted write prefix is checked the same way.
const NEXT_KEY = 'goalClickerImportRecoveryNextV1';
const C2 = game(2500, { seasons: 2, clicks: 300 });
const { markLocalSaveLoaded, persistLocalGame, resetLocalSaveCache, claimLocalSave } = await import('../app/game/storage.ts');
const { readImportRecoveryRaw } = await import('../app/game/save-export.ts');
/** Import C while B is on screen, then the imported game is played on to C2 and autosaved. */
function importAndPlayOn() {
  setup(); importC();
  store.set(STORAGE_KEY, raw(C2)); store.set(LAYOUT_STORAGE_KEY, '["c2"]');
}
/** A reload: the start reads the stored game (and settles what a cut off restore left behind). */
function reload() { resetLocalSaveCache(); const saved = readStoredGame().saved; markLocalSaveLoaded(); return saved; }
/** The game is played on by one goal and autosaved; later backup rotations then push every older game out of both backup slots. */
function autosaveOneMore(saved: Record<string, unknown> | undefined) {
  const next = { ...initialGame(), ...saved, totalGoals: Number(saved?.totalGoals) + 1, goals: Number(saved?.goals) + 1 };
  claimLocalSave();
  assert.equal(persistLocalGame(next as ReturnType<typeof initialGame>), 'saved');
  store.set(BACKUP_STORAGE_KEY, store.get(STORAGE_KEY)!); store.set(RECOVERY_STORAGE_KEY, store.get(STORAGE_KEY)!);
  return next;
}
const offered = () => readImportRecovery(localStorage, 'user-1')?.summary.totalGoals ?? null;
const lineage = (goals: number | null, base: number) => goals === base || goals === base + 1;
const reachable = (base: number) => lineage(goalsOf(store.get(STORAGE_KEY)), base) || lineage(offered(), base);
/** Refuses every write of the copy after the first one of this restore (the first is the record that keeps both games). */
function refuseLaterCopyWrites() { let n = 0; failWrite = (key) => (key === IMPORT_RECOVERY_STORAGE_KEY || key === NEXT_KEY) && ++n > 1; }

test('restore whose final copy write is refused: after a reload B is the game and C2 the offered copy, also after autosave and another restore', () => {
  importAndPlayOn();
  refuseLaterCopyWrites();
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C2, ...account }), { ok: true });
  failWrite = null;
  const saved = reload();
  assert.equal(saved?.totalGoals, 5000, 'B is the game');
  assert.equal(offered(), 2500, 'C2 is the copy the button offers');
  const played = autosaveOneMore(saved);
  assert.equal(offered(), 2500, 'still C2 after autosave and backup rotation');
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: played, ...account, confirmedRaw: readImportRecoveryRaw(localStorage) ?? undefined }), { ok: true });
  reload();
  assert.equal(goalsOf(store.get(STORAGE_KEY)), 2500, 'C2 is the game again'); assert.equal(store.get(LAYOUT_STORAGE_KEY), '["c2"]');
  assert.equal(offered(), 5001, 'and the played on B is the copy');
});

test('a restore cut off after any persisted write, then reload, autosave and another restore: B and C2 both stay the game or the offered copy', () => {
  importAndPlayOn();
  const before = new Map(store);
  log = [];
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C2, ...account }), { ok: true });
  const ops = log; log = null;
  const lost: string[] = [];
  for (let k = 0; k <= ops.length; k++) {
    store.clear(); for (const [key, value] of before) store.set(key, value);
    for (const [key, value] of ops.slice(0, k)) { if (value === null) store.delete(key); else store.set(key, value); }
    const saved = reload();
    if (!reachable(5000) || !reachable(2500)) { lost.push(`${k}: after reload game ${goalsOf(store.get(STORAGE_KEY))} copy ${offered()}`); continue; }
    const played = autosaveOneMore(saved);
    if (!reachable(5000) || !reachable(2500)) { lost.push(`${k}: after autosave game ${goalsOf(store.get(STORAGE_KEY))} copy ${offered()}`); continue; }
    const again = restoreImportRecovery(localStorage, { currentGame: played, ...account, confirmedRaw: readImportRecoveryRaw(localStorage) ?? undefined });
    reload();
    if (!reachable(5000) || !reachable(2500)) lost.push(`${k}: after another restore (${JSON.stringify(again)}) game ${goalsOf(store.get(STORAGE_KEY))} copy ${offered()}`);
  }
  assert.deepEqual(lost, [], `prefixes of ${ops.length} writes (${ops.map(([key, value]) => (value === null ? '-' : '') + key).join(', ')})`);
});

test('a copy that is the game itself is not offered as a restore: it changes nothing and says so', () => {
  setup(); importC();
  const copy = readImportRecovery(localStorage, 'user-1')!;
  store.set(STORAGE_KEY, copy.keys[STORAGE_KEY]!);
  const before = JSON.stringify([...store].sort());
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: JSON.parse(copy.keys[STORAGE_KEY]!), ...account }), { ok: false, reason: 'same', restored: true });
  assert.equal(JSON.stringify([...store].sort()), before, 'nothing written');
});

// ---- A cut off restore meets the account: cloud replacement, a foreign account, signing out ----------------------------------------------
const { applyCloudSave, clearLocalAccountData } = await import('../app/cloud-sync.ts');
const D = game(9000, { seasons: 6 });
const cloudD = () => ({ version: 7, updatedAt: null, active: true, keys: { [STORAGE_KEY]: raw(D), [LAYOUT_STORAGE_KEY]: '["d"]' } });
/** Import C on B, play on to C2, restore B; the restore is cut off right after the game was written (copy key still B, C2 waiting). */
function cutOffAfterGameWritten() {
  importAndPlayOn();
  const before = new Map(store);
  log = [];
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C2, ...account }), { ok: true });
  const ops = log; log = null;
  const k = ops.findIndex(([key, value]) => key === STORAGE_KEY && goalsOf(value) === 5000) + 1;
  store.clear(); for (const [key, value] of before) store.set(key, value);
  for (const [key, value] of ops.slice(0, k)) { if (value === null) store.delete(key); else store.set(key, value); }
  assert.equal(goalsOf(store.get(STORAGE_KEY)), 5000); assert.ok(store.has(NEXT_KEY));
}

test('a newer cloud save of the same account arrives before the next start: the cut off restore is settled first, C2 stays the offered copy', () => {
  cutOffAfterGameWritten();
  applyCloudSave('user-1', cloudD());
  assert.equal(goalsOf(store.get(STORAGE_KEY)), 9000, 'the cloud game is the game');
  assert.equal(offered(), 2500, 'C2 is the copy, not B and not hidden');
  assert.equal(store.has(NEXT_KEY), false);
});

test('another account takes over the device: neither copy key stays, and signing out removes a waiting copy too', () => {
  cutOffAfterGameWritten();
  applyCloudSave('user-2', cloudD());
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false); assert.equal(store.has(NEXT_KEY), false);
  assert.equal(readImportRecovery(localStorage, 'user-2'), null);
  cutOffAfterGameWritten();
  store.delete(IMPORT_RECOVERY_STORAGE_KEY); // the copy key already went, C2 waits alone
  clearLocalAccountData();
  assert.equal(store.has(IMPORT_RECOVERY_STORAGE_KEY), false); assert.equal(store.has(NEXT_KEY), false);
});

test('a restore that has not written the game yet is not settled by the start: B stays the offered copy, C2 the game', () => {
  importAndPlayOn();
  const before = new Map(store);
  log = [];
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C2, ...account }), { ok: true });
  const ops = log; log = null;
  const k = ops.findIndex(([key, value]) => key === STORAGE_KEY && goalsOf(value) === 5000);
  store.clear(); for (const [key, value] of before) store.set(key, value);
  for (const [key, value] of ops.slice(0, k)) { if (value === null) store.delete(key); else store.set(key, value); }
  reload();
  assert.equal(goalsOf(store.get(STORAGE_KEY)), 2500); assert.equal(offered(), 5000);
});

test('another tab starts while this restore has written the game and then fails at the end: the full undo also puts the copy back', async () => {
  const { settleImportRestore } = await import('../app/game/import-recovery.ts');
  importAndPlayOn();
  const before = JSON.stringify([...store].sort());
  // The other tab's start runs right after the game B was written; then the revision write (the last step) is refused.
  failWrite = (key) => { if (key === SAVE_REVISION_KEY) { failWrite = null; settleImportRestore(localStorage); return true; } return false; };
  const outcome = restoreImportRecovery(localStorage, { currentGame: C2, ...account });
  failWrite = null;
  assert.deepEqual(outcome, { ok: false, reason: 'storage', restored: true });
  assert.equal(JSON.stringify([...store].sort()), before, 'everything, the copy included, is exactly as before');
  assert.equal(offered(), 5000, 'B is the offered copy'); assert.equal(goalsOf(store.get(STORAGE_KEY)), 2500, 'C2 the game');
});
