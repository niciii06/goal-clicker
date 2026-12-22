// The cloud replacement as a writer of the save contract (docs/save-coordination.md): applyCloudSave runs only inside the save
// lock, after this tab's storage shows the last commit of the other tabs, and never when the intent cannot be stored. Cloud
// identities, the replacement record and uploads stay as they are. Synthetic saves only (guest and account).
import assert from 'node:assert/strict';
import test from 'node:test';

const store = new Map<string, string>();
let writes = 0;
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { writes++; store.set(k, String(v)); },
    removeItem: (k: string) => { writes++; store.delete(k); },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
});
const { STORAGE_KEY, BACKUP_STORAGE_KEY } = await import('../app/game/constants.ts');
const storage = await import('../app/game/storage.ts');
const writer = await import('../app/game/save-writer.ts');
const { pendingSaveKey, SAVE_OWNER_META_KEY } = await import('../app/game/pending-save.ts');
const { SAVE_REVISION_KEY, readSaveRevision } = await import('../app/game/save-revision.ts');
const { SAVE_TICKET_KEY } = await import('../app/game/save-fence.ts');
const { applyCloudSave, CLOUD_META_KEY, planInitialSync, readCloudMeta, readLocalSaveKeys, REPLACE_PENDING_KEY } = await import('../app/cloud-sync.ts');
const { runCloudWriter, withAdoptablePendingGame } = await import('../app/cloud-save-lock.ts');

const game = (totalGoals: number) => { const value = storage.initialGame(); value.goals = value.totalGoals = totalGoals; value.lastSaved = Date.now(); return value; };
const raw = (totalGoals: number) => JSON.stringify(game(totalGoals));
const goalsOf = (text: string | null | undefined) => JSON.parse(text ?? 'null')?.totalGoals ?? null;
const mainGoals = () => goalsOf(store.get(STORAGE_KEY));
const cloud = (goals: number, version = 4) => ({ version, updatedAt: null, active: true, activeVersion: version, keys: { [STORAGE_KEY]: raw(goals) } });
const flush = () => new Promise((resolve) => setTimeout(resolve, 5));
const snapshot = () => new Map(store);
const identical = (before: Map<string, string>) => assert.deepEqual([...store.entries()].sort(), [...before.entries()].sort(), 'every key is what it was');

type Intent = { ticket: string; tab: string; base: number };
const memoryFence = (failWrites = false) => { let intent: Intent | null = null; let fenceWrites = 0; return { read: async () => intent, write: async (next: Intent) => { fenceWrites++; if (failWrites) throw new DOMException('quota', 'QuotaExceededError'); intent = next; }, set intent(next: Intent | null) { intent = next; }, get intent() { return intent; }, get writes() { return fenceWrites; } }; };

/** Web Locks with a real queue: the save lock is granted in order; `alive` tabs hold their tab lock. */
function queueLocks(alive: string[] = []) {
  let held = false;
  const waiting: (() => void)[] = [];
  const release = () => { const next = waiting.shift(); if (next) next(); else held = false; };
  const acquire = (options: { ifAvailable?: boolean; signal?: AbortSignal }) => new Promise<boolean>((resolve) => {
    if (!held) { held = true; resolve(true); return; }
    if (options.ifAvailable) { resolve(false); return; }
    const grant = () => { held = true; resolve(true); };
    waiting.push(grant);
    options.signal?.addEventListener('abort', () => { const at = waiting.indexOf(grant); if (at >= 0) { waiting.splice(at, 1); resolve(false); } });
  });
  return {
    request: async (name: string, options: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => unknown) => {
      if (name.startsWith('goal-clicker-tab:')) return new Promise(() => {});
      const got = await acquire(options);
      if (!got) { if (options.ifAvailable) return cb(null); throw new DOMException('aborted', 'AbortError'); }
      try { return await cb({ name }); } finally { release(); }
    },
    query: async () => ({ held: [...(held ? [{ name: 'goal-clicker-save' }] : []), ...alive.map((tab) => ({ name: `goal-clicker-tab:${tab}` }))] }),
    /** Another tab takes the lock and keeps it until the returned function is called. */
    hold: async () => { await acquire({}); return release; },
  };
}

function start(entries: Record<string, string>, owner: string | null) {
  store.clear();
  for (const [k, v] of Object.entries(entries)) store.set(k, v);
  if (owner) store.set(CLOUD_META_KEY, JSON.stringify({ userId: owner, version: 3, hash: 'h3', played: false }));
  storage.resetLocalSaveCache();
  storage.markLocalSaveLoaded();
  writes = 0;
}

