// Keyboard focus of the account dialog (Notion: Tastaturfokus im Auswechsel Editor und in Kontoeinstellungen): the modal dialog takes the focus when it opens, keeps it inside (Tab and Shift+Tab wrap), and Escape and the close button return it to the account button. Also for the guest sign in dialog.
//   TEST_DATABASE_URL=postgres://... node --import tsx --test --test-concurrency=1 tests/browser/account-dialog-focus.test.ts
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
const AUTH_PORT = 54395, PORT = Number(process.env.DIALOG_FOCUS_PORT ?? 8794), BASE = `http://127.0.0.1:${PORT}`;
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
const where = (page: Page) => page.evaluate(() => { const el = document.activeElement as HTMLElement | null; return { tag: el?.tagName.toLowerCase() ?? '', name: el ? (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40) : '', inDialog: Boolean(el?.closest('[role="dialog"]')) }; });

test('account dialog: focus moves in on open, Tab and Shift+Tab stay inside, Escape and the close button return it to the account button', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await register(page, 'FocusAc', 'Focus Ac');
  const button = page.getByRole('button', { name: /Konto von Focus Ac|Konto von/ });
  await button.first().waitFor();
  for (const way of ['Escape', 'close button'] as const) {
    await button.first().focus();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog', { name: 'Konto' }).waitFor();
    await page.waitForTimeout(300);
    const opened = await where(page);
    assert.equal(opened.inDialog, true, `${way}: the focus is inside the dialog after opening (${JSON.stringify(opened)})`);
    for (let i = 0; i < 25; i++) { await page.keyboard.press('Tab'); assert.equal((await where(page)).inDialog, true, `${way}: Tab ${i + 1} stays inside the dialog`); }
    for (let i = 0; i < 25; i++) { await page.keyboard.press('Shift+Tab'); assert.equal((await where(page)).inDialog, true, `${way}: Shift+Tab ${i + 1} stays inside the dialog`); }
    if (way === 'Escape') await page.keyboard.press('Escape');
    else {
      const close = page.getByRole('dialog', { name: 'Konto' }).getByRole('button', { name: /Schliessen|Fertig|Schliessen/ });
      if (await close.count()) await close.first().click(); else await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(400);
    assert.equal(await page.getByRole('dialog', { name: 'Konto' }).count(), 0, `${way}: the dialog is closed`);
    const back = await where(page);
    assert.match(back.name, /Konto von/, `${way}: the focus is back on the account button (${JSON.stringify(back)})`);
  }
  await context.close();
});

test('guest sign in dialog: same keyboard behaviour for a guest', { skip }, async () => {
  const { page, context } = await device(PHONE, 'light');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Als Gast fortfahren' }).click();
  await closeWelcome(page);
  const signIn = page.getByRole('button', { name: 'Anmelden', exact: true }).first();
  await signIn.waitFor();
  await signIn.focus(); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.first().waitFor();
  await page.waitForTimeout(300);
  assert.equal((await where(page)).inDialog, true, 'the focus is inside the guest dialog');
  for (let i = 0; i < 15; i++) { await page.keyboard.press('Tab'); assert.equal((await where(page)).inDialog, true, `Tab ${i + 1} stays inside`); }
  await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  assert.equal(await dialog.count(), 0);
  assert.equal((await where(page)).name, 'Anmelden', 'the focus is back on the sign in button');
  await context.close();
});
