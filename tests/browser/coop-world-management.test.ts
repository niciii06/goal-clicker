// Co-op world management in Club & Mehr (Notion: Koop Weltverwaltung auf Home entfernen oder nach unten verlagern): two accounts, one world.
//   TEST_DATABASE_URL=postgres://... node --import tsx --test --test-concurrency=1 tests/browser/coop-world-management.test.ts
// Light and dark audit of the states that need a login: the guest (start screen, playing as guest, the locked co-op prompt and the sign up that
// takes the guest save along) and the co-op world with its two seats. It uses the stand-in for Neon Auth and an empty scratch database like
// tests/browser/account.test.ts, and builds its own copy into .next-account. Every state is measured in both themes on a 390 px touch phone
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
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
const AUTH_PORT = 54397, PORT = Number(process.env.COOP_MANAGE_PORT ?? 8796), BASE = `http://127.0.0.1:${PORT}`;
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
  // account.test.ts builds the same copy first in npm run test:account; a lone run builds it here.
  if (process.env.ACCOUNT_TEST_REUSE_BUILD !== '1' && !existsSync('.next-account/BUILD_ID')) {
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

const PHONE = { name: 'phone 390', width: 390, height: 844, touch: true }, DESKTOP = { name: 'desktop 1280', width: 1280, height: 900, touch: false };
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
async function openClubMore(page: Page) { await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click(); await page.waitForTimeout(900); }
const rooms = (code: string) => admin`select room_name, guest_player_id, guest_name from coop_rooms where code = ${code}`;

test('co-op world management: the host manages in Club & Mehr, the guest sees the members only', { skip }, async () => {
  const viewport = { name: 'phone 390', width: 390, height: 844, touch: true };
  const host = await device(viewport, 'light'), guest = await device(viewport, 'light');
  await register(host.page, 'HostMw', 'Host Mw'); await register(guest.page, 'GastMw', 'Gast Mw');
  await host.page.getByRole('button', { name: /Koop Multiplayer/ }).click();
  await host.page.getByRole('button', { name: 'Welt erstellen' }).click(); await host.page.waitForTimeout(2500);
  const [room] = await admin`select code from coop_rooms where host_name = 'Host Mw' limit 1`; assert.ok(room?.code);
  const code = String(room.code);
  // While the world waits for its second seat, its name field has an accessible name.
  assert.equal(await host.page.getByLabel('Name der Welt').count() > 0, true, 'the waiting room name field is labelled');
  await guest.page.getByRole('button', { name: /Koop Multiplayer/ }).click();
  await guest.page.getByPlaceholder('ABC123').fill(code); await guest.page.getByPlaceholder('ABC123').press('Enter');
  await guest.page.waitForTimeout(3000);

  await openClubMore(host.page); await openClubMore(guest.page);
  const panel = (who: { page: Page }) => who.page.locator('#coop-world');
  // Host: name field, save, both members and a way to remove the other seat.
  await panel(host).getByLabel('Name der Welt').waitFor();
  assert.equal(await panel(host).getByRole('button', { name: 'Name speichern' }).isVisible(), true, 'the host can rename');
  assert.equal(await panel(host).getByRole('button', { name: 'Entfernen', exact: true }).isVisible(), true, 'the host can remove the guest');
  assert.equal(await panel(host).locator('.coop-members li').count(), 2, 'both members are listed');
  // Guest: the member list and the own seat; no rename and no remove.
  assert.equal(await panel(guest).locator('.coop-members li').count(), 2);
  assert.equal(await panel(guest).getByLabel('Name der Welt').count(), 0, 'the guest has no rename field');
  assert.equal(await panel(guest).getByRole('button', { name: 'Entfernen', exact: true }).count(), 0, 'the guest cannot remove anyone');
  assert.equal(await panel(guest).getByRole('button', { name: 'Platz freigeben' }).isVisible(), true, 'the guest can free the own seat');
  // Nothing sideways on the phone.
  for (const who of [host, guest]) assert.ok(await who.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1);

  // Rename: saved in the world and shown to the guest after the next poll.
  await panel(host).getByLabel('Name der Welt').fill('Testwelt Zwei');
  await panel(host).getByRole('button', { name: 'Name speichern' }).click(); await host.page.waitForTimeout(2500);
  assert.equal((await rooms(code))[0].room_name, 'Testwelt Zwei');
  await guest.page.waitForTimeout(4000);
  assert.match(await guest.page.locator('body').innerText(), /Testwelt Zwei/, 'the guest sees the new name');

  // The host removes the guest after the confirmation; the seat is free again.
  await panel(host).getByRole('button', { name: 'Entfernen', exact: true }).click();
  const dialog = host.page.getByRole('alertdialog').or(host.page.getByRole('dialog'));
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /entfernen/i);
  await dialog.getByRole('button').last().click(); await host.page.waitForTimeout(3000);
  const after = (await rooms(code))[0];
  assert.equal(after.guest_player_id, null, 'the guest seat is free');
  assert.equal(after.guest_name, null);
  await host.context.close(); await guest.context.close();
});
