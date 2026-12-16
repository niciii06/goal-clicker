// Uploads around a save file import or restore: a failed first upload after an import, and an upload that was already being prepared
// (read, compressed) when an import, a restore or an ordinary autosave changed the save. What is sent is always the save as it is now. Function level with the real CloudSync and save code; synthetic saves,
// a mocked /api/save, no server, no database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

const store = new Map<string, string>();
const target = new EventTarget();
type Put = { goals: number | null; baseVersion: number };
const puts: Put[] = [];
let answer: (put: Put) => Response | Promise<Response> = () => new Response('{}', { status: 500 });
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
  window: Object.assign(target, { setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout }),
  document: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' },
  fetch: async (_url: string, init: { body: string | Uint8Array }) => {
    const text = typeof init.body === 'string' ? init.body : gunzipSync(init.body).toString('utf8');
    const body = JSON.parse(text) as { baseVersion: number; keys: Record<string, string> };
    const put = { goals: (JSON.parse(body.keys.goalClickerSiteSaveV3 ?? 'null') as { totalGoals?: number } | null)?.totalGoals ?? null, baseVersion: body.baseVersion };
    puts.push(put);
    return answer(put);
  },
});
const K = await import('../app/game/constants.ts');
const { initialGame, resumeLocalPersistence } = await import('../app/game/storage.ts');
const { buildSaveFile, importSaveKeys, parseSaveFile, readImportRecovery, restoreImportRecovery } = await import('../app/game/save-export.ts');
const { CLOUD_META_KEY, CloudSync, markCloudMetaPlayed, readCloudMeta } = await import('../app/cloud-sync.ts');
const { SAVE_REVISION_KEY, bumpSaveRevision } = await import('../app/game/save-revision.ts');

const game = (goals: number) => JSON.stringify({ ...initialGame(), goals, totalGoals: goals, clicks: Math.max(1, Math.floor(goals / 10)), seasons: 2 });
const account = { owner: 'acct-a' as string | null, extraKeys: [CLOUD_META_KEY], afterWrite: markCloudMetaPlayed };
const fileC = () => { const parsed = parseSaveFile(JSON.stringify(buildSaveFile({ [K.STORAGE_KEY]: game(40) }))); assert.ok(parsed.ok); return parsed.keys; };
function seed() {
  store.clear(); puts.length = 0; resumeLocalPersistence();
  store.set(K.STORAGE_KEY, game(5000));   // B: the game of this account, last uploaded as version 3
  store.set(SAVE_REVISION_KEY, '8');
  store.set(CLOUD_META_KEY, JSON.stringify({ userId: 'acct-a', version: 3, hash: 'cloud-b', played: false }));
}
const ok = (version: number) => new Response(JSON.stringify({ version }), { status: 200, headers: { 'content-type': 'application/json' } });

test('failed first upload after an import: C and the copy of B stay, the retry sends C on the old base version, B is never sent', async () => {
  seed();
  assert.deepEqual(importSaveKeys(localStorage, fileC(), { currentGame: JSON.parse(game(5000)), ...account }), { ok: true });
  // The page reloads after an import; the new document starts its sync. The first upload fails (server error), the next one works.
  answer = () => new Response('{}', { status: 500 });
  const first = new CloudSync('acct-a', { onNewerSave: () => assert.fail('nothing newer') });
  first.start(); await first.settle();
  assert.deepEqual(puts, [{ goals: 40, baseVersion: 3 }]);
  assert.equal(JSON.parse(store.get(K.STORAGE_KEY)!).totalGoals, 40, 'C is still the game');
  assert.equal(readImportRecovery(localStorage, 'acct-a')?.summary.totalGoals, 5000, 'the copy of B is still offered');
  assert.equal(readCloudMeta('acct-a')?.version, 3, 'nothing counts as uploaded');
  assert.equal(readCloudMeta('acct-a')?.played, true, 'the import marked this device as played, so the cloud save does not silently replace C');
  answer = () => ok(4);
  await first.upload(); first.stop();
  assert.deepEqual(puts.at(-1), { goals: 40, baseVersion: 3 });
  assert.equal(readCloudMeta('acct-a')?.version, 4);
  assert.ok(puts.every((put) => put.goals !== 5000), 'B is never uploaded');
  assert.equal(readImportRecovery(localStorage, 'acct-a')?.summary.totalGoals, 5000, 'the copy of B outlives the upload (it lives only in this browser)');
});


const importC = () => assert.deepEqual(importSaveKeys(localStorage, fileC(), { currentGame: JSON.parse(game(5000)), ...account }), { ok: true });
const playedSeed = () => { seed(); store.set(CLOUD_META_KEY, JSON.stringify({ userId: 'acct-a', version: 3, hash: 'older', played: true })); };
const goalsSent = () => puts.map((put) => put.goals);

