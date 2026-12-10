// Replacing the local save with the cloud save is all or nothing; an unverified rollback fails closed.
// Synthetic data only: local 1000 goals, revision 8, cloud meta v3; incoming 9000 goals, version 4.
import assert from 'node:assert/strict';
import test from 'node:test';

const store = new Map<string, string>();
const writes: string[] = [];
let failWrite: ((key: string, count: number) => boolean) | null = null;
let writeCount = 0;
let fetchCalls = 0;
const target = new EventTarget();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      writeCount++;
      if (failWrite?.(k, writeCount)) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      writes.push(k); store.set(k, String(v));
    },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
  },
  window: Object.assign(target, { setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout }),
  document: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' },
  fetch: async () => { fetchCalls++; return new Response('{}', { status: 500 }); },
});
const sync = await import('../app/cloud-sync.ts');
const { applyCloudSave, CloudApplyError, CloudSync, cloudReplacementUnresolved, unresolvedPreviousSave, REPLACE_PENDING_KEY, CLOUD_META_KEY, clearLocalAccountData, holdsOtherAccountSave } = sync;
const C = await import('../app/game/constants.ts');
const { SAVE_REVISION_KEY, readSaveRevision } = await import('../app/game/save-revision.ts');
const { localPersistenceSuspended, resumeLocalPersistence } = await import('../app/game/persistence.ts');
type StorageModule = typeof import('../app/game/storage.ts');
const tabB = await (import(`../app/game/storage.ts?tab=${'b'}`) as Promise<StorageModule>);

const game = (goals: number) => JSON.stringify({ goals, totalGoals: goals, clicks: goals, seasons: 1, stars: 2 });
const OLD_META = JSON.stringify({ userId: 'acct-a', version: 3, hash: 'old-hash', played: true });
const cloudV4 = () => ({ version: 4, updatedAt: null, active: true, activeVersion: 4, keys: { [C.STORAGE_KEY]: game(9000), [C.LAYOUT_STORAGE_KEY]: 'layout-cloud' } });

/** The first write to this key fails, later ones (the rollback) work. */
const failOnce = (target: string) => { let done = false; return (key: string) => { if (key === target && !done) { done = true; return true; } return false; }; };