for (const owner of [null, 'user-1']) {
  const who = owner ? 'signed in' : 'guest';
  const user = owner ?? 'user-1';

  test(`${who}: with the lock free the cloud save replaces the local one inside the lock, intent first and ticket last`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const fence = memoryFence();
    const locks = queueLocks();
    const run = await runCloudWriter(() => applyCloudSave(user, cloud(900)), { locks: locks as never, fence, wait: 1000 });
    assert.equal(run.status, 'ran');
    assert.equal(mainGoals(), 900);
    assert.equal(fence.intent?.base, 3, 'the intent names the revision it started from');
    assert.equal(store.get(SAVE_TICKET_KEY), fence.intent?.ticket, 'the ticket is the last write');
    assert.ok(readSaveRevision(localStorage) > 3);
    // Cloud identity unchanged: the account, the version and no leftover replacement record.
    assert.deepEqual({ userId: readCloudMeta(user)?.userId, version: readCloudMeta(user)?.version }, { userId: user, version: 4 });
    assert.equal(store.get(REPLACE_PENDING_KEY), undefined);
  });

  test(`${who}: another tab holds the lock longer than the wait: nothing is decided or written, the result is busy`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const before = snapshot();
    const locks = queueLocks();
    const release = await locks.hold();
    let ran = false;
    const run = await runCloudWriter(() => { ran = true; applyCloudSave(user, cloud(900)); }, { locks: locks as never, fence: memoryFence(), wait: 30 });
    release();
    assert.deepEqual(run, { status: 'busy' });
    assert.equal(ran, false);
    assert.equal(writes, 0);
    identical(before);
  });

  test(`${who}: the IndexedDB intent cannot be written: nothing is replaced and the result is busy, not a success`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const before = snapshot();
    const fence = memoryFence(true);
    let ran = false;
    const run = await runCloudWriter(() => { ran = true; applyCloudSave(user, cloud(900)); }, { locks: queueLocks() as never, fence, wait: 1000 });
    assert.deepEqual(run, { status: 'busy' });
    assert.equal(ran, false);
    assert.equal(fence.writes, 1);
    assert.equal(writes, 0);
    identical(before);
  });

  test(`${who}: the last commit of an open tab has not reached this tab's storage: busy, nothing written`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const before = snapshot();
    const fence = memoryFence();
    fence.intent = { ticket: 'other-ticket', tab: 'tab-other', base: 3 };
    let ran = false;
    const run = await runCloudWriter(() => { ran = true; applyCloudSave(user, cloud(900)); }, { locks: queueLocks(['tab-other']) as never, fence, wait: 5000, storage: localStorage as never });
    assert.deepEqual(run, { status: 'busy' });
    assert.equal(ran, false);
    identical(before);
  });

  test(`${who}: two tabs: the cloud writer waits for the other tab's autosave and decides on the stored result`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const fence = memoryFence();
    const locks = queueLocks();
    const release = await locks.hold();
    let seen: number | null = null;
    const pending = runCloudWriter(() => { seen = mainGoals(); return planInitialSync(readCloudMeta(user), cloud(900), withAdoptablePendingGame(readLocalSaveKeys())); }, { locks: locks as never, fence, wait: 5000 });
    // The other tab commits 150 on top of revision 3 and writes its ticket, then lets go.
    fence.intent = { ticket: 't-other', tab: 'tab-other', base: 3 };
    store.set(STORAGE_KEY, raw(150)); store.set(SAVE_REVISION_KEY, '4'); store.set(SAVE_TICKET_KEY, 't-other');
    release();
    const run = await pending;
    assert.equal(run.status, 'ran');
    assert.equal(seen, 150, 'the decision read the committed game of the other tab');
  });

  test(`${who}: this tab's autosave while the cloud writer holds the lock stays pending (no false "saved"), and nothing is committed over the cloud save`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const fence = memoryFence();
    const locks = queueLocks();
    writer.setSaveWriterDeps({ locks: locks as never, fence });
    const seen: string[] = [];
    let saveTried = false;
    const run = await runCloudWriter(async () => {
      writer.saveDurably(game(120), (result) => { seen.push(String(result)); });
      saveTried = true;
      await flush();
      applyCloudSave(user, cloud(900));
    }, { locks: locks as never, fence, wait: 1000 });
    await flush();
    writer.setSaveWriterDeps(null);
    assert.equal(run.status, 'ran');
    assert.ok(saveTried);
    assert.ok(!seen.includes('saved'), `no save reported success: ${seen.join(',')}`);
    assert.equal(mainGoals(), 900, 'the cloud save is the stored game');
    assert.equal(goalsOf(JSON.parse(store.get(pendingSaveKey(storage.TAB_ID)) ?? 'null')?.game), 120, 'the progress waits in this tab\'s slot');
  });

  test(`${who}: without Web Locks the cloud save is applied exactly as before the contract`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const fence = memoryFence();
    const run = await runCloudWriter(() => applyCloudSave(user, cloud(900)), { locks: undefined, fence, wait: 1000 });
    assert.equal(run.status, 'ran');
    assert.equal(mainGoals(), 900);
    assert.equal(fence.writes, 0, 'no intent without the lock');
  });

  test(`${who}: without IndexedDB the cloud save is applied inside the lock (sign in stays possible)`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const run = await runCloudWriter(() => applyCloudSave(user, cloud(900)), { locks: queueLocks() as never, fence: null, wait: 1000 });
    assert.equal(run.status, 'ran');
    assert.equal(mainGoals(), 900);
  });

  test(`${who}: a failing replacement propagates its error from inside the lock and leaves the previous game`, async () => {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, owner);
    const fence = memoryFence();
    await assert.rejects(runCloudWriter(() => applyCloudSave(user, { version: 4, updatedAt: null, active: true, keys: null }), { locks: queueLocks() as never, fence, wait: 1000 }));
    assert.equal(mainGoals(), 100);
    assert.equal(store.get(SAVE_TICKET_KEY), fence.intent?.ticket, 'the ticket is written also when the body throws');
  });
}

