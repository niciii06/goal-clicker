// Touch target of the Schliessen button in the account dialog and the guest sign in dialog (Notion: Touch-Ziel für Schliessen im Konto- und Anmeldedialog vergrössern).
// On a coarse pointer the button is 44 by 44 CSS px (Apple HIG Accessibility: at least 44 x 44 points) around the same 32 px round icon; with a mouse it stays 32 x 32 at the same place.
// The checks use the stand in for Neon Auth and an empty scratch database like tests/browser/account-dialog-focus.test.ts and build their own copy into .next-account.
//   TEST_DATABASE_URL=postgres://... node --import tsx --test --test-concurrency=1 tests/browser/account-dialog-close-touch.test.ts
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
const AUTH_PORT = 54394, PORT = Number(process.env.CLOSE_TOUCH_PORT ?? 8792), BASE = `http://127.0.0.1:${PORT}`;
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
  assert.deepEqual(problems, [], 'no page errors');
});

async function device(width: number, height: number, opts: { touch: boolean; scheme?: 'light' | 'dark' }): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'de-CH', colorScheme: opts.scheme ?? 'light', ...(opts.touch ? { hasTouch: true, isMobile: true } : {}) });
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
async function enterGuest(page: Page) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Als Gast fortfahren' }).click();
  await closeWelcome(page);
}
let counter = 0;
async function register(page: Page) {
  const username = `CloseTouch${++counter}`;
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill(username);
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill(username);
  await page.getByLabel(/^Passwort \(mindestens/).fill('sicheres-passwort-9');
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill('sicheres-passwort-9');
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcome(page);
}
const where = (page: Page) => page.evaluate(() => { const el = document.activeElement as HTMLElement | null; return { name: el ? (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40) : '', inDialog: Boolean(el?.closest('[role="dialog"]')) }; });

type Who = 'guest' | 'account';
const TRIGGER: Record<Who, string> = { guest: '.account-signin-button', account: '.account-button' };

async function openDialog(page: Page, who: Who, how: 'touch' | 'keyboard' | 'mouse') {
  const trigger = page.locator(TRIGGER[who]).first();
  await trigger.waitFor();
  if (how === 'keyboard') { await trigger.focus(); await page.keyboard.press('Enter'); }
  else if (how === 'mouse') await trigger.click();
  else { const box = await trigger.boundingBox(); assert.ok(box); await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); }
  const dialog = page.getByRole('dialog').first();
  await dialog.waitFor({ timeout: 5000 });
  await page.waitForTimeout(350);
  return dialog;
}
// The close button, its dialog and what a finger would hit at the corners and edges of the button's own box.
const probe = (page: Page) => page.evaluate(() => {
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement, button = dialog.querySelector('.account-dialog-close') as HTMLElement;
  const r = button.getBoundingClientRect(), d = dialog.getBoundingClientRect(), cs = getComputedStyle(button);
  const inset = 3;
  const pts: Record<string, [number, number]> = {
    centre: [r.left + r.width / 2, r.top + r.height / 2],
    topLeft: [r.left + inset, r.top + inset], topRight: [r.right - inset, r.top + inset], bottomLeft: [r.left + inset, r.bottom - inset], bottomRight: [r.right - inset, r.bottom - inset],
    left: [r.left + inset, r.top + r.height / 2], right: [r.right - inset, r.top + r.height / 2], top: [r.left + r.width / 2, r.top + inset], bottom: [r.left + r.width / 2, r.bottom - inset],
  };
  const hits: Record<string, boolean> = {}, blockers: Record<string, string> = {};
  for (const [name, [x, y]] of Object.entries(pts)) { const el = document.elementFromPoint(x, y); hits[name] = el === button || button.contains(el); if (!hits[name]) blockers[name] = el ? `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).slice(0, 40)}` : 'none'; }
  const ring = document.elementFromPoint(r.right - inset - 1, r.top + r.height / 2); // right edge, outside the 32 px icon on a 44 px button
  const interactiveBelow = [...dialog.querySelectorAll('button, a, input, select, textarea, [tabindex]')].filter((e) => e !== button && (() => { const q = e.getBoundingClientRect(); return q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top; })()).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 24));
  return {
    w: r.width, h: r.height, left: r.left, top: r.top, right: r.right, bottom: r.bottom,
    fromDialogTop: r.top - d.top, fromDialogRight: d.right - r.right, dialogW: d.width, dialogH: d.height, dialogTop: d.top, dialogLeft: d.left,
    text: (button.textContent ?? '').trim(), fontSize: cs.fontSize, bg: cs.backgroundImage, bgColor: cs.backgroundColor, label: button.getAttribute('aria-label'), type: button.getAttribute('type'), ringHit: ring === button,
    hits, blockers, interactiveBelow, cx: r.left + r.width / 2, cy: r.top + r.height / 2, dialogName: dialog.getAttribute('aria-label'),
  };
});
const closed = async (page: Page) => { await page.waitForTimeout(450); return (await page.getByRole('dialog').count()) === 0; };

