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
let readOverride: ((key: string) => string | null | undefined) | null = null;
let onRemove: ((key: string) => void) | null = null;
let blockRemove: ((key: string) => boolean) | null = null;
const reads: string[] = [];
const unlocks: Map<string, string>[] = [];   // the whole storage at every moment the marker was taken away
let truncateKey: string | null = null;
let writeCount = 0;
let fetchCalls = 0;
const target = new EventTarget();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => { if (k === unreadable) throw new DOMException('Access denied', 'SecurityError'); reads.push(k); onRead?.(k); const forced = readOverride?.(k); if (forced !== undefined) return forced; return store.get(k) ?? null; },
    setItem: (k: string, v: string) => {
      writeCount++;
      if (failWrite?.(k, writeCount)) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      writes.push(k); store.set(k, k === truncateKey ? String(v).slice(0, 20) : String(v));
    },
    removeItem: (k: string) => { removals.push(k); onRemove?.(k); if (blockRemove?.(k)) return; if (k === 'goalClickerCloudReplacePendingV1') unlocks.push(new Map(store)); store.delete(k); },
    clear: () => store.clear(),
  },
  window: Object.assign(target, { setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout }),
  document: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' },
  fetch: async () => { fetchCalls++; return new Response('{}', { status: 500 }); },
});
const sync = await import('../app/cloud-sync.ts');
const { applyCloudSave, CloudApplyError, CloudSync, cloudReplacementUnresolved, replacementCustody, replacementView, unresolvedPreviousSave, recoverReplacement, REPLACE_PENDING_KEY, CLOUD_META_KEY, clearLocalAccountData, holdsOtherAccountSave, FLUSH_SAVE_EVENT } = sync;
const C = await import('../app/game/constants.ts');
const { SAVE_REVISION_KEY, readSaveRevision } = await import('../app/game/save-revision.ts');
const { localPersistenceSuspended, resumeLocalPersistence } = await import('../app/game/persistence.ts');
type StorageModule = typeof import('../app/game/storage.ts');
const documentModule = (name: string) => import(`../app/game/storage.ts?doc=${name}`) as Promise<StorageModule>;
const tabB = await documentModule('b');

const EVID = 'goalClickerCloudReplaceEvidenceV1';
const game = (goals: number) => JSON.stringify({ goals, totalGoals: goals, clicks: goals, seasons: 1, stars: 2 });
const OLD_META = JSON.stringify({ userId: 'acct-a', version: 3, hash: 'old-hash', played: true });
const cloudV4 = () => ({ version: 4, updatedAt: null, active: true, activeVersion: 4, keys: { [C.STORAGE_KEY]: game(9000), [C.LAYOUT_STORAGE_KEY]: 'layout-cloud' } });
const isRestored = (value: boolean) => (error: unknown) => error instanceof CloudApplyError && error.restored === value;

