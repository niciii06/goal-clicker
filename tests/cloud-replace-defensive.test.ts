// Replacing the local save with the cloud save is all or nothing; an unverified rollback fails closed.
// Synthetic data only: local 1000 goals, revision 8, cloud meta v3; incoming 9000 goals, version 4.
// One shared storage, several "documents" (the same module imported under different query strings).
import assert from 'node:assert/strict';
import test from 'node:test';

const store = new Map<string, string>();
const writes: string[] = [];
const removals: string[] = [];
let failWrite: ((key: string, count: number) => boolean) | null = null;
let onRead: ((key: string) => void) | null = null;
let unreadable: string | null = null;
let truncateKey: string | null = null;
let writeCount = 0;
let fetchCalls = 0;
const target = new EventTarget();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => { if (k === unreadable) throw new DOMException('Access denied', 'SecurityError'); onRead?.(k); return store.get(k) ?? null; },
    setItem: (k: string, v: string) => {
      writeCount++;
      if (failWrite?.(k, writeCount)) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      writes.push(k); store.set(k, k === truncateKey ? String(v).slice(0, 20) : String(v));
    },
    removeItem: (k: string) => { removals.push(k); store.delete(k); },
    clear: () => store.clear(),
  },
  window: Object.assign(target, { setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout }),
  document: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' },
  fetch: async () => { fetchCalls++; return new Response('{}', { status: 500 }); },
});
const sync = await import('../app/cloud-sync.ts');
const { applyCloudSave, CloudApplyError, CloudSync, cloudReplacementUnresolved, unresolvedPreviousSave, recoverReplacement, discardReplacementRecord, REPLACE_PENDING_KEY, CLOUD_META_KEY, clearLocalAccountData, holdsOtherAccountSave, FLUSH_SAVE_EVENT } = sync;
const C = await import('../app/game/constants.ts');
const { SAVE_REVISION_KEY, readSaveRevision } = await import('../app/game/save-revision.ts');
const { localPersistenceSuspended, resumeLocalPersistence } = await import('../app/game/persistence.ts');
type StorageModule = typeof import('../app/game/storage.ts');
const documentModule = (name: string) => import(`../app/game/storage.ts?doc=${name}`) as Promise<StorageModule>;
const tabB = await documentModule('b');

const game = (goals: number) => JSON.stringify({ goals, totalGoals: goals, clicks: goals, seasons: 1, stars: 2 });
const OLD_META = JSON.stringify({ userId: 'acct-a', version: 3, hash: 'old-hash', played: true });
const cloudV4 = () => ({ version: 4, updatedAt: null, active: true, activeVersion: 4, keys: { [C.STORAGE_KEY]: game(9000), [C.LAYOUT_STORAGE_KEY]: 'layout-cloud' } });
const isRestored = (value: boolean) => (error: unknown) => error instanceof CloudApplyError && error.restored === value;

function seed() {
  discardReplacementRecord(); clearLocalAccountData();
  store.clear(); writes.length = 0; removals.length = 0; failWrite = null; onRead = null; unreadable = null; truncateKey = null; writeCount = 0; fetchCalls = 0; resumeLocalPersistence();
  store.set(C.STORAGE_KEY, game(1000));
  store.set(C.BACKUP_STORAGE_KEY, game(900));          // a valid backup of the same account
  store.set(C.RECOVERY_STORAGE_KEY, game(800));
  store.set(C.LAYOUT_STORAGE_KEY, 'layout-local');
  store.set(C.TUTORIAL_STORAGE_KEY, 'tutorial-local');  // companion key the cloud save does not have
  store.set(C.LEGACY_STORAGE_KEYS[0], game(700));
  store.set(SAVE_REVISION_KEY, '8');
  store.set(CLOUD_META_KEY, OLD_META);
  return new Map(store);
}
/** One shot: the first write to this key fails, later ones (the rollback) work. */
const failOnce = (target: string) => { let done = false; return (key: string) => { if (key === target && !done) { done = true; return true; } return false; }; };
const identical = (before: Map<string, string>) => assert.deepEqual([...store.entries()].sort(), [...before.entries()].sort(), 'every key is byte for byte what it was');

