// The recovery screen of an unsettled cloud save replacement, in a real browser against the mock login and a scratch
// database (synthetic account, nothing real). The unsettled state is produced by the real applyCloudSave in a
// memory storage whose writes break, and then copied into the browser's storage. Needs TEST_DATABASE_URL and Chromium.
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
const AUTH_PORT = 54397;
const PORT = Number(process.env.REPLACE_TEST_PORT ?? 8796);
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

test('an unsettled replacement shows the recovery screen: no game, no write, no PUT, the exact old save as a file; sign out keeps it; restore brings it back', { skip }, async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH', acceptDownloads: true });
  page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
  page.on('request', (request) => { if (request.method() === 'PUT' && request.url().includes('/api/save')) requests.push(`${request.method()} ${request.url()}`); });

  // A real account with a played game.
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill('Recover');
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill('Recover');
  await page.getByLabel(/^Passwort \(mindestens/).fill('Passwort-12345');
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill('Passwort-12345');
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcomePack(page);
  const ball = page.getByRole('button', { name: 'Fussball anklicken' });
  const box = (await ball.boundingBox())!;
  for (let i = 0; i < 5; i++) { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(80); }
  await page.evaluate(() => window.dispatchEvent(new Event('goalclicker:flush-save')));
  await page.waitForTimeout(1500);
  const oldSnapshot = await storageSnapshot(page);
  const oldGame = oldSnapshot[SAVE_KEY]!;
  assert.ok(oldGame && JSON.parse(oldGame).totalGoals >= 5, 'a played game is stored');
  const meta = JSON.parse(oldSnapshot.goalClickerCloudMetaV1!) as { userId: string };

  // The unsettled state, made by the real applyCloudSave on a copy of this storage whose writes break after three.
  const memory = new Map<string, string>(Object.entries(oldSnapshot).filter(([, value]) => value !== null) as [string, string][]);
  let writes = 0;
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { if (++writes > 3) throw new Error('Quota exceeded'); memory.set(k, v); }, removeItem: (k: string) => { memory.delete(k); } }, window: new EventTarget(), document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' } });
  const { applyCloudSave, CloudApplyError } = await import('../../app/cloud-sync.ts');
  const incoming = { [SAVE_KEY]: JSON.stringify({ goals: 9000, totalGoals: 9000, clicks: 9000, seasons: 1, stars: 2 }), goalClickerLayoutV3: 'layout-from-cloud' };
  assert.throws(() => applyCloudSave(meta.userId, { version: 99, updatedAt: null, active: true, activeVersion: 99, keys: incoming }), (error) => error instanceof CloudApplyError && error.restored === false);
  const unsettled = Object.fromEntries(memory.entries());
  assert.ok(unsettled[MARKER_KEY], 'the recovery record is in the copied state');
  await page.evaluate(({ values, known }) => {
    for (const key of known) if (!(key in values)) localStorage.removeItem(key);
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  }, { values: unsettled, known: Object.keys(oldSnapshot) });
  const unsettledSnapshot = await storageSnapshot(page);
  const cloudBefore = await cloudRow();
  requests.length = 0;

  // Reload: the recovery screen, never the game.
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Spielstand gesichert halten' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, 'the game is not started');
  await page.waitForTimeout(2500);
  // Every start takes the save lock to look at the record, and the lock renews its own ticket; nothing else may change.
  const withoutTicket = (state: Record<string, string | null>) => Object.fromEntries(Object.entries(state).filter(([key]) => key !== 'goalClickerSaveTicketV1'));
  assert.deepEqual(withoutTicket(await storageSnapshot(page)), withoutTicket(unsettledSnapshot), 'the screen writes nothing');
  assert.deepEqual(requests, [], 'no PUT');
  assert.deepEqual(await cloudRow(), cloudBefore, 'the cloud save is untouched');

  assert.equal(await page.getByRole('button', { name: /verwerfen|discard/i }).count(), 0, 'no way to just drop the record');
  // The export is the exact old save from the record, not the half replaced state in the storage.
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Spielstand als Datei sichern' }).click()]);
  const file = JSON.parse(await readFile((await download.path())!, 'utf8')) as { keys: Record<string, string> };
  assert.equal(file.keys[SAVE_KEY], oldGame, 'exactly the old game');
  assert.notEqual(file.keys[SAVE_KEY], unsettledSnapshot[SAVE_KEY]);

  // Sign out forgets the account data but keeps the record; the next login meets the same screen.
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await page.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  assert.ok(await page.evaluate((key) => localStorage.getItem(key), MARKER_KEY), 'the recovery record survived the sign out');
  const protectedKeys = ['goalClickerCloudReplacePendingV1', SAVE_KEY, 'goalClickerCloudMetaV1', 'goalClickerSaveRevisionV1', 'goalClickerLayoutV3'];
  const protectedNow = async () => page.evaluate((keys) => Object.fromEntries(keys.map((key) => [key, localStorage.getItem(key)])), protectedKeys);
  const protectedBefore = await protectedNow();
  const neutral = async (who: string) => {
    await page.getByRole('heading', { name: 'Gerät vorübergehend gesperrt' }).waitFor();
    for (const name of ['Spielstand als Datei sichern', 'Bisherigen Spielstand wiederherstellen', 'Kopie verwerfen', 'Wiederherstellung erneut versuchen']) assert.equal(await page.getByRole('button', { name }).count(), 0, `${who}: no "${name}"`);
    assert.equal(await page.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, `${who}: no game`);
    const text = await page.locator('body').innerText();
    assert.equal(/Spielstand gesichert halten|Recover|Tore|1000|9000/.test(text), false, `${who}: the screen says nothing about the save or its owner`);
    await page.waitForTimeout(1500);
    assert.deepEqual(await protectedNow(), protectedBefore, `${who}: the protected record and keys are untouched`);
    assert.deepEqual(requests, [], `${who}: no PUT`);
  };

  // Another account (synthetic) signs up in the same browser: neutral screen, nothing offered, nothing touched.
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill('Stranger');
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill('Stranger');
  await page.getByLabel(/^Passwort \(mindestens/).fill('Passwort-67890');
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill('Passwort-67890');
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await neutral('other account');
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await page.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  assert.deepEqual(await protectedNow(), protectedBefore, 'signing the other account out clears nothing');

  // A guest start meets the same neutral screen and writes nothing.
  await page.getByRole('button', { name: 'Als Gast fortfahren' }).click();
  await neutral('guest');
  await page.getByRole('button', { name: 'Zur Anmeldung' }).click();
  await page.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  assert.deepEqual(await protectedNow(), protectedBefore, 'the guest attempt clears nothing');

  // The original owner signs in again: the same recovery screen as before.
  await page.getByLabel('Benutzername').fill('Recover');
  await page.getByLabel('Passwort', { exact: true }).fill('Passwort-12345');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page.getByRole('heading', { name: 'Spielstand gesichert halten' }).waitFor();
  assert.deepEqual(requests, [], 'still no PUT');

  // Restore: everything is back exactly, the record is gone, the game starts.
  await page.getByRole('button', { name: 'Wiederherstellung erneut versuchen' }).click();
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), MARKER_KEY), null);
  const restored = await storageSnapshot(page);
  assert.equal(restored[SAVE_KEY] && JSON.parse(restored[SAVE_KEY]!).totalGoals >= JSON.parse(oldGame).totalGoals, true);
  assert.deepEqual(problems, []);
  await context.close();
});