test('signed in: progress a closed tab left in its slot counts for the sign in decision (it is what the start loads)', async () => {
  const { cleanCloudSaveKeys, hashText, serializeCloudSaveKeys } = await import('../app/cloud-save-rules.ts');
  start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, null);
  // The device last synced exactly the stored game (version 3) and was played; the cloud since only collected passive goals.
  const meta = { userId: 'user-1', version: 3, hash: hashText(serializeCloudSaveKeys(cleanCloudSaveKeys(readLocalSaveKeys())!)), played: true };
  store.set(CLOUD_META_KEY, JSON.stringify(meta));
  store.set(pendingSaveKey('tab-closed'), JSON.stringify({ v: 1, tab: 'tab-closed', base: 3, owner: 'user-1', at: Date.now(), game: raw(400) }));
  const passive = { ...cloud(120, 4), activeVersion: 3 };
  const mainOnly = readLocalSaveKeys();
  const withSlot = withAdoptablePendingGame(readLocalSaveKeys());
  assert.equal(goalsOf(mainOnly[STORAGE_KEY]), 100);
  assert.equal(goalsOf(withSlot[STORAGE_KEY]), 400);
  // Before: the stored game alone looks unplayed since the sync, so the cloud save would replace the 400 goals the start loads.
  assert.equal(planInitialSync(meta, passive, mainOnly), 'use-cloud');
  assert.equal(planInitialSync(meta, passive, withSlot), 'keep-local');
  // A slot on an older revision, of another account or behind the stored game is not what the start loads.
  for (const slot of [{ base: 2, owner: 'user-1', goals: 400 }, { base: 3, owner: 'user-2', goals: 400 }, { base: 3, owner: 'user-1', goals: 50 }]) {
    start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, 'user-1');
    store.set(pendingSaveKey('tab-closed'), JSON.stringify({ v: 1, tab: 'tab-closed', base: slot.base, owner: slot.owner, at: Date.now(), game: raw(slot.goals) }));
    assert.equal(goalsOf(withAdoptablePendingGame(readLocalSaveKeys())[STORAGE_KEY]), 100, JSON.stringify(slot));
  }
});

test('the start and the sign in decision pick the same slot', () => {
  start({ [STORAGE_KEY]: raw(100), [SAVE_REVISION_KEY]: '3' }, 'user-1');
  store.set(pendingSaveKey('tab-a'), JSON.stringify({ v: 1, tab: 'tab-a', base: 3, owner: 'user-1', at: Date.now(), game: raw(300) }));
  store.set(pendingSaveKey('tab-b'), JSON.stringify({ v: 1, tab: 'tab-b', base: 3, owner: 'user-1', at: Date.now(), game: raw(350) }));
  const decision = goalsOf(withAdoptablePendingGame(readLocalSaveKeys())[STORAGE_KEY]);
  const loaded = storage.readStoredGame();
  assert.equal(decision, 350);
  assert.equal(loaded.saved?.totalGoals, 350);
});

test('the account screen replaces the save with the cloud save only through the save lock', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../app/account-gate.tsx', import.meta.url), 'utf8');
  const calls = [...source.matchAll(/applyCloudSave\(/g)].map((match) => match.index!);
  assert.equal(calls.length, 3, 'start, choosing the account save, a newer save while playing');
  for (const at of calls) {
    const writer = source.lastIndexOf('runCloudWriter(', at);
    const boundary = Math.max(source.lastIndexOf('useCallback(', at), source.lastIndexOf('onAccount=', at), source.lastIndexOf('onNewerSave:', at));
    assert.ok(writer > boundary, `applyCloudSave at ${at} runs outside runCloudWriter`);
  }
});
