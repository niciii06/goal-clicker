// The required login end to end against a stand-in for Neon Auth (tests/browser/mock-neon-auth.ts): registering and
// signing in with username and password, Google, the unique username, the cloud save across two devices (the
// profile's save always wins), recovering the original accounts (old password, old Google login), revoked sessions,
// and two accounts playing one multiplayer world at the same time.
// Needs TEST_DATABASE_URL (an empty scratch database) and Chromium; builds its own copy into .next-account.
import assert from 'node:assert/strict';
import { hash } from 'bcryptjs';
import { spawn, spawnSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { gunzipSync } from 'node:zlib';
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
const AUTH_PORT = 54399;
const PORT = Number(process.env.ACCOUNT_TEST_PORT ?? 8798);
const BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3';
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
const problems: string[] = [];
const devices: Record<string, { context: BrowserContext; page: Page }> = {};

before(async () => {
  if (!databaseUrl) return;
  admin = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  await migrate(drizzle(admin), { migrationsFolder: 'drizzle' });
  await admin`truncate coop_rooms, solo_travel, player_accounts, profiles, cloud_saves, auth_identities, legacy_identities, account_recovery, recovery_codes, rate_limits`;
  await admin`create schema if not exists migration_private`;
  await admin`create table if not exists migration_private.legacy_passwords(account_id uuid primary key,login_email text unique not null,password_hash text not null)`;
  await admin`truncate migration_private.legacy_passwords`;
  auth = startMockNeonAuth(AUTH_PORT);
  // ACCOUNT_TEST_REUSE_BUILD=1 skips the build while iterating on the test itself.
  if (process.env.ACCOUNT_TEST_REUSE_BUILD !== '1') {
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

async function device(name: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
  page.on('dialog', (dialog) => void dialog.accept());
  devices[name] = { context, page };
  return page;
}

async function register(page: Page, username: string, displayName: string, password: string) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill(username);
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill(displayName);
  await page.getByLabel(/^Passwort \(mindestens/).fill(password);
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcomePack(page);
}

/** A brand new game starts with the tutorial window (the free welcome pack comes later, from the shop). These tests skip it, which gives the pack up. */
async function closeWelcomePack(page: Page) {
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  const skip = page.getByRole('dialog').getByRole('button', { name: 'Überspringen' });
  try {
    await skip.waitFor({ timeout: 6000 });
    await skip.click();
    // Ending the tutorial before the pack was opened asks first.
    await page.getByRole('alertdialog').getByRole('button', { name: 'Beenden' }).click();
  } catch { /* no tutorial for this save */ }
}

async function login(page: Page, username: string, password: string) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByLabel('Benutzername').fill(username);
  await page.getByLabel('Passwort', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}

async function clickBall(page: Page, times: number) {
  const ball = page.getByRole('button', { name: 'Fussball anklicken' });
  await ball.waitFor();
  await ball.scrollIntoViewIfNeeded();
  const box = (await ball.boundingBox())!;
  for (let i = 0; i < times; i++) { await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await page.waitForTimeout(80); }
  await page.waitForTimeout(700);
}

/** The tab going to the background uploads right away instead of after the next interval. */
async function hideTab(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
}

async function localGoals(page: Page) {
  return page.evaluate((key) => Number(JSON.parse(localStorage.getItem(key) ?? '{}').totalGoals ?? 0), SAVE_KEY);
}

async function cloudSave(username: string) {
  const [row] = await admin`select s.version, s.save_json from cloud_saves s join profiles p on p.user_id = s.user_id where p.username_key = ${username.toLowerCase()}`;
  return row ? { version: Number(row.version), totalGoals: Number(JSON.parse(JSON.parse(row.save_json)[SAVE_KEY]).totalGoals) } : null;
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, label: string) {
  let value = await read();
  for (let i = 0; i < 60 && !done(value); i++) { await new Promise((resolve) => setTimeout(resolve, 500)); value = await read(); }
  assert.ok(done(value), `${label}: ${JSON.stringify(value)}`);
  return value;
}

test('without a session the login is the first thing, not the game', { skip }, async () => {
  const page = await device('a');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Konto erstellen' }).count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Fussball anklicken' }).count(), 0);
  // SEO ticket: a visitor without login (and a crawler) reads what the game is, in the served HTML and on the page.
  const pitch = 'Goal Clicker ist ein kostenloses Fussball-Idle-Spiel mit Sammelkarten, Packs, Ligaaufstieg, Karriere und Koop-Multiplayer. Spiele direkt im Browser.';
  const served = await (await fetch(BASE)).text();
  assert.match(served, /<h1 class="account-boot-title">Goal Clicker<\/h1>/);
  assert.ok(served.includes(pitch), 'the description is in the served HTML');
  assert.match(served, /<meta name="description" content="Vom Schweizer Quartier bis in die Weltliga:/);
  assert.equal(await page.getByRole('heading', { level: 1, name: 'Goal Clicker' }).count(), 1);
  assert.equal(await page.getByText(pitch, { exact: true }).isVisible(), true);
});

test('a new account with username and password starts the game and saves to the cloud', { skip }, async () => {
  const page = devices.a.page;
  await register(page, 'Striker', 'Nico', 'sicheres-passwort-1');
  await clickBall(page, 6);
  assert.equal(await page.getByRole('button', { name: 'Konto von Nico' }).count(), 1);
  await hideTab(page);
  const saved = await waitFor(() => cloudSave('Striker'), (s) => Boolean(s && s.totalGoals >= 6), 'first cloud save');
  assert.equal(saved!.version, 1);
  // The generated login address stays on the server; the account only knows its username.
  assert.equal(await page.locator('body').innerText().then((text) => text.includes('@players.')), false);
});

test('a wrong password is refused, the right one opens the same save on a second device', { skip }, async () => {
  const page = await device('b');
  await login(page, 'STRIKER', 'falsches-passwort');
  await page.getByText('Benutzername oder Passwort stimmt nicht.').waitFor();
  await page.getByLabel('Passwort', { exact: true }).fill('sicheres-passwort-1');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  const cloud = await cloudSave('Striker');
  assert.equal(await localGoals(page), cloud!.totalGoals);
});

test('the sign in screen offers English before signing in; account errors follow the language on a phone', { skip }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-CH' });
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`language: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('radiogroup', { name: 'Sprache' }).getByRole('radio', { name: 'English' }).click();
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.ok(await page.getByRole('tab', { name: 'Create account' }).count());
  // A wrong password: the server answers in German, the screen shows it in English.
  await page.getByLabel('Username').fill('STRIKER');
  await page.getByLabel('Password', { exact: true }).fill('falsches-passwort');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByText('Username or password is incorrect.').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no horizontal scrolling on a phone');
  // Remembered on this device: still English after a reload, and back to German on request.
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Sign in' }).waitFor();
  await page.getByRole('radiogroup', { name: 'Language' }).getByRole('radio', { name: 'Deutsch' }).click();
  await page.getByRole('heading', { name: 'Anmelden' }).waitFor();
  await context.close();
});

test('when both devices were played, the second one to save takes the newer save without asking', { skip }, async () => {
  const a = devices.a.page, b = devices.b.page;
  // Let both settle first: their passive saves resolve without a question, at most with a reload.
  await hideTab(a);
  await hideTab(b);
  await a.waitForTimeout(2500);
  await Promise.all([a.waitForLoadState('networkidle'), b.waitForLoadState('networkidle')]);
  await clickBall(a, 2);
  await clickBall(b, 3);
  const before = { a: await localGoals(a), b: await localGoals(b) };
  await hideTab(a);
  await a.waitForTimeout(1500);
  await hideTab(b);
  // Signing in is required, so the profile's save wins: the device that saved second loads it and asks nothing.
  await waitFor(async () => {
    const cloud = (await cloudSave('Striker'))!.totalGoals;
    return (await localGoals(a).catch(() => -1)) === cloud && (await localGoals(b).catch(() => -1)) === cloud;
  }, Boolean, 'both devices show the cloud save');
  for (const page of [a, b]) {
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
    assert.equal(await page.getByText('Welchen Spielstand willst du?').count(), 0);
  }
  const took = (await localGoals(a)) !== before.a ? 'a' : 'b';
  devices.asked = devices[took];
  devices.other = devices[took === 'a' ? 'b' : 'a'];
});

test('a device that was not played takes a newer save without asking when it comes back', { skip }, async () => {
  const idle = devices.asked.page, played = devices.other.page;
  await idle.waitForTimeout(1500);
  await clickBall(played, 4);
  // The goals to wait for are the committed ones.
  await played.evaluate(() => { let commit: Promise<unknown> | undefined; window.dispatchEvent(new CustomEvent('goalclicker:flush-save', { detail: { answer: (flushed: { commit: Promise<unknown> }) => { commit = flushed.commit; } } })); return commit?.then(() => undefined); });
  await hideTab(played);
  const target = await localGoals(played);
  await waitFor(async () => (await cloudSave('Striker'))!.totalGoals, (goals) => goals === target, 'upload of the played device');
  // The idle tab comes back to the front.
  await idle.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await waitFor(() => localGoals(idle).catch(() => -1), (goals) => goals === target, 'idle device took the newer save');
  await idle.waitForLoadState('networkidle');
  assert.equal(await idle.getByText('Welchen Spielstand willst du?').count(), 0);
  assert.equal(await played.getByText('Welchen Spielstand willst du?').count(), 0);
});

test('a used username cannot be registered twice, in any case', { skip }, async () => {
  const page = await device('c');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill('STRIKER');
  await page.getByText('Dieser Benutzername ist schon vergeben.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Konto erstellen', exact: true }).isDisabled(), true);
  await register(page, 'Keeper', 'Goalie', 'anderes-passwort-2');
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
});

test('the account menu switches between light and dark, and the choice survives a reload', { skip }, async () => {
  const page = devices.c.page;
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();
  await page.getByRole('button', { name: /^Konto von / }).click();
  await page.getByRole('dialog', { name: 'Konto' }).getByRole('radio', { name: 'Dunkel' }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  const dark = await background();
  assert.notEqual(dark, light);
  // The browser bar follows the chosen theme, not only the device setting: it uses the first theme-color tag.
  const barColors = () => page.evaluate(() => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((meta) => meta.media ? `${meta.content} ${meta.media}` : meta.content));
  const deviceColors = ['#f3f6f4 (prefers-color-scheme: light)', '#07130e (prefers-color-scheme: dark)'];
  assert.deepEqual(await barColors(), ['#07130e', ...deviceColors]);
  // On a narrow phone the picker wraps instead of pushing the dialog sideways.
  await page.setViewportSize({ width: 340, height: 740 });
  assert.equal(await page.evaluate(() => { const dialog = document.querySelector('.account-dialog')!; return dialog.scrollWidth <= dialog.clientWidth; }), true);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.keyboard.press('Escape');
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.equal(await background(), dark);
  assert.deepEqual(await barColors(), ['#07130e', ...deviceColors]);
  await page.getByRole('button', { name: /^Konto von / }).click();
  const automatic = page.getByRole('dialog', { name: 'Konto' }).getByRole('radio', { name: 'Automatisch' });
  await automatic.click();
  assert.equal(await automatic.getAttribute('aria-checked'), 'true');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), undefined);
  assert.deepEqual(await barColors(), deviceColors);
  await page.keyboard.press('Escape');
});

test('the profile settings change display name and password and delete the profile', { skip }, async () => {
  const page = devices.c.page;
  // The account button next to the notifications opens the profile settings.
  await page.getByRole('button', { name: /^Konto von / }).click();
  const panel = page.getByRole('dialog', { name: 'Konto' });
  // The keyboard stays inside the dialog: focus starts in it and Tab never reaches the page behind.
  for (let i = 0; i < 14; i++) {
    assert.equal(await page.evaluate(() => Boolean(document.activeElement?.closest('.account-dialog'))), true, `focus left the dialog after ${i} tabs`);
    await page.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
  }
  await panel.getByLabel('Anzeigename').fill('Goalie 1');
  await panel.getByRole('button', { name: 'Speichern' }).click();
  // Feedback shows inside the dialog, above its dimmed background.
  await panel.getByRole('status').filter({ hasText: 'Anzeigename gespeichert.' }).waitFor();
  await panel.getByLabel('Aktuelles Passwort', { exact: true }).fill('anderes-passwort-2');
  await panel.getByLabel('Neues Passwort', { exact: true }).fill('neues-passwort-3');
  await panel.getByLabel('Wiederholen', { exact: true }).fill('neues-passwort-3');
  await panel.getByRole('button', { name: 'Passwort ändern' }).click();
  await panel.getByRole('status').filter({ hasText: 'Neues Passwort gespeichert.' }).waitFor();
  const [{ user_id: userId }] = await admin`select user_id from profiles where username_key = 'keeper'`;
  assert.equal((await admin`select display_name from profiles where user_id = ${userId}::uuid`)[0].display_name, 'Goalie 1');
  await panel.getByText('Profil löschen').click();
  await panel.getByLabel(/eintippen/).fill('keeper');
  await panel.getByRole('button', { name: 'Endgültig löschen' }).click();
  await page.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  // Neon Auth cannot delete a login itself: the data is gone, the login is locked, and the game says exactly that.
  await page.getByText('Dein Login ist gesperrt und wird vom Besitzer des Spiels endgültig entfernt.').waitFor();
  assert.equal((await admin`select count(*)::int as n from profiles where user_id = ${userId}::uuid`)[0].n, 0);
  assert.equal((await admin`select count(*)::int as n from cloud_saves where user_id = ${userId}::uuid`)[0].n, 0);
  const [mark] = await admin`select subject, deleted_at from auth_identities where account_id = ${userId}::uuid`;
  assert.ok(mark.deleted_at, 'the login is marked for the owner');
  // The username is gone with the profile: signing in again opens nothing and creates nothing.
  await login(page, 'Keeper', 'neues-passwort-3');
  await page.getByText('Benutzername oder Passwort stimmt nicht.').waitFor();
  assert.equal((await admin`select count(*)::int as n from profiles where username_key = 'keeper'`)[0].n, 0);
  assert.ok([...auth.users.keys()].includes(mark.subject), 'the login waits for the owner');
});

test('signing out right after clicking still saves those clicks, then forgets the save on this device', { skip }, async () => {
  const page = devices.asked.page;
  await page.evaluate(() => { let commit: Promise<unknown> | undefined; window.dispatchEvent(new CustomEvent('goalclicker:flush-save', { detail: { answer: (flushed: { commit: Promise<unknown> }) => { commit = flushed.commit; } } })); return commit?.then(() => undefined); });
  const before = await localGoals(page);
  // Every click earns at least one goal; the game itself would only save them a few seconds later.
  await clickBall(page, 3);
  await page.getByRole('button', { name: /^Konto von / }).click();
  await page.getByRole('dialog', { name: 'Konto' }).getByRole('button', { name: 'Abmelden' }).click();
  await page.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY), null);
  assert.ok((await cloudSave('Striker'))!.totalGoals >= before + 3, `cloud has ${(await cloudSave('Striker'))!.totalGoals}, before the clicks ${before}`);
  assert.deepEqual(problems, []);
});

test('a guest plays single player only, and signing up takes the guest save into the new account', { skip }, async () => {
  const page = await device('guest');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Als Gast fortfahren' }).click();
  await closeWelcomePack(page);
  await clickBall(page, 5);
  await page.evaluate(() => { let commit: Promise<unknown> | undefined; window.dispatchEvent(new CustomEvent('goalclicker:flush-save', { detail: { answer: (flushed: { commit: Promise<unknown> }) => { commit = flushed.commit; } } })); return commit?.then(() => undefined); });
  const guestGoals = await localGoals(page);
  assert.ok(guestGoals >= 5);
  // The choice is remembered: a reload goes straight back into the game.
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Anmelden', exact: true }).count(), 1);
  // Co-op is locked for guests; the prompt leads to the login.
  await page.getByRole('button', { name: /Koop Multiplayer/ }).click();
  const prompt = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  await prompt.getByText('Koop braucht ein Konto').waitFor();
  await prompt.getByRole('button', { name: 'Anmelden' }).click();
  await page.getByText('Dein Gast Spielstand kommt in dein Konto').waitFor();
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill('GuestFan');
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill('Gast');
  await page.getByLabel(/^Passwort \(mindestens/).fill('sicheres-passwort-9');
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill('sicheres-passwort-9');
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await page.getByRole('button', { name: 'Konto von Gast' }).waitFor();
  await hideTab(page);
  await waitFor(() => cloudSave('GuestFan'), (save) => Boolean(save && save.totalGoals >= guestGoals), 'guest save in the new account');
  assert.deepEqual(problems, []);
});

// ---- Touch targets of the sign in screen, the guest header and the Koop waiting room ---------------------------------
// HIG: controls are at least 44 pt. With a coarse pointer the account tabs, the guest "Sign in" button and the Koop
// waiting room's world name field and save button are at least 44 CSS px, light and dark, German and English, on the
// narrowest phone (320 px) and a normal one (390 px), without overlap or sideways scrolling.
const FIT = `((selector, scope) => {
  const targets = [...document.querySelectorAll(selector)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  const root = scope ? document.querySelector(scope) : document;
  const interactive = [...(root ?? document).querySelectorAll('button, a[href], input, select, textarea, [role=tab]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  return targets.map((e) => {
    const r = e.getBoundingClientRect();
    const overlaps = interactive.filter((o) => o !== e && !e.contains(o) && !o.contains(e)).filter((o) => { const q = o.getBoundingClientRect(); return Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 1; }).map((o) => o.tagName.toLowerCase() + '.' + (o.getAttribute('class') || ''));
    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, left: Math.round(r.left), right: Math.round(r.right), overlaps, overflow: document.documentElement.scrollWidth - innerWidth };
  });
})`;
type Fit = { w: number; h: number; left: number; right: number; overlaps: string[]; overflow: number };
async function expectFit(page: Page, selector: string, count: number, label: string, scope?: string) {
  const fits = (await page.evaluate(`${FIT}(${JSON.stringify(selector)}, ${JSON.stringify(scope ?? '')})`)) as Fit[];
  assert.equal(fits.length, count, `${label}: ${selector} matches ${fits.length} elements, expected ${count}`);
  const width = await page.evaluate(() => innerWidth);
  for (const fit of fits) {
    assert.ok(fit.w >= 44 && fit.h >= 44, `${label}: ${selector} is ${fit.w} x ${fit.h}`);
    assert.ok(fit.left >= 0 && fit.right <= width, `${label}: ${selector} leaves the screen (${fit.left} to ${fit.right} of ${width})`);
    assert.deepEqual(fit.overlaps, [], `${label}: ${selector} overlaps`);
    assert.ok(fit.overflow <= 0, `${label}: sideways scrolling by ${fit.overflow} px`);
  }
}
async function touchPhone(width: number, locale: 'de' | 'en', colorScheme: 'light' | 'dark') {
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: locale === 'en' ? 'en-GB' : 'de-CH', colorScheme, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.addInitScript(`try { localStorage.setItem('goalClickerLocaleV1', '${locale}'); } catch {}`);
  page.on('pageerror', (error) => problems.push(`touch ${width} ${locale} ${colorScheme}: ${error.message}`));
  return { page, context };
}
const TOUCH_COMBOS = [320, 390].flatMap((width) => (['de', 'en'] as const).flatMap((locale) => (['light', 'dark'] as const).map((colorScheme) => ({ width, locale, colorScheme }))));

test('touch targets: the account tabs and the guest Sign in button are at least 44 px on a phone, light and dark, German and English', { skip }, async () => {
  const { translate } = await import('../../app/i18n/translate.ts');
  for (const { width, locale, colorScheme } of TOUCH_COMBOS) {
    const label = `${width} px ${locale} ${colorScheme}`;
    const { page, context } = await touchPhone(width, locale, colorScheme);
    await page.goto(BASE, { waitUntil: 'networkidle' });
    assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true, `${label}: coarse pointer`);
    await expectFit(page, '.account-tabs button', 2, `${label} sign in screen`, '.account-tabs');
    await page.getByRole('button', { name: translate(locale, 'gate.guest') }).click();
    await page.locator('.account-signin-button').waitFor();
    await expectFit(page, '.account-signin-button', 1, `${label} guest header`, 'header.topbar');
    await context.close();
  }
  assert.deepEqual(problems, []);
});

test('touch targets: the Koop waiting room world name has a name and, with its save button, is at least 44 px on a phone', { skip }, async () => {
  const { translate } = await import('../../app/i18n/translate.ts');
  // One account, made in German; the languages and phones below only change what the device shows.
  const owner = await device('touch-owner');
  await register(owner, 'TouchHost', 'Touch Host', 'sicheres-passwort-9');
  const state = await owner.context().storageState();
  await owner.context().close();
  for (const { width, locale, colorScheme } of TOUCH_COMBOS.filter((combo, index) => index % 2 === 0 || combo.width === 320)) {
    const label = `${width} px ${locale} ${colorScheme}`;
    const context = await browser.newContext({ storageState: state, viewport: { width, height: 844 }, locale: locale === 'en' ? 'en-GB' : 'de-CH', colorScheme, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    await page.addInitScript(`try { localStorage.setItem('goalClickerLocaleV1', '${locale}'); } catch {}`);
    page.on('pageerror', (error) => problems.push(`coop ${label}: ${error.message}`));
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.locator('button.ball-button').waitFor();
    await page.getByRole('button', { name: translate(locale, 'game.coopMultiplayer'), exact: false }).first().click();
    await page.getByLabel(translate(locale, 'coop.newWorldName')).fill(`Touch ${width}`);
    await page.getByRole('button', { name: translate(locale, 'coop.createWorld') }).click();
    await page.locator('.coop-world-tools.waiting .coop-tool-input').waitFor({ timeout: 20000 });
    // The field has its localized name (the same text as in the world panel), not only the visible caption.
    assert.equal(await page.locator('.coop-world-tools.waiting .mode-input').getAttribute('aria-label'), translate(locale, 'logic.worldName'), `${label}: world name field label`);
    assert.equal(await page.getByLabel(translate(locale, 'logic.worldName')).count(), 1, `${label}: the field is found by its name`);
    await expectFit(page, '.coop-world-tools.waiting .mode-input', 1, `${label} world name field`, '.coop-world-tools.waiting');
    await expectFit(page, '.coop-world-tools.waiting .coop-tool-input button', 1, `${label} save button`, '.coop-world-tools.waiting');
    await context.close();
  }
  await admin`truncate coop_rooms`;
  assert.deepEqual(problems, []);
});

// ---- The original accounts from Supabase, Google, sessions and multiplayer -------------------------------------

/** Plants an original account the way the copied database holds it: profile, cloud save, player link, old login. */
async function plantOriginalAccount(values: { id: string; username: string; displayName: string; playerId: string; totalGoals: number; legacy: { provider: 'google' | 'email'; subject: string }; loginEmail?: string }) {
  const [template] = await admin`select save_json from cloud_saves s join profiles p on p.user_id = s.user_id where p.username_key = 'striker'`;
  const keys = JSON.parse(template.save_json) as Record<string, string>;
  const game = JSON.parse(keys[SAVE_KEY]) as Record<string, unknown>;
  keys[SAVE_KEY] = JSON.stringify({ ...game, totalGoals: values.totalGoals, goals: values.totalGoals });
  await admin`insert into profiles (user_id, username, username_key, display_name, login_email) values (${values.id}::uuid, ${values.username}, ${values.username.toLowerCase()}, ${values.displayName}, ${values.loginEmail ?? null})`;
  await admin`insert into cloud_saves (user_id, save_json, version, active, active_version) values (${values.id}::uuid, ${JSON.stringify(keys)}, 17, true, 17)`;
  await admin`insert into player_accounts (user_id, player_id) values (${values.id}::uuid, ${values.playerId})`;
  await admin`insert into legacy_identities (provider, provider_subject, account_id) values (${values.legacy.provider}, ${values.legacy.subject}, ${values.id}::uuid)`;
}

const ORIGINAL_PASSWORD = { id: '63cc2e63-0000-4000-8000-00000000a001', username: 'AltSpieler', displayName: 'Alter Hase', playerId: 'player-original-password', totalGoals: 424242, loginEmail: 'p-original@players.goal-clicker.vercel.app' };
const ORIGINAL_GOOGLE = { id: 'a55f881c-0000-4000-8000-00000000a002', username: 'AltGoogle', displayName: 'Google Alt', playerId: 'player-original-google', totalGoals: 515151, sub: '113983284348230000001' };

test('an original username account is taken over by simply logging in with the old password', { skip }, async () => {
  await plantOriginalAccount({ ...ORIGINAL_PASSWORD, legacy: { provider: 'email', subject: ORIGINAL_PASSWORD.id } });
  const legacyHash = await hash('altes-passwort-7', 4);
  await admin`insert into migration_private.legacy_passwords(account_id,login_email,password_hash) values(${ORIGINAL_PASSWORD.id}::uuid,${ORIGINAL_PASSWORD.loginEmail},${legacyHash})`;
  const before = await admin`select p.*, s.version, s.save_json from profiles p join cloud_saves s using (user_id) where p.user_id = ${ORIGINAL_PASSWORD.id}::uuid`;
  // A new site address starts with an empty browser.
  const page = await device('original-password');
  await login(page, ORIGINAL_PASSWORD.username, 'falsches-passwort');
  await page.getByText('Benutzername oder Passwort stimmt nicht.').waitFor();
  assert.equal((await admin`select count(*)::int as n from auth_identities where account_id = ${ORIGINAL_PASSWORD.id}::uuid`)[0].n, 0);
  await page.getByLabel('Passwort', { exact: true }).fill('altes-passwort-7');
  await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
  await page.getByRole('button', { name: `Konto von ${ORIGINAL_PASSWORD.displayName}` }).waitFor();
  // The original save is in the browser, nothing of the account changed, and the player ID is the original one.
  assert.equal(await localGoals(page), ORIGINAL_PASSWORD.totalGoals);
  await page.waitForFunction((id) => localStorage.getItem('goalClickerPlayerIdV3') === id, ORIGINAL_PASSWORD.playerId, { timeout: 15000 });
  const after = await admin`select p.*, s.version, s.save_json from profiles p join cloud_saves s using (user_id) where p.user_id = ${ORIGINAL_PASSWORD.id}::uuid`;
  assert.deepEqual(after, before);
  const [identity] = await admin`select method, login_email from auth_identities where account_id = ${ORIGINAL_PASSWORD.id}::uuid`;
  assert.equal(identity.method, 'legacy-password');
  assert.notEqual(identity.login_email, ORIGINAL_PASSWORD.loginEmail);
  // From now on it is a normal Neon login: a second device signs in with the same password, the bridge is not asked.
  auth.legacy.clear();
  const second = await device('original-password-2');
  await login(second, ORIGINAL_PASSWORD.username, 'altes-passwort-7');
  await second.getByRole('button', { name: `Konto von ${ORIGINAL_PASSWORD.displayName}` }).waitFor();
  assert.equal(await localGoals(second), ORIGINAL_PASSWORD.totalGoals);
  assert.deepEqual(problems, []);
});

test('an original Google account is taken over by its Google login, a new Google login gets a new account', { skip }, async () => {
  await plantOriginalAccount({ ...ORIGINAL_GOOGLE, legacy: { provider: 'google', subject: ORIGINAL_GOOGLE.sub } });
  const page = await device('original-google');
  auth.google.nextSub = ORIGINAL_GOOGLE.sub;
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Mit Google anmelden' }).click();
  await page.getByRole('button', { name: `Konto von ${ORIGINAL_GOOGLE.displayName}` }).waitFor({ timeout: 30000 });
  assert.equal(await localGoals(page), ORIGINAL_GOOGLE.totalGoals);
  assert.equal(new URL(page.url()).searchParams.has('neon_auth_session_verifier'), false);
  const [identity] = await admin`select method, subject from auth_identities where account_id = ${ORIGINAL_GOOGLE.id}::uuid`;
  assert.equal(identity.method, 'legacy-google');
  assert.notEqual(identity.subject, ORIGINAL_GOOGLE.id);
  // Someone else with a new Google login: a new, empty account that first asks for a profile.
  const stranger = await device('new-google');
  auth.google.nextSub = '200000000000000000042';
  await stranger.goto(BASE, { waitUntil: 'networkidle' });
  await stranger.getByRole('button', { name: 'Mit Google anmelden' }).click();
  await stranger.getByRole('heading', { name: 'Dein Profil' }).waitFor({ timeout: 30000 });
  await stranger.getByLabel('Benutzername').fill('NeuGoogle');
  await stranger.getByText('Dieser Benutzername ist frei.').waitFor();
  await stranger.getByLabel('Anzeigename').fill('Neu');
  await stranger.getByRole('button', { name: 'Profil erstellen' }).click();
  await closeWelcomePack(stranger);
  await stranger.getByRole('button', { name: 'Konto von Neu' }).waitFor();
  assert.equal((await admin`select count(*)::int as n from auth_identities`)[0].n >= 4, true);
  assert.deepEqual(problems, []);
});

test('a revoked session ends the game on the next check, and the reload shows the login', { skip }, async () => {
  const page = devices['original-google'].page;
  // Neon Auth revokes every session of that login (another device signed out everywhere, or an admin).
  const [identity] = await admin`select subject from auth_identities where account_id = ${ORIGINAL_GOOGLE.id}::uuid`;
  for (const [token, session] of auth.sessions) if (session.userId === identity.subject) auth.sessions.delete(token);
  const response = await page.evaluate(async () => (await fetch('/api/save')).status);
  assert.equal(response, 401);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Mit Google anmelden' }).waitFor();
});

test('two accounts play one world at the same time: joining, concurrent clicks and cross account refusal', { skip }, async () => {
  const host = devices['original-password'].page;
  const guest = devices['new-google'].page;
  const { MULTIPLAYER_PROTOCOL_VERSION: protocol } = await import('../../app/multiplayer-protocol.ts');
  const api = (page: Page, body: Record<string, unknown>) => page.evaluate(async ({ body, protocol }) => {
    const response = await fetch('/api/multiplayer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ protocol, ...body }) });
    return { status: response.status, data: await response.json() as { room?: { code: string; sharedCoins: number; playerCount: number }; error?: string; errorCode?: string } };
  }, { body, protocol });
  const playerOf = (page: Page) => page.evaluate(() => localStorage.getItem('goalClickerPlayerIdV3') ?? '');
  const hostId = await playerOf(host);
  const guestId = await playerOf(guest);
  assert.equal(hostId, ORIGINAL_PASSWORD.playerId);
  const created = await api(host, { action: 'create', playerId: hostId, nickname: ORIGINAL_PASSWORD.displayName });
  assert.equal(created.status, 201, created.data.error);
  const code = created.data.room!.code;
  // The guest cannot act as the host by naming the host's player ID.
  const impersonation = await api(guest, { action: 'click', code, playerId: hostId, amount: 1, clickCount: 1 });
  assert.equal(impersonation.status, 409);
  const joined = await api(guest, { action: 'join', code, playerId: guestId, nickname: 'Neu' });
  assert.equal(joined.status, 200, joined.data.error);
  assert.equal(joined.data.room!.playerCount, 2);
  const clicks = await Promise.all([...Array.from({ length: 6 }, () => api(host, { action: 'click', code, playerId: hostId, amount: 1, clickCount: 1 })), ...Array.from({ length: 6 }, () => api(guest, { action: 'click', code, playerId: guestId, amount: 1, clickCount: 1 }))]);
  assert.ok(clicks.every((click) => click.status === 200 || click.status === 409), JSON.stringify(clicks.map((click) => [click.status, click.data.errorCode])));
  const [row] = await admin`select host_clicks, guest_clicks, shared_state_version from coop_rooms where code = ${code}`;
  assert.ok(Number(row.host_clicks) >= 1 && Number(row.guest_clicks) >= 1, JSON.stringify(row));
  // Signed out, the world is closed.
  const anonymous = await (await fetch(`${BASE}/api/multiplayer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ protocol, action: 'click', code, playerId: hostId, amount: 1, clickCount: 1 }) })).status;
  assert.equal(anonymous, 401);
  assert.deepEqual(problems, []);
});

