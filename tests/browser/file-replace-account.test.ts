// Import and restore under the recovery record with the login gate, the cloud save and a scratch database (real production build, mock login):
// a cut off attempt of an account and of a guest, sign out inside the lock, and a newer save that leaves the export (and the sign out) only.
// Synthetic accounts and saves. The suite truncates the database it is given, so it refuses anything but a loopback host. By hand:
//   TEST_DATABASE_URL=postgres://...@127.0.0.1:5432/scratch node --import tsx --test --test-concurrency=1 tests/browser/file-replace-account.test.ts
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { startMockNeonAuth } from './mock-neon-auth.ts';
import { buildSaveFile } from '../../app/game/save-export.ts';
import { CLOUD_META_KEY } from '../../app/cloud-sync.ts';
import { IMPORT_RECOVERY_STORAGE_KEY, STORAGE_KEY } from '../../app/game/constants.ts';

const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
if (!databaseUrl && process.env.CI) throw new Error('TEST_DATABASE_URL is not set in CI: this suite must run, not skip');
if (databaseUrl && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(databaseUrl).hostname)) throw new Error('Refusing to run: TEST_DATABASE_URL is not on a loopback host (this suite truncates the whole database)');
const skip = databaseUrl ? false : 'TEST_DATABASE_URL is not set';
const AUTH_PORT = 54399, PORT = Number(process.env.FILE_REPLACE_ACCOUNT_PORT ?? 8943), BASE = `http://127.0.0.1:${PORT}`;
const RECORD = 'goalClickerCloudReplacePendingV1', REVISION = 'goalClickerSaveRevisionV1', PASSWORD = 'Passwort-12345';
const env = { ...process.env, NEXT_DIST_DIR: '.next-account', NEON_AUTH_BASE_URL: `http://127.0.0.1:${AUTH_PORT}/neondb/auth`, NEON_AUTH_COOKIE_SECRET: 'browser-test-cookie-secret-0123456789abcdef', LEGACY_PASSWORD_DATABASE_URL: databaseUrl, AUTH_SESSION_CACHE_SECONDS: '0', DATABASE_URL: databaseUrl };
type Save = Record<string, unknown> & { clicks: number };
type Snapshot = Record<string, string>;
let admin: postgres.Sql, auth: ReturnType<typeof startMockNeonAuth>, server: ChildProcess | undefined, browser: Browser;

before(async () => {
  if (!databaseUrl) return;
  admin = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await migrate(drizzle(admin), { migrationsFolder: 'drizzle' });
  await admin`truncate coop_rooms, solo_travel, player_accounts, profiles, cloud_saves, auth_identities, legacy_identities, account_recovery, recovery_codes, rate_limits`;
  await admin`create schema if not exists migration_private`;
  await admin`create table if not exists migration_private.legacy_passwords(account_id uuid primary key,login_email text unique not null,password_hash text not null)`;
  auth = startMockNeonAuth(AUTH_PORT);
  if (process.env.ACCOUNT_TEST_REUSE_BUILD !== '1' && !existsSync('.next-account/BUILD_ID')) assert.equal(spawnSync('node_modules/.bin/next', ['build'], { env, stdio: 'inherit' }).status, 0, 'next build failed');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { env, stdio: 'ignore', detached: true });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } }
  await auth?.close(); await admin?.end();
});

const ball = (page: Page) => page.getByRole('button', { name: 'Fussball anklicken' });
const snapshot = (page: Page) => page.evaluate(() => ({ ...localStorage }) as Record<string, string>);
const clicksOf = (raw: string | null | undefined) => (JSON.parse(raw ?? 'null') as Save | null)?.clicks ?? null;
/** The save as a whole, without the bookkeeping of open tabs and the state of the login screen. */
const saved = (state: Snapshot) => Object.fromEntries(Object.entries(state).filter(([k]) => /^goalClicker/.test(k) && !/SaveTicket|SaveWriter|Guest|ProfileCache|ProfileV/.test(k)));
const home = async (page: Page) => {
  await page.getByRole('button', { name: 'Home', exact: true }).first().waitFor({ timeout: 30000 });
  const news = page.getByRole('button', { name: 'Verstanden', exact: true });   // «Was ist neu» shows once for an imported save
  if (await news.waitFor({ timeout: 1500 }).then(() => true, () => false)) await news.click();
  // Right after an import the click can still meet the old page, which then loads again on its own tab.
  for (let i = 0; i < 20; i++) { await page.getByRole('button', { name: 'Home', exact: true }).first().click({ timeout: 30000 }); if (await ball(page).waitFor({ state: 'visible', timeout: 1500 }).then(() => true, () => false)) return; }
  assert.fail('the ball is not shown on Home');
};
const play = async (page: Page, times: number) => { for (let i = 0; i < times; i++) await ball(page).click({ delay: 5 }); };
const stored = (page: Page, clicks: number) => page.waitForFunction(([key, count]) => (JSON.parse(localStorage.getItem(key as string) ?? '{}') as { clicks: number }).clicks >= (count as number), [STORAGE_KEY, clicks] as const, { timeout: 30000 });

