// The save contract (docs/save-coordination.md): the shared save changes only inside the save lock; progress that cannot be
// committed waits in the tab's own slot and survives a busy lock and a closed page; nothing reports "saved" that is not committed.
import assert from 'node:assert/strict';
import test from 'node:test';
// Node 24 has its own Web Locks: a test sets the locks it means, and «no Web Locks» has to mean none.
if (globalThis.navigator) Object.defineProperty(globalThis.navigator, 'locks', { value: undefined, configurable: true });

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
});
const { STORAGE_KEY, BACKUP_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY } = await import('../app/game/constants.ts');
const storage = await import('../app/game/storage.ts');
const writer = await import('../app/game/save-writer.ts');
const { pendingSaveKey, SAVE_OWNER_META_KEY, readPendingSlots } = await import('../app/game/pending-save.ts');
const { SAVE_REVISION_KEY, SAVE_WRITER_KEY, readSaveRevision } = await import('../app/game/save-revision.ts');
const { CLOUD_META_KEY } = await import('../app/cloud-sync.ts');
const { importSaveKeys, readImportRecovery } = await import('../app/game/save-export.ts');
const { runSerializedReplacement } = await import('../app/game/save-lock.ts');

const game = (totalGoals: number, lastSaved = Date.now()) => {
  const value = storage.initialGame();
  value.goals = value.totalGoals = totalGoals;
  value.lastSaved = lastSaved;
  return value;
};
const raw = (totalGoals: number) => JSON.stringify(game(totalGoals));
const mainGoals = () => JSON.parse(store.get(STORAGE_KEY) ?? 'null')?.totalGoals ?? null;
const ownSlot = () => store.get(pendingSaveKey(storage.TAB_ID));
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Fake Web Locks: the save lock is free or held by another tab; tab locks of `alive` tabs are held. */
function fakeLocks(state: { saveHeld: boolean; alive: string[] }) {
  return {
    request: (name: string, options: { ifAvailable?: boolean }, cb: (lock: unknown) => unknown) => {
      if (name.startsWith('goal-clicker-tab:')) return new Promise(() => {});
      if (state.saveHeld) return options.ifAvailable ? Promise.resolve().then(() => cb(null)) : new Promise(() => {});
      return Promise.resolve().then(() => cb({ name }));
    },
    query: async () => ({ held: [{ name: 'goal-clicker-save' }, ...state.alive.map((tab) => ({ name: `goal-clicker-tab:${tab}` }))] }),
  };
}
type Intent = { ticket: string; tab: string; base: number };
const memoryFence = (failWrites = false) => { let intent: Intent | null = null; let writes = 0; return { read: async () => intent, write: async (next: Intent) => { writes++; if (failWrites) throw new DOMException('quota', 'QuotaExceededError'); intent = next; }, get intent() { return intent; }, get writes() { return writes; } }; };

function start(entries: Record<string, string> = {}, owner: string | null = null) {
  store.clear();
  for (const [k, v] of Object.entries(entries)) store.set(k, v);
  if (owner) store.set(SAVE_OWNER_META_KEY, JSON.stringify({ userId: owner }));
  storage.resetLocalSaveCache();
  storage.markLocalSaveLoaded();
}
const results = () => { const seen: string[] = []; return { seen, on: (r: string) => { seen.push(r); } }; };

test('the owner key of a slot is the cloud metadata key', () => {
  assert.equal(SAVE_OWNER_META_KEY, CLOUD_META_KEY);
});

