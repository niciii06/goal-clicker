// The whole interrupted replacement through the product entry point (sign in, newer cloud save, real applyCloudSave in the
// page), with a browser storage outage injected by this harness only, right after the recovery marker was removed.
// Mock login, scratch database, synthetic accounts and saves. Needs TEST_DATABASE_URL and Chromium (no WebKit here).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { startMockNeonAuth } from './mock-neon-auth.ts';

const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
const skip = databaseUrl ? false : 'TEST_DATABASE_URL is not set';
const AUTH_PORT = 54398;
const PORT = Number(process.env.REPLACE_TEST_PORT ?? 8798);
const BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3';
const MARKER_KEY = 'goalClickerCloudReplacePendingV1';
const env = {
  ...process.env,
  NEXT_DIST_DIR: '.next-replace',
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
  if (process.env.REPLACE_TEST_REUSE_BUILD !== '1') {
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
const NEW_GOALS = 777;
/** Every PUT to the cloud save with the phase it happened in: setup (before the fault), fault (from the replacement until the storage is back), after. Nothing is cleared. */
type Phase = 'setup' | 'fault' | 'after';
const putLog: { phase: Phase; at: number; url: string }[] = [];
let phase: Phase = 'setup';
const putsIn = (wanted: Phase) => putLog.filter((entry) => entry.phase === wanted);

/** Armed per tab through window.name (survives a reload of the tab): after the marker was removed every Storage call throws until __storageUp(). */
const OUTAGE_SCRIPT = `(() => {
  globalThis.__name = (fn) => fn;
  if (window.name !== '__outage_armed') return;
  const proto = Storage.prototype, get = proto.getItem, set = proto.setItem, remove = proto.removeItem;
  let down = false;
  const fail = () => { throw new DOMException('Access denied', 'SecurityError'); };
  proto.getItem = function (key) { if (down) fail(); return get.call(this, key); };
  proto.setItem = function (key, value) {
    if (down) fail();
    // The exact transaction boundary: the whole storage as it is immediately before the first write of the recovery marker.
    if (key === 'goalClickerCloudReplacePendingV1' && window.__baseline === undefined && get.call(this, key) === null) {
      window.__baseline = Object.fromEntries(Object.keys(this).map((name) => [name, get.call(this, name)]));
    }
    return set.call(this, key, value);
  };
  proto.removeItem = function (key) { if (down) fail(); const out = remove.call(this, key); if (key === 'goalClickerCloudReplacePendingV1') down = true; return out; };
  window.__storageUp = () => { down = false; };
  window.__storageIsDown = () => down;
})();`;

async function signUp(p: Page, name: string) {
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.getByRole('tab', { name: 'Konto erstellen' }).click();
  await p.getByLabel('Benutzername').fill(name);
  await p.getByText('Dieser Benutzername ist frei.').waitFor();
  await p.getByLabel('Anzeigename').fill(name);
  await p.getByLabel(/^Passwort \(mindestens/).fill('Passwort-12345');
  await p.getByLabel('Passwort wiederholen', { exact: true }).fill('Passwort-12345');
  await p.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcomePack(p);
  const ball = p.getByRole('button', { name: 'Fussball anklicken' });
  const box = (await ball.boundingBox())!;
  for (let i = 0; i < 5; i++) { await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await p.waitForTimeout(80); }
  await p.evaluate(() => window.dispatchEvent(new Event('goalclicker:flush-save')));
  await p.waitForTimeout(1500);
}

/** A distinct, newer synthetic cloud save for this account (the only direct write of the test: the scratch database). */
async function makeNewerCloudSave(userId: string) {
  let row: postgres.Row | undefined;
  for (let i = 0; i < 40 && !row; i++) { [row] = await admin`select save_json, version from cloud_saves where user_id = ${userId}`; if (!row) await new Promise((resolve) => setTimeout(resolve, 500)); }
  assert.ok(row, 'the account has an uploaded cloud save');
  const keys = JSON.parse(String(row.save_json)) as Record<string, string>;
  const game = JSON.parse(keys[SAVE_KEY]!) as Record<string, unknown>;
  Object.assign(game, { goals: NEW_GOALS, totalGoals: NEW_GOALS, seasonGoals: NEW_GOALS, clicks: NEW_GOALS });
  keys[SAVE_KEY] = JSON.stringify(game);
  const version = Number(row.version) + 1;
  await admin`update cloud_saves set save_json = ${JSON.stringify(keys)}, version = ${version}, active = true, active_version = ${version} where user_id = ${userId}`;
  return keys[SAVE_KEY]!;
}

const totalOf = (text: string | null | undefined) => (text ? (JSON.parse(text) as { totalGoals: number }).totalGoals : null);

test('interrupted replacement through the UI: outage right after the marker went, recovery, reload: exact old save back, stale tab locked, no PUT', { skip }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH', acceptDownloads: true });
  phase = 'setup'; putLog.length = 0;
  context.on('request', (request) => { if (request.method() === 'PUT' && request.url().includes('/api/save')) putLog.push({ phase, at: Date.now(), url: request.url() }); });
  const a = await context.newPage();
  await a.addInitScript(OUTAGE_SCRIPT);
  await signUp(a, 'Outage');
  const oldSnapshot = await storageSnapshot(a);
  const oldGame = oldSnapshot[SAVE_KEY]!;
  const userId = (JSON.parse(oldSnapshot.goalClickerCloudMetaV1!) as { userId: string }).userId;
  assert.ok(totalOf(oldGame)! >= 5 && totalOf(oldGame)! < NEW_GOALS, 'a distinct, small old game');

  // The stale second tab: open, same account, playing the old game.
  const b = await context.newPage();
  await b.addInitScript(OUTAGE_SCRIPT);
  await b.goto(BASE, { waitUntil: 'networkidle' });
  await b.getByRole('button', { name: 'Fussball anklicken' }).waitFor();

  // Another device stored a newer, different game in the cloud. Tab A will replace its local game with it at the next start.
  const newGame = await makeNewerCloudSave(userId);
  const cloudBefore = await cloudRow();
  const setupPuts = putsIn('setup').length;
  phase = 'fault';

  // Arm the outage in tab A only, then start the normal replacement by reloading: sign in and sync run the real applyCloudSave.
  await a.evaluate(() => { window.name = '__outage_armed'; });
  await a.reload({ waitUntil: 'domcontentloaded' });
  await a.waitForFunction(() => (window as unknown as { __storageIsDown?: () => boolean }).__storageIsDown?.() === true, null, { timeout: 30_000 });
  await a.waitForTimeout(2000);
  assert.equal(await a.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, 'tab A does not start a game during the outage');

  // The stale tab locked at once and writes nothing.
  await b.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ state: 'detached', timeout: 10_000 });
  const staleStorage = await storageSnapshot(b);
  await b.evaluate(() => window.dispatchEvent(new Event('goalclicker:flush-save')));
  await b.waitForTimeout(2500);
  assert.deepEqual(await storageSnapshot(b), staleStorage, 'the stale tab writes nothing, not even on a flush');
  assert.deepEqual(putsIn('fault'), [], 'no PUT from either tab while the fault is active');
  assert.equal(staleStorage[MARKER_KEY] != null || staleStorage[EVIDENCE_KEY] != null, true, 'the lock is in the shared storage');

  // The exact old save, captured by the harness immediately before the first marker write: the byte for byte baseline.
  const baseline = await a.evaluate(() => (window as unknown as { __baseline?: Record<string, string | null> }).__baseline);
  assert.ok(baseline, 'the harness captured the storage immediately before the first marker write');
  const exactOld = baseline[SAVE_KEY]!;
  assert.ok(exactOld, 'the baseline holds the old game');
  assert.ok(totalOf(exactOld)! >= 5 && totalOf(exactOld)! < NEW_GOALS, 'the baseline is the small old game, distinct from the new one');
  assert.notEqual(exactOld, newGame);

  // Storage recovers (harness), and only then the tab reloads.
  await a.evaluate(() => { (window as unknown as { __storageUp: () => void }).__storageUp(); window.name = ''; });
  const afterOutage = await storageSnapshot(a);
  assert.ok(afterOutage[EVIDENCE_KEY], 'the evidence copy is there');
  // The marker was removed when the storage went down. The stale tab may already have rebuilt it from the evidence: only then, and only as exactly the evidence.
  assert.ok((afterOutage[MARKER_KEY] ?? null) === null || afterOutage[MARKER_KEY] === afterOutage[EVIDENCE_KEY], 'the marker is absent or exactly the evidence');
  const record = JSON.parse(afterOutage[EVIDENCE_KEY]!) as { previous: Record<string, string | null> };
  for (const [key, value] of Object.entries(record.previous)) assert.equal(value, baseline[key] ?? null, `the record holds the baseline value of ${key}`);
  assert.equal(record.previous[SAVE_KEY], exactOld, 'the record holds the exact old game');
  assert.equal(totalOf(afterOutage[SAVE_KEY]), NEW_GOALS, 'the new synthetic save is what the storage holds now');
  phase = 'after';
  await a.reload({ waitUntil: 'networkidle' });
  await a.getByRole('heading', { name: 'Spielstand gesichert halten' }).waitFor();
  assert.equal(await a.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, 'no game after the reload');
  assert.ok(await a.evaluate((key) => localStorage.getItem(key), MARKER_KEY), 'the marker is back');
  assert.deepEqual([...putsIn('fault'), ...putsIn('after')], [], 'no PUT during the fault, after the recovery or on the reload');
  assert.deepEqual(await cloudRow(), cloudBefore, 'the cloud save is untouched');

  // The exact old save is recoverable as a file, distinct from the new one.
  const [download] = await Promise.all([a.waitForEvent('download'), a.getByRole('button', { name: 'Spielstand als Datei sichern' }).click()]);
  const file = JSON.parse(await readFile((await download.path())!, 'utf8')) as { keys: Record<string, string> };
  assert.equal(file.keys[SAVE_KEY], exactOld, 'byte for byte the old game of the transaction boundary');
  assert.notEqual(file.keys[SAVE_KEY], newGame);

  // The restore brings the old save back and the lock goes (the stale tab then reloads on its own).
  // The cloud is not reachable during the restore, so the normal sync cannot immediately replace the restored game again.
  await a.route('**/api/save**', (route) => route.abort());
  // A verified restore reloads the page; read the storage after that (the cloud is unreachable, so no game and no sync starts there).
  const reloaded = a.waitForEvent('load');
  await a.getByRole('button', { name: 'Wiederherstellung erneut versuchen' }).click();
  await reloaded;
  await a.waitForFunction((key) => localStorage.getItem(key) === null, MARKER_KEY);
  const restored = await storageSnapshot(a);
  assert.equal(restored[MARKER_KEY] ?? null, null);
  assert.equal(restored[EVIDENCE_KEY] ?? null, null);
  assert.equal(restored[SAVE_KEY], exactOld, 'the restore put back byte for byte the old game');
  assert.deepEqual([...putsIn('fault'), ...putsIn('after')], [], 'the recovery uploaded nothing');
  console.log(`PUT log: ${setupPuts} in setup, ${putsIn('fault').length} during the fault, ${putsIn('after').length} after the recovery`);
  await context.close();
});

test('control: the same replacement without an outage is durable across reloads', { skip }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  const a = await context.newPage();
  await a.addInitScript(OUTAGE_SCRIPT);
  await signUp(a, 'Control');
  // A second tab hides the first one, which uploads its game at once.
  const other = await context.newPage();
  await other.goto(BASE, { waitUntil: 'networkidle' });
  await other.close();
  const oldGame = (await storageSnapshot(a))[SAVE_KEY]!;
  const userId = (JSON.parse((await storageSnapshot(a)).goalClickerCloudMetaV1!) as { userId: string }).userId;
  await makeNewerCloudSave(userId);
  await a.reload({ waitUntil: 'networkidle' });
  await a.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  for (let round = 0; round < 2; round++) {
    const snapshot = await storageSnapshot(a);
    assert.ok(totalOf(snapshot[SAVE_KEY])! >= NEW_GOALS, `round ${round}: the new synthetic save is stored`);
    assert.notEqual(snapshot[SAVE_KEY], oldGame);
    assert.equal(snapshot[MARKER_KEY] ?? null, null);
    assert.equal(snapshot[EVIDENCE_KEY] ?? null, null);
    await a.reload({ waitUntil: 'networkidle' });
    await a.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  }
  await context.close();
});