test('a deleted Google account stays locked: signing in with Google again shows the deletion, not a new account', { skip }, async () => {
  const page = devices['new-google'].page;
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Konto von Neu' }).click();
  const panel = page.getByRole('dialog', { name: 'Konto' });
  await panel.getByText('Profil löschen').click();
  await panel.getByLabel(/eintippen/).fill('neugoogle');
  await panel.getByRole('button', { name: 'Endgültig löschen' }).click();
  await page.getByText('Dein Login ist gesperrt und wird vom Besitzer des Spiels endgültig entfernt.').waitFor();
  const accounts = (await admin`select count(*)::int as n from profiles`)[0].n;
  auth.google.nextSub = '200000000000000000042';
  await page.getByRole('button', { name: 'Mit Google anmelden' }).click();
  await page.getByRole('heading', { name: 'Konto gelöscht' }).waitFor({ timeout: 30000 });
  assert.equal(await page.getByRole('heading', { name: 'Dein Profil' }).count(), 0);
  assert.equal((await admin`select count(*)::int as n from profiles`)[0].n, accounts, 'no new account was created');
  // The world the account played in stays for the other player.
  assert.equal((await admin`select count(*)::int as n from coop_rooms where host_player_id = ${ORIGINAL_PASSWORD.playerId}`)[0].n, 1);
  assert.deepEqual(problems, []);
});

