// #100 (save file import copy) together with #105 (interrupted cloud replacement), through the UI of a real browser with the mock login
// and a scratch database: import C while B is on screen, a newer cloud save D of the same owner, a forced late failure of the evidence write,
// sign out during the lock, guest and account B, recovery by the owner and the normal sign out afterwards. Synthetic accounts and saves only.
// Registered in npm run test:account (the account job: scratch database, one build in .next-account reused through ACCOUNT_TEST_REUSE_BUILD). By hand:
//   TEST_DATABASE_URL=postgres://...@127.0.0.1:5432/scratch node --import tsx --test --test-concurrency=1 tests/browser/import-cloud-integration.test.ts
// The suite truncates every table of the database it is given, so it refuses anything but a loopback host, and in CI (CI=true) it fails instead of skipping when the database is missing.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { existsSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { startMockNeonAuth } from './mock-neon-auth.ts';

const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
if (!databaseUrl && process.env.CI) throw new Error('TEST_DATABASE_URL is not set in CI: this suite must run, not skip');
if (databaseUrl && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(databaseUrl).hostname)) throw new Error('Refusing to run: TEST_DATABASE_URL is not on a loopback host (this suite truncates the whole database)');
const skip = databaseUrl ? false : 'TEST_DATABASE_URL is not set';
const AUTH_PORT = 54399;
const PORT = Number(process.env.INTEGRATION_TEST_PORT ?? 8945);
const BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3';
const MARKER_KEY = 'goalClickerCloudReplacePendingV1';
const env = {
  ...process.env,
  NEXT_DIST_DIR: '.next-account',
  NEON_AUTH_BASE_URL: `http://127.0.0.1:${AUTH_PORT}/neondb/auth`,
  NEON_AUTH_COOKIE_SECRET: 'browser-test-cookie-secret-0123456789abcdef',
  LEGACY_PASSWORD_DATABASE_URL: databaseUrl,
  AUTH_SESSION_CACHE_SECONDS: '0',
  DATABASE_URL: databaseUrl,
};

let admin: postgres.Sql;
let auth: ReturnType<typeof startMockNeonAuth>;
let server: ChildProcess | undefined;
let browser: Browser;

before(async () => {
  if (!databaseUrl) return;
  admin = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await migrate(drizzle(admin), { migrationsFolder: 'drizzle' });
  await admin`truncate coop_rooms, solo_travel, player_accounts, profiles, cloud_saves, auth_identities, legacy_identities, account_recovery, recovery_codes, rate_limits`;
  await admin`create schema if not exists migration_private`;
  await admin`create table if not exists migration_private.legacy_passwords(account_id uuid primary key,login_email text unique not null,password_hash text not null)`;
  await admin`truncate migration_private.legacy_passwords`;
  auth = startMockNeonAuth(AUTH_PORT);
  // The account job builds .next-account once with the same settings (ACCOUNT_TEST_REUSE_BUILD=1); a lone run builds it here.
  if (process.env.ACCOUNT_TEST_REUSE_BUILD !== '1' && process.env.INTEGRATION_TEST_REUSE_BUILD !== '1' && !existsSync('.next-account/BUILD_ID')) {
    const build = spawnSync('node_modules/.bin/next', ['build'], { env, stdio: 'inherit' });
    assert.equal(build.status, 0, 'next build with the test login settings failed');
  }
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { env, stdio: 'ignore', detached: true });
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASE)).ok) break; } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});

after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid); } catch { /* already gone */ } }
  await auth?.close();
  await admin?.end();
});

const requests: string[] = [];
const problems: string[] = [];
let page: Page;

async function closeWelcomePack(p: Page) {
  await p.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  const skipButton = p.getByRole('dialog').getByRole('button', { name: 'Überspringen' });
  try {
    await skipButton.waitFor({ timeout: 6000 });
    await skipButton.click();
    await p.getByRole('alertdialog').getByRole('button', { name: 'Beenden' }).click();
  } catch { /* no tutorial for this save */ }
}

const storageSnapshot = (p: Page) => p.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map((key) => [key, localStorage.getItem(key)])));
const cloudRow = async () => (await admin`select version, save_json from cloud_saves`).map((row) => `${row.version}:${String(row.save_json).length}`);

