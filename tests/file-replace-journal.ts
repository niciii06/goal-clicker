// A save file import or restore under the recovery record (runFileReplacement, app/cloud-sync.ts): the previous save and every
// recovery copy stay in the storage byte for byte until the replacement is settled, whatever write fails or never happens.
// Synthetic saves in an in-memory storage. Used by tests/file-replace-journal-*.test.ts.
import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
type Op = [string, string | null];
let ops: Op[] = [];
let deny: ((key: string, value: string | null, index: number) => boolean) | null = null;
let distort: ((key: string, value: string) => string) | null = null;
let fetches = 0;
const put = (k: string, v: string | null) => {
  if (deny?.(k, v, ops.length)) throw new DOMException("refused", "QuotaExceededError");
  ops.push([k, v]);
  if (v === null) store.delete(k); else store.set(k, distort ? distort(k, v) : v);
};
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => put(k, String(v)), removeItem: (k: string) => put(k, null), clear: () => store.clear(), key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; } },
  window: Object.assign(new EventTarget(), { setInterval: () => 1, clearInterval: () => {}, setTimeout, clearTimeout }),
  document: { addEventListener: () => {}, removeEventListener: () => {}, visibilityState: "visible" },
  fetch: async () => { fetches += 1; return new Response("{}", { status: 500 }); },
});
const C = await import("../app/game/constants.ts");
const { STORAGE_KEY, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY } = C;
const { initialGame, readStoredGame, persistLocalGame, markLocalSaveLoaded, resetLocalSaveCache, claimLocalSave, resumeLocalPersistence, localSaveIsStale, TAB_ID, writePendingProgress } = await import("../app/game/storage.ts");
const { importSaveKeys, restoreImportRecovery, readImportRecoveryRaw, runReplacement } = await import("../app/game/save-export.ts");
const { settleClosedTabSlots } = await import("../app/game/save-writer.ts");
const { localPersistenceSuspended, setSavedKey, suspendLocalPersistence, REPLACE_PENDING_KEY } = await import("../app/game/persistence.ts");
const { SAVE_REVISION_KEY } = await import("../app/game/save-revision.ts");
const { applyCloudSave, clearLocalAccountData, CLOUD_META_KEY, cloudReplacementUnresolved, CloudSync, markCloudMetaPlayed, recoverReplacement, replacementCustody, replacementView, runFileReplacement, settleFileReplacement } = await import("../app/cloud-sync.ts");

type Kind = "import" | "restore";
type Start = { main: number; backup: number | null; recovery: number | null; copy: number | null };
const NOW = new Date("2026-12-21T10:00:00.000Z");
// initialGame draws a new random seed on every call: one game per number, so the same number is always the same text.
const START = initialGame();
const game = (g: number) => ({ ...structuredClone(START), goals: g, totalGoals: g, clicks: Math.max(1, Math.floor(g / 10)), seasons: 1, lastSaved: 1_700_000_000_000 + g });
const text = (g: number) => JSON.stringify(game(g));
// Built once: the content of a game does not matter here, only its exact text.
const TEXT = new Map([50, 100, 300, 700, 900, 5000].map((g) => [g, text(g)]));
const FILE = { [STORAGE_KEY]: TEXT.get(50)!, [C.LAYOUT_STORAGE_KEY]: "layout-file" };
const snapshot = () => new Map(store);
const load = (from: Map<string, string>) => { store.clear(); for (const [k, v] of from) store.set(k, v); };
/** The save itself: everything except the record. */
const save = (from: Map<string, string> = store) => { const copy = new Map(from); copy.delete(REPLACE_PENDING_KEY); return copy; };
const same = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
function reset() { deny = null; distort = null; ops = []; resumeLocalPersistence(); }
/** A fresh page on this storage. */
function restart() { reset(); resetLocalSaveCache(); readStoredGame(); markLocalSaveLoaded(); ops = []; }