/** One raw HTTP exchange (no browser decoding), so the real body and headers can be asserted. */
function rawHttp(method: string, path: string, headers: Record<string, string>, body?: string) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
    const req = httpRequest(BASE + path, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('a seeded cloud save loads on a fresh device, one game update saves, and a third fresh device shows it; save answers are compressed once', { skip }, async () => {
  const first = await device('seed1');
  await register(first, 'Seeded', 'Sam', 'seeded-passwort-1');
  await clickBall(first, 3);
  await hideTab(first);
  await waitFor(() => cloudSave('Seeded'), (row) => row !== null, 'the first save reached the cloud');
  // Deterministic seed: the stored save is rewritten to a known progress with a newer version.
  const SEED = 777000;
  const [row] = await admin`select s.user_id, s.version, s.save_json from cloud_saves s join profiles p on p.user_id = s.user_id where p.username_key = 'seeded'`;
  const outer = JSON.parse(row.save_json) as Record<string, string>;
  const inner = JSON.parse(outer[SAVE_KEY]) as Record<string, number>;
  Object.assign(inner, { goals: SEED, totalGoals: SEED, seasonGoals: SEED });
  outer[SAVE_KEY] = JSON.stringify(inner);
  const seededVersion = Number(row.version) + 1;
  await admin`update cloud_saves set save_json = ${JSON.stringify(outer)}, version = ${seededVersion} where user_id = ${row.user_id}`;
  await first.context().close();

  // Fresh browser context: no local state, the save must come from the cloud.
  const second = await device('seed2');
  await login(second, 'Seeded', 'seeded-passwort-1');
  await second.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  await second.waitForLoadState('networkidle');
  assert.equal(await localGoals(second), SEED);
  await closeWelcomePack(second).catch(() => undefined);

  // The real HTTP exchange: one compression layer, valid JSON, error answers readable.
  const cookie = (await devices.seed2.context.cookies()).map((item) => `${item.name}=${item.value}`).join('; ');
  const gz = await rawHttp('GET', '/api/save', { cookie, 'accept-encoding': 'gzip' });
  assert.equal(gz.status, 200);
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.notEqual(gunzipSync(gz.body)[0], 0x1f, 'the body is gzipped once, not twice');
  assert.equal((JSON.parse(gunzipSync(gz.body).toString('utf8')) as { version: number }).version, seededVersion);
  assert.ok(gz.body.byteLength > 512 && gz.body.byteLength < gunzipSync(gz.body).byteLength, 'a large answer is smaller on the wire');
  const plain = await rawHttp('GET', '/api/save', { cookie, 'accept-encoding': 'identity' });
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal((JSON.parse(plain.body.toString('utf8')) as { version: number }).version, seededVersion);
  for (const [method, path, body] of [['GET', '/api/save', undefined], ['GET', '/api/multiplayer?code=XXXXXX', undefined], ['POST', '/api/multiplayer', '{}'], ['POST', '/api/travel', '{}']] as const) {
    for (const encoding of ['gzip', 'identity']) {
      const answer = await rawHttp(method, path, { 'accept-encoding': encoding, 'content-type': 'application/json' }, body);
      assert.ok(answer.status >= 400 && answer.status < 500, `${method} ${path} unauthenticated answers ${answer.status}`);
      const text = answer.headers['content-encoding'] === 'gzip' ? gunzipSync(answer.body).toString('utf8') : answer.body.toString('utf8');
      assert.equal(typeof JSON.parse(text), 'object', `${method} ${path} ${encoding}: the error body is valid JSON`);
    }
  }

  // One legitimate game update: clicks, uploaded as a PUT.
  await clickBall(second, 4);
  await hideTab(second);
  const saved = await waitFor(() => cloudSave('Seeded'), (cloud) => (cloud?.version ?? 0) > seededVersion && (cloud?.totalGoals ?? 0) > SEED, 'the update was saved');
  assert.ok(saved!.totalGoals > SEED);
  await devices.seed2.context.close();

  // A third fresh context shows the saved update.
  const third = await device('seed3');
  await login(third, 'Seeded', 'seeded-passwort-1');
  await third.getByRole('button', { name: 'Fussball anklicken' }).waitFor();
  await third.waitForLoadState('networkidle');
  assert.equal(await localGoals(third), saved!.totalGoals);
});

// The Solo / Co-op mode selector: two ordinary buttons whose aria-pressed follows the real app mode only. The guest sign-in
// prompt and the Co-op button disabled during the tutorial never claim an active Co-op.
test('mode selector: aria-pressed follows the real mode for a guest, during the tutorial, in Solo, in Co-op and back, with keyboard and touch, German and English, light and dark', { skip }, async () => {
  const { translate } = await import('../../app/i18n/translate.ts');
  const endTutorial = async (page: Page) => {
    try {
      const skipButton = page.locator('.tutorial-dialog .quiet');
      await skipButton.waitFor({ timeout: 6000 });
      await skipButton.click();
      await page.getByRole('alertdialog').locator('button').last().click();
      await page.waitForTimeout(400);
    } catch { /* no tutorial for this save */ }
  };
  const registerPlain = async (username: string, name: string, skipTutorial: boolean) => {
    const owner = await device(username);
    await owner.goto(BASE, { waitUntil: 'networkidle' });
    await owner.getByRole('tab', { name: 'Konto erstellen' }).click();
    await owner.getByLabel('Benutzername').fill(username);
    await owner.getByText('Dieser Benutzername ist frei.').waitFor();
    await owner.getByLabel('Anzeigename').fill(name);
    await owner.getByLabel(/^Passwort \(mindestens/).fill('modus-passwort-9');
    await owner.getByLabel('Passwort wiederholen', { exact: true }).fill('modus-passwort-9');
    await owner.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
    await owner.locator('button.ball-button').waitFor({ timeout: 30000 });
    if (skipTutorial) await endTutorial(owner);
    await owner.waitForTimeout(1200);
    const state = await owner.context().storageState();
    await owner.context().close();
    return state;
  };
  const soloState = await registerPlain('ModeSolo', 'Mode Solo', true);
  const freshState = await registerPlain('ModeFresh', 'Mode Fresh', false);
  const combos = [
    { input: 'keyboard', width: 1280, locale: 'de', colorScheme: 'light' },
    { input: 'keyboard', width: 1280, locale: 'en', colorScheme: 'dark' },
    { input: 'touch', width: 390, locale: 'de', colorScheme: 'dark' },
    { input: 'touch', width: 320, locale: 'en', colorScheme: 'light' },
  ] as const;
  for (const { input, width, locale, colorScheme } of combos) {
    const touch = input === 'touch';
    const label = `${input} ${width} px ${locale} ${colorScheme}`;
    const open = async (storageState?: Awaited<ReturnType<BrowserContext['storageState']>>) => {
      const context = await browser.newContext({ ...(storageState ? { storageState } : {}), viewport: { width, height: touch ? 844 : 900 }, locale: locale === 'en' ? 'en-GB' : 'de-CH', colorScheme, ...(touch ? { hasTouch: true, isMobile: true } : {}) });
      const page = await context.newPage();
      await page.addInitScript('globalThis.__name = (fn) => fn;');
      await page.addInitScript(`try { localStorage.setItem('goalClickerLocaleV1', '${locale}'); } catch {}`);
      page.on('pageerror', (error) => problems.push(`mode ${label}: ${error.message}`));
      return { page, context };
    };
    const single = (page: Page) => page.locator('nav.mode-switch button').nth(0);
    const coop = (page: Page) => page.locator('nav.mode-switch button').nth(1);
    const press = async (page: Page, button: ReturnType<typeof single>, key: 'Enter' | ' ') => {
      if (touch) {
        await button.scrollIntoViewIfNeeded();
        const box = (await button.boundingBox())!;
        assert.ok(box.width >= 44 && box.height >= 44, `${label}: touch target is ${box.width} x ${box.height}`);
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      } else { await button.focus(); await page.keyboard.press(key); }
      await page.waitForTimeout(500);
    };
    // The pressed state is exactly one of the two buttons and always the visibly active one; both are ordinary buttons.
    const expectMode = async (page: Page, mode: 'single' | 'coop', step: string) => {
      const nav = page.locator('nav.mode-switch');
      assert.equal(await nav.getAttribute('aria-label'), translate(locale, 'game.gameMode'), `${label} ${step}: the labelled navigation is unchanged`);
      assert.deepEqual(await nav.locator('button').evaluateAll((els) => els.map((el) => el.getAttribute('type'))), ['button', 'button'], `${label} ${step}: ordinary buttons`);
      assert.deepEqual(await nav.locator('button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-pressed'))), mode === 'single' ? ['true', 'false'] : ['false', 'true'], `${label} ${step}: aria-pressed follows the real mode`);
      assert.deepEqual(await nav.locator('button').evaluateAll((els) => els.map((el) => el.classList.contains('active'))), mode === 'single' ? [true, false] : [false, true], `${label} ${step}: the pressed button is the visibly active one`);
      assert.deepEqual(await nav.locator('button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-selected') ?? el.getAttribute('aria-current'))), [null, null], `${label} ${step}: no aria-selected or aria-current`);
      assert.equal(await nav.getByRole('button', { pressed: true }).count(), 1, `${label} ${step}: the accessibility tree reports one pressed button`);
      assert.equal(await nav.getByRole('button', { name: translate(locale, mode === 'single' ? 'game.singleplayer' : 'game.coopMultiplayer'), pressed: true }).count(), 1, `${label} ${step}: and it is the right one`);
    };
    const focusedIn = (page: Page, selector: string) => page.evaluate((css) => Boolean(document.activeElement?.closest(css)), selector);

    // 1 Guest: the sign-in prompt is an alert, never an active Co-op.
    {
      const { page, context } = await open();
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: translate(locale, 'gate.guest') }).first().click();
      await page.locator('button.ball-button').waitFor({ timeout: 20000 });
      await endTutorial(page);
      await expectMode(page, 'single', 'guest');
      await press(page, coop(page), 'Enter');
      assert.equal(await page.getByRole('alertdialog').count(), 1, `${label}: the guest prompt opens`);
      assert.equal(await focusedIn(page, '[role="alertdialog"]'), true, `${label}: focus moves into the prompt`);
      await expectMode(page, 'single', 'guest with the prompt open');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      assert.equal(await page.getByRole('alertdialog').count(), 0, `${label}: Escape closes the prompt`);
      await expectMode(page, 'single', 'guest after the prompt');
      assert.equal(await focusedIn(page, 'nav.mode-switch'), true, `${label}: focus returns to the mode selector`);
      await press(page, single(page), ' ');
      await expectMode(page, 'single', 'guest presses the active Solo');
      assert.equal(await page.getByRole('alertdialog').count(), 0, `${label}: nothing opens`);
      await context.close();
    }

    // 2 Tutorial running: Co-op is disabled and not pressed.
    {
      const { page, context } = await open(freshState);
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1200);
      for (let i = 0; i < 8 && await page.locator('.tutorial-dialog .mode-primary').count(); i++) { await page.locator('.tutorial-dialog .mode-primary').click(); await page.waitForTimeout(300); }
      await page.waitForTimeout(500);
      await expectMode(page, 'single', 'tutorial');
      assert.equal(await coop(page).isDisabled(), true, `${label}: Co-op is disabled during the tutorial`);
      assert.equal(await coop(page).getAttribute('title'), translate(locale, 'game.afterTutorial'));
      await press(page, coop(page), 'Enter').catch(() => undefined);
      await expectMode(page, 'single', 'tutorial after pressing the disabled Co-op');
      assert.equal(await page.getByRole('alertdialog').count(), 0, `${label}: nothing opens`);
      if (!touch) { await single(page).focus(); await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement?.closest('nav.mode-switch') !== null), false, `${label}: the disabled Co-op button is skipped by Tab`); }
      await context.close();
    }

    // 3 Signed in: Solo, Co-op and back.
    {
      const { page, context } = await open(soloState);
      await page.goto(BASE, { waitUntil: 'networkidle' });
      await page.waitForTimeout(1200);
      await endTutorial(page);
      await expectMode(page, 'single', 'signed in Solo');
      await press(page, single(page), 'Enter');
      await expectMode(page, 'single', 'Solo presses the active Solo');
      await press(page, coop(page), 'Enter');
      await page.locator('.coop-world-tools, .coop-panel, .coop-lobby').first().waitFor({ timeout: 20000 });
      await expectMode(page, 'coop', 'Co-op');
      await press(page, coop(page), ' ');
      await expectMode(page, 'coop', 'Co-op presses the active Co-op');
      await press(page, single(page), 'Enter');
      assert.equal(await page.getByRole('alertdialog').count(), 1, `${label}: leaving Co-op asks first`);
      await expectMode(page, 'coop', 'Co-op while the leave prompt is open');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
      await expectMode(page, 'coop', 'Co-op after cancelling the leave prompt');
      await press(page, single(page), 'Enter');
      await page.getByRole('alertdialog').getByRole('button', { name: translate(locale, 'coop.switch'), exact: true }).click();
      await page.waitForTimeout(800);
      await expectMode(page, 'single', 'back in Solo');
      assert.equal(await focusedIn(page, 'nav.mode-switch'), true, `${label}: focus is back on the mode selector`);
      assert.equal(await page.evaluate(() => (document.activeElement?.textContent ?? '').trim()), translate(locale, 'game.singleplayer'), `${label}: and on Solo`);
      await context.close();
    }
  }
});