// Touch: the box is at least 44 x 44, every point of it reaches the button, a real tap on the centre and on the strip outside the 32 px icon closes the dialog, the focus goes back.
async function checkTouch(page: Page, who: Who, how: 'touch' | 'keyboard', label: string) {
  const triggerLabel = await page.locator(TRIGGER[who]).first().evaluate((b) => (b.getAttribute('aria-label') || b.textContent || '').trim());
  for (const spot of ['centre', 'strip right of the icon', 'strip below the icon'] as const) {
    await openDialog(page, who, how);
    const p = await probe(page);
    assert.ok(p.w >= 43.99 && p.h >= 43.99, `${label}/${spot}: the Schliessen button is at least 44 x 44 CSS px (${p.w} x ${p.h})`);
    assert.deepEqual(Object.entries(p.hits).filter(([, ok]) => !ok).map(([k]) => k), [], `${label}/${spot}: every inner point of the button's box reaches the button (hit test; covered by ${JSON.stringify(p.blockers)})`);
    assert.deepEqual(p.interactiveBelow, [], `${label}/${spot}: the larger box does not cover another control (${p.interactiveBelow.join(', ')})`);
    assert.equal(p.text, '×', `${label}: the icon is unchanged`);
    assert.equal(p.label, 'Schliessen', `${label}: the accessible name is unchanged`);
    assert.equal(p.type, 'button', `${label}: still a plain button`);
    assert.ok(p.fromDialogTop >= 0 && p.fromDialogRight >= 0, `${label}: the button stays inside the dialog (${p.fromDialogTop}, ${p.fromDialogRight})`);
    const [x, y] = spot === 'centre' ? [p.cx, p.cy] : spot === 'strip right of the icon' ? [p.right - 3, p.cy] : [p.cx, p.bottom - 3];
    await page.touchscreen.tap(x, y);
    assert.equal(await closed(page), true, `${label}/${spot}: a real tap closes the dialog`);
    const back = await where(page);
    assert.equal(back.name, triggerLabel, `${label}/${spot}: the focus is back on ${triggerLabel} (${JSON.stringify(back)})`);
  }
  // Escape and a tap on the backdrop keep working.
  await openDialog(page, who, how);
  await page.keyboard.press('Escape');
  assert.equal(await closed(page), true, `${label}: Escape closes the dialog`);
  assert.equal((await where(page)).name, triggerLabel, `${label}: the focus is back after Escape`);
  await openDialog(page, who, how);
  await page.touchscreen.tap(2, 2);
  assert.equal(await closed(page), true, `${label}: a tap on the backdrop closes the dialog`);
}