test('import while an upload of B is being prepared: B is not sent, C is sent once on the same base version', async () => {
  playedSeed(); answer = () => ok(4);
  const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
  sync.start();                                  // reads B and starts compressing it
  importC();
  await sync.settle(); sync.stop();
  assert.deepEqual(puts, [{ goals: 40, baseVersion: 3 }]);
  assert.equal(readCloudMeta('acct-a')?.version, 4);
});

test('restore while an upload of C is being prepared: C is not sent, B is sent once', async () => {
  playedSeed(); importC(); answer = () => ok(4);
  const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
  sync.start();                                  // reads C
  assert.deepEqual(restoreImportRecovery(localStorage, { currentGame: JSON.parse(store.get(K.STORAGE_KEY)!), ...account }), { ok: true });
  await sync.settle(); sync.stop();
  assert.deepEqual(goalsSent(), [5000]);
});

test('no change: a cancelled import and an import that is refused (full storage, fully undone) leave the upload of B as it was', async () => {
  for (const refuse of [false, true]) {
    playedSeed(); answer = () => ok(4);
    const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
    sync.start();
    if (refuse) {
      const real = localStorage.setItem;
      localStorage.setItem = (k: string, v: string) => { if (k === K.STORAGE_KEY && v.includes('"totalGoals":40')) throw new DOMException('Quota exceeded', 'QuotaExceededError'); real(k, v); };
      assert.deepEqual(importSaveKeys(localStorage, fileC(), { currentGame: JSON.parse(game(5000)), ...account }), { ok: false, reason: 'storage', restored: true });
      localStorage.setItem = real;
    }
    await sync.settle(); sync.stop();
    assert.deepEqual(puts, [{ goals: 5000, baseVersion: 3 }], refuse ? 'refused import' : 'cancelled import');
  }
});

test('an ordinary autosave (new revision, more goals) while the upload is prepared: the newer save is sent, nothing is dropped', async () => {
  playedSeed(); answer = () => ok(4);
  const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
  sync.start();
  store.set(K.STORAGE_KEY, game(5100)); bumpSaveRevision(localStorage);
  await sync.settle(); sync.stop();
  assert.deepEqual(puts, [{ goals: 5100, baseVersion: 3 }]);
});

test('a new revision with the same save is not a change: one PUT, no loop', async () => {
  playedSeed(); answer = () => ok(4);
  const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
  sync.start();
  bumpSaveRevision(localStorage);
  await sync.settle(); sync.stop();
  assert.deepEqual(puts, [{ goals: 5000, baseVersion: 3 }]);
});

test('duplicates: two queued uploads around an import send C exactly once and never B', async () => {
  playedSeed(); answer = () => ok(4);
  const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
  sync.start();
  const second = sync.upload();
  importC();
  await second; await sync.settle(); sync.stop();
  assert.deepEqual(puts, [{ goals: 40, baseVersion: 3 }]);
});

test('an upload of B already on its way when C is imported: the import stays marked as played, and the next upload sends C on the new version', async () => {
  playedSeed();
  let release!: () => void;
  answer = (put) => put.goals === 5000 ? new Promise<Response>((resolve) => { release = () => resolve(ok(4)); }) : ok(5);
  const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
  sync.start();
  for (let i = 0; i < 50 && puts.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(goalsSent(), [5000], 'B was dispatched before the import');
  store.set(CLOUD_META_KEY, JSON.stringify({ ...JSON.parse(store.get(CLOUD_META_KEY)!), played: false }));
  importC();
  assert.equal(readCloudMeta('acct-a')?.played, true, 'the import marked the device as played');
  release();
  await sync.settle();
  assert.equal(readCloudMeta('acct-a')?.version, 4, 'the cloud has B as version 4');
  assert.equal(readCloudMeta('acct-a')?.played, true, 'the answer for B does not clear the mark the import set');
  await sync.upload(); sync.stop();                // the next regular upload (or the start after the reload)
  assert.deepEqual(puts, [{ goals: 5000, baseVersion: 3 }, { goals: 40, baseVersion: 4 }], 'C follows on top of the version B got');
  assert.equal(readCloudMeta('acct-a')?.version, 5);
});

test('a save that changes during every preparation: a bounded number of restarts, no older state sent, the next regular upload sends the newest', async () => {
  playedSeed(); answer = () => ok(4);
  const real = localStorage.getItem;
  let reads = 0, goals = 5000;
  // Every second read of the game (the check just before sending) finds a newer autosave.
  localStorage.getItem = (k: string) => { if (k === K.STORAGE_KEY && ++reads % 2 === 0) { goals += 10; store.set(K.STORAGE_KEY, game(goals)); } return real(k); };
  const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
  sync.start(); await sync.settle();
  assert.deepEqual(puts, [], 'nothing older than the save is sent');
  assert.equal(reads, 8, 'four tries: the first one and three restarts');
  localStorage.getItem = real;
  assert.equal(await sync.upload(), true); sync.stop();
  assert.deepEqual(puts, [{ goals, baseVersion: 3 }], 'the newest save goes out on the next upload');
});
