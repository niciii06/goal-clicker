// Startup recovery (Notion: Startbildschirm mit springendem Fussball): a session, profile or save check that never answers must end in the retry view, never in the bouncing ball for ever, and never open the game without a verified sign in.
//   TEST_DATABASE_URL=postgres://... node --import tsx --test --test-concurrency=1 tests/browser/startup-recovery.test.ts
// Light and dark audit of the states that need a login: the guest (start screen, playing as guest, the locked co-op prompt and the sign up that
// takes the guest save along) and the co-op world with its two seats. It uses the stand-in for Neon Auth and an empty scratch database like
// tests/browser/account.test.ts, and builds its own copy into .next-account. Every state is measured in both themes on a 390 px touch phone
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { after, before, test } from 'node:test';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { startMockNeonAuth } from './mock-neon-auth.ts';

const databaseUrl = process.env.TEST_DATABASE_URL ?? '';
const skip = databaseUrl ? false : 'TEST_DATABASE_URL is not set';
const AUTH_PORT = 54396, PORT = Number(process.env.STARTUP_PORT ?? 8795), BASE = `http://127.0.0.1:${PORT}`;
const REPORT = process.env.THEME_AUDIT_REPORT === '1';
const env = {
  ...process.env, NEXT_DIST_DIR: '.next-account', NEON_AUTH_BASE_URL: `http://127.0.0.1:${AUTH_PORT}/neondb/auth`,
  NEON_AUTH_COOKIE_SECRET: 'browser-test-cookie-secret-0123456789abcdef', LEGACY_PASSWORD_DATABASE_URL: databaseUrl, AUTH_SESSION_CACHE_SECONDS: '0', DATABASE_URL: databaseUrl,
};
let admin: postgres.Sql, auth: ReturnType<typeof startMockNeonAuth>, server: ChildProcess | undefined, browser: Browser;
const problems: string[] = [];

before(async () => {
  if (!databaseUrl) return;
  admin = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await migrate(drizzle(admin), { migrationsFolder: 'drizzle' });
  await admin`truncate coop_rooms, solo_travel, player_accounts, profiles, cloud_saves, auth_identities, legacy_identities, account_recovery, recovery_codes, rate_limits`;
  await admin`create schema if not exists migration_private`;
  await admin`create table if not exists migration_private.legacy_passwords(account_id uuid primary key,login_email text unique not null,password_hash text not null)`;
  await admin`truncate migration_private.legacy_passwords`;
  auth = startMockNeonAuth(AUTH_PORT);
  if (process.env.ACCOUNT_TEST_REUSE_BUILD !== '1') {
    const build = spawnSync('node_modules/.bin/next', ['build'], { env, stdio: 'inherit' });
    assert.equal(build.status, 0, 'next build with the test login settings failed');
  }
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { env, stdio: 'ignore', detached: true });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid); } catch { /* gone */ } }
  await auth?.close(); await admin?.end();
});

const PHONE = { name: 'phone 390', width: 390, height: 844, touch: true };
async function device(viewport: typeof PHONE, scheme: 'light' | 'dark'): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale: 'de-CH', colorScheme: scheme, ...(viewport.touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('dialog', (dialog) => void dialog.accept());
  return { page, context };
}
async function closeWelcome(page: Page) {
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  const skipButton = page.getByRole('dialog').getByRole('button', { name: 'Überspringen' });
  try { await skipButton.waitFor({ timeout: 6000 }); await skipButton.click(); await page.getByRole('alertdialog').getByRole('button', { name: 'Beenden' }).click(); } catch { /* no tutorial */ }
}
async function register(page: Page, username: string, displayName: string) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill(username);
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill(displayName);
  await page.getByLabel(/^Passwort \(mindestens/).fill('sicheres-passwort-9');
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill('sicheres-passwort-9');
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcome(page);
}
type Viewport = { name: string; width: number; height: number; touch: boolean };
void ({} as Viewport);
const SAVE = 'goalClickerSiteSaveV3';
/** The save without its time stamp, which the running game rewrites when its page closes. */
const content = (raw: string | null) => { const save = JSON.parse(raw ?? '{}'); delete save.lastSaved; return save; };
const hang = (page: Page, pattern: string | RegExp) => page.route(pattern, () => { /* never answered */ });
const retryView = (page: Page) => page.getByRole('button', { name: 'Erneut versuchen' });
/** Runs the page's timers forward in steps so a 20 to 45 second timeout passes in a moment. */
async function pass(page: Page, ms: number) { for (let done = 0; done < ms; done += 1000) { await page.clock.runFor(Math.min(1000, ms - done)); await page.waitForTimeout(120); } }

