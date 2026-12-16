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
  let record: { keys?: Record<string, string>; replaced?: { keys?: Record<string, string> } } | null = null;
  try { record = JSON.parse(store.get(IMPORT_RECOVERY_STORAGE_KEY) ?? 'null'); } catch { record = null; }
  return [store.get(STORAGE_KEY), store.get(BACKUP_STORAGE_KEY), store.get(RECOVERY_STORAGE_KEY), record?.keys?.[STORAGE_KEY], record?.replaced?.keys?.[STORAGE_KEY]].some((text) => goalsOf(text) === 40);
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
  failWrite = (key) => key === IMPORT_RECOVERY_STORAGE_KEY;
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...account }), { ok: false, reason: 'recovery', restored: true });
  failWrite = null;
  assert.equal(JSON.stringify([...store].sort()), before);
});

test('when only the last step (C becomes the copy) fails, B is the game and nothing is lost', () => {
  setup(); importC();
  let records = 0;
  failWrite = (key) => key === IMPORT_RECOVERY_STORAGE_KEY && ++records > 1;
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: C, ...account }), { ok: true });
  failWrite = null;
  assert.ok(isB(storeKeys()), 'B is the game');
  assert.ok(bRecoverable() && cKept(), 'C stays in the record next to B');
});