const EVIDENCE_KEY = 'goalClickerCloudReplaceEvidenceV1';
const IMPORT_KEY = 'goalClickerImportRecoveryV1';
const META_KEY = 'goalClickerCloudMetaV1';
const D_GOALS = 777;
/** `leaving`: from the reload call until the new document of tab A started: the old document may still send its last upload while it is left (its own, ordinary one). */
type Phase = 'setup' | 'leaving' | 'fault' | 'after';
const putLog: { phase: Phase; url: string; at: number; from: string; mark: string }[] = [];
let lastMark = 'start';
const pageNames = new Map<Page, string>();
const mark = (name: string) => { lastMark = name; };
let phase: Phase = 'setup';
const putsIn = (wanted: Phase[]) => putLog.filter((entry) => wanted.includes(entry.phase));
/** The name of the phase tab A's new document starts in. */
const enterNewDocument = (p: Page) => new Promise<void>((resolve) => { p.once('domcontentloaded', () => { phase = 'fault'; mark('new document of A started'); resolve(); }); });

/** Armed per tab through window.name: the write of the evidence copy fails (a late failure) until __failEvidence is false; the storage right before the first marker write is recorded. */
const FAULT_SCRIPT = `(() => {
  globalThis.__name = (fn) => fn;
  if (window.name !== '__fault_armed') return;
  const proto = Storage.prototype, get = proto.getItem, set = proto.setItem;
  window.__failEvidence = true;
  proto.setItem = function (key, value) {
    if (key === 'goalClickerCloudReplaceEvidenceV1' && window.__failEvidence) throw new DOMException('Quota exceeded', 'QuotaExceededError');
    if (key === 'goalClickerCloudReplacePendingV1' && window.__baseline === undefined && get.call(this, key) === null) {
      window.__baseline = Object.fromEntries(Object.keys(this).map((name) => [name, get.call(this, name)]));
    }
    return set.call(this, key, value);
  };
})();`;

async function signUp(p: Page, name: string, play = true) {
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: 'Konto erstellen' }).click();
  await p.getByLabel('Benutzername').fill(name);
  await p.getByText('Dieser Benutzername ist frei.').waitFor();
  await p.getByLabel('Anzeigename').fill(name);
  await p.getByLabel(/^Passwort \(mindestens/).fill('Passwort-12345');
  await p.getByLabel('Passwort wiederholen', { exact: true }).fill('Passwort-12345');
  await p.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcomePack(p);
  if (!play) return;
  const ball = p.getByRole('button', { name: 'Fussball anklicken' });
  const box = (await ball.boundingBox())!;
  for (let i = 0; i < 5; i++) { await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await p.waitForTimeout(80); }
  await p.evaluate(() => window.dispatchEvent(new Event('goalclicker:flush-save')));
  await p.waitForTimeout(1500);
}

/** The game header is there on every tab of the game (the ball itself only on the first one). */
const gameShown = (p: Page) => p.getByRole('button', { name: /^Konto von / });
const totalOf = (text: string | null | undefined) => (text ? (JSON.parse(text) as { totalGoals: number }).totalGoals : null);
const protectedKeys = [MARKER_KEY, SAVE_KEY, META_KEY, 'goalClickerSaveRevisionV1', IMPORT_KEY];
const protectedNow = (p: Page) => p.evaluate((keys) => Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)])), protectedKeys);