function seed() {
  store.delete(REPLACE_PENDING_KEY); readOverride = null; onRemove = null; blockRemove = null; reads.length = 0; unlocks.length = 0;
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
  assert.equal(writes.filter((k) => k !== EVID).at(-1), SAVE_REVISION_KEY, 'the new revision is the last write of the replacement (only the evidence copy follows)');
  assert.equal(store.has(EVID), false, 'the evidence copy is gone after a verified replacement');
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
  const oldSave = unresolvedPreviousSave('acct-a');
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
  assert.deepEqual(reloaded.unresolvedPreviousSave('acct-a'), oldSave, 'the same exact old save after a reload');
  const afterReload = new reloaded.CloudSync('acct-a', { onNewerSave: () => {} });
  afterReload.start(); assert.equal(await afterReload.upload(), false); assert.equal(fetchCalls, 0);
  // The ordinary sign out path neither forgets the record nor the keys that belong to its recovery.
  const beforeSignOut = new Map(store);
  clearLocalAccountData();
  identical(beforeSignOut);
  assert.equal(store.has(REPLACE_PENDING_KEY), true, 'sign out never destroys the recovery record');
  assert.deepEqual(reloaded.unresolvedPreviousSave('acct-a'), oldSave);
  // While the storage still fails the restore reports failure and keeps the record; once it works, everything is back.
  assert.equal(reloaded.recoverReplacement('acct-a'), false);
  assert.equal(store.has(REPLACE_PENDING_KEY), true);
  failWrite = null;
  assert.equal(reloaded.recoverReplacement('acct-a'), true);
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

test('a damaged recovery record has no custodian: nothing is offered, restored or discarded, by anyone', () => {
  seed();
  store.set(REPLACE_PENDING_KEY, '{"v":2,"owner":"acct-a","by":"acct-a","previous":{"broken":true}}');
  const before = new Map(store);
  assert.equal(cloudReplacementUnresolved(), true);
  for (const id of ['acct-a', 'acct-b', null]) {
    assert.equal(replacementCustody(id), 'other');
    assert.equal(unresolvedPreviousSave(id), null, 'nothing is offered as the old save');
    assert.equal(recoverReplacement(id), false);
  }
  identical(before);
});

/** An unsettled replacement over a save that belonged to `owner` (null: no meta, a guest's save), started by `by`. */
function unsettled(owner: string | null, by: string) {
  const before = seed();
  if (owner === null) { store.delete(CLOUD_META_KEY); before.delete(CLOUD_META_KEY); }
  else { const meta = JSON.stringify({ userId: owner, version: 3, hash: 'old-hash', played: true }); store.set(CLOUD_META_KEY, meta); before.set(CLOUD_META_KEY, meta); }
  failWrite = (_key, count) => count > 3;
  assert.throws(() => applyCloudSave(by, cloudV4()), isRestored(false));
  failWrite = null;
  return before;
}
test('ownership: another account and a guest can neither get, restore, discard nor clear the record of an account save', async () => {
  const before = unsettled('acct-a', 'acct-a');
  const recordText = store.get(REPLACE_PENDING_KEY)!;
  const stateNow = new Map(store);
  assert.equal(replacementCustody('acct-a'), 'custodian');
  for (const other of ['acct-b', 'acct-guest-source', null]) {
    assert.equal(replacementCustody(other), 'other', `${other}`);
    assert.equal(unresolvedPreviousSave(other), null, 'cannot get it');
    assert.equal(recoverReplacement(other), false, 'cannot restore it');
    assert.throws(() => applyCloudSave(other ?? 'guest', cloudV4()), isRestored(false), 'cannot overwrite it by replacing again');
  }
  clearLocalAccountData();                                // a sign out or a guest start by anybody
  identical(stateNow);
  assert.equal(store.get(REPLACE_PENDING_KEY), recordText, 'the record is untouched');
  // A guest start would write; the autosave of any document is blocked while the record exists.
  const doc = await documentModule('guest-start');
  doc.markLocalSaveLoaded();
  const guestGame = doc.initialGame(); guestGame.goals = guestGame.totalGoals = 5;
  assert.equal(doc.persistLocalGame(guestGame), 'suspended');
  identical(stateNow);
  // The upload of any account is blocked too.
  const other = new CloudSync('acct-b', { onNewerSave: () => {} });
  other.start(); assert.equal(await other.upload(), false); assert.equal(fetchCalls, 0);
  // The owner, after all that, recovers everything exactly.
  assert.deepEqual(unresolvedPreviousSave('acct-a'), { [C.STORAGE_KEY]: game(1000), [C.LAYOUT_STORAGE_KEY]: 'layout-local', [C.TUTORIAL_STORAGE_KEY]: 'tutorial-local' });
  assert.equal(recoverReplacement('acct-a'), true);
  identical(before);
  assert.equal(replacementCustody('acct-a'), 'none');
});

test('ownership: the record of a guest\'s save (no meta at all) belongs to the account that moved it in, not to other accounts and not to a guest', () => {
  const before = unsettled(null, 'acct-guest-source');
  assert.equal(JSON.parse(store.get(REPLACE_PENDING_KEY)!).ownership, 'guest', 'the record says: a save without an account');
  for (const other of ['acct-a', 'acct-b', null]) {
    assert.equal(replacementCustody(other), 'other', `${other}`);
    assert.equal(unresolvedPreviousSave(other), null);
    assert.equal(recoverReplacement(other), false);
  }
  assert.equal(replacementCustody('acct-guest-source'), 'custodian');
  assert.equal(recoverReplacement('acct-guest-source'), true);
  identical(before);
});

test('ownership: the custodian is the owner of the previous save, not whoever started the replacement', () => {
  unsettled('acct-a', 'acct-b');
  assert.equal(replacementCustody('acct-b'), 'other');
  assert.equal(recoverReplacement('acct-b'), false);
  assert.equal(replacementCustody('acct-a'), 'custodian');
  assert.equal(recoverReplacement('acct-a'), true);
});

test('ownership: an unreadable marker has no custodian for anybody', () => {
  seed();
  unreadable = REPLACE_PENDING_KEY;
  for (const id of ['acct-a', null]) assert.equal(replacementCustody(id), 'other');
  unreadable = null;
});

for (const [label, metaText] of [
  ['a meta that is not JSON', 'not json {'],
  ['a meta without any account', JSON.stringify({ version: 3, hash: 'x' })],
  ['a meta with an empty account', JSON.stringify({ userId: '', version: 3 })],
  ['a meta whose account is not text', JSON.stringify({ userId: 42, version: 3 })],
] as const) {
  test(`ownership: ${label} is unknown, not a guest: nobody is custodian, not even the signed in account that started it`, async () => {
    const before = seed();
    store.set(CLOUD_META_KEY, metaText); before.set(CLOUD_META_KEY, metaText);
    failWrite = (_key, count) => count > 3;
    assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
    failWrite = null;
    assert.equal(JSON.parse(store.get(REPLACE_PENDING_KEY)!).ownership, 'unknown');
    const now = new Map(store);
    for (const id of ['acct-a', 'acct-b', 'acct-guest-source', null]) {
      assert.equal(replacementCustody(id), 'other', `${id}`);
      assert.deepEqual(replacementView(id), { custody: 'other', previous: null, canRestore: false });
      assert.equal(recoverReplacement(id), false);
      assert.throws(() => applyCloudSave(id ?? 'guest', cloudV4()), isRestored(false));
    }
    identical(now);
    assert.equal(unlocks.length, 0, 'nothing ever unlocked');
    void before;
  });
}

test('a guest save (no meta) and an account save are told apart in the record itself', () => {
  unsettled(null, 'acct-a');
  assert.equal(JSON.parse(store.get(REPLACE_PENDING_KEY)!).ownership, 'guest');
  seed(); failWrite = (_key, count) => count > 3;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  failWrite = null;
  assert.equal(JSON.parse(store.get(REPLACE_PENDING_KEY)!).ownership, 'account');
});

test('one record snapshot: custody, validation and the previous save come from a single read of the marker', () => {
  unsettled('acct-a', 'acct-a');
  reads.length = 0;
  assert.equal(replacementView('acct-a').custody, 'custodian');
  assert.equal(reads.filter((key) => key === REPLACE_PENDING_KEY).length, 1, 'replacementView reads the marker once');
  reads.length = 0;
  assert.ok(unresolvedPreviousSave('acct-a'));
  assert.equal(reads.filter((key) => key === REPLACE_PENDING_KEY).length, 1, 'unresolvedPreviousSave reads it once');
  reads.length = 0;
  assert.equal(replacementCustody('acct-b'), 'other');
  assert.equal(reads.filter((key) => key === REPLACE_PENDING_KEY).length, 1);
});

test('a record that is swapped for another one after it was read is not used to restore anything', () => {
  unsettled('acct-a', 'acct-a');
  const now = new Map(store);
  const real = store.get(REPLACE_PENDING_KEY)!;
  const other = JSON.parse(real); other.by = 'acct-b'; other.owner = 'acct-b';
  let marketReads = 0;
  readOverride = (key) => key === REPLACE_PENDING_KEY && ++marketReads > 1 ? JSON.stringify(other) : undefined;
  assert.equal(recoverReplacement('acct-a'), false, 'the second look at the marker differs: nothing is written');
  readOverride = null;
  identical(now);
  assert.equal(unlocks.length, 0);
});

test('every path that unlocks play had a verified coherent state at that moment', async () => {
  // 1. A successful replacement: the complete new state.
  seed();
  applyCloudSave('acct-a', cloudV4());
  assert.equal(unlocks.length, 1);
  const fresh = new Map(unlocks[0]); fresh.delete(EVID);
  assert.deepEqual([JSON.parse(fresh.get(C.STORAGE_KEY)!).totalGoals, fresh.get(C.LAYOUT_STORAGE_KEY), fresh.get(SAVE_REVISION_KEY), JSON.parse(fresh.get(CLOUD_META_KEY)!).version], [9000, 'layout-cloud', '9', 4]);
  assert.equal(fresh.has(C.BACKUP_STORAGE_KEY) || fresh.has(C.TUTORIAL_STORAGE_KEY), false);
  // 2. A rollback that worked: the exact previous state.
  const before = seed();
  failWrite = failOnce(CLOUD_META_KEY);
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
  failWrite = null;
  assert.equal(unlocks.length, 1);
  const restoredAtUnlock = new Map(unlocks[0]); restoredAtUnlock.delete(REPLACE_PENDING_KEY); restoredAtUnlock.delete(EVID);
  assert.deepEqual([...restoredAtUnlock.entries()].sort(), [...before.entries()].sort());
  // 3. A rollback that did not work, and a restore that does not work yet: no unlock at all.
  seed();
  failWrite = (_key, count) => count > 3;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  assert.equal(recoverReplacement('acct-a'), false);
  assert.equal(unlocks.length, 0);
  // 4. The restore once the storage works: the exact previous state.
  failWrite = null;
  const beforeAgain = new Map(store);
  const oldGame = JSON.parse(store.get(REPLACE_PENDING_KEY)!).previous[C.STORAGE_KEY];
  assert.equal(recoverReplacement('acct-a'), true);
  assert.equal(unlocks.length, 1);
  assert.equal(unlocks[0].get(C.STORAGE_KEY), oldGame);
  assert.equal(unlocks[0].get(SAVE_REVISION_KEY), '8');
  assert.equal(unlocks[0].get(CLOUD_META_KEY), OLD_META);
  void beforeAgain;
});

test('a write by another tab at the moment the marker goes is noticed: the marker comes back and the restore can be retried', () => {
  unsettled('acct-a', 'acct-a');
  const oldGame = JSON.parse(store.get(REPLACE_PENDING_KEY)!).previous[C.STORAGE_KEY];
  let fired = false;
  onRemove = (key) => { if (key === REPLACE_PENDING_KEY && !fired) { fired = true; store.set(C.STORAGE_KEY, game(1111)); } };
  assert.equal(recoverReplacement('acct-a'), false);
  assert.equal(store.has(REPLACE_PENDING_KEY), true, 'locked again');
  assert.equal(cloudReplacementUnresolved(), true);
  onRemove = null;
  assert.equal(recoverReplacement('acct-a'), true, 'the retry brings the exact old state back');
  assert.equal(store.get(C.STORAGE_KEY), oldGame);
});

test('no way to just drop the record: nothing exported removes it, and the screen offers no such action', async () => {
  const exported = Object.keys(sync);
  assert.equal(exported.some((name) => /discard/i.test(name)), false);
  const gate = await (await import('node:fs/promises')).readFile(new URL('../app/account-gate.tsx', import.meta.url), 'utf8');
  assert.equal(/discard|replaceDiscard/i.test(gate), false);
});

// Finalization: one invariant for the successful exchange, the automatic rollback and the explicit recovery.
const MARK = REPLACE_PENDING_KEY;
/** After the marker was taken away, the first read of the game key runs `action` (a late read failure or a late write by another tab). */
const afterMarkerGone = (action: () => void) => { let armed = true, seen = false; onRead = (key) => { if (store.has(MARK)) seen = true; if (armed && seen && key === C.STORAGE_KEY && !store.has(MARK)) { armed = false; action(); } }; };

test('finalization, exchange: the state changes right after the marker went: the record comes back, the old save is restored and verified', () => {
  const before = seed();
  afterMarkerGone(() => store.set(C.STORAGE_KEY, game(4242)));   // another tab writes after the marker was removed
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
  onRead = null;
  identical(before);
  assert.equal(store.has(MARK), false);
  assert.equal(unlocks.length >= 1, true);
});

test('finalization, exchange: the marker cannot be put back after a late failure: this page stays locked, no unlock without proof', () => {
  seed();
  // The readback after the removal fails, and so does every later read of the marker: nothing can be proven or restored.
  let after = false;
  onRemove = (key) => { if (key === MARK) after = true; };
  onRead = (key) => { if (after && (key === C.STORAGE_KEY || key === MARK)) throw new DOMException('Access denied', 'SecurityError'); };
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  onRead = null; onRemove = null;
  assert.equal(localPersistenceSuspended(), true, 'this page does not save, load or upload');
  // Candid limit: nothing could be written or read, so no record could be kept; only this page is locked until it reloads.
  assert.equal(store.has(MARK), false);
});

test('finalization, exchange: a late read failure with a working storage: this transaction\'s record comes back, the restore runs under it and the old save is verified', () => {
  const before = seed();
  let thrown = 0;
  afterMarkerGone(() => { thrown++; throw new DOMException('Access denied', 'SecurityError'); });
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
  onRead = null;
  assert.equal(thrown, 1);
  identical(before);
  assert.equal(writes.filter((k) => k === MARK).length >= 2, true, 'the record was written back before the restore');
  resumeLocalPersistence();
  assert.equal(localPersistenceSuspended(), false, 'unlocked only because the old state is verified');
});

test('finalization, exchange: a removal that does not take effect keeps the record and the lock, also after a reload', () => {
  seed();
  blockRemove = (key) => key === MARK;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  blockRemove = null;
  assert.equal(store.has(MARK), true);
  assert.equal(unlocks.length, 0, 'nothing was ever unlocked');
  resumeLocalPersistence();
  assert.equal(localPersistenceSuspended(), true, 'the storage alone keeps play and uploads locked');
  assert.equal(recoverReplacement('acct-a'), true, 'and the exact old save is recoverable once the storage works');
  assert.equal(JSON.parse(store.get(C.STORAGE_KEY)!).totalGoals, 1000);
});

test('finalization, recovery: an ineffective removal or a late change keeps the record; a different record is never removed or overwritten', () => {
  unsettled('acct-a', 'acct-a');
  const own = store.get(MARK)!;
  blockRemove = (key) => key === MARK;
  assert.equal(recoverReplacement('acct-a'), false);
  blockRemove = null;
  assert.equal(store.get(MARK), own, 'the record is untouched');
  // A different transaction's record shows up right after our marker went.
  const foreign = JSON.stringify({ v: 3, other: 'transaction' });
  let swapped = false;
  onRemove = (key) => { if (key === MARK && !swapped) { swapped = true; setTimeout(() => {}, 0); } };
  afterMarkerGone(() => { store.set(MARK, foreign); store.set(C.STORAGE_KEY, game(5)); });
  assert.equal(recoverReplacement('acct-a'), false);
  onRead = null; onRemove = null;
  assert.equal(store.get(MARK), foreign, 'the other transaction\'s record is neither removed nor overwritten');
});

test('finalization, exchange: a different transaction\'s record that appears at the end is never overwritten, and its data is not rolled back over', () => {
  seed();
  const foreign = JSON.stringify({ v: 3, other: 'transaction' });
  afterMarkerGone(() => { store.set(MARK, foreign); store.set(C.STORAGE_KEY, game(7)); });
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  onRead = null;
  assert.equal(store.get(MARK), foreign);
  assert.equal(JSON.parse(store.get(C.STORAGE_KEY)!).totalGoals, 7, 'the other transaction\'s state is not overwritten by our rollback');
  assert.equal(localPersistenceSuspended(), true);
});

// Cleanup before the first write: only what is provably this call's own record may be removed.
const FOREIGN = JSON.stringify({ v: 3, other: 'transaction' });
const markRemovals = () => removals.filter((k) => k === MARK).length;

test('pre-write: a read failure before anything was written touches nothing, the marker key included', () => {
  const before = seed();
  unreadable = C.STORAGE_KEY;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
  unreadable = null;
  assert.equal(writes.length, 0);
  assert.equal(markRemovals(), 0, 'no removeItem on the marker: the write was never attempted');
  identical(before);
});

test('pre-write: a marker that another tab installed since the check is preserved, nothing is written, play stays locked', () => {
  seed();
  onRead = (key) => { if (key === CLOUD_META_KEY && !store.has(MARK)) store.set(MARK, FOREIGN); };
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  onRead = null;
  assert.equal(store.get(MARK), FOREIGN);
  assert.equal(writes.length, 0);
  assert.equal(markRemovals(), 0);
  assert.equal(cloudReplacementUnresolved(), true);
});

test('pre-write: a marker that cannot be read at write time is unknown, not absent: nothing written, nothing removed', () => {
  seed();
  let markReads = 0;
  onRead = (key) => { if (key === MARK && ++markReads === 2) throw new DOMException('Access denied', 'SecurityError'); };
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  onRead = null;
  assert.equal(writes.length, 0);
  assert.equal(markRemovals(), 0);
});

test('pre-write: the write fails while a different record appeared: that record is neither removed nor overwritten', () => {
  seed();
  failWrite = (key) => { if (key === MARK) { store.set(MARK, FOREIGN); return true; } return false; };
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  failWrite = null;
  assert.equal(store.get(MARK), FOREIGN);
  assert.equal(markRemovals(), 0);
});

test('pre-write: a readback that does not show our record proves no ownership: the marker is kept and play stays locked', () => {
  seed();
  readOverride = (key) => (key === MARK && writes.includes(MARK) ? FOREIGN : undefined);
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  readOverride = null;
  assert.equal(markRemovals(), 0, 'not removed without proof that it is ours');
  assert.equal(store.has(MARK), true);
  assert.equal(cloudReplacementUnresolved(), true);
});

test('pre-write: our own cut off or exact record is cleaned up (the only removals allowed); everything else stays', () => {
  const before = seed();
  failWrite = (key) => key === MARK;   // throws, nothing stored: absent, nothing to remove
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
  failWrite = null;
  assert.equal(markRemovals(), 0, 'absent marker: no removal at all');
  truncateKey = MARK;                  // a cut off prefix of our own record
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(true));
  truncateKey = null;
  assert.equal(markRemovals(), 1, 'exactly one removal: the verified prefix of our own record');
  identical(before);
});