test('a signed in player: account, profile and save checks that never answer end in the retry view, the game never opens by itself', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await register(page, 'StartR1', 'Start R1');
  await page.waitForTimeout(3000);
  const savedBefore = await page.evaluate((key) => localStorage.getItem(key), SAVE);
  assert.ok(savedBefore, 'the player has a local save');
  await page.close(); // the running game would keep saving; the start under test must be the only writer
  for (const [label, pattern, method] of [['account', '**/api/account', 'POST'], ['profile', '**/api/profile', 'GET'], ['save', '**/api/save', 'GET']] as const) {
    const fresh = await context.newPage();
    await fresh.addInitScript('globalThis.__name = (fn) => fn;');
    await fresh.clock.install();
    await fresh.route(pattern, (route) => { if (route.request().method() === method) return; return route.continue(); });
    await fresh.goto(BASE, { waitUntil: 'domcontentloaded' });
    await fresh.waitForSelector('.account-boot-ball');
    await pass(fresh, 10000);
    assert.match(await fresh.locator('.account-boot-status').innerText(), /dauert länger/, `${label}: after a few seconds the page says it is slow`);
    assert.equal(await fresh.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, `${label}: the game is not open`);
    await pass(fresh, 50000);
    await retryView(fresh).waitFor({ timeout: 5000 });
    assert.equal(await fresh.getByRole('heading', { name: 'Keine Verbindung' }).count(), 1, `${label}: the no connection view`);
    assert.equal(await fresh.getByRole('button', { name: 'Fussball anklicken' }).count(), 0, `${label}: still no game before the player decides`);
    // The player's save is untouched by the failed start.
    assert.deepEqual(content(await fresh.evaluate((key) => localStorage.getItem(key), SAVE)), content(savedBefore), `${label}: the local save is unchanged`);
    await fresh.close();
  }
  await context.close();
});

test('retry after a slow start: the same account opens its own save, nothing overwritten', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await register(page, 'StartR2', 'Start R2');
  await page.getByRole('button', { name: 'Fussball anklicken' }).click();
  await page.waitForTimeout(4000);
  const savedBefore = await page.evaluate((key) => localStorage.getItem(key), SAVE);
  assert.ok(savedBefore, 'the player has a local save');
  await page.close();
  const fresh = await context.newPage();
  await fresh.addInitScript('globalThis.__name = (fn) => fn;');
  await fresh.clock.install();
  await fresh.route('**/api/profile', () => { /* hangs until unrouted */ });
  await fresh.goto(BASE, { waitUntil: 'domcontentloaded' });
  await fresh.waitForSelector('.account-boot-ball');
  await pass(fresh, 60000);
  await retryView(fresh).waitFor({ timeout: 5000 });
  await fresh.unroute('**/api/profile');
  await fresh.clock.resume();
  await retryView(fresh).click();
  await fresh.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ timeout: 30000 });
  const clicksBefore = JSON.parse(savedBefore!).clicks as number;
  assert.equal(await fresh.evaluate(([key, before]) => JSON.parse(localStorage.getItem(key)!).clicks >= (before as number), [SAVE, clicksBefore] as const), true, 'the save did not go back');
  await context.close();
});

test('without a sign in: a hanging session check never opens the game or offers offline play', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await page.clock.install();
  await hang(page, '**/api/account');
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.account-boot-ball');
  await pass(page, 60000);
  await retryView(page).waitFor({ timeout: 5000 });
  assert.equal(await page.getByRole('button', { name: 'Offline weiterspielen' }).count(), 0, 'no offline play without a verified earlier sign in');
  assert.equal(await page.getByRole('button', { name: 'Fussball anklicken' }).count(), 0);
  await context.close();
});

test('an invalid but successful profile answer is a failed check, not the user name chooser of a new player', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await register(page, 'StartR3', 'Start R3');
  const fresh = await context.newPage();
  await fresh.addInitScript('globalThis.__name = (fn) => fn;');
  await fresh.route('**/api/profile', (route) => route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'text/html', body: '<html>maintenance</html>' }) : route.continue());
  await fresh.goto(BASE, { waitUntil: 'domcontentloaded' });
  await retryView(fresh).waitFor({ timeout: 15000 });
  assert.equal(await fresh.getByLabel('Benutzername').count(), 0, 'no user name form for an existing account');
  await context.close();
});
