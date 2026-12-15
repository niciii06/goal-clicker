// Save file import (#100) together with the interrupted cloud replacement (#105): the verified import copy, the recovery
// record, the lock, the evidence copy and sign out, on one shared in memory storage with the real save code.
// Synthetic saves and synthetic accounts only. Several "documents" are the same modules imported under other query strings.
import assert from 'node:assert/strict';
import test from 'node:test';

const store = new Map<string, string>();
let failWrite: ((key: string, value: string) => boolean) | null = null;
let fetchCalls = 0;
const target = new EventTarget();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (failWrite?.(k, String(v))) throw new DOMException('Quota exceeded', 'QuotaExceededError'); store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
  window: Object.assign(target, { setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout }),
  document: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: 'visible' },
  fetch: async () => { fetchCalls++; return new Response('{}', { status: 500 }); },
});
const C = await import('../app/game/constants.ts');
const sync = await import('../app/cloud-sync.ts');
const { applyCloudSave, CloudApplyError, CloudSync, cloudReplacementUnresolved, recoverReplacement, replacementView, replacementCustody, clearLocalAccountData, CLOUD_META_KEY, markCloudMetaPlayed, REPLACE_PENDING_KEY } = sync;
const { SAVE_REVISION_KEY } = await import('../app/game/save-revision.ts');
const { SYNCED_SAVE_KEYS, hashText } = await import('../app/cloud-save-rules.ts');
const { initialGame, resumeLocalPersistence } = await import('../app/game/storage.ts');
const { localPersistenceSuspended } = await import('../app/game/persistence.ts');
const { buildSaveFile, importSaveKeys, parseSaveFile, readImportRecovery, restoreImportRecovery } = await import('../app/game/save-export.ts');
const documentModule = (name: string) => import(`../app/game/storage.ts?doc=${name}`) as Promise<typeof import('../app/game/storage.ts')>;
const tabB = await documentModule('b');

const EVID = 'goalClickerCloudReplaceEvidenceV1';
const IMPORT = C.IMPORT_RECOVERY_STORAGE_KEY;
const game = (totalGoals: number, extra: Record<string, unknown> = {}) => ({ ...initialGame(), goals: totalGoals, totalGoals, clicks: Math.max(1, Math.floor(totalGoals / 10)), ...extra });
const raw = (value: unknown) => JSON.stringify(value);
const goalsOf = (key: string) => (JSON.parse(store.get(key) ?? 'null') as { totalGoals?: number } | null)?.totalGoals;
const META = (userId: string) => JSON.stringify({ userId, version: 3, hash: 'old-hash', played: true });
const A = game(1000, { seasons: 3 }), B = game(5000, { seasons: 4, clicks: 777 }), CC = game(40, { seasons: 1 }), D = game(9000, { seasons: 5 });
const cloudD = () => ({ version: 4, updatedAt: null, active: true, activeVersion: 4, keys: { [C.STORAGE_KEY]: raw(D), [C.LAYOUT_STORAGE_KEY]: '["d"]' } });
const importFile = (keys: Record<string, string>) => { const parsed = parseSaveFile(JSON.stringify(buildSaveFile(keys))); assert.ok(parsed.ok, parsed.ok ? '' : parsed.error); return parsed.keys; };
const ownerOptions = (owner: string | null, currentGame: unknown) => ({ currentGame, owner, extraKeys: [CLOUD_META_KEY], afterWrite: markCloudMetaPlayed });