// ---- Round: the evidence of an unverified replacement survives a storage failure right after the marker went ----
test('evidence: the storage dies right after the marker was removed: after a reload the record comes back and the exact old save is recoverable', async () => {
  const before = seed();
  const oldSave = unresolvedPreviousSave; void oldSave;
  let gone = false;
  onRemove = (key) => { if (key === MARK) gone = true; };
  // After the removal nothing can be read back (the page cannot verify), but the evidence copy was written before.
  onRead = (key) => { if (gone && (key === C.STORAGE_KEY || key === MARK)) throw new DOMException('Access denied', 'SecurityError'); };
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), isRestored(false));
  onRead = null; onRemove = null;
  assert.equal(localPersistenceSuspended(), true);
  assert.equal(store.has(EVID), true, 'the evidence copy is still in the storage');
  // Reload: storage works again, fresh module, nothing in memory.
  const reloaded = await (import(`../app/cloud-sync.ts?${'evid1'}`) as Promise<typeof sync>);
  assert.equal(reloaded.cloudReplacementUnresolved(), true, 'a reloaded tab neither plays nor uploads');
  const prev = reloaded.unresolvedPreviousSave('acct-a');
  assert.equal(JSON.parse(prev![C.STORAGE_KEY]!).totalGoals, 1000, 'the exact old save is available through recovery');
  assert.equal(store.has(MARK), true, 'the record was put back as the marker');
  assert.equal(reloaded.replacementCustody('guest-or-other'), 'other');
  assert.equal(reloaded.replacementView(null).previous, null, 'a guest sees nothing of it');
  assert.equal(reloaded.recoverReplacement('acct-a'), true);
  identical(before);
  assert.equal(store.has(EVID), false);
  assert.equal(reloaded.cloudReplacementUnresolved(), false);
});