function seed() {
  clearLocalAccountData();
  store.clear(); writes.length = 0; failWrite = null; writeCount = 0; fetchCalls = 0; resumeLocalPersistence();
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
const identical = (before: Map<string, string>) => assert.deepEqual([...store.entries()].sort(), [...before.entries()].sort(), 'every key is byte for byte what it was');

test('happy path: game, companions, meta and revision agree; the revision is written last; no marker stays', () => {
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
  assert.equal(writes.at(-1), SAVE_REVISION_KEY, 'the new revision is the last write');
  assert.equal(writes.indexOf(CLOUD_META_KEY) < writes.indexOf(SAVE_REVISION_KEY), true);
  assert.equal(cloudReplacementUnresolved(), false);
});

for (const [name, failing] of [
  ['the cloud metadata write fails (v3 must not stay next to the 9000 game)', CLOUD_META_KEY],
  ['the revision write fails', SAVE_REVISION_KEY],
  ['a companion key write fails', C.LAYOUT_STORAGE_KEY],
  ['the game write fails', C.STORAGE_KEY],
] as const) {
  test(`fault path: ${name}: old game, backup, recovery, companions, meta and revision stay byte for byte`, () => {
    const before = seed();
    // Only the first attempt on that key fails; the rollback may write it again.
    let failed = false;
    failWrite = (key) => { if (key === failing && !failed) { failed = true; return true; } return false; };
    assert.throws(() => applyCloudSave('acct-a', cloudV4()), (error) => error instanceof CloudApplyError && error.restored === true);
    failWrite = null;
    identical(before);
    assert.equal(store.get(CLOUD_META_KEY), OLD_META);
    assert.equal(store.get(SAVE_REVISION_KEY), '8');
    assert.equal(cloudReplacementUnresolved(), false);
    assert.equal(localPersistenceSuspended(), false);
  });
}

test('an unverifiable rollback fails closed: unresolved, no upload, no autosave, previous values kept for a file', async () => {
  const before = seed();
  // The storage breaks for good after the incoming game was written: neither the meta nor any rollback write works.
  failWrite = (key, count) => count > 3 && key !== REPLACE_PENDING_KEY ? true : false;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), (error) => error instanceof CloudApplyError && error.restored === false && error.previous?.[C.STORAGE_KEY] === game(1000) && error.previous?.[SAVE_REVISION_KEY] === '8' && error.previous?.[CLOUD_META_KEY] === OLD_META);
  failWrite = null;
  assert.equal(cloudReplacementUnresolved(), true, 'the page knows');
  assert.equal(store.has(REPLACE_PENDING_KEY), true, 'a reload knows too');
  assert.equal(localPersistenceSuspended(), true, 'no autosave');
  assert.equal(unresolvedPreviousSave()?.[C.STORAGE_KEY], game(1000), 'the previous game can still be saved as a file');
  assert.equal(unresolvedPreviousSave()?.[C.LAYOUT_STORAGE_KEY], 'layout-local');
  // No upload, no sync start, no second replacement.
  const cloudSync = new CloudSync('acct-a', { onNewerSave: () => assert.fail('no cloud save may be applied') });
  cloudSync.start();
  assert.equal(await cloudSync.upload(), false);
  await cloudSync.checkForNewerSave();
  assert.equal(fetchCalls, 0, 'nothing is sent or asked');
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), (error) => error instanceof CloudApplyError && error.restored === false);
  // After a reload the module starts fresh, only the marker is left: still no start.
  const reloaded = await (import(`../app/cloud-sync.ts?${'reloaded'}`) as Promise<typeof sync>);
  assert.equal(reloaded.cloudReplacementUnresolved(), true, 'no autoload after a reload');
  const afterReload = new reloaded.CloudSync('acct-a', { onNewerSave: () => {} });
  afterReload.start(); assert.equal(await afterReload.upload(), false); assert.equal(fetchCalls, 0);
  // Signing out (the way out the screen offers) forgets the marker with the rest of the account data.
  clearLocalAccountData();
  assert.equal(store.has(REPLACE_PENDING_KEY), false);
  assert.equal(cloudReplacementUnresolved(), false);
  void before;
});

test('a storage that cannot take the marker changes nothing at all', () => {
  const before = seed();
  failWrite = (key) => key === REPLACE_PENDING_KEY;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), (error) => error instanceof CloudApplyError && error.restored === true);
  failWrite = null;
  identical(before);
});

test('a cloud answer without a game is refused before anything is touched', () => {
  const before = seed();
  assert.throws(() => applyCloudSave('acct-a', { ...cloudV4(), keys: null }), (error) => error instanceof CloudApplyError && error.restored === true);
  identical(before);
});

test('other account and guest: a failed replacement leaves the previous owner, never a foreign game without owner', () => {
  const before = seed();
  // Account B signs in on a browser that still holds A's save.
  assert.equal(holdsOtherAccountSave('acct-b'), true);
  failWrite = failOnce(CLOUD_META_KEY);
  assert.throws(() => applyCloudSave('acct-b', cloudV4()), (error) => error instanceof CloudApplyError && error.restored === true);
  failWrite = null;
  identical(before);
  assert.equal(holdsOtherAccountSave('acct-b'), true, 'A still owns what is stored');
  // The gate clears A's save first; if the replacement then fails nothing of B's cloud game is left behind.
  clearLocalAccountData();
  const cleared = new Map(store);
  failWrite = failOnce(CLOUD_META_KEY);
  assert.throws(() => applyCloudSave('acct-b', cloudV4()), (error) => error instanceof CloudApplyError && error.restored === true);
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
  assert.equal(tabB.claimLocalSave(), 'ok', 'revision still 8: tab B keeps the game it holds, which is the stored one');
  applyCloudSave('acct-a', cloudV4());
  assert.equal(tabB.claimLocalSave(), 'stale', 'after the successful replacement tab B must load the new save first');
});

test('a metadata key that keeps failing also blocks the rollback: fail closed instead of claiming a restore', () => {
  seed();
  failWrite = (key) => key === CLOUD_META_KEY;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), (error) => error instanceof CloudApplyError && error.restored === false);
  failWrite = null;
  assert.equal(cloudReplacementUnresolved(), true);
  assert.equal(localPersistenceSuspended(), true);
  seed();
});