function reset(owner: string | null = 'acct-a') {
  store.clear(); failWrite = null; fetchCalls = 0; resumeLocalPersistence();
  store.set(C.STORAGE_KEY, raw(A));
  store.set(C.BACKUP_STORAGE_KEY, raw(game(900)));
  store.set(C.LAYOUT_STORAGE_KEY, '["a"]');
  store.set(SAVE_REVISION_KEY, '8');
  if (owner) store.set(CLOUD_META_KEY, META(owner));
}
const snapshot = () => new Map(store);
const withoutLock = (map: Map<string, string>) => { const copy = new Map(map); copy.delete(REPLACE_PENDING_KEY); copy.delete(EVID); return [...copy.entries()].sort(); };
const importAsOwner = (owner: string | null) => assert.deepEqual(importSaveKeys(localStorage, importFile({ [C.STORAGE_KEY]: raw(CC), [C.LAYOUT_STORAGE_KEY]: '["c"]' }), ownerOptions(owner, B)), { ok: true });

test('import C while B is on screen, then a newer cloud save D of the same owner: B stays the visible, restorable copy', () => {
  reset();
  importAsOwner('acct-a');
  const copyText = store.get(IMPORT)!;
  assert.ok(copyText);
  assert.equal(readImportRecovery(localStorage, 'acct-a')!.summary.totalGoals, 5000, 'the copy is B');
  applyCloudSave('acct-a', cloudD());
  assert.equal(goalsOf(C.STORAGE_KEY), 9000, 'D is the game now');
  assert.equal(store.get(IMPORT), copyText, 'the copy of B is byte for byte untouched');
  assert.equal(readImportRecovery(localStorage, 'acct-a')!.summary.totalGoals, 5000, 'and still offered to its owner');
  assert.equal(readImportRecovery(localStorage, 'acct-b'), null, 'never to another account');
  assert.equal(readImportRecovery(localStorage, null), null, 'never to a guest');
  assert.equal(store.has(REPLACE_PENDING_KEY) || store.has(EVID), false, 'settled: no record, no evidence');
  assert.equal(cloudReplacementUnresolved(), false);
  // The restore still works after the replacement: B comes back with its companion keys.
  assert.deepEqual(restoreImportRecovery(localStorage, { ...ownerOptions('acct-a', D) }), { ok: true });
  assert.equal(goalsOf(C.STORAGE_KEY), 5000);
});

test('a copy that is not this owner\'s (guest or another account) goes on a successful replacement but stays in the record', () => {
  for (const copyOwner of [null, 'acct-b']) {
    reset();
    importSaveKeys(localStorage, importFile({ [C.STORAGE_KEY]: raw(CC) }), { ...ownerOptions(copyOwner, B), extraKeys: [] });
    const copyText = store.get(IMPORT)!;
    assert.equal(readImportRecovery(localStorage, copyOwner)!.summary.totalGoals, 5000);
    applyCloudSave('acct-a', cloudD());
    assert.equal(store.has(IMPORT), false, `a copy of ${copyOwner ?? 'a guest'} is not carried into this account`);
    void copyText;
  }
  // Rolled back, the foreign copy is exactly back (it was part of the record).
  reset();
  importSaveKeys(localStorage, importFile({ [C.STORAGE_KEY]: raw(CC) }), { ...ownerOptions(null, B), extraKeys: [] });
  const before = snapshot();
  failWrite = (key) => key === CLOUD_META_KEY;
  assert.throws(() => applyCloudSave('acct-a', cloudD()), (e: unknown) => e instanceof CloudApplyError && e.restored === true);
  failWrite = null;
  assert.deepEqual([...store.entries()].sort(), [...before.entries()].sort(), 'every key, the copy included, is byte for byte what it was');
});