async function open() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH', acceptDownloads: true });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  const problems: string[] = [], notices: string[] = [], uploads: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message)); page.on('dialog', (d) => { notices.push(d.message()); void d.accept(); });
  context.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes('/api/save')) uploads.push(r.url()); });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  return { context, page, problems, notices, uploads };
}
async function started(page: Page) {
  await ball(page).waitFor({ timeout: 30000 });
  const skipButton = page.getByRole('dialog').getByRole('button', { name: 'Überspringen' });
  try { await skipButton.waitFor({ timeout: 6000 }); await skipButton.click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Beenden' }).click(); } catch { /* no tutorial */ }
  await page.waitForFunction((key) => localStorage.getItem(key) !== null, STORAGE_KEY, { timeout: 30000 });   // a new game is stored by the first autosave
}
async function signUp(page: Page, name: string) {
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill(name); await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill(name); await page.getByLabel(/^Passwort \(mindestens/).fill(PASSWORD); await page.getByLabel('Passwort wiederholen', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click(); await started(page);
}
async function signIn(page: Page, name: string) {
  await page.getByLabel('Benutzername').fill(name); await page.getByLabel('Passwort', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}
const loginShown = (page: Page) => page.getByRole('button', { name: 'Mit Google anmelden' }).waitFor({ timeout: 30000 });

/** From now on the storage takes `writes` changes after the recovery record and refuses every further one, the undo included. A reload ends it. */
const refuseAfterRecord = (page: Page, writes: number) => page.evaluate(([record, allowed]) => {
  const proto = Storage.prototype, set = proto.setItem, remove = proto.removeItem;
  let left = -1;
  const change = (storage: Storage, key: string) => { if (storage !== localStorage || left < 0 || key === record) return; if (left === 0) throw new DOMException('refused', 'QuotaExceededError'); left -= 1; };
  proto.setItem = function (k: string, v: string) { change(this, k); set.call(this, k, v); if (this === localStorage && k === record && left < 0) left = allowed; };
  proto.removeItem = function (k: string) { change(this, k); remove.call(this, k); };
}, [RECORD, writes] as const);
async function clubTab(page: Page) {
  if (!(await page.locator('.save-file-controls').isVisible())) await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click();
  await page.locator('.save-file-controls').waitFor({ state: 'visible' });
}
async function importFile(page: Page, clicks: number) {
  const now = JSON.parse((await snapshot(page))[STORAGE_KEY]) as Save;
  const text = JSON.stringify(buildSaveFile({ [STORAGE_KEY]: JSON.stringify({ ...now, goals: 6e5, totalGoals: 6e5, seasonGoals: 6e5, clicks, lastSaved: Date.now() }) }));
  await clubTab(page);
  await page.locator('.save-file-controls input[type=file]').setInputFiles({ name: 'spielstand.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.getByRole('alertdialog', { name: 'Spielstand aus Datei laden?' }).getByRole('button', { name: 'Spielstand ersetzen' }).click();
}
async function restoreCopy(page: Page) {
  await clubTab(page); await page.getByRole('button', { name: 'Vorherigen Stand wiederherstellen', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Vorherigen Stand wiederherstellen?' }).getByRole('button', { name: 'Wiederherstellen' }).click();
}
const waitForClicks = (page: Page, from: number, to: number) => page.waitForFunction(([record, key, a, b]) => {
  const raw = localStorage.getItem(key as string), clicks = raw ? (JSON.parse(raw) as { clicks: number }).clicks : -1;
  return localStorage.getItem(record as string) === null && clicks >= (a as number) && clicks < (b as number);
}, [RECORD, STORAGE_KEY, from, to] as const, { timeout: 30000 });
/** The attempt is pending: said once, the record is stored, and neither playing nor waiting changes or uploads anything. */
async function assertLocked(page: Page, notices: string[], uploads: string[]) {
  for (let i = 0; i < 100 && !notices.length; i++) await page.waitForTimeout(100);
  assert.equal(notices.length, 1, 'said once'); assert.match(notices[0], /Es wird nichts mehr gespeichert oder hochgeladen/); notices.length = 0;
  const held = await snapshot(page), sent = uploads.length; assert.ok(held[RECORD], 'the recovery record is stored');
  await home(page); await play(page, 3); await page.waitForTimeout(3500);
  assert.deepEqual(saved(await snapshot(page)), saved(held), 'nothing is saved in the lock'); assert.equal(uploads.length, sent, 'nothing is uploaded in the lock');
}
/** A tab with an older version of the game does not know the record and saves. No game runs on this page. */
async function newerSave(page: Page, clicks: number) {
  await page.goto(`${BASE}/robots.txt`);
  await page.evaluate(([key, revision, count]) => {
    localStorage.setItem(key as string, JSON.stringify({ ...JSON.parse(localStorage.getItem(key as string)!), clicks: count }));
    localStorage.setItem(revision as string, String(Number(localStorage.getItem(revision as string) ?? 0) + 5));
  }, [STORAGE_KEY, REVISION, clicks] as const);
  const state = saved(await snapshot(page)); assert.equal(clicksOf(state[STORAGE_KEY]), clicks); return state;
}
async function assertExportOnly(page: Page, newer: Snapshot, actions: string[], from: number, to: number) {
  await page.getByRole('heading', { name: 'Spielstand gesichert halten' }).waitFor({ timeout: 30000 });
  assert.equal(await ball(page).count(), 0, 'no game in the lock'); assert.match(await page.getByRole('alert').first().innerText(), /neuerer Spielstand/);
  assert.deepEqual(await page.locator('.account-actions button').allInnerTexts(), actions);
  const requested = page.waitForEvent('download'); await page.getByRole('button', { name: 'Spielstand als Datei sichern', exact: true }).click();
  const clicks = clicksOf((JSON.parse(readFileSync((await (await requested).path())!, 'utf8')) as { keys: Snapshot }).keys[STORAGE_KEY])!;
  assert.ok(clicks >= from && clicks < to, `the file holds the previous game (${clicks})`);
  await page.waitForTimeout(3000); assert.deepEqual(saved(await snapshot(page)), newer, 'every key is byte for byte as before');
}

test('account: a cut off import and a cut off restore survive the reload with the progress on screen, both retries go through, and the cloud gets the result', { skip }, async () => {
  const { context, page, problems, notices, uploads } = await open();
  try {
    await signUp(page, 'Owner'); await play(page, 12);
    await refuseAfterRecord(page, 2); await importFile(page, 900); await assertLocked(page, notices, uploads);
    await page.reload({ waitUntil: 'networkidle' }); await waitForClicks(page, 12, 100); await home(page);
    await importFile(page, 900); await waitForClicks(page, 900, 2000); await home(page); await play(page, 4);
    await refuseAfterRecord(page, 2); await restoreCopy(page); await assertLocked(page, notices, uploads);
    await page.reload({ waitUntil: 'networkidle' }); await waitForClicks(page, 904, 2000); await home(page);
    assert.ok(clicksOf((JSON.parse((await snapshot(page))[IMPORT_RECOVERY_STORAGE_KEY]) as { keys: Snapshot }).keys[STORAGE_KEY])! >= 12, 'the copy is still the first game');
    await restoreCopy(page); await waitForClicks(page, 12, 100); await home(page);
    // The normal sign out uploads the restored game and then clears this browser.
    await page.getByRole('button', { name: /^Konto von / }).click(); await page.getByRole('dialog', { name: 'Konto' }).getByRole('button', { name: 'Abmelden' }).click(); await loginShown(page);
    const [row] = await admin`select save_json from cloud_saves`; const cloud = clicksOf((JSON.parse(String(row.save_json)) as Snapshot)[STORAGE_KEY])!;
    assert.ok(cloud >= 12 && cloud < 100, `the cloud holds the restored game (${cloud})`); assert.equal((await snapshot(page))[STORAGE_KEY], undefined);
    await signIn(page, 'Owner'); await home(page); await waitForClicks(page, 12, 100);
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('account: signing out from the game while the attempt is pending warns, keeps the stored game and the progress on screen, and the owner gets it back', { skip }, async () => {
  const { context, page, problems, notices, uploads } = await open();
  try {
    await signUp(page, 'Leaver'); await play(page, 15); await stored(page, 15); await play(page, 3);
    await refuseAfterRecord(page, 2); await importFile(page, 900); await assertLocked(page, notices, uploads);
    const sent = uploads.length;
    await page.getByRole('button', { name: /^Konto von / }).click(); await page.getByRole('dialog', { name: 'Konto' }).getByRole('button', { name: 'Abmelden' }).click(); await loginShown(page);
    // The login page is a new start: it settles the attempt (the stored game is back) and the tab's slot still holds what was on screen.
    assert.equal(notices.length, 1); assert.match(notices[0], /Trotzdem abmelden/);
    await page.waitForFunction((key) => localStorage.getItem(key) === null, RECORD); const left = await snapshot(page);
    assert.ok(clicksOf(left[STORAGE_KEY])! >= 15, 'the stored game is back'); assert.ok(Object.entries(left).some(([key, raw]) => key.startsWith('goalClickerPendingV1:') && clicksOf((JSON.parse(raw) as { game: string }).game)! >= 18), 'and the progress on screen');
    assert.equal(uploads.length, sent, 'nothing was uploaded');
    await signIn(page, 'Leaver'); await home(page); await stored(page, 18);
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('account: a newer save while the attempt is pending leaves export and sign out only, and the sign out keeps every key', { skip }, async () => {
  const { context, page, problems, notices, uploads } = await open();
  try {
    await signUp(page, 'Conflict'); await play(page, 11); await stored(page, 11);
    await refuseAfterRecord(page, 2); await importFile(page, 900); await assertLocked(page, notices, uploads);
    const sent = uploads.length, newer = await newerSave(page, 7000), actions = ['Spielstand als Datei sichern', 'Abmelden'];
    await page.goto(BASE, { waitUntil: 'networkidle' }); await assertExportOnly(page, newer, actions, 11, 100);
    await page.getByRole('button', { name: 'Abmelden', exact: true }).click(); await loginShown(page);
    assert.deepEqual(saved(await snapshot(page)), newer, 'the sign out clears nothing');
    // Somebody else on this device: neither the game nor the save of the owner, and nothing changes.
    await page.getByRole('button', { name: 'Als Gast fortfahren' }).click(); await page.getByRole('heading', { name: 'Gerät vorübergehend gesperrt' }).waitFor();
    assert.equal(await ball(page).count(), 0); assert.equal(await page.getByRole('button', { name: 'Spielstand als Datei sichern' }).count(), 0, 'no export for someone else');
    await page.waitForTimeout(3000); assert.deepEqual(saved(await snapshot(page)), newer, 'the guest changes nothing');
    await page.getByRole('button', { name: 'Zur Anmeldung' }).click(); await loginShown(page);
    await signIn(page, 'Conflict'); await assertExportOnly(page, newer, actions, 11, 100);
    assert.equal(uploads.length, sent, 'nothing is uploaded'); assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('guest behind the login gate: a cut off import survives the reload, and a newer save leaves the export only', { skip }, async () => {
  const { context, page, problems, notices, uploads } = await open();
  try {
    await page.getByRole('button', { name: 'Als Gast fortfahren' }).click(); await started(page); await play(page, 13); await stored(page, 13);
    await refuseAfterRecord(page, 2); await importFile(page, 900); await assertLocked(page, notices, uploads);
    await page.reload({ waitUntil: 'networkidle' }); await waitForClicks(page, 13, 100); await home(page);
    await refuseAfterRecord(page, 2); await importFile(page, 900); await assertLocked(page, notices, uploads);
    const newer = await newerSave(page, 7000);
    for (let start = 0; start < 2; start++) { await page.goto(BASE, { waitUntil: 'networkidle' }); await assertExportOnly(page, newer, ['Spielstand als Datei sichern'], 13, 100); }
    assert.deepEqual(uploads, []); assert.equal((await snapshot(page))[CLOUD_META_KEY], undefined); assert.deepEqual(problems, []);
  } finally { await context.close(); }
});