for (const owner of [null, 'user-1']) {
  const who = owner ? 'account' : 'guest';

  test(`${who}: with the lock free an autosave stores its intent first, commits, writes its ticket last and leaves no slot`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const fence = memoryFence();
    writer.setSaveWriterDeps({ locks: fakeLocks({ saveHeld: false, alive: [] }) as never, fence });
    const r = results();
    writer.saveDurably(game(105), r.on);
    await flush();
    assert.deepEqual(r.seen, ['saved']);
    assert.equal(mainGoals(), 105);
    assert.equal(fence.intent?.base, 3, 'the intent was stored before the commit, from revision 3');
    assert.equal(store.get('goalClickerSaveTicketV1'), fence.intent?.ticket, 'the ticket is the last write');
    assert.equal(ownSlot(), undefined);
  });

  test(`${who}: while another tab holds the lock the autosave keeps its game in its own slot and never says saved`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const before = store.get(STORAGE_KEY);
    const locks = { saveHeld: true, alive: [] as string[] };
    writer.setSaveWriterDeps({ locks: fakeLocks(locks) as never, fence: memoryFence() });
    const r = results();
    writer.saveDurably(game(105), r.on);
    await flush();
    assert.deepEqual(r.seen, [], 'pending is silent');
    assert.equal(store.get(STORAGE_KEY), before, 'the shared save is untouched');
    const slot = JSON.parse(ownSlot()!);
    assert.equal(slot.base, 3); assert.equal(slot.owner, owner); assert.equal(JSON.parse(slot.game).totalGoals, 105);
    // The lock is free again: the next tick commits and the slot goes.
    locks.saveHeld = false;
    writer.saveDurably(game(107), r.on);
    await flush();
    assert.deepEqual(r.seen, ['saved']);
    assert.equal(mainGoals(), 107);
    assert.equal(ownSlot(), undefined);
  });

  test(`${who}: page exit keeps the game in the slot before asking for the lock; the next start loads it`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    writer.setSaveWriterDeps({ locks: fakeLocks({ saveHeld: true, alive: [] }) as never, fence: memoryFence() });
    writer.saveDurably(game(110), () => {}, { keepFirst: true });
    // Synchronously, before any lock answer: the slot is there (the page may be gone right now).
    assert.equal(JSON.parse(JSON.parse(ownSlot()!).game).totalGoals, 110);
    assert.equal(mainGoals(), 100);
    // The next start of this browser (any tab) loads the slot: nothing was committed on top of its revision.
    const loaded = storage.readStoredGame();
    assert.equal(loaded.saved?.totalGoals, 110);
    assert.equal(loaded.recovered, false);
    // The tab that started from the slot is not sent back to load it again (no reload loop); its next commit takes the slot over.
    storage.markLocalSaveLoaded();
    store.delete(SAVE_WRITER_KEY);
    assert.equal(storage.claimLocalSave(), 'ok');
    assert.equal(storage.persistLocalGame(game(111)), 'saved');
    assert.equal(mainGoals(), 111);
  });

  test(`${who}: a slot of another account or on top of an older revision is not loaded at the start`, () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '5' }, owner);
    store.set(pendingSaveKey('other-account'), JSON.stringify({ v: 1, tab: 'other-account', base: 5, owner: owner ? null : 'user-9', at: 1, game: raw(900) }));
    store.set(pendingSaveKey('older'), JSON.stringify({ v: 1, tab: 'older', base: 4, owner, at: 1, game: raw(900) }));
    assert.equal(storage.readStoredGame().saved?.totalGoals, 100);
  });

  test(`${who}: a commit or claim never writes over another tab's slot that is ahead on the same revision`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '5' }, owner);
    store.set(pendingSaveKey('tab-n'), JSON.stringify({ v: 1, tab: 'tab-n', base: 5, owner, at: 1, game: raw(905) }));
    assert.equal(storage.claimLocalSave(), 'stale');
    assert.equal(storage.persistLocalGame(game(150)), 'stale');
    assert.equal(mainGoals(), 100);
  });

  test(`${who}: a busy lock with an unconfirmed fence is a pending save too, never a write`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const fence = { read: async () => ({ ticket: 'not-arrived', tab: 'tab-x', base: 3 }), write: async () => {} };
    writer.setSaveWriterDeps({ locks: fakeLocks({ saveHeld: false, alive: ['tab-x'] }) as never, fence });
    const r = results();
    writer.saveDurably(game(105), r.on);
    await flush();
    assert.deepEqual(r.seen, []);
    assert.equal(mainGoals(), 100);
    assert.equal(JSON.parse(JSON.parse(ownSlot()!).game).totalGoals, 105);
  });

  test(`${who}: a closed tab's slot overtaken by an import becomes the import's restore copy; covered slots go, live tabs' slots stay`, async () => {
    start({ [STORAGE_KEY]: raw(900), [SAVE_REVISION_KEY]: '5' }, owner);
    // Tab N kept 905 on top of revision 5 while the import held the lock, then closed.
    store.set(pendingSaveKey('tab-n'), JSON.stringify({ v: 1, tab: 'tab-n', base: 5, owner, at: 1, game: raw(905) }));
    store.set(pendingSaveKey('tab-live'), JSON.stringify({ v: 1, tab: 'tab-live', base: 5, owner, at: 1, game: raw(906) }));
    store.set(pendingSaveKey('tab-old'), JSON.stringify({ v: 1, tab: 'tab-old', base: 5, owner, at: 1, game: raw(800) }));
    // The import (inside the lock) keeps the screen (900) as its copy and records revision 5.
    const fence = memoryFence();
    const locks = fakeLocks({ saveHeld: false, alive: ['tab-live'] });
    const out = await runSerializedReplacement(() => importSaveKeys(localStorage, { [STORAGE_KEY]: raw(100) }, { currentGame: game(900), owner, isStale: storage.localSaveIsStale, revision: readSaveRevision(localStorage) }), () => 'ok', locks as never, 10_000, fence);
    assert.deepEqual(out, { ok: true });
    assert.equal(mainGoals(), 100);
    await writer.settleClosedTabSlots(locks as never);
    const copy = readImportRecovery(localStorage, owner);
    assert.equal(JSON.parse(copy!.keys[STORAGE_KEY]!).totalGoals, 905, 'the newest progress before the import is the copy');
    assert.equal(store.get(pendingSaveKey('tab-n')), undefined);
    assert.equal(store.get(pendingSaveKey('tab-old')), undefined, 'covered by the copy');
    assert.ok(store.get(pendingSaveKey('tab-live')), 'a live tab keeps its slot');
    // The overtaken slot is not loaded at the start: the import stays the game.
    storage.markLocalSaveLoaded();
    assert.equal(storage.readStoredGame().saved?.totalGoals, 100);
  });
}

