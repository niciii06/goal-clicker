// Co-op world management in Club & Mehr: ordinary clicks only (no forced or scripted clicks), two accounts, one world.
//   COOP_MANAGE_DISPOSABLE_DB=1 TEST_DATABASE_URL=postgres://postgres:...@127.0.0.1:5432/scratch node --import tsx --test --test-concurrency=1 tests/browser/coop-world-management.test.ts
// This suite migrates and TRUNCATES every table of the database it is given. It therefore refuses anything but a loopback host and needs the
// separate opt-in COOP_MANAGE_DISPOSABLE_DB=1 ("this database is disposable"); both checks run before any connection is opened.
// Uses the stand-in for Neon Auth and an empty scratch database like tests/browser/account.test.ts and builds its own copy into .next-account.
// Cases: phone 390x844 light and dark with touch, and desktop 1280x800 light.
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
// Returns why the database must not be touched, or null. Pure string checks: no connection, no DNS.
export function disposableDatabaseProblem(url: string, optIn: string | undefined): string | null {
  if (optIn !== '1') return 'COOP_MANAGE_DISPOSABLE_DB=1 is not set: this suite truncates the whole database, so it needs the explicit opt-in for a disposable one';
  let parsed: URL;
  try { parsed = new URL(url); } catch { return 'TEST_DATABASE_URL is not a valid URL'; }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') return 'TEST_DATABASE_URL must be a postgres:// URL';
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) return `TEST_DATABASE_URL host "${parsed.hostname}" is not loopback (127.0.0.1, localhost or ::1)`;
  if (['host', 'hostaddr', 'port'].some((key) => parsed.searchParams.has(key))) return 'TEST_DATABASE_URL must not override the host or port with query parameters';
  return null;
}
const AUTH_PORT = 54397, PORT = Number(process.env.COOP_MANAGE_PORT ?? 8796), BASE = `http://127.0.0.1:${PORT}`;
const env = {
  ...process.env, NEXT_DIST_DIR: '.next-account', NEON_AUTH_BASE_URL: `http://127.0.0.1:${AUTH_PORT}/neondb/auth`,
  NEON_AUTH_COOKIE_SECRET: 'browser-test-cookie-secret-0123456789abcdef', LEGACY_PASSWORD_DATABASE_URL: databaseUrl, AUTH_SESSION_CACHE_SECONDS: '0', DATABASE_URL: databaseUrl,
};
let admin: postgres.Sql, auth: ReturnType<typeof startMockNeonAuth>, server: ChildProcess | undefined, browser: Browser;
const problems: string[] = [];