function seed(s: Start, owner: string | null) {
  reset(); store.clear();
  store.set(STORAGE_KEY, TEXT.get(s.main)!);
  if (s.backup !== null) store.set(BACKUP_STORAGE_KEY, TEXT.get(s.backup)!);
  if (s.recovery !== null) store.set(RECOVERY_STORAGE_KEY, TEXT.get(s.recovery)!);
  if (s.copy !== null) store.set(IMPORT_RECOVERY_STORAGE_KEY, JSON.stringify({ version: 1, savedAt: "2026-12-01T10:00:00.000Z", owner, keys: { [STORAGE_KEY]: TEXT.get(s.copy)! } }));
  store.set(C.LAYOUT_STORAGE_KEY, "layout-before"); store.set(C.TUTORIAL_STORAGE_KEY, "tutorial-before");
  store.set(C.LEGACY_STORAGE_KEYS[0], TEXT.get(100)!); store.set(SAVE_REVISION_KEY, "8"); store.set("unrelated", "x");
  if (owner) store.set(CLOUD_META_KEY, JSON.stringify({ userId: owner, version: 3, hash: "h", played: false }));
  restart();
}
/** The same call the controls make (app/save-file-controls.tsx), without the lock around it. */
function replace(kind: Kind, owner: string | null, screen: number) {
  const given = { currentGame: game(screen), owner, extraKeys: [CLOUD_META_KEY], isStale: localSaveIsStale, revision: 8, now: NOW };
  const confirmedRaw = readImportRecoveryRaw(localStorage) ?? undefined;
  return runReplacement(() => runFileReplacement(owner, (storage) => {
    const options = { ...given, markerChecked: true, afterWrite: () => markCloudMetaPlayed(storage) };
    return kind === "import" ? importSaveKeys(storage, FILE, options) : restoreImportRecovery(storage, { ...options, confirmedRaw });
  }), { suspend: suspendLocalPersistence, resume: resumeLocalPersistence });
}
const STATES: Start[] = [];
for (const main of [300, 900]) for (const backup of [null, 100, 300, 700]) for (const recovery of [null, 100, 900]) for (const copy of [100, 700]) STATES.push({ main, backup, recovery, copy });
const FEW: Start[] = [{ main: 300, backup: 100, recovery: 900, copy: 700 }, { main: 900, backup: 900, recovery: 300, copy: 100 }, { main: 700, backup: null, recovery: null, copy: 300 }];

/** The undisturbed run: the storage before, after, and its writes in order. */
function undisturbed(kind: Kind, owner: string | null, s: Start) {
  seed(s, owner);
  const before = snapshot();
  assert.deepEqual(replace(kind, owner, s.main), { ok: true });
  const done = { before, after: snapshot(), writes: ops.slice() };
  assert.equal(store.has(REPLACE_PENDING_KEY), false);
  assert.equal(done.writes[0][0], REPLACE_PENDING_KEY, "the record is the first write");
  assert.equal(done.writes.at(-1)![0], REPLACE_PENDING_KEY, "and its removal the last one");
  return done;
}
/** Every value from before is still in the storage byte for byte: in its key, or in the record. */
function assertAllKept(before: Map<string, string>, note: string) {
  const raw = store.get(REPLACE_PENDING_KEY);
  const previous = raw ? (JSON.parse(raw) as { previous: Record<string, string | null> }).previous : {};
  for (const [key, value] of before) assert.ok(store.get(key) === value || previous[key] === value, `${note}: ${key} is gone`);
}
function prefix(run: ReturnType<typeof undisturbed>, k: number) {
  load(run.before);
  for (const [key, value] of run.writes.slice(0, k)) { if (value === null) store.delete(key); else store.set(key, value); }
}

