// Uploads around a save file import, kept apart from the restore fix: a failed first upload after an import, and an upload of the old game
// that was already being prepared when the import replaced it. Function level with the real CloudSync and save code; synthetic saves,
// a mocked /api/save, no server, no database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

const store = new Map<string, string>();
const target = new EventTarget();
type Put = { goals: number | null; baseVersion: number };
const puts: Put[] = [];
let answer: (put: Put) => Response = () => new Response('{}', { status: 500 });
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
const { buildSaveFile, importSaveKeys, parseSaveFile, readImportRecovery } = await import('../app/game/save-export.ts');
const { CLOUD_META_KEY, CloudSync, markCloudMetaPlayed, readCloudMeta } = await import('../app/cloud-sync.ts');
const { SAVE_REVISION_KEY } = await import('../app/game/save-revision.ts');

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

test('an upload of B that was prepared before an import replaced it is not sent afterwards', { todo: 'separate finding: the upload only checks for a cloud replacement, not for a local import (save revision)' }, async () => {
  seed();
  answer = () => ok(4);
  store.set(CLOUD_META_KEY, JSON.stringify({ userId: 'acct-a', version: 3, hash: 'older', played: true }));
  const sync = new CloudSync('acct-a', { onNewerSave: () => {} });
  sync.start();                                  // reads B and starts preparing the upload (compression is asynchronous)
  assert.deepEqual(importSaveKeys(localStorage, fileC(), { currentGame: JSON.parse(game(5000)), ...account }), { ok: true });
  await sync.settle(); sync.stop();
  assert.deepEqual(puts.filter((put) => put.goals === 5000), [], `no PUT of B after the import (${JSON.stringify(puts)})`);
});