before(async () => {
  if (!databaseUrl) return;
  const refusal = disposableDatabaseProblem(databaseUrl, process.env.COOP_MANAGE_DISPOSABLE_DB);
  if (refusal) throw new Error(`Refusing to run: ${refusal}`);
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

type Viewport = { name: string; width: number; height: number; touch: boolean; scheme: 'light' | 'dark'; tag: string };
async function device(viewport: Viewport): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale: 'de-CH', colorScheme: viewport.scheme, ...(viewport.touch ? { hasTouch: true, isMobile: true } : {}) });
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
const openClubMore = async (page: Page) => { await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click(); await page.locator('#coop-world').waitFor(); };
const openHome = async (page: Page) => { await page.getByRole('button', { name: 'Home', exact: true }).first().click(); await page.waitForTimeout(600); };
// A new world holds the column defaults and the clients still normalise and save it; compare only once two snapshots two seconds apart agree.
const seats = (code: string) => admin`select room_name, guest_player_id, guest_name, host_player_id from coop_rooms where code = ${code}`;
// Everything the players share (progress), without the room name, seats and the two fields that legitimately change when a seat is freed.
const sharedSnapshotRaw = async (code: string) => {
  const [row] = await admin`select shared_coins::text, shared_upgrade_level, shared_total_goals::text, shared_season_goals::text, shared_upgrades_json, shared_achievements_json, shared_stars, shared_seasons, shared_minigame_wins, shared_minigame_cooldowns_json, redeemed_bonus_codes_json, host_goals::text, host_clicks::text, shared_features_json, shared_state_backup_json from coop_rooms where code = ${code}`;
  const features = JSON.parse(String(row.shared_features_json)); const backup = JSON.parse(String(row.shared_state_backup_json));
  const removed = (features.history ?? []).filter((entry: { title?: string }) => /Mitspieler|Platz|verlassen|entfernt/i.test(String(entry.title)));
  delete features.history; delete backup.lastSaved; delete backup.features?.history;
  const { shared_features_json: _f, shared_state_backup_json: _b, ...plain } = row; void _f; void _b;
  return { snapshot: JSON.stringify({ plain, features, backup }), historyEntries: removed.length };
};
const sharedSnapshot = sharedSnapshotRaw;
const stable = async (code: string) => { let last = ''; for (let i = 0; i < 30; i++) { const [raw] = await admin`select shared_features_json, shared_state_backup_json from coop_rooms where code = ${code}`; const filled = String(raw.shared_features_json) !== '{}' && String(raw.shared_state_backup_json) !== '{}'; const now = (await sharedSnapshot(code)).snapshot; if (filled && now === last) return; last = now; await new Promise((r) => setTimeout(r, 2000)); } assert.fail('the shared state never settled'); };
// Values the first snapshot already holds must be unchanged. Fields a client adds when it normalises an older state are allowed (they add, never change).
function changedValues(before: unknown, after: unknown, path = ''): string[] {
  if (before && after && typeof before === 'object' && typeof after === 'object') return Object.keys(before).flatMap((key) => changedValues((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], `${path}.${key}`));
  return JSON.stringify(before) === JSON.stringify(after) ? [] : [`${path}: ${JSON.stringify(before)} => ${JSON.stringify(after)}`];
}
const sameProgress = (before: { snapshot: string }, after: { snapshot: string }) => changedValues(JSON.parse(before.snapshot), JSON.parse(after.snapshot));
// The control is on screen, uncovered at its centre and, on touch, a comfortable target. The click itself is Playwright's ordinary click.
async function assertReachable(page: Page, button: ReturnType<Page['locator']>, label: string, touch: boolean) {
  await button.scrollIntoViewIfNeeded();
  const hit = await button.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { onScreen: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, topmost: top === el || el.contains(top), h: r.height, display: getComputedStyle(el).display }; });
  assert.ok(hit.onScreen && hit.topmost, `${label} is on screen and not covered`);
  if (touch) assert.ok(hit.h >= 44, `${label} touch target ${hit.h}px`);
}
// Dialog: first focus is the cancel button, Tab and Shift+Tab stay inside, Escape and Abbrechen close it and keep focus on the page.
async function dialogRound(page: Page, trigger: ReturnType<Page['locator']>, label: string) {
  const dialog = page.getByRole('alertdialog');
  await trigger.click(); await dialog.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Abbrechen', `${label}: first focus is Abbrechen`);
  for (let i = 0; i < 5; i++) { await page.keyboard.press('Tab'); assert.ok(await page.evaluate(() => !!document.activeElement?.closest('[role=alertdialog]')), `${label}: Tab stays in the dialog`); }
  await page.keyboard.press('Shift+Tab'); assert.ok(await page.evaluate(() => !!document.activeElement?.closest('[role=alertdialog]')), `${label}: Shift+Tab stays in the dialog`);
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
  assert.ok(await page.evaluate(() => document.activeElement !== document.body), `${label}: focus not lost after Escape`);
  await trigger.click(); await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click(); await dialog.waitFor({ state: 'detached' });
  assert.ok(await page.evaluate(() => document.activeElement !== document.body), `${label}: focus not lost after Abbrechen`);
  await trigger.click(); await dialog.waitFor();
  return dialog;
}

const cases: Viewport[] = [
  { name: 'phone 390 light', width: 390, height: 844, touch: true, scheme: 'light', tag: 'pl' },
  { name: 'phone 390 dark', width: 390, height: 844, touch: true, scheme: 'dark', tag: 'pd' },
  { name: 'desktop 1280', width: 1280, height: 800, touch: false, scheme: 'light', tag: 'dl' },
];

