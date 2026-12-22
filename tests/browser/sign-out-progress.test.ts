// What the player sees is what the cloud gets: signing out right after playing, a closing page, a refused upload, a save lock held by another
// tab and a full browser storage. A sign out that could not save everything asks first and clears nothing when the player stays.
// Real production build, mock login, scratch database, synthetic accounts and saves. The suite truncates the database it is given, so it
// refuses anything but a loopback host. By hand:
//   TEST_DATABASE_URL=postgres://...@127.0.0.1:5432/scratch node --import tsx --test --test-concurrency=1 tests/browser/sign-out-progress.test.ts
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { startMockNeonAuth } from './mock-neon-auth.ts';
import { STORAGE_KEY } from '../../app/game/constants.ts';

const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
if (!databaseUrl && process.env.CI) throw new Error('TEST_DATABASE_URL is not set in CI: this suite must run, not skip');
if (databaseUrl && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(databaseUrl).hostname)) throw new Error('Refusing to run: TEST_DATABASE_URL is not on a loopback host (this suite truncates the whole database)');
const skip = databaseUrl ? false : 'TEST_DATABASE_URL is not set';
const AUTH_PORT = 54399, PORT = Number(process.env.SIGN_OUT_TEST_PORT ?? 8944), BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'Passwort-12345';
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
const play = async (page: Page, times: number) => { for (let i = 0; i < times; i++) await ball(page).click({ delay: 5 }); };
const stored = (page: Page, clicks: number) => page.waitForFunction(([key, count]) => (JSON.parse(localStorage.getItem(key as string) ?? '{}') as { clicks: number }).clicks >= (count as number), [STORAGE_KEY, clicks] as const, { timeout: 30000 });

async function open() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  const problems: string[] = [], notices: string[] = [];
  /** Whether the player confirms the warning («Trotzdem abmelden?»). */
  const player = { confirms: false };
  page.on('pageerror', (e) => problems.push(e.message)); page.on('dialog', (d) => { notices.push(d.message()); void (player.confirms ? d.accept() : d.dismiss()); });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  return { context, page, problems, notices, player };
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

const cloudClicks = async (name: string) => { const [row] = await admin`select s.save_json from cloud_saves s join profiles p on p.user_id = s.user_id where p.username_key = ${name.toLowerCase()}`; return row ? clicksOf((JSON.parse(String(row.save_json)) as Snapshot)[STORAGE_KEY]) : null; };
async function clickSignOut(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Konto' });
  if (!(await dialog.isVisible())) await page.getByRole('button', { name: /^Konto von / }).click();
  await dialog.getByRole('button', { name: 'Abmelden' }).click();
}
async function noticed(page: Page, notices: string[]) { for (let i = 0; i < 200 && !notices.length; i++) await page.waitForTimeout(100); assert.equal(notices.length, 1, 'the player is asked once'); assert.match(notices[0], /Trotzdem abmelden/); }
/** The player stays: still signed in, and everything played is still in this browser. */
async function assertStayed(page: Page, clicks: number) {
  await page.waitForTimeout(500); assert.equal(await page.getByRole('button', { name: 'Mit Google anmelden' }).count(), 0, 'still signed in');
  await stored(page, clicks);
}
/** Five clicks are saved and uploaded or not, ten more are only on screen. */
async function playFifteen(page: Page) { await play(page, 5); await stored(page, 5); await play(page, 10); }