/** All cases for one kind and one owner; four test files call it, so they run at the same time. */
export function journalTests(kind: Kind, owner: string | null) {
  const name = `${kind} (${owner ? "account" : "guest"})`;
  test(`${name}: cut off after every single write, the next start puts back the exact previous state, twice is once, and the retry gives the undisturbed result`, () => {
    let cuts = 0;
    for (const s of STATES) {
      const run = undisturbed(kind, owner, s);
      for (let k = 0; k <= run.writes.length; k++) {
        const note = `${JSON.stringify(s)} cut ${k}/${run.writes.length}`;
        prefix(run, k); reset(); cuts += 1;
        const finished = k === run.writes.length;
        if (!finished) assertAllKept(run.before, note);
        assert.equal(cloudReplacementUnresolved(), k > 0 && !finished, note);
        assert.equal(settleFileReplacement(), k > 0 && !finished ? "settled" : "none", note);
        assert.ok(same(store, finished ? run.after : run.before), `${note}: not exactly the ${finished ? "new" : "previous"} state`);
        ops = [];
        assert.equal(settleFileReplacement(), "none", note);
        assert.deepEqual(ops, [], `${note}: a second settlement writes nothing`);
        if (finished) continue;
        restart();
        assert.deepEqual(replace(kind, owner, s.main), { ok: true }, note);
        assert.ok(same(store, run.after), `${note}: the retry differs from an undisturbed run`);
      }
    }
    assert.ok(cuts > 500, String(cuts));
  });

  test(`${name}: a settlement cut off after every write is finished by the next one, and so is an interrupted retry`, () => {
    for (const s of FEW) {
      const run = undisturbed(kind, owner, s);
      for (let k = 1; k < run.writes.length; k++) {
        prefix(run, k); reset();
        const cut = snapshot();
        assert.equal(settleFileReplacement(), "settled");
        const settling = ops.slice();
        for (let j = 0; j < settling.length; j++) {
          load(cut); reset();
          for (const [key, value] of settling.slice(0, j)) { if (value === null) store.delete(key); else store.set(key, value); }
          assertAllKept(run.before, `cut ${k}, settlement cut ${j}`);
          // The page comes back, settles, and the player's retry is cut off as well.
          assert.equal(settleFileReplacement(), "settled");
          assert.ok(same(store, run.before), `cut ${k}, settlement cut ${j}`);
        }
        prefix(run, run.writes.length - k); reset();
        assert.equal(settleFileReplacement(), "settled");
        assert.ok(same(store, run.before));
      }
    }
  });

  test(`${name}: a record that cannot be written, or does not read back exactly, changes no existing key`, () => {
    for (const s of FEW) {
      const { before } = undisturbed(kind, owner, s);
      const attempts: [string, () => void][] = [
        ["refused", () => { deny = (k, v) => k === REPLACE_PENDING_KEY && v !== null; }],
        ["everything refused", () => { deny = () => true; }],
        ["cut short", () => { distort = (k, v) => k === REPLACE_PENDING_KEY ? v.slice(0, 40) : v; }],
      ];
      for (const [how, fault] of attempts) {
        load(before); restart(); fault();
        assert.deepEqual(replace(kind, owner, s.main), { ok: false, reason: "recovery", restored: true }, how);
        assert.ok(ops.every(([key]) => key === REPLACE_PENDING_KEY), `${how}: only the record was tried`);
        assert.ok(same(store, before), how);
        assert.equal(localPersistenceSuspended(), false, `${how}: the game keeps saving`);
        restart();
        assert.deepEqual(replace(kind, owner, s.main), { ok: true }, `${how}: the retry`);
      }
      // Another value comes back than was written, and the rest cannot be told apart from somebody else's record: locked, nothing replaced.
      load(before); restart(); distort = (k, v) => k === REPLACE_PENDING_KEY ? v.replace("layout-before", "layout-befare") : v;
      assert.deepEqual(replace(kind, owner, s.main), { ok: false, reason: "pending", restored: true });
      assert.ok(same(save(), before));
      assert.equal(cloudReplacementUnresolved(), true);
    }
  });

  for (const [mode, refuses] of [["every write", (v: string | null) => v !== null], ["every write and removal", () => true]] as const) {
    test(`${name}: ${mode} refused from any point on keeps every copy, stays pending, and settles once the storage works again`, () => {
      let pending = 0;
      for (const s of STATES) {
        const run = undisturbed(kind, owner, s);
        for (let at = 1; at < run.writes.length; at++) {
          const note = `${JSON.stringify(s)} refused from ${at}`;
          load(run.before); restart(); deny = (_k, v, index) => index >= at && refuses(v);
          const outcome = replace(kind, owner, s.main);
          // Where only the removals were left, the replacement is complete.
          if (outcome.ok) { assert.ok(same(store, run.after), note); continue; }
          if (outcome.reason !== "pending") { assert.equal(outcome.restored, true, note); assert.ok(same(store, run.before), note); continue; }
          pending += 1;
          assertAllKept(run.before, note);
          assert.equal(cloudReplacementUnresolved(), true, note); assert.equal(localPersistenceSuspended(), true, note);
          // Still refused: a new start and a retry stay pending and change nothing.
          deny = () => true; const stuck = snapshot();
          assert.equal(settleFileReplacement(), "pending", note);
          assert.deepEqual(replace(kind, owner, s.main), { ok: false, reason: "pending", restored: true }, note);
          assert.ok(same(store, stuck), note);
          reset();
          assert.equal(settleFileReplacement(), "settled", note);
          assert.ok(same(store, run.before), `${note}: not exactly the previous state`);
          restart();
          assert.deepEqual(replace(kind, owner, s.main), { ok: true }, note);
          assert.ok(same(store, run.after), note);
        }
      }
      assert.ok(pending > 100, `the scenario really happened: ${pending}`);
    });
  }

  test(`${name}: a full storage (byte quota) at every size either replaces everything or leaves the exact previous state`, () => {
    const size = (m: Map<string, string>) => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0);
    const seen = { ok: 0, refused: 0 };
    for (const s of FEW) {
      const run = undisturbed(kind, owner, s);
      const base = size(run.before), rooms = new Set<number>([0]);
      { const m = new Map(run.before); for (const [k, v] of run.writes) { if (v === null) m.delete(k); else m.set(k, v); for (const d of [-1, 0]) rooms.add(Math.max(0, size(m) - base + d)); } }
      for (const room of rooms) {
        load(run.before); restart();
        deny = (k, v) => v !== null && size(store) - (store.has(k) ? k.length + store.get(k)!.length : 0) + k.length + v.length > base + room;
        const outcome = replace(kind, owner, s.main);
        assert.ok(same(store, outcome.ok ? run.after : run.before), `room ${room}: ${JSON.stringify(outcome)}`);
        if (outcome.ok) seen.ok += 1; else { seen.refused += 1; assert.equal(outcome.restored, true); assert.notEqual(outcome.reason, "pending"); }
      }
    }
    assert.ok(seen.ok > 0 && seen.refused > 0, JSON.stringify(seen));
  });

  test(`${name}: a newer save written meanwhile (an older version of the game does not know the record) is never overwritten`, () => {
    const newer: [string, () => void][] = [
      ["its game", () => store.set(STORAGE_KEY, TEXT.get(5000)!)],
      ["a full autosave with rotation", () => { store.set(RECOVERY_STORAGE_KEY, store.get(BACKUP_STORAGE_KEY) ?? "r"); store.set(BACKUP_STORAGE_KEY, store.get(STORAGE_KEY)!); store.set(STORAGE_KEY, TEXT.get(5000)!); store.set(SAVE_REVISION_KEY, "20"); }],
      ["only a companion key", () => store.set(C.LAYOUT_STORAGE_KEY, "layout-newer")],
      ["only the cloud version", () => store.set(CLOUD_META_KEY, JSON.stringify({ userId: "user-1", version: 9, hash: "n", played: true }))],
      ["a sign out that cleared the save", () => { for (const key of [...store.keys()]) if (key !== REPLACE_PENDING_KEY && key !== "unrelated") store.delete(key); }],
    ];
    for (const s of FEW) {
      const run = undisturbed(kind, owner, s);
      for (let k = 1; k < run.writes.length; k++) for (const [what, write] of newer) {
        prefix(run, k); reset(); write();
        const now = snapshot(), note = `cut ${k}, ${what}`;
        assert.equal(settleFileReplacement(), "pending", note);
        assert.equal(recoverReplacement(owner), false, note);
        assert.deepEqual(replace(kind, owner, s.main), { ok: false, reason: "pending", restored: true }, note);
        assert.deepEqual(ops, [], `${note}: nothing at all is written`);
        assert.ok(same(store, now), note);
        // The older copies are still offered from the record.
        assert.equal(replacementView(owner).previous?.[STORAGE_KEY], run.before.get(STORAGE_KEY), note);
        assert.equal(replacementView(owner).canRestore, false, `${note}: export only`);
      }
    }
  });

  test(`${name}: until it is settled nothing saves, loads from or uploads to the cloud, or clears the save`, async () => {
    const s = FEW[0], run = undisturbed(kind, owner, s);
    for (let k = 1; k < run.writes.length; k++) {
      prefix(run, k); reset();
      const held = snapshot(); fetches = 0;
      assert.equal(persistLocalGame(game(5000) as ReturnType<typeof initialGame>), "suspended");
      assert.throws(() => applyCloudSave("user-1", { version: 4, updatedAt: null, active: true, activeVersion: 4, keys: { [STORAGE_KEY]: TEXT.get(900)! } } as Parameters<typeof applyCloudSave>[1]));
      const sync = new CloudSync("user-1", {} as ConstructorParameters<typeof CloudSync>[1]);
      sync.start(); await sync.upload(); sync.stop();
      clearLocalAccountData();
      setSavedKey(C.LAYOUT_STORAGE_KEY, "layout-while-pending");
      // A closed tab's slot must not move into the restore copy either.
      store.set("goalClickerPendingV1:closed", JSON.stringify({ v: 1, tab: "closed", base: 8, owner, at: 1, game: TEXT.get(5000)! }));
      await settleClosedTabSlots({ request: async () => undefined, query: async () => ({ held: [] }) } as unknown as Parameters<typeof settleClosedTabSlots>[0]);
      store.delete("goalClickerPendingV1:closed");
      assert.deepEqual(ops, [], `cut ${k}`); assert.equal(fetches, 0); assert.ok(same(store, held));
      assert.equal(replacementView(owner).canRestore, true, "nothing newer: a restore may be tried");
      assert.equal(replacementCustody(owner), "custodian"); assert.equal(replacementCustody("somebody-else"), "other");
      assert.equal(settleFileReplacement(), "settled");
      assert.equal(localPersistenceSuspended(), false);
    }
    // Settled: saving works again.
    restart(); claimLocalSave();
    assert.equal(persistLocalGame({ ...game(5000), lastSaved: 1 } as ReturnType<typeof initialGame>), "saved");
  });

  test(`${name}: progress that is only on screen survives a cut off attempt in the tab's own slot, and the slot goes after a success`, async () => {
    const s = FEW[0], SCREEN = 5000;   // stored 300, on screen 5000: not saved yet
    const slotKey = `goalClickerPendingV1:${TAB_ID}`;
    const run = () => { assert.equal(writePendingProgress(game(SCREEN) as ReturnType<typeof initialGame>), "pending"); ops = []; return replace(kind, owner, SCREEN); };
    seed(s, owner); claimLocalSave(); const before = snapshot();
    assert.deepEqual(run(), { ok: true });
    const writes = ops.slice(), slot = store.get(slotKey)!, after = snapshot();
    for (let k = 0; k < writes.length; k++) {
      load(before); reset(); store.set(slotKey, slot);
      for (const [key, value] of writes.slice(0, k)) { if (value === null) store.delete(key); else store.set(key, value); }
      assert.equal(settleFileReplacement(), k ? "settled" : "none");
      assert.equal(store.get(STORAGE_KEY), before.get(STORAGE_KEY)); assert.equal(store.get(IMPORT_RECOVERY_STORAGE_KEY), before.get(IMPORT_RECOVERY_STORAGE_KEY));
      resetLocalSaveCache();
      assert.equal((readStoredGame().saved as { totalGoals: number }).totalGoals, SCREEN, `cut ${k}: the next start loads the game from the screen`);
    }
    // Success: the new game starts, the copy holds the game from the screen, and the closed tab's slot is cleaned up.
    load(after); restart();
    assert.notEqual((readStoredGame().saved as { totalGoals: number }).totalGoals, SCREEN);
    assert.equal(JSON.parse(JSON.parse(store.get(IMPORT_RECOVERY_STORAGE_KEY)!).keys[STORAGE_KEY]).totalGoals, SCREEN);
    store.delete(slotKey); store.set("goalClickerPendingV1:closed", slot.replace(TAB_ID, "closed"));
    await settleClosedTabSlots({ request: async () => undefined, query: async () => ({ held: [] }) } as unknown as Parameters<typeof settleClosedTabSlots>[0]);
    assert.equal(store.has("goalClickerPendingV1:closed"), false);
  });
}