for (const viewport of cases) {
  test(`co-op world management in Club & Mehr, ${viewport.name}: rights, host removal and voluntary guest release`, { skip }, async () => {
    const hostName = `Host ${viewport.tag}`, guestName = `Gast ${viewport.tag}`;
    const host = await device(viewport), guest = await device(viewport);
    await register(host.page, `Host${viewport.tag}`, hostName); await register(guest.page, `Gast${viewport.tag}`, guestName);
    await host.page.getByRole('button', { name: /Koop Multiplayer/ }).click();
    await host.page.getByRole('button', { name: 'Welt erstellen' }).click(); await host.page.waitForTimeout(2500);
    const [room] = await admin`select code from coop_rooms where host_name = ${hostName} limit 1`; assert.ok(room?.code);
    const code = String(room.code);
    const join = async () => {
      await guest.page.getByRole('button', { name: /Koop Multiplayer/ }).click();
      await guest.page.getByPlaceholder('ABC123').fill(code); await guest.page.getByPlaceholder('ABC123').press('Enter');
      await guest.page.waitForFunction(() => !!document.querySelector('.coop-inline-room-bar'), null, { timeout: 15000 });
      await guest.page.waitForTimeout(1500);
    };
    await join();

    // Home stays compact: the slim strip is there, the full management and its buttons are not.
    for (const who of [host, guest]) {
      await openHome(who.page);
      assert.ok(await who.page.locator('.coop-inline-room-bar.compact').isVisible(), 'Home shows the compact strip');
      assert.equal(await who.page.locator('.coop-world-tools:visible').count(), 0, 'Home does not show the full management');
      assert.equal(await who.page.getByRole('button', { name: 'Entfernen', exact: true }).count(), 0);
    }

    await openClubMore(host.page); await openClubMore(guest.page);
    const panel = (who: { page: Page }) => who.page.locator('#coop-world');
    // Rights: the host renames and removes; the guest sees the members and can only free the own seat.
    await panel(host).getByLabel('Name der Welt').waitFor();
    assert.equal(await panel(host).getByRole('button', { name: 'Name speichern' }).isVisible(), true, 'the host can rename');
    assert.equal(await panel(host).locator('.coop-members li').count(), 2, 'both members are listed');
    assert.equal(await panel(guest).locator('.coop-members li').count(), 2);
    assert.equal(await panel(guest).getByLabel('Name der Welt').count(), 0, 'the guest has no rename field');
    assert.equal(await panel(guest).getByRole('button', { name: 'Entfernen', exact: true }).count(), 0, 'the guest cannot remove anyone');
    for (const who of [host, guest]) assert.ok(await who.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, 'no sideways scroll');

    // Host removal: cancel and Escape change nothing, one confirm frees exactly the guest seat.
    const remove = panel(host).getByRole('button', { name: 'Entfernen', exact: true });
    await assertReachable(host.page, remove, 'Entfernen', viewport.touch);
    await stable(code);
    const before = await sharedSnapshot(code);
    const removeDialog = await dialogRound(host.page, remove, 'host removal');
    assert.ok((await seats(code))[0].guest_player_id, 'cancel and Escape keep the guest seated');
    await removeDialog.getByRole('button', { name: /^(Trotzdem )?entfernen$/i }).click();
    await host.page.getByRole('alertdialog').waitFor({ state: 'detached' }); await host.page.waitForTimeout(2500);
    let after = (await seats(code))[0];
    assert.equal(after.guest_player_id, null, 'the guest seat is free'); assert.equal(after.guest_name, null);
    assert.ok(after.host_player_id, 'the host keeps the seat');
    const removed = await sharedSnapshot(code);
    assert.deepEqual(sameProgress(before, removed), [], 'shared progress unchanged by the removal (history and time aside)');
    assert.equal(removed.historyEntries - before.historyEntries, 1, 'one history entry for one removal');

    // The removed guest comes back, then frees the own seat voluntarily (a separate path from the host removal).
    // The removed guest's page still shows the world until it is reloaded (unchanged behaviour, outside this test).
    await guest.page.reload({ waitUntil: 'networkidle' }); await closeWelcome(guest.page).catch(() => {});
    await join(); await openClubMore(guest.page); await openClubMore(host.page);
    await panel(host).locator('.coop-members li').nth(1).waitFor();
    const release = panel(guest).getByRole('button', { name: 'Platz freigeben' });
    await assertReachable(guest.page, release, 'Platz freigeben', viewport.touch);
    await stable(code);
    const beforeRelease = await sharedSnapshot(code);
    const releaseDialog = await dialogRound(guest.page, release, 'guest release');
    assert.ok((await seats(code))[0].guest_player_id, 'cancel and Escape keep the own seat');
    await releaseDialog.getByRole('button', { name: 'Platz freigeben' }).click();
    await guest.page.getByRole('alertdialog').waitFor({ state: 'detached' }); await guest.page.waitForTimeout(2500);
    after = (await seats(code))[0];
    assert.equal(after.guest_player_id, null, 'the own seat is free'); assert.ok(after.host_player_id, 'the host keeps the seat');
    const released = await sharedSnapshot(code);
    assert.deepEqual(sameProgress(beforeRelease, released), [], 'shared progress unchanged by the release (history and time aside)');
    assert.equal(released.historyEntries - beforeRelease.historyEntries, 1, 'one history entry for one release');
    await host.context.close(); await guest.context.close();
  });
}
// Keyboard path: from Home the single "Welt verwalten" moves focus to the labelled world management region; ordinary Club navigation and a reload do not.
for (const viewport of [cases[0], cases[2]]) {
  test(`keyboard focus: "Welt verwalten" lands on the world management region, ${viewport.name}`, { skip }, async () => {
    const hostName = `Host k${viewport.tag}`, guestName = `Gast k${viewport.tag}`;
    const host = await device(viewport), guest = await device(viewport), outsider = await device(viewport);
    await register(host.page, `Hostk${viewport.tag}`, hostName); await register(guest.page, `Gastk${viewport.tag}`, guestName); await register(outsider.page, `Extk${viewport.tag}`, `Extern k${viewport.tag}`);
    await host.page.getByRole('button', { name: /Koop Multiplayer/ }).click();
    await host.page.getByRole('button', { name: 'Welt erstellen' }).click(); await host.page.waitForTimeout(2500);
    const [room] = await admin`select code from coop_rooms where host_name = ${hostName} limit 1`; const code = String(room.code);
    await guest.page.getByRole('button', { name: /Koop Multiplayer/ }).click();
    await guest.page.getByPlaceholder('ABC123').fill(code); await guest.page.getByPlaceholder('ABC123').press('Enter');
    await guest.page.waitForFunction(() => !!document.querySelector('.coop-inline-room-bar'), null, { timeout: 15000 });
    await guest.page.waitForTimeout(1500); await stable(code);
    const beforeSnapshot = await sharedSnapshot(code); const beforeSeats = (await seats(code))[0];
    const where = (page: Page) => page.evaluate(() => { const a = document.activeElement as HTMLElement | null; const panel = document.getElementById('coop-world'); return { id: a?.id ?? '', inPanel: !!(a && panel && panel.contains(a) && a !== panel), tag: a?.tagName ?? '', text: (a?.textContent ?? '').trim().slice(0, 30), path: location.pathname }; });
    for (const [who, label] of [[host, 'host'], [guest, 'member']] as const) {
      const page = who.page;
      await openHome(page);
      const control = page.getByRole('button', { name: 'Welt verwalten', exact: true });
      assert.equal(await control.count(), 1, `${label}: exactly one "Welt verwalten" on Home`);
      assert.equal(await page.locator('.coop-world-tools:visible').count(), 0, `${label}: the compact row stays, no full block on Home`);
      await control.focus(); await page.keyboard.press('Enter'); await page.locator('#coop-world').waitFor(); await page.waitForTimeout(500);
      let at = await where(page);
      assert.equal(at.path, '/club'); assert.equal(at.id, 'coop-world', `${label}: focus is on the world management region (not on a trophy heading): ${JSON.stringify(at)}`);
      assert.equal(await page.locator('#coop-world').getAttribute('aria-label'), 'Koop Welt verwalten', `${label}: the region is labelled`);
      const box = await page.locator('#coop-world').boundingBox(); assert.ok(box && box.y >= 0 && box.y < viewport.height, `${label}: region is on screen`);
      await page.keyboard.press('Tab'); at = await where(page);
      assert.ok(at.inPanel, `${label}: the next Tab is the first control inside the region: ${JSON.stringify(at)}`);
      assert.equal(at.text, 'Einladen', `${label}: the first control of the region is its invite button (document order)`);
      // Back and Forward keep working and do not trap the focus.
      await page.goBack(); await page.waitForTimeout(600); assert.ok(await page.locator('.coop-inline-room-bar.compact').isVisible(), `${label}: Back shows Home with the compact row`);
      await page.goForward(); await page.locator('#coop-world').waitFor();
      // Ordinary navigation into Club (the tab button) and a reload keep the usual heading focus, not the region.
      await openHome(page); await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click(); await page.locator('#coop-world').waitFor(); await page.waitForTimeout(500);
      at = await where(page); assert.notEqual(at.id, 'coop-world', `${label}: ordinary Club navigation does not take the focus to the region`); assert.ok(/^H[234]$/.test(at.tag), `${label}: it lands on a heading as before: ${JSON.stringify(at)}`);
      await page.reload({ waitUntil: 'networkidle' }); await page.locator('#coop-world').waitFor({ timeout: 20000 }); await page.waitForTimeout(1000);
      at = await where(page); assert.notEqual(at.id, 'coop-world', `${label}: a reload does not steal the focus`);
    }
    // Not a member: no world management anywhere, ordinary Club navigation as before.
    await outsider.page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click(); await outsider.page.waitForTimeout(600);
    assert.equal(await outsider.page.locator('#coop-world').count(), 0); assert.equal(await outsider.page.getByRole('button', { name: 'Welt verwalten' }).count(), 0);
    // Nothing changed in the world: same seats, same progress, same name.
    const afterSeats = (await seats(code))[0]; await stable(code);
    assert.deepEqual([afterSeats.room_name, afterSeats.guest_player_id, afterSeats.host_player_id], [beforeSeats.room_name, beforeSeats.guest_player_id, beforeSeats.host_player_id], 'seats and name unchanged');
    assert.deepEqual(sameProgress(beforeSnapshot, await sharedSnapshot(code)), [], 'shared progress unchanged');
    await host.context.close(); await guest.context.close(); await outsider.context.close();
  });
}
test('no page errors while managing the co-op world', { skip }, () => { assert.deepEqual(problems, []); });