// Evidence and a second tab: the record survives a storage failure after the marker went (kept as an evidence copy),
// an already open tab of the same origin locks at once, and the exact old save is restorable afterwards.
test('evidence copy only (marker lost): an open second tab locks at once, a reload keeps the old save recoverable, and a restore plus reload is a clean control', { skip }, async () => {
  const EVIDENCE_KEY = 'goalClickerCloudReplaceEvidenceV1';
  const putRequests: string[] = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  const a = await context.newPage();
  await a.addInitScript('globalThis.__name = (fn) => fn;');
  const watch = (p: Page) => p.on('request', (request) => { if (request.method() === 'PUT' && request.url().includes('/api/save')) putRequests.push(request.url()); });
  watch(a);
  await a.goto(BASE, { waitUntil: 'networkidle' });
  await a.getByRole('tab', { name: 'Konto erstellen' }).click();
  await a.getByLabel('Benutzername').fill('Twotab');
  await a.getByText('Dieser Benutzername ist frei.').waitFor();
  await a.getByLabel('Anzeigename').fill('Twotab');
  await a.getByLabel(/^Passwort \(mindestens/).fill('Passwort-12345');
  await a.getByLabel('Passwort wiederholen', { exact: true }).fill('Passwort-12345');
  await a.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcomePack(a);
  const ball = a.getByRole('button', { name: 'Fussball anklicken' });
  const box = (await ball.boundingBox())!;
  for (let i = 0; i < 5; i++) { await a.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await a.waitForTimeout(80); }
  await a.evaluate(() => window.dispatchEvent(new Event('goalclicker:flush-save')));
  await a.waitForTimeout(1500);
  const oldSnapshot = await storageSnapshot(a);
  const oldGame = oldSnapshot[SAVE_KEY]!;
  const meta = JSON.parse(oldSnapshot.goalClickerCloudMetaV1!) as { userId: string };

  // The second tab of the same origin, open and playing.
  const b = await context.newPage();
  await b.addInitScript('globalThis.__name = (fn) => fn;');
  watch(b);
  await b.goto(BASE, { waitUntil: 'networkidle' });
  await b.getByRole('button', { name: 'Fussball anklicken' }).waitFor();

  // A record for the real old save, made by the real applyCloudSave in a memory storage; then the state after a crash
  // right after the marker went: the evidence copy is there, the marker is not.
  const memory = new Map<string, string>(Object.entries(oldSnapshot).filter(([, value]) => value !== null) as [string, string][]);
  let writes = 0;
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { if (++writes > 3) throw new Error('Quota exceeded'); memory.set(k, v); }, removeItem: (k: string) => { memory.delete(k); } }, window: new EventTarget(), document: { addEventListener() {}, removeEventListener() {}, visibilityState: 'visible' } });
  const { applyCloudSave } = await import('../../app/cloud-sync.ts');
  try { applyCloudSave(meta.userId, { version: 99, updatedAt: null, active: true, activeVersion: 99, keys: { [SAVE_KEY]: JSON.stringify({ goals: 9000, totalGoals: 9000, clicks: 9000, seasons: 1, stars: 2 }) } }); } catch { /* unsettled on purpose */ }
  const record = memory.get(MARKER_KEY)!;
  assert.ok(record, 'a record exists');
  const cloudBefore = await cloudRow();
  putRequests.length = 0;

  await a.evaluate(({ key, text }) => { localStorage.setItem(key, text); }, { key: EVIDENCE_KEY, text: record });
  // Tab B sees the storage change: neutral screen, no game, nothing written, no PUT.
  await b.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ state: 'detached', timeout: 10_000 });
  const lockedStorage = await storageSnapshot(b);
  await b.waitForTimeout(2500);
  assert.deepEqual(await storageSnapshot(b), lockedStorage, 'the open second tab writes nothing');
  assert.deepEqual(putRequests, [], 'no PUT from either tab');
  assert.deepEqual(await cloudRow(), cloudBefore, 'the cloud save is untouched');

  // A reload of tab A: record put back, recovery screen, the exact old save is the offered one.
  await a.reload({ waitUntil: 'networkidle' });
  await a.getByRole('heading', { name: 'Spielstand gesichert halten' }).waitFor();
  assert.equal(await a.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, 'no game after the reload');
  assert.equal(await a.evaluate((key) => localStorage.getItem(key), MARKER_KEY), record, 'the marker was put back from the evidence');
  const [download] = await Promise.all([a.waitForEvent('download'), a.getByRole('button', { name: 'Spielstand als Datei sichern' }).click()]);
  const file = JSON.parse(await readFile((await download.path())!, 'utf8')) as { keys: Record<string, string> };
  assert.equal(file.keys[SAVE_KEY], oldGame, 'exactly the old game');
  assert.deepEqual(putRequests, [], 'still no PUT');

  // Restore, then a reload: the clean control (no marker, no evidence, game starts).
  await a.getByRole('button', { name: 'Wiederherstellung erneut versuchen' }).click();
  await a.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  await a.reload({ waitUntil: 'networkidle' });
  await a.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  assert.equal(await a.evaluate(([m, e]) => [localStorage.getItem(m), localStorage.getItem(e)], [MARKER_KEY, EVIDENCE_KEY]).then((v) => v.every((x) => x === null)), true);
  assert.equal(JSON.parse((await storageSnapshot(a))[SAVE_KEY]!).totalGoals >= JSON.parse(oldGame).totalGoals, true);
  await context.close();
});
