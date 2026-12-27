// An import or restore cut off after any of its storage writes, then the page start and a second attempt, keeps every game that the
// same replacement keeps when it runs through (main save, backup, recovery slot, restore copy). Synthetic saves, guest and account.
import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
let log: [string, string | null][] | null = null;
Object.assign(globalThis, { localStorage: {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)); log?.push([k, String(v)]); },
  removeItem: (k: string) => { store.delete(k); log?.push([k, null]); },
  clear: () => store.clear(), key: (i: number) => [...store.keys()][i] ?? null, get length() { return store.size; },
} });
const { STORAGE_KEY, BACKUP_STORAGE_KEY, RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_STORAGE_KEY, IMPORT_RECOVERY_NEXT_STORAGE_KEY } = await import("../app/game/constants.ts");
const { initialGame, readStoredGame, persistLocalGame, markLocalSaveLoaded, resetLocalSaveCache, claimLocalSave, resumeLocalPersistence } = await import("../app/game/storage.ts");
const { importSaveKeys, restoreImportRecovery, readImportRecoveryRaw } = await import("../app/game/save-export.ts");
const { CLOUD_META_KEY } = await import("../app/cloud-sync.ts");

const FILE = 50;
const game = (g: number) => ({ ...initialGame(), goals: g, totalGoals: g, clicks: Math.max(1, Math.floor(g / 10)), seasons: 1 });
const raw = (v: unknown) => JSON.stringify(v);
const goals = (t: string | null | undefined) => { try { return (JSON.parse(t ?? "null") as { totalGoals?: number } | null)?.totalGoals ?? null; } catch { return null; } };
const recGoals = (t: string | null | undefined) => { try { return goals((JSON.parse(t ?? "null") as { keys?: Record<string, string> }).keys?.[STORAGE_KEY]); } catch { return null; } };
const kept = () => new Set([goals(store.get(STORAGE_KEY)), goals(store.get(BACKUP_STORAGE_KEY)), goals(store.get(RECOVERY_STORAGE_KEY)), recGoals(store.get(IMPORT_RECOVERY_STORAGE_KEY)), recGoals(store.get(IMPORT_RECOVERY_NEXT_STORAGE_KEY))].filter((g): g is number => g !== null));
const where = () => `main ${goals(store.get(STORAGE_KEY))} backup ${goals(store.get(BACKUP_STORAGE_KEY))} recovery ${goals(store.get(RECOVERY_STORAGE_KEY))} copy ${recGoals(store.get(IMPORT_RECOVERY_STORAGE_KEY))} next ${recGoals(store.get(IMPORT_RECOVERY_NEXT_STORAGE_KEY))}`;
function reload() { resetLocalSaveCache(); resumeLocalPersistence(); const saved = readStoredGame().saved; markLocalSaveLoaded(); return saved; }
function autosave(saved: Record<string, unknown> | undefined) { claimLocalSave(); return persistLocalGame({ ...initialGame(), ...saved, lastSaved: Date.now() } as ReturnType<typeof initialGame>); }

type Start = { main: number; backup: number | null; recovery: number | null; copy: number };
type Kind = "import" | "restore";
function run(kind: Kind, owner: string | null, current: unknown) {
  const options = { currentGame: current, owner, ...(owner ? { extraKeys: [CLOUD_META_KEY] } : {}) };
  return kind === "import"
    ? importSaveKeys(localStorage, { [STORAGE_KEY]: raw(game(FILE)) }, options)
    : restoreImportRecovery(localStorage, { ...options, confirmedRaw: readImportRecoveryRaw(localStorage) ?? undefined });
}
function seed(s: Start, owner: string | null) {
  store.clear(); log = null; resumeLocalPersistence();
  store.set(STORAGE_KEY, raw(game(s.main)));
  if (s.backup !== null) store.set(BACKUP_STORAGE_KEY, raw(game(s.backup)));
  if (s.recovery !== null) store.set(RECOVERY_STORAGE_KEY, raw(game(s.recovery)));
  store.set(IMPORT_RECOVERY_STORAGE_KEY, raw({ version: 1, savedAt: "2026-12-01T10:00:00.000Z", owner, keys: { [STORAGE_KEY]: raw(game(s.copy)) } }));
  if (owner) store.set(CLOUD_META_KEY, raw({ userId: owner, version: 3, hash: "h", played: false }));
  reload();
}
/** The replacement is done when the stored game is its target (the file, or the copy's game for a restore). */
const target = (kind: Kind, s: Start) => (kind === "import" ? FILE : s.copy);

function probe(kind: Kind, owner: string | null, s: Start) {
  seed(s, owner); const before = new Map(store); log = [];
  assert.equal(run(kind, owner, game(s.main)).ok, true); const ops = log; log = null;
  autosave(reload());
  const reference = kept();
  const losses: string[] = [];
  for (let k = 1; k < ops.length; k++) {
    store.clear(); for (const [key, value] of before) store.set(key, value);
    for (const [key, value] of ops.slice(0, k)) { if (value === null) store.delete(key); else store.set(key, value); }
    const afterCrash = where();
    const onScreen = reload();
    let retry = "no retry";
    // The player tries again when the game is not the target yet (a restore only while the copy is still the one to restore).
    if (goals(store.get(STORAGE_KEY)) !== target(kind, s) && (kind === "import" || recGoals(readImportRecoveryRaw(localStorage)) === s.copy)) retry = JSON.stringify(run(kind, owner, onScreen));
    autosave(reload());
    const missing = [...reference].filter((g) => !kept().has(g));
    if (missing.length) losses.push(`prefix ${k}/${ops.length} crash: ${afterCrash} | retry ${retry} | final: ${where()} | lost ${missing.join(",")}`);
  }
  return { reference, losses };
}

for (const kind of ["restore", "import"] as const) for (const owner of [null, "user-1"]) {
  test(`${kind} (${owner ? "account" : "guest"}): cut off after any write, started again and retried, it keeps every game a full ${kind} keeps`, () => {
    const levels = [100, 300, 700, 900];
    const rows: string[] = [];
    for (const main of levels) for (const backup of [null, ...levels]) for (const recovery of [null, ...levels]) for (const copy of levels) {
      if (copy === main) continue;
      const s = { main, backup, recovery, copy };
      const { reference, losses } = probe(kind, owner, s);
      if (losses.length) rows.push(`${JSON.stringify(s)} keeps ${[...reference].sort((a, b) => a - b)}: ${losses.length} losing cuts; first: ${losses[0]}`);
    }
    assert.deepEqual(rows, [], `states with a loss: ${rows.length}`);
  });
}