for (const owner of [null, 'user-1']) {
  test(`${owner ? 'account' : 'guest'}: a slot overtaken by a restore becomes the restore's copy even when the restored game is bigger`, async () => {
    // The import (100) is the game, its copy is 900. Tab N played 105 on top of revision 7 and closed while the restore ran.
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '7' }, owner);
    store.set(IMPORT_RECOVERY_STORAGE_KEY, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), owner, keys: { [STORAGE_KEY]: raw(900) }, revision: 6 }));
    store.set(pendingSaveKey('tab-n'), JSON.stringify({ v: 1, tab: 'tab-n', base: 7, owner, at: 1, game: raw(105) }));
    const { restoreImportRecovery, readImportRecoveryRaw } = await import('../app/game/save-export.ts');
    const locks = fakeLocks({ saveHeld: false, alive: [] });
    const out = await runSerializedReplacement(() => restoreImportRecovery(localStorage, { currentGame: game(100), owner, isStale: storage.localSaveIsStale, revision: readSaveRevision(localStorage), confirmedRaw: readImportRecoveryRaw(localStorage)! }), () => 'ok', locks as never, 10_000, memoryFence());
    assert.deepEqual(out, { ok: true });
    assert.equal(mainGoals(), 900);
    await writer.settleClosedTabSlots(locks as never);
    assert.equal(JSON.parse(readImportRecovery(localStorage, owner)!.keys[STORAGE_KEY]!).totalGoals, 105, 'the way back holds N\'s newest progress');
    assert.equal(store.get(pendingSaveKey('tab-n')), undefined);
  });
}