test('evidence: an already open second tab with only the evidence copy stays locked: no save, no upload', async () => {
  seed();
  store.set(EVID, 'x');   // a marker is gone, the evidence is there (content not even parseable)
  assert.equal(cloudReplacementUnresolved(), true);
  assert.equal(localPersistenceSuspended(), true);
  const result = tabB.persistLocalGame({ goals: 5 } as never);
  assert.equal(result, 'suspended');
  assert.equal(store.get(C.STORAGE_KEY), game(1000), 'nothing written');
  store.delete(EVID);
});

test('evidence: no evidence copy can be kept, no removal of the marker: still locked, nothing lost', () => {
  const before = seed();
  failWrite = (key) => key === EVID;
  assert.throws(() => applyCloudSave('acct-a', cloudV4()), (e: unknown) => e instanceof CloudApplyError);
  failWrite = null;
  assert.equal(unlocks.length, 0, 'the marker was never removed without evidence');
  assert.equal(store.has(MARK), true);
  assert.equal(recoverReplacement('acct-a'), true, 'once the storage works the old save comes back');
  assert.equal(JSON.parse(store.get(C.STORAGE_KEY)!).totalGoals, 1000);
  void before;
});

test('evidence: normal replacement and reload control: unlocked, no marker, no evidence', async () => {
  seed();
  applyCloudSave('acct-a', cloudV4());
  const reloaded = await (import(`../app/cloud-sync.ts?${'evid2'}`) as Promise<typeof sync>);
  assert.equal(reloaded.cloudReplacementUnresolved(), false);
  assert.equal(store.has(MARK) || store.has(EVID), false);
  assert.equal(JSON.parse(store.get(C.STORAGE_KEY)!).totalGoals, 9000);
});