/** The rules of the record itself, independent of the kind. */
export function recordTests() {
  test("a cloud replacement's own record, and a file record with an altered intent, are never settled automatically", () => {
    const run = undisturbed("import", "user-1", FEW[0]);
    prefix(run, 4); reset();
    const record = JSON.parse(store.get(REPLACE_PENDING_KEY)!) as Record<string, unknown>;
    for (const [what, changed] of [
      ["cloud record", { ...record, op: undefined, intent: undefined, intentSum: undefined }],
      ["altered intent", { ...record, intent: { ...(record.intent as object), [STORAGE_KEY]: ["-"] } }],
      ["altered previous value", { ...record, previous: { ...(record.previous as object), [STORAGE_KEY]: TEXT.get(100) } }],
      ["broken text", null],
    ] as const) {
      store.set(REPLACE_PENDING_KEY, changed ? JSON.stringify(changed) : "{"); ops = [];
      const held = snapshot();
      assert.equal(settleFileReplacement(), "pending", what);
      assert.deepEqual(ops, [], what); assert.ok(same(store, held), what);
    }
  });

  test("a guest's file record is restorable by the guest only, an account's by that account only", () => {
    prefix(undisturbed("import", null, FEW[0]), 4); reset();
    assert.deepEqual([replacementCustody(null), replacementCustody("user-1"), replacementCustody("")], ["custodian", "other", "other"]);
    prefix(undisturbed("import", "user-1", FEW[0]), 4); reset();
    assert.deepEqual([replacementCustody(null), replacementCustody("user-1"), replacementCustody("user-2")], ["other", "custodian", "other"]);
    assert.ok(TAB_ID && IMPORT_RECOVERY_NEXT_STORAGE_KEY);
  });
}
