// An upload sends the game on screen, not the one stored before it: it waits for the commit under the save lock, and when that commit
// does not happen it reports "not saved" and sends nothing. A closing page sends the game it kept in its slot. Real CloudSync, save
// writer and storage code; fake locks and fence, a mocked /api/save, synthetic saves.
import assert from 'node:assert/strict';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';

const store = new Map<string, string>();
const target = new EventTarget();
let refuse: (key: string, value: string) => boolean = () => false;
const sent: (number | null)[] = [];
let online = true;
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (refuse(k, String(v))) throw new DOMException('full', 'QuotaExceededError'); store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; },
  },
  window: Object.assign(target, { setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout }),
  document: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' },
  fetch: async (_url: string, init: { body: string | Uint8Array }) => {
    const text = typeof init.body === 'string' ? init.body : gunzipSync(init.body).toString('utf8');
    const body = JSON.parse(text) as { baseVersion: number; keys: Record<string, string> };
    sent.push((JSON.parse(body.keys.goalClickerSiteSaveV3 ?? 'null') as { totalGoals: number } | null)?.totalGoals ?? null);
    if (!online) throw new TypeError('offline');
    return new Response(JSON.stringify({ version: body.baseVersion + 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
  },
});
const { STORAGE_KEY } = await import('../app/game/constants.ts');
const storage = await import('../app/game/storage.ts');
const writer = await import('../app/game/save-writer.ts');
const { pendingSaveKey } = await import('../app/game/pending-save.ts');
const { SAVE_REVISION_KEY, bumpSaveRevision, setLocalSaveFailed } = await import('../app/game/save-revision.ts');
const { CLOUD_META_KEY, CloudSync, FLUSH_SAVE_EVENT, readCloudMeta, subscribeSyncStatus } = await import('../app/cloud-sync.ts');
type Request = import('../app/cloud-sync.ts').FlushSaveRequest;

let status = '';
subscribeSyncStatus((next) => { status = next; });
const game = (totalGoals: number, extra: object = {}) => Object.assign(storage.initialGame(), { goals: totalGoals, totalGoals, lastSaved: Date.now() }, extra);
const mainGoals = () => (JSON.parse(store.get(STORAGE_KEY)!) as { totalGoals: number }).totalGoals;
const slot = () => { const raw = store.get(pendingSaveKey(storage.TAB_ID)); return raw ? (JSON.parse((JSON.parse(raw) as { game: string }).game) as { totalGoals: number }).totalGoals : null; };

/** The running game: `screen` is what the player sees; it answers a flush as the game does. */
let screen = game(0);
target.addEventListener(FLUSH_SAVE_EVENT, (event) => (event as CustomEvent<Request>).detail.answer(writer.flushDurably(screen)));

type Lock = { held: boolean; delay?: number; order?: Promise<unknown> };
/** The save lock with a queue. `held`: another tab has it (a waiting request ends as if its wait were over). */
const locksOf = (lock: Lock) => ({
  request: (_name: string, _options: unknown, run: (lock: unknown) => unknown) => {
    const next = (lock.order ?? Promise.resolve()).then(() => new Promise((r) => setTimeout(r, lock.delay ?? 0))).then(() => run(lock.held ? null : {}));
    lock.order = next.catch(() => undefined); return next;
  },
});
function begin(lock: Lock = { held: false }, fenceWrites = true) {
  store.clear(); sent.length = 0; online = true; refuse = () => false; storage.resumeLocalPersistence(); storage.resetLocalSaveCache(); setLocalSaveFailed(false);
  store.set(STORAGE_KEY, JSON.stringify(game(100))); store.set(SAVE_REVISION_KEY, '4'); store.set(CLOUD_META_KEY, JSON.stringify({ userId: 'user-1', version: 3, hash: '', played: true }));
  storage.markLocalSaveLoaded(); screen = game(115);
  let intent: never | null = null;
  writer.setSaveWriterDeps({ locks: locksOf(lock) as never, fence: { read: async () => intent, write: async (next) => { if (!fenceWrites) throw new Error('idb'); intent = next as never; } } });
  return new CloudSync('user-1', { onNewerSave: () => assert.fail('nothing newer') });
}
/** Signing out uploads through a sync that is running; it is started without its own first upload here. */
const upload = (sync: InstanceType<typeof CloudSync>, options = {}) => { (sync as unknown as { stopped: boolean }).stopped = false; return sync.upload(options); };

test('the upload waits for the commit and sends the game on screen, once', async () => {
  const sync = begin({ held: false, delay: 20 });
  assert.equal(await upload(sync), true); assert.deepEqual(sent, [115]); assert.equal(mainGoals(), 115); assert.equal(slot(), null); assert.equal(status, 'saved');
  assert.equal(readCloudMeta('user-1')?.version, 4);
});

test('an autosave that already runs with an older game does not swallow the newer one', async () => {
  const sync = begin({ held: false, delay: 20 });
  writer.saveDurably(game(105)); screen = game(118);
  assert.equal(await upload(sync), true); assert.deepEqual(sent, [118]); assert.equal(mainGoals(), 118); assert.equal(slot(), null);
});

test('no commit (another tab holds the lock, or the intent cannot be stored): not saved, nothing sent, the game waits in the slot; the next upload has it', async () => {
  for (const kind of ['lock', 'fence']) {
    const lock = { held: kind === 'lock' }, sync = begin(lock, kind !== 'fence');
    assert.equal(await upload(sync), false, kind); assert.deepEqual(sent, [], kind); assert.equal(mainGoals(), 100, kind); assert.equal(slot(), 115, kind); assert.notEqual(status, 'saved', kind);
    lock.held = false; writer.setSaveWriterDeps({ locks: locksOf(lock) as never, fence: null });
    assert.equal(await upload(sync), true, kind); assert.deepEqual(sent, [115], kind);
  }
});

test('a tab whose save was overtaken sends nothing and is not reported as saved', async () => {
  const sync = begin(); store.set(STORAGE_KEY, JSON.stringify(game(400))); bumpSaveRevision(localStorage);
  assert.equal(await upload(sync), false); assert.deepEqual(sent, []); assert.equal(mainGoals(), 400);
});

test('a refused request: not saved, but committed here; the retry sends the same game', async () => {
  const sync = begin(); online = false;
  assert.equal(await upload(sync), false); assert.equal(mainGoals(), 115); assert.equal(status, 'offline');
  online = true; assert.equal(await upload(sync), true); assert.deepEqual(sent, [115, 115]);
});

test('no room for the slot: the commit replaces the stored game, so the upload still has the game on screen', async () => {
  const sync = begin(); refuse = (key) => key === pendingSaveKey(storage.TAB_ID);
  assert.equal(await upload(sync), true); assert.deepEqual(sent, [115]); assert.equal(mainGoals(), 115);
});

test('no room for the game at all: failed, nothing sent, the stored game stays', async () => {
  const sync = begin(); refuse = (key) => key === pendingSaveKey(storage.TAB_ID) || key === STORAGE_KEY;
  assert.equal(await upload(sync), false); assert.deepEqual(sent, []); assert.equal(mainGoals(), 100); assert.equal(status, 'failed');
});

test('a closing page sends the game it kept in the slot without waiting for the lock', async () => {
  const sync = begin({ held: true }), done = upload(sync, { keepalive: true, immediate: true });
  assert.deepEqual(sent, [115], 'sent before anything was awaited'); assert.equal(slot(), 115); await done;
});

test('a closing page never sends a snapshot behind the stored game', async () => {
  const sync = begin({ held: true }); screen = game(3); const done = upload(sync, { keepalive: true, immediate: true });
  await done; assert.deepEqual(sent, [100]);
});

test('a large save is compressed first: when an import replaces the game meanwhile, the closing snapshot is not sent', async () => {
  const filler = Array.from({ length: 20000 }, (_, i) => `x${i}`).join('');
  for (const replaced of [false, true]) {
    const sync = begin({ held: true }); screen = game(115, { filler });
    const done = upload(sync, { keepalive: true, immediate: true }); assert.deepEqual(sent, [], 'still compressing');
    if (replaced) { store.set(STORAGE_KEY, JSON.stringify(game(40))); bumpSaveRevision(localStorage); }
    await done; assert.deepEqual(sent, [replaced ? 40 : 115]);
  }
});

test('without Web Locks and without a running game the stored save is sent as before', async () => {
  const sync = begin(); writer.setSaveWriterDeps({ locks: undefined, fence: null }); assert.equal(await upload(sync), true); assert.deepEqual(sent, [115]);
});

test('room for the game but not for the longer cloud metadata: failed instead of an exception, nothing sent, and saved once there is room', async () => {
  const sync = begin(), before = store.get(CLOUD_META_KEY)!; refuse = (key, value) => key === CLOUD_META_KEY && value.length > before.length;
  assert.equal(await upload(sync), false); assert.deepEqual(sent, []); assert.equal(status, 'failed'); assert.equal(store.get(CLOUD_META_KEY), before); assert.equal(mainGoals(), 115, 'saved in this browser');
  refuse = () => false; assert.equal(await upload(sync), true); assert.deepEqual(sent, [115]); assert.equal(readCloudMeta('user-1')?.version, 4);
});