for (const owner of [null, 'user-1']) {
  const who = owner ? 'account' : 'guest';
  test(`${who}: an IndexedDB intent write that fails stops the commit before its first write: pending, never saved`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const before = new Map(store);
    const fence = memoryFence(true);
    writer.setSaveWriterDeps({ locks: fakeLocks({ saveHeld: false, alive: [] }) as never, fence });
    const r = results();
    writer.saveDurably(game(105), r.on);
    await flush();
    assert.equal(fence.writes, 1);
    assert.deepEqual(r.seen, [], 'not saved, not failed: kept in the slot');
    for (const [key, value] of before) assert.equal(store.get(key), value, `${key} untouched`);
    assert.equal(store.get('goalClickerSaveTicketV1'), undefined);
    assert.equal(JSON.parse(JSON.parse(ownSlot()!).game).totalGoals, 105);
    // The replacement refuses the same way, with zero writes.
    const snapshot = JSON.stringify([...store]);
    assert.deepEqual(await runSerializedReplacement(() => importSaveKeys(localStorage, { [STORAGE_KEY]: raw(50) }, { currentGame: game(105), owner }), () => 'ok', fakeLocks({ saveHeld: false, alive: [] }) as never, 10_000, fence), { ok: false, reason: 'locks-busy', restored: true });
    assert.equal(JSON.stringify([...store]), snapshot);
    // IndexedDB works again: the next tick commits.
    writer.setSaveWriterDeps({ locks: fakeLocks({ saveHeld: false, alive: [] }) as never, fence: memoryFence() });
    writer.saveDurably(game(106), r.on);
    await flush();
    assert.deepEqual(r.seen, ['saved']);
    assert.equal(mainGoals(), 106);
  });

  test(`${who}: the last intent's tab is closed and its ticket never arrived: a revision past its start proves the commit, otherwise a replacement refuses`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const locks = fakeLocks({ saveHeld: false, alive: [] });
    const replace = (fence: unknown) => runSerializedReplacement(() => importSaveKeys(localStorage, { [STORAGE_KEY]: raw(50) }, { currentGame: game(100), owner, isStale: storage.localSaveIsStale }), storage.claimLocalSave, locks as never, 10_000, fence as never);
    const snapshot = JSON.stringify([...store]);
    assert.deepEqual(await replace({ read: async () => ({ ticket: 'lost', tab: 'closed', base: 3 }), write: async () => {} }), { ok: false, reason: 'locks-busy', restored: true });
    assert.equal(JSON.stringify([...store]), snapshot, 'nothing written');
    assert.deepEqual(await replace({ read: async () => ({ ticket: 'lost', tab: 'closed', base: 2 }), write: async () => {} }), { ok: true });
  });
}

test('without Web Locks every save writes right away as before (replacements are refused there)', async () => {
  start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' });
  writer.setSaveWriterDeps({ locks: undefined, fence: null });
  const r = results();
  writer.saveDurably(game(120), r.on, { keepFirst: true });
  assert.deepEqual(r.seen, ['saved']);
  assert.equal(mainGoals(), 120);
  assert.equal(ownSlot(), undefined);
  assert.deepEqual(await runSerializedReplacement(() => ({ ok: true }), () => 'ok', undefined, 10, null), { ok: false, reason: 'locks-unavailable', restored: true });
});

test('a lock request that fails still saves (the old way); a background tab keeps no slot', async () => {
  start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' });
  writer.setSaveWriterDeps({ locks: { request: () => Promise.reject(new Error('denied')) } as never, fence: memoryFence() });
  const r = results();
  writer.saveDurably(game(130), r.on);
  await flush();
  assert.deepEqual(r.seen, ['saved']);
  store.set(SAVE_WRITER_KEY, JSON.stringify({ id: 'someone-else', at: Date.now() }));
  writer.setSaveWriterDeps({ locks: fakeLocks({ saveHeld: true, alive: [] }) as never, fence: memoryFence() });
  writer.saveDurably(game(140), r.on, { keepFirst: true });
  assert.equal(r.seen.at(-1), 'other-tab');
  assert.equal(ownSlot(), undefined);
  assert.equal(readPendingSlots(localStorage).length, 0);
  writer.setSaveWriterDeps(null);
});

test('a slot written after a commit started stays; only the committed one is removed', async () => {
  start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' });
  let release: (() => void) | null = null;
  const locks = {
    request: (_n: string, _o: unknown, cb: (lock: unknown) => unknown) => new Promise((resolve) => { release = () => resolve(cb({})); }),
    query: async () => ({ held: [] }),
  };
  writer.setSaveWriterDeps({ locks: locks as never, fence: memoryFence() });
  writer.saveDurably(game(150), () => {}, { keepFirst: true });
  release!();
  await flush();
  assert.equal(mainGoals(), 150);
  assert.equal(ownSlot(), undefined);
  writer.saveDurably(game(160), () => {}, { keepFirst: true });
  const pending = ownSlot();
  // The page closes again before the lock answers: the newer slot stays for the next start.
  assert.equal(JSON.parse(JSON.parse(pending!).game).totalGoals, 160);
  writer.setSaveWriterDeps(null);
});