test('import C while B is on screen, newer cloud save D, late evidence failure, sign out in the lock, guest and account B, owner recovery, normal sign out', { skip }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH', acceptDownloads: true });
  context.on('request', (request) => { if (request.method() === 'PUT' && request.url().includes('/api/save')) putLog.push({ phase, url: request.url(), at: Date.now() % 1_000_000, from: pageNames.get(request.frame().page()) ?? 'unknown', mark: lastMark }); });
  phase = 'setup'; putLog.length = 0;
  const a = await context.newPage();
  pageNames.set(a, 'A');
  await a.addInitScript(FAULT_SCRIPT);
  await signUp(a, 'Keeper');
  const userId = (JSON.parse((await storageSnapshot(a))[META_KEY]!) as { userId: string }).userId;

  // B is on screen. C is a different synthetic file: imported through the real dialog, with exactly one reload.
  const before = JSON.parse((await storageSnapshot(a))[SAVE_KEY]!) as Record<string, unknown>;
  const cSave = { ...before, goals: 321, totalGoals: 321, seasonGoals: 321, clicks: 77 };
  await a.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click();
  await a.locator('.save-file-controls').waitFor({ state: 'visible' });
  await a.locator('.save-file-controls input[type=file]').setInputFiles({ name: 'spielstand.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'goal-clicker-save', version: 1, exportedAt: new Date().toISOString(), keys: { [SAVE_KEY]: JSON.stringify(cSave) } })) });
  const confirm = a.getByRole('alertdialog', { name: 'Spielstand aus Datei laden?' });
  await confirm.waitFor();
  const reloaded = a.waitForEvent('load');
  await confirm.getByRole('button', { name: 'Spielstand ersetzen' }).click();
  await reloaded;
  await gameShown(a).waitFor();
  await a.waitForTimeout(2500);
  const afterImport = await storageSnapshot(a);
  assert.equal(totalOf(afterImport[SAVE_KEY]) !== null && totalOf(afterImport[SAVE_KEY])! >= 321, true, 'C is the game now');
  const importCopy = afterImport[IMPORT_KEY]!;
  assert.ok(importCopy, 'the import copy of B is stored');
  const copy = JSON.parse(importCopy) as { owner: string; keys: Record<string, string> };
  assert.equal(copy.owner, userId, 'the copy belongs to this account');
  assert.ok(totalOf(copy.keys[SAVE_KEY])! >= 5 && totalOf(copy.keys[SAVE_KEY])! < 321, 'the copy is the small B');

  // The stale second tab: open, playing, same account.
  const b = await context.newPage();
  pageNames.set(b, 'B');
  await b.addInitScript(FAULT_SCRIPT);
  await b.goto(BASE, { waitUntil: 'networkidle' });
  await b.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  const other = await context.newPage();                 // hides tab B and A: an upload of the imported C
  await other.goto(BASE, { waitUntil: 'networkidle' });
  await other.close();

  // A newer cloud save D of the same owner (another device).
  let row: postgres.Row | undefined;
  for (let i = 0; i < 40 && !row; i++) { [row] = await admin`select save_json, version from cloud_saves where user_id = ${userId}`; if (!row) await new Promise((resolve) => setTimeout(resolve, 500)); }
  assert.ok(row, 'an uploaded cloud save exists');
  const keysD = JSON.parse(String(row.save_json)) as Record<string, string>;
  keysD[SAVE_KEY] = JSON.stringify({ ...JSON.parse(keysD[SAVE_KEY]!), goals: D_GOALS, totalGoals: D_GOALS, seasonGoals: D_GOALS, clicks: D_GOALS });
  const versionD = Number(row.version) + 1;
  await admin`update cloud_saves set save_json = ${JSON.stringify(keysD)}, version = ${versionD}, active = true, active_version = ${versionD} where user_id = ${userId}`;
  const cloudBefore = await cloudRow();
  phase = 'fault'; mark('fault armed');
  const lastGood = await storageSnapshot(a);

  // The late failure: the evidence copy cannot be written. Start the replacement by reloading tab A.
  await a.evaluate(() => { window.name = '__fault_armed'; });
  mark('reload of A under the fault');
  phase = 'leaving';
  const newDocument = enterNewDocument(a);
  await a.reload({ waitUntil: 'networkidle' });
  await newDocument;
  mark('A reloaded');
  await a.getByRole('heading', { name: 'Spielstand gesichert halten' }).waitFor({ timeout: 30_000 });
  assert.equal(await a.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, 'no game in the lock');
  const baseline = await a.evaluate(() => (window as unknown as { __baseline?: Record<string, string | null> }).__baseline);
  assert.ok(baseline, 'the harness recorded the storage right before the first marker write');
  const locked = await protectedNow(a);
  assert.ok(locked[MARKER_KEY], 'the recovery record is stored');
  assert.equal(locked[IMPORT_KEY], importCopy, 'the import copy is byte for byte untouched');
  // The stale tab locked at once and writes nothing; nobody uploads.
  await b.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ state: 'detached', timeout: 10_000 });
  const staleStorage = await storageSnapshot(b);
  await b.evaluate(() => window.dispatchEvent(new Event('goalclicker:flush-save')));
  await a.evaluate(() => window.dispatchEvent(new Event('goalclicker:flush-save')));
  await b.waitForTimeout(2500);
  assert.deepEqual(await storageSnapshot(b), staleStorage, 'the stale tab writes nothing');
  assert.deepEqual(putsIn(['fault']), [], `no PUT from either tab once the lock is active (${JSON.stringify(putLog)})`);
  assert.equal(putsIn(['leaving']).every((entry) => entry.from === 'A'), true, 'only the old document of A sent its upload while it was left');
  assert.ok(putsIn(['leaving']).length <= 1, 'at most that one');
  assert.deepEqual(await cloudRow(), cloudBefore, 'the cloud save is untouched, also by that last upload');
  await b.close();

  // Sign out during the lock: the evidence stays.
  const lockedKeys = await protectedNow(a);
  await a.getByRole('button', { name: 'Abmelden' }).click();
  await a.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  assert.deepEqual(await protectedNow(a), lockedKeys, 'sign out under the lock destroys nothing');
  const neutral = async (who: string) => {
    await a.getByRole('heading', { name: 'Gerät vorübergehend gesperrt' }).waitFor();
    for (const name of ['Spielstand als Datei sichern', 'Bisherigen Spielstand wiederherstellen', 'Vorherigen Stand wiederherstellen', 'Wiederherstellung erneut versuchen', 'Kopie verwerfen']) assert.equal(await a.getByRole('button', { name }).count(), 0, `${who}: no "${name}"`);
    assert.equal(await a.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, `${who}: no game`);
    assert.equal(/Spielstand gesichert halten|Keeper|Tore|321|777/.test(await a.locator('body').innerText()), false, `${who}: nothing about the save or its owner`);
    await a.waitForTimeout(1500);
    assert.deepEqual(await protectedNow(a), lockedKeys, `${who}: the evidence and the import copy are untouched`);
  };
  await a.getByRole('button', { name: 'Als Gast fortfahren' }).click();
  await neutral('guest');
  await a.getByRole('button', { name: 'Zur Anmeldung' }).click();
  await a.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  await a.getByRole('tab', { name: 'Konto erstellen' }).click();
  await a.getByLabel('Benutzername').fill('Stranger');
  await a.getByText('Dieser Benutzername ist frei.').waitFor();
  await a.getByLabel('Anzeigename').fill('Stranger');
  await a.getByLabel(/^Passwort \(mindestens/).fill('Passwort-67890');
  await a.getByLabel('Passwort wiederholen', { exact: true }).fill('Passwort-67890');
  await a.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await neutral('account B');
  await a.getByRole('button', { name: 'Abmelden' }).click();
  await a.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  assert.deepEqual(await protectedNow(a), lockedKeys, 'account B signing out clears nothing');
  assert.deepEqual(putsIn(['fault']), [], 'no PUT while guest or account B were here');

  // The owner signs in again and recovers exactly. The fault is lifted first; the cloud stays unreachable so the sync cannot replace again right away.
  await a.getByLabel('Benutzername').fill('Keeper');
  await a.getByLabel('Passwort', { exact: true }).fill('Passwort-12345');
  await a.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await a.getByRole('heading', { name: 'Spielstand gesichert halten' }).waitFor();
  const [download] = await Promise.all([a.waitForEvent('download'), a.getByRole('button', { name: 'Spielstand als Datei sichern' }).click()]);
  const file = JSON.parse(await readFile((await download.path())!, 'utf8')) as { keys: Record<string, string> };
  assert.equal(file.keys[SAVE_KEY], baseline[SAVE_KEY], 'the exact game from the transaction boundary');
  phase = 'after';
  await a.evaluate(() => { (window as unknown as { __failEvidence: boolean }).__failEvidence = false; window.name = ''; });
  await a.route('**/api/save**', (route) => route.abort());
  // A verified restore reloads the page; read the storage after that (the cloud is unreachable, so no game and no sync starts there).
  const recoveredPage = a.waitForEvent('load');
  await a.getByRole('button', { name: 'Wiederherstellung erneut versuchen' }).click();
  await recoveredPage;
  await a.waitForFunction((key) => localStorage.getItem(key) === null, MARKER_KEY);
  const recovered = await storageSnapshot(a);
  for (const key of [SAVE_KEY, META_KEY, 'goalClickerSaveRevisionV1', IMPORT_KEY, 'goalClickerLayoutV3']) assert.equal(recovered[key] ?? null, baseline[key] ?? null, `${key} is exactly as at the transaction boundary`);
  assert.equal(recovered[IMPORT_KEY], importCopy, 'the import copy is still the same one');
  assert.equal(recovered[EVIDENCE_KEY] ?? null, null);
  assert.deepEqual([...putsIn(['fault']), ...putsIn(['after'])], [], 'no PUT at any time of the lock or the recovery');
  void lastGood;

  // The cloud is reachable again (the fault is lifted): the normal start applies the newer save D, and the owner's copy of B survives that too.
  await a.unroute('**/api/save**');
  await a.reload({ waitUntil: 'networkidle' });
  await gameShown(a).waitFor();
  const settled = await storageSnapshot(a);
  assert.ok(totalOf(settled[SAVE_KEY])! >= D_GOALS, 'the newer cloud save D is the game after the recovery');
  assert.equal(settled[IMPORT_KEY], importCopy, 'the copy of B survived the second replacement byte for byte');
  assert.equal(settled[MARKER_KEY] ?? null, null);
  assert.equal(settled[EVIDENCE_KEY] ?? null, null);

  // The normal sign out after the lock has cleared removes the import copy from this device.
  const accountDialog = a.getByRole('dialog', { name: 'Konto' });
  // The "Was ist neu" notice shows once per account after the recovery: close it first.
  const notice = a.getByRole('button', { name: 'Verstanden', exact: true });
  if (await notice.isVisible().catch(() => false)) await notice.click();
  if (!(await accountDialog.isVisible())) await a.getByRole('button', { name: /^Konto von / }).click();
  await accountDialog.getByRole('button', { name: 'Abmelden' }).click();
  await a.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  const afterSignOut = await storageSnapshot(a);
  for (const key of [SAVE_KEY, META_KEY, IMPORT_KEY, MARKER_KEY, EVIDENCE_KEY]) assert.equal(afterSignOut[key] ?? null, null, `${key} is gone after the normal sign out`);
  console.log(`PUT log: ${putsIn(['setup']).length} in setup, ${putsIn(['leaving']).length} while leaving the old document, ${putsIn(['fault']).length} during the lock, ${putsIn(['after']).length} after the recovery`);
  await context.close();
});