test('all 15 of 15 clicks are in the cloud after an immediate sign out, without a warning, and back after signing in', { skip }, async () => {
  const { context, page, problems, notices } = await open();
  try {
    await signUp(page, 'Fifteen'); await playFifteen(page); await clickSignOut(page); await loginShown(page);
    assert.equal(await cloudClicks('Fifteen'), 15); assert.deepEqual(notices, []); assert.equal((await snapshot(page))[STORAGE_KEY], undefined, 'nothing stays on this device');
    await signIn(page, 'Fifteen'); await ball(page).waitFor({ timeout: 30000 }); await stored(page, 15);
    assert.equal(clicksOf((await snapshot(page))[STORAGE_KEY]), 15); assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('a closing page still sends what is on screen', { skip }, async () => {
  const { context, page, problems } = await open();
  try {
    await signUp(page, 'Closer'); await playFifteen(page); await page.goto(`${BASE}/robots.txt`); await page.waitForTimeout(1500);
    assert.equal(await cloudClicks('Closer'), 15);
    await page.goto(BASE, { waitUntil: 'networkidle' }); await ball(page).waitFor({ timeout: 30000 }); await stored(page, 15);
    assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('signing out while another device has a newer save: asked first, the cloud keeps that save, and nothing of the account is written back here', { skip }, async () => {
  const one = await open(), two = await open(), key = 'goalClickerSiteSaveV3';
  try {
    await signUp(one.page, 'Twin'); await play(one.page, 5); await stored(one.page, 5);
    await one.page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); });
    for (let i = 0; i < 40 && await cloudClicks('Twin') !== 5; i++) await one.page.waitForTimeout(250);
    await signIn(two.page, 'Twin'); await ball(two.page).waitFor({ timeout: 30000 }); await stored(two.page, 5); await play(two.page, 20); await clickSignOut(two.page); await loginShown(two.page);
    assert.equal(await cloudClicks('Twin'), 25); assert.deepEqual(two.notices, []);
    // The first device did not hear of it, was played too, and signs out: its upload meets the newer save.
    one.player.confirms = true; await play(one.page, 3); await clickSignOut(one.page); await loginShown(one.page); await one.page.waitForTimeout(1500);
    assert.equal(one.notices.length, 1); assert.match(one.notices[0], /Trotzdem abmelden/);
    assert.equal(await one.page.evaluate((name) => localStorage.getItem(name), key), null, 'no save of the account stays on this device');
    assert.equal(await cloudClicks('Twin'), 25); assert.deepEqual([...one.problems, ...two.problems], []);
  } finally { await one.context.close(); await two.context.close(); }
});

test('a refused upload: signing out asks, staying keeps all 15 clicks, and the next sign out saves them', { skip }, async () => {
  const { context, page, problems, notices } = await open();
  try {
    await signUp(page, 'Offline'); await page.route('**/api/save**', (route) => route.request().method() === 'PUT' ? route.abort() : route.continue());
    await playFifteen(page); await clickSignOut(page); await noticed(page, notices); await assertStayed(page, 15); assert.ok(((await cloudClicks('Offline')) ?? 0) < 15);
    await page.unrouteAll(); notices.length = 0; await clickSignOut(page); await loginShown(page);
    assert.equal(await cloudClicks('Offline'), 15); assert.deepEqual(notices, []); assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

test('the save lock is held by another tab: signing out asks instead of uploading the older save, and saves once the lock is free', { skip }, async () => {
  const { context, page, problems, notices } = await open();
  try {
    await signUp(page, 'Waiting'); await play(page, 5); await stored(page, 5);
    const other = await context.newPage(); await other.goto(`${BASE}/robots.txt`);
    await other.evaluate(() => new Promise<void>((held) => { void navigator.locks.request('goal-clicker-save', () => { held(); return new Promise<void>((free) => { (window as unknown as { __free: () => void }).__free = free; }); }); }));
    await play(page, 10); await clickSignOut(page); await noticed(page, notices);
    await page.waitForTimeout(500); assert.equal(await page.getByRole('button', { name: 'Mit Google anmelden' }).count(), 0, 'still signed in'); assert.ok(((await cloudClicks('Waiting')) ?? 0) <= 5);
    await other.evaluate(() => (window as unknown as { __free: () => void }).__free()); await stored(page, 15);
    notices.length = 0; await clickSignOut(page); await loginShown(page); assert.equal(await cloudClicks('Waiting'), 15); assert.deepEqual(notices, []); assert.deepEqual(problems, []);
  } finally { await context.close(); }
});

for (const spare of [0, 8, 60]) test(`a browser storage with room for ${spare} more characters: signing out asks instead of failing silently, and saves once there is room`, { skip }, async () => {
  const { context, page, problems, notices } = await open(), name = `Full${spare}`;
  try {
    // Nothing is uploaded before the storage is full: the first upload's metadata is longer than what is stored.
    await page.route('**/api/save**', (route) => route.request().method() === 'PUT' ? route.abort() : route.continue());
    await signUp(page, name); await play(page, 12); await stored(page, 12); await page.waitForTimeout(500); await page.unrouteAll();
    await page.evaluate((room) => {
      const meta = JSON.parse(localStorage.getItem('goalClickerCloudMetaV1')!) as { pending?: string[] }; delete meta.pending; localStorage.setItem('goalClickerCloudMetaV1', JSON.stringify(meta));
      let text = ''; for (let step = 4 << 20; step >= 1; step = Math.floor(step / 2)) for (;;) { try { localStorage.setItem('syntheticPadding', text + 'x'.repeat(step)); text += 'x'.repeat(step); } catch { break; } }
      localStorage.setItem('syntheticPadding', text.slice(room));
    }, spare);
    // A hidden tab uploads in the background: without room that is a "not saved", never an uncaught error.
    if (spare < 20) { await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); }); await page.waitForTimeout(1500); }
    await clickSignOut(page);
    if (spare < 20) { await noticed(page, notices); await assertStayed(page, 12); await page.evaluate(() => localStorage.removeItem('syntheticPadding')); notices.length = 0; await clickSignOut(page); }
    await loginShown(page); assert.equal(await cloudClicks(name), 12); assert.deepEqual(notices, []); assert.deepEqual(problems, []);
  } finally { await context.close(); }
});