test('a late failure of the evidence write with the copy present: locked in both tabs, no upload, exact recovery, then unlock', async () => {
  reset();
  importAsOwner('acct-a');
  const copyText = store.get(IMPORT)!;
  const before = snapshot();
  failWrite = (key) => key === EVID;                    // the evidence copy can never be written
  assert.throws(() => applyCloudSave('acct-a', cloudD()), (e: unknown) => e instanceof CloudApplyError && e.restored === false);
  failWrite = null;
  assert.equal(cloudReplacementUnresolved(), true, 'the marker stays: unresolved');
  assert.equal(store.has(EVID), false);
  assert.equal(store.get(IMPORT), copyText, 'the copy is still there');
  // This tab and the second tab write nothing and upload nothing.
  const state = tabB.initialGame(); state.goals = state.totalGoals = 1234;
  tabB.markLocalSaveLoaded();
  const stored = snapshot();
  assert.equal(tabB.persistLocalGame(state), 'suspended');
  assert.deepEqual([...store.entries()].sort(), [...stored.entries()].sort(), 'the stale tab changed nothing');
  const cloudSync = new CloudSync('acct-a', { onNewerSave: () => {} });
  cloudSync.start();
  assert.equal(await cloudSync.upload(), false);
  assert.equal(fetchCalls, 0, 'no PUT');
  assert.equal(localPersistenceSuspended(), true);
  // Nobody but the owner sees or restores anything.
  for (const who of [null, 'acct-b']) {
    assert.equal(replacementCustody(who), 'other');
    assert.equal(replacementView(who).previous, null);
    assert.equal(recoverReplacement(who), false);
    assert.equal(readImportRecovery(localStorage, who), null);
  }
  assert.equal(cloudReplacementUnresolved(), true, 'still locked after the refused attempts');
  // The owner recovers: exact keys (the import copy and the revision included), and only then the lock goes.
  assert.equal(recoverReplacement('acct-a'), true);
  assert.equal(cloudReplacementUnresolved(), false);
  assert.deepEqual(withoutLock(store), withoutLock(before), 'every key exactly as before the replacement');
  assert.equal(store.get(SAVE_REVISION_KEY), before.get(SAVE_REVISION_KEY), 'the revision is the old one');
  assert.equal(readImportRecovery(localStorage, 'acct-a')!.summary.totalGoals, 5000, 'B is still restorable');
});

test('sign out during the recovery lock keeps all evidence and shows it to nobody else; the owner recovers; a later normal sign out removes the import copy', () => {
  reset();
  importAsOwner('acct-a');
  const before = snapshot();
  failWrite = (key) => key === EVID;
  assert.throws(() => applyCloudSave('acct-a', cloudD()), CloudApplyError);
  failWrite = null;
  const locked = snapshot();
  clearLocalAccountData();                              // sign out under the lock
  assert.deepEqual([...store.entries()].sort(), [...locked.entries()].sort(), 'nothing is destroyed: record, game, meta, copy');
  for (const who of [null, 'acct-b']) {
    assert.equal(replacementView(who).canRestore, false);
    assert.equal(replacementView(who).previous, null);
    assert.equal(readImportRecovery(localStorage, who), null);
    assert.equal(recoverReplacement(who), false);
  }
  assert.deepEqual([...store.entries()].sort(), [...locked.entries()].sort(), 'still untouched after account B and the guest tried');
  assert.equal(replacementView('acct-a').canRestore, true);
  assert.equal(recoverReplacement('acct-a'), true);
  assert.deepEqual(withoutLock(store), withoutLock(before));
  assert.ok(store.get(IMPORT), 'the import copy survives the recovery');
  clearLocalAccountData();                              // the normal sign out, the lock is gone
  assert.equal(store.has(IMPORT), false, 'the import copy is removed from this device');
  assert.equal(store.has(C.STORAGE_KEY) || store.has(CLOUD_META_KEY), false);
});

test('control: a normal replacement without a fault is durable, the copy of the owner stays, no lock remains', () => {
  reset();
  importAsOwner('acct-a');
  const copyText = store.get(IMPORT)!;
  applyCloudSave('acct-a', cloudD());
  assert.equal(goalsOf(C.STORAGE_KEY), 9000);
  assert.equal(store.get(IMPORT), copyText);
  assert.equal(store.has(REPLACE_PENDING_KEY) || store.has(EVID), false);
  assert.notEqual(store.get(SAVE_REVISION_KEY), '8', 'the revision moved');
  assert.equal(localPersistenceSuspended(), false);
});