for (const who of ['guest', 'account'] as const) {
  test(`${who} dialog, 320x568 portrait touch (light and dark): Schliessen is 44 x 44, reached everywhere, a real tap closes, the focus returns`, { skip }, async () => {
    for (const scheme of ['light', 'dark'] as const) {
      const { page, context } = await device(320, 568, { touch: true, scheme });
      if (who === 'guest') await enterGuest(page); else await register(page);
      await checkTouch(page, who, 'touch', `${who} 320x568 ${scheme}`);
      await context.close();
    }
  });
  test(`${who} dialog, short landscape 568x320 (opened with the keyboard because the header action is covered there) and 480x320 (opened by touch): Schliessen is 44 x 44`, { skip }, async () => {
    for (const [w, h, how] of [[568, 320, 'keyboard'], [480, 320, 'touch']] as const) {
      const { page, context } = await device(w, h, { touch: true });
      if (who === 'guest') await enterGuest(page); else await register(page);
      await checkTouch(page, who, how, `${who} ${w}x${h}`);
      await context.close();
    }
  });
  test(`${who} dialog, tablet 768x1024 touch: Schliessen is 44 x 44 and a real tap closes`, { skip }, async () => {
    const { page, context } = await device(768, 1024, { touch: true });
    if (who === 'guest') await enterGuest(page); else await register(page);
    await checkTouch(page, who, 'keyboard', `${who} 768x1024`);
    await context.close();
  });
  test(`${who} dialog, desktop 1280x800 with a mouse (light and dark): Schliessen stays 32 x 32 at the same place, a click and Escape close it, the focus returns`, { skip }, async () => {
    for (const scheme of ['light', 'dark'] as const) {
      const { page, context } = await device(1280, 800, { touch: false, scheme });
      if (who === 'guest') await enterGuest(page); else await register(page);
      const triggerLabel = await page.locator(TRIGGER[who]).first().evaluate((b) => (b.getAttribute('aria-label') || b.textContent || '').trim());
      await openDialog(page, who, 'mouse');
      const p = await probe(page);
      assert.ok(Math.abs(p.w - 32) < 0.5 && Math.abs(p.h - 32) < 0.5, `desktop ${who} ${scheme}: still 32 x 32 (${p.w} x ${p.h})`);
      assert.ok(Math.abs(p.fromDialogTop - 10) < 0.5 && Math.abs(p.fromDialogRight - 12) < 0.5, `desktop ${who} ${scheme}: same place, 10 px from the top and 12 px from the right (${p.fromDialogTop}, ${p.fromDialogRight})`);
      assert.match(p.bg + p.bgColor, /./);
      assert.notEqual(p.bgColor, 'rgba(0, 0, 0, 0)', `desktop ${who} ${scheme}: the round fill is still the background colour`);
      await page.locator('.account-dialog-close').click();
      assert.equal(await closed(page), true, `desktop ${who} ${scheme}: a click closes the dialog`);
      assert.equal((await where(page)).name, triggerLabel, `desktop ${who} ${scheme}: the focus is back`);
      await openDialog(page, who, 'mouse');
      await page.keyboard.press('Escape');
      assert.equal(await closed(page), true, `desktop ${who} ${scheme}: Escape closes the dialog`);
      await context.close();
    }
  });
}

test('the dialog keeps its size and the icon its round 32 px look on touch: same width as before and a 32 px fill around the centre', { skip }, async () => {
  const { page, context } = await device(320, 568, { touch: true });
  await enterGuest(page);
  await openDialog(page, 'guest', 'touch');
  const p = await probe(page);
  // The guest dialog is 288 wide (320 minus the two 16 px overlay margins) and 503 high at this size on main b9382da, the account dialog is limited by the viewport.
  assert.equal(Math.round(p.dialogW), 288, `the dialog width is unchanged (${p.dialogW})`);
  assert.ok(p.fontSize === '20px', `the icon keeps its 20 px size (${p.fontSize})`);
  // The visible round fill: a 32 px circle in the surface colour, drawn by the background, not by the 44 px box.
  assert.match(p.bg, /radial-gradient/, `the 32 px fill is drawn as a gradient circle inside the larger box (${p.bg})`);
  await context.close();
});