test('happy path: game, companions, meta and revision agree; the revision is written last; no record stays', () => {
  seed();
  applyCloudSave('acct-a', cloudV4());
  assert.equal(JSON.parse(store.get(C.STORAGE_KEY)!).totalGoals, 9000);
  assert.equal(store.get(C.LAYOUT_STORAGE_KEY), 'layout-cloud');
  assert.equal(store.has(C.TUTORIAL_STORAGE_KEY), false);
  assert.equal(store.has(C.BACKUP_STORAGE_KEY) || store.has(C.RECOVERY_STORAGE_KEY), false, 'older copies go on success, as before');
  assert.equal(readSaveRevision(localStorage), 9);
  const meta = JSON.parse(store.get(CLOUD_META_KEY)!);
  assert.deepEqual([meta.version, meta.userId], [4, 'acct-a']);
  assert.equal(store.has(REPLACE_PENDING_KEY), false);
  assert.equal(writes[0], REPLACE_PENDING_KEY, 'the recovery record is committed before anything else');
  assert.equal(writes.at(-1), SAVE_REVISION_KEY, 'the new revision is the last write');
  assert.equal(cloudReplacementUnresolved(), false);
});

for (const [name, failing] of [
  ['the cloud metadata write fails (v3 must not stay next to the 9000 game)', CLOUD_META_KEY],
  ['the revision write fails', SAVE_REVISION_KEY],
  ['a companion key write fails', C.LAYOUT_STORAGE_KEY],
  ['the game write fails', C.STORAGE_KEY],
] as const) {
  test(`fault path: ${name}: everything stays byte for byte and nothing is removed before it can be restored`, () => {
    const before = seed();
    failWrite = failOnce(failing);
    assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
    failWrite = null;
    identical(before);
    assert.equal(store.get(CLOUD_META_KEY), OLD_META);
    assert.equal(store.get(SAVE_REVISION_KEY), '8');
    assert.equal(cloudReplacementUnresolved(), false);
    assert.equal(localPersistenceSuspended(), false);
    assert.equal(removals.filter((key) => key === C.BACKUP_STORAGE_KEY).length, 1, 'the backup is removed once, by the replacement itself, never by the rollback');
    assert.equal(removals.filter((key) => key === C.RECOVERY_STORAGE_KEY).length, 1);
  });
}

test('an unverifiable rollback fails closed and keeps the exact old save recoverable across a reload', async () => {
  const before = seed();
  failWrite = (_key, count) => count > 3;   // record, game and layout go through; the meta and every rollback write fail
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  assert.equal(cloudReplacementUnresolved(), true);
  assert.equal(store.has(REPLACE_PENDING_KEY), true, 'the record stays');
  assert.equal(localPersistenceSuspended(), true, 'no autosave');
  // What is stored now is a half replaced state: it is never what the screen offers as the old save.
  assert.equal(JSON.parse(store.get(C.STORAGE_KEY)!).totalGoals, 9000);
  const oldSave = unresolvedPreviousSave();
  assert.deepEqual(oldSave, { [C.STORAGE_KEY]: game(1000), [C.LAYOUT_STORAGE_KEY]: 'layout-local', [C.TUTORIAL_STORAGE_KEY]: 'tutorial-local' });
  // No upload, no sync start, no second replacement.
  const cloudSync = new CloudSync('acct-a', { onNewerSave: () => assert.fail('no cloud save may be applied') });
  cloudSync.start();
  assert.equal(await cloudSync.upload(), false);
  await cloudSync.checkForNewerSave();
  assert.equal(fetchCalls, 0, 'nothing is sent or asked');
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  // A reload: the module starts fresh, only the storage is left. Same answers.
  const reloaded = await (import(`../app/cloud-sync.ts?${'reload1'}`) as Promise<typeof sync>);
  assert.equal(reloaded.cloudReplacementUnresolved(), true, 'no autoload after a reload');
  assert.deepEqual(reloaded.unresolvedPreviousSave(), oldSave, 'the same exact old save after a reload');
  const afterReload = new reloaded.CloudSync('acct-a', { onNewerSave: () => {} });
  afterReload.start(); assert.equal(await afterReload.upload(), false); assert.equal(fetchCalls, 0);
  // The ordinary sign out path forgets the account data but not the record.
  clearLocalAccountData();
  assert.equal(store.has(REPLACE_PENDING_KEY), true, 'sign out never destroys the recovery record');
  assert.deepEqual(reloaded.unresolvedPreviousSave(), oldSave);
  // While the storage still fails the restore reports failure and keeps the record; once it works, everything is back.
  assert.equal(reloaded.recoverReplacement(), false);
  assert.equal(store.has(REPLACE_PENDING_KEY), true);
  failWrite = null;
  assert.equal(reloaded.recoverReplacement(), true);
  identical(before);
  assert.equal(reloaded.cloudReplacementUnresolved(), false);
});