// ---- Records of earlier versions: an omitted import copy field does not prove the copy was absent ----------------------------------------

const BASE_KEYS = [...SYNCED_SAVE_KEYS, C.BACKUP_STORAGE_KEY, C.RECOVERY_STORAGE_KEY, ...C.LEGACY_STORAGE_KEYS, CLOUD_META_KEY, SAVE_REVISION_KEY];
/** A v3 record exactly as the version before the import copy wrote it: no import copy field, checksum over the base keys only. */
function legacyRecord(previous: Record<string, string | null>, owner = 'acct-a') {
  const prev: Record<string, string | null> = {};
  for (const key of BASE_KEYS) prev[key] = previous[key] ?? null;
  return JSON.stringify({ v: 3, ownership: 'account', owner, by: owner, at: 1, previous: prev, sum: hashText(JSON.stringify(['account', owner, owner, ...BASE_KEYS.map((key) => [key, prev[key]])])) });
}
function midReplacementStorage() {
  reset();
  const old = Object.fromEntries([...store.entries()]);
  // The state a replacement left behind: the cloud game is in, the copy of an import is there.
  store.set(C.STORAGE_KEY, raw(D));
  store.delete(C.BACKUP_STORAGE_KEY);
  store.set(SAVE_REVISION_KEY, '9');
  store.set(IMPORT, raw({ version: 1, savedAt: '2026-01-01T00:00:00.000Z', owner: 'acct-a', keys: { [C.STORAGE_KEY]: raw(B) } }));
  return old;
}

test('a pending v3 record without an import copy field stays valid and recoverable, and the present copy is neither removed nor judged', () => {
  const old = midReplacementStorage();
  store.set(REPLACE_PENDING_KEY, legacyRecord(old));
  const copyText = store.get(IMPORT)!;
  assert.equal(cloudReplacementUnresolved(), true);
  assert.equal(replacementView('acct-a').canRestore, true, 'the record is valid');
  assert.equal(recoverReplacement('acct-a'), true);
  for (const key of BASE_KEYS) assert.equal(store.get(key) ?? null, old[key] ?? null, `${key} is exactly as in the record`);
  assert.equal(store.get(IMPORT), copyText, 'the omitted field proves nothing: the copy is left alone');
  assert.equal(cloudReplacementUnresolved(), false);
});

test('an evidence only v3 record (marker lost) comes back as the marker and recovers the same way', () => {
  const old = midReplacementStorage();
  store.set(EVID, legacyRecord(old));                    // no marker: the storage failed right after it was removed
  const copyText = store.get(IMPORT)!;
  assert.equal(cloudReplacementUnresolved(), true);
  assert.equal(replacementView(null).previous, null);
  assert.equal(replacementView('acct-a').canRestore, true);
  assert.equal(store.get(REPLACE_PENDING_KEY), store.get(EVID), 'the record was put back as the marker');
  assert.equal(recoverReplacement('acct-a'), true);
  for (const key of BASE_KEYS) assert.equal(store.get(key) ?? null, old[key] ?? null);
  assert.equal(store.get(IMPORT), copyText);
  assert.equal(store.has(EVID) || store.has(REPLACE_PENDING_KEY), false);
});

test('a current record states the import copy: absent is verified as absent, present as exactly that text', () => {
  reset();
  // Written by the real code: no copy before, so the record says null and a restore removes a copy that appeared since.
  failWrite = (key) => key === EVID;
  assert.throws(() => applyCloudSave('acct-a', cloudD()), CloudApplyError);
  failWrite = null;
  store.set(IMPORT, raw({ version: 1, savedAt: '2026-01-01T00:00:00.000Z', owner: 'acct-a', keys: { [C.STORAGE_KEY]: raw(B) } }));
  assert.equal(recoverReplacement('acct-a'), true);
  assert.equal(store.has(IMPORT), false, 'the record said: no copy');
  assert.equal(goalsOf(C.STORAGE_KEY), 1000);
});