test('control: import C, then a newer cloud save D without a fault: D is the game, the copy of B is still restorable, no lock remains', { skip }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  const a = await context.newPage();
  await a.addInitScript(FAULT_SCRIPT);
  await signUp(a, 'Plain');
  const userId = (JSON.parse((await storageSnapshot(a))[META_KEY]!) as { userId: string }).userId;
  const before = JSON.parse((await storageSnapshot(a))[SAVE_KEY]!) as Record<string, unknown>;
  const cSave = { ...before, goals: 321, totalGoals: 321, seasonGoals: 321, clicks: 77 };
  await a.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click();
  await a.locator('.save-file-controls input[type=file]').setInputFiles({ name: 'spielstand.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'goal-clicker-save', version: 1, exportedAt: new Date().toISOString(), keys: { [SAVE_KEY]: JSON.stringify(cSave) } })) });
  const confirm = a.getByRole('alertdialog', { name: 'Spielstand aus Datei laden?' });
  await confirm.waitFor();
  const reloaded = a.waitForEvent('load');
  await confirm.getByRole('button', { name: 'Spielstand ersetzen' }).click();
  await reloaded;
  await gameShown(a).waitFor();
  await a.waitForTimeout(2500);
  const importCopy = (await storageSnapshot(a))[IMPORT_KEY]!;
  assert.ok(importCopy);
  const other = await context.newPage();
  await other.goto(BASE, { waitUntil: 'networkidle' });
  await other.close();
  let row: postgres.Row | undefined;
  for (let i = 0; i < 40 && !row; i++) { [row] = await admin`select save_json, version from cloud_saves where user_id = ${userId}`; if (!row) await new Promise((resolve) => setTimeout(resolve, 500)); }
  const keysD = JSON.parse(String(row!.save_json)) as Record<string, string>;
  keysD[SAVE_KEY] = JSON.stringify({ ...JSON.parse(keysD[SAVE_KEY]!), goals: D_GOALS, totalGoals: D_GOALS, seasonGoals: D_GOALS, clicks: D_GOALS });
  const versionD = Number(row!.version) + 1;
  await admin`update cloud_saves set save_json = ${JSON.stringify(keysD)}, version = ${versionD}, active = true, active_version = ${versionD} where user_id = ${userId}`;
  for (let round = 0; round < 2; round++) {
    await a.reload({ waitUntil: 'networkidle' });
    await gameShown(a).waitFor();
    const snapshot = await storageSnapshot(a);
    assert.ok(totalOf(snapshot[SAVE_KEY])! >= D_GOALS, `round ${round}: D is the game`);
    assert.equal(snapshot[IMPORT_KEY], importCopy, `round ${round}: the copy of B is byte for byte the same`);
    assert.equal(snapshot[MARKER_KEY] ?? null, null);
    assert.equal(snapshot[EVIDENCE_KEY] ?? null, null);
  }
  if (!(await a.locator('.save-file-controls').isVisible())) await a.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click();
  await a.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true }).waitFor();
  await context.close();
});