test('no safe recovery record, no replacement: a record that cannot be written or read back changes nothing', () => {
  const before = seed();
  failWrite = (key) => key === REPLACE_PENDING_KEY;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
  failWrite = null;
  identical(before);
  truncateKey = REPLACE_PENDING_KEY;   // the browser keeps a cut off copy and says nothing
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
  truncateKey = null;
  identical(before);
  assert.equal(cloudReplacementUnresolved(), false);
});

test('a cloud answer without a game is refused before anything is touched', () => {
  const before = seed();
  assert.throws(() => applyCloudSave('acct-a', { ...cloudV4(), keys: null }), isRestored(true));
  identical(before);
});

test('another tab that wrote during the replacement is noticed: nothing is half taken', () => {
  const before = seed();
  let armed = false, fired = false;
  onRead = (key) => { if (armed && !fired && key === C.STORAGE_KEY) { fired = true; store.set(C.STORAGE_KEY, game(1200)); } };
  const realSet = localStorage.setItem;
  localStorage.setItem = (key: string, value: string) => { realSet(key, value); if (key === CLOUD_META_KEY && !fired) armed = true; };
  try { assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true)); } finally { localStorage.setItem = realSet; onRead = null; }
  identical(before);
});

test('other account and guest: a failed replacement leaves the previous owner, never a foreign game without owner', () => {
  const before = seed();
  assert.equal(holdsOtherAccountSave('acct-b'), true);
  failWrite = failOnce(CLOUD_META_KEY);
  assert.throws(() => applyCloudSave('acct-b', cloudV4()), isRestored(true));
  failWrite = null;
  identical(before);
  assert.equal(holdsOtherAccountSave('acct-b'), true, 'A still owns what is stored');
  clearLocalAccountData();
  const cleared = new Map(store);
  failWrite = failOnce(CLOUD_META_KEY);
  assert.throws(() => applyCloudSave('acct-b', cloudV4()), isRestored(true));
  failWrite = null;
  identical(cleared);
  assert.equal(store.has(C.STORAGE_KEY), false);
});

test('second tab: a failed replacement does not make it stale, a successful one does', () => {
  seed();
  tabB.markLocalSaveLoaded();                        // tab B loaded revision 8
  failWrite = failOnce(CLOUD_META_KEY);
  assert.throws(() => applyCloudSave('acct-a', cloudV4()));
  failWrite = null;
  assert.equal(tabB.claimLocalSave(), 'ok');
  applyCloudSave('acct-a', cloudV4());
  assert.equal(tabB.claimLocalSave(), 'stale');
});

test('isolated initialized document: with a replacement pending in another tab the real autosave writes nothing', async () => {
  const before = seed();
  const doc = await documentModule('isolated');
  doc.markLocalSaveLoaded();                         // this document loaded the old save at revision 8
  const state = doc.initialGame(); state.goals = state.totalGoals = 1200;
  store.set(REPLACE_PENDING_KEY, 'pending record written by another tab');
  before.set(REPLACE_PENDING_KEY, 'pending record written by another tab');
  assert.equal(doc.persistLocalGame(state), 'suspended');
  identical(before);
  assert.equal(JSON.parse(store.get(C.STORAGE_KEY)!).totalGoals, 1000, 'still the old save, not 1200');
  assert.equal(store.get(SAVE_REVISION_KEY), '8');
  // Once the other tab has settled, this document is simply stale (revision) or saves again (nothing replaced).
  store.delete(REPLACE_PENDING_KEY);
  assert.equal(doc.persistLocalGame(state), 'saved');
});

test('an unreadable marker is an unknown state, not a safe one: no autosave, no upload, no sync start', async () => {
  const before = seed();
  const doc = await documentModule('unreadable');
  doc.markLocalSaveLoaded();
  const state = doc.initialGame(); state.goals = state.totalGoals = 1200;
  unreadable = REPLACE_PENDING_KEY;
  assert.equal(cloudReplacementUnresolved(), true);
  assert.equal(localPersistenceSuspended(), true);
  assert.equal(doc.persistLocalGame(state), 'suspended');
  const cloudSync = new CloudSync('acct-a', { onNewerSave: () => {} });
  cloudSync.start();
  assert.equal(await cloudSync.upload(), false);
  assert.equal(fetchCalls, 0);
  unreadable = null;
  identical(before);
});

test('a replacement that starts while the autosave is running is caught just before the durable write', async () => {
  const before = seed();
  const doc = await documentModule('midcall');
  doc.markLocalSaveLoaded();
  const state = doc.initialGame(); state.goals = state.totalGoals = 1200;
  onRead = (key) => { if (key === C.STORAGE_KEY) { onRead = null; store.set(REPLACE_PENDING_KEY, 'started by another tab'); before.set(REPLACE_PENDING_KEY, 'started by another tab'); } };
  assert.equal(doc.persistLocalGame(state), 'suspended');
  onRead = null;
  identical(before);
});

test('an upload that was prepared before a replacement began is not sent', async () => {
  seed();
  const cloudSync = new CloudSync('acct-a', { onNewerSave: () => {} });
  store.set(C.STORAGE_KEY, game(1100));              // changed since the last upload: there is something to send
  const onFlush = () => store.set(REPLACE_PENDING_KEY, 'started by another tab');
  window.addEventListener(FLUSH_SAVE_EVENT, onFlush, { once: true });
  cloudSync.start();                                 // sees no marker yet and begins the first upload, which prepares the body
  await cloudSync.settle();
  assert.equal(store.has(REPLACE_PENDING_KEY), true, 'the marker appeared while the body was prepared');
  assert.equal(fetchCalls, 0, 'no PUT');
});

test('a damaged recovery record is never turned into an export of partial data; discarding is the player\'s own act', () => {
  seed();
  store.set(REPLACE_PENDING_KEY, '{"v":1,"userId":"acct-a","previous":{"broken":true}}');
  assert.equal(cloudReplacementUnresolved(), true);
  assert.equal(unresolvedPreviousSave(), null, 'nothing is offered as the old save');
  assert.equal(recoverReplacement(), false);
  assert.equal(store.has(REPLACE_PENDING_KEY), true, 'recovering does not delete it either');
  clearLocalAccountData();
  assert.equal(store.has(REPLACE_PENDING_KEY), true);
  discardReplacementRecord();
  assert.equal(store.has(REPLACE_PENDING_KEY), false);
  assert.equal(cloudReplacementUnresolved(), false);
});
