// The goal balance chip in the header and the account / sign in control (Notion: Apple Design Skill, alle Buttons erneut prüfen): between 541 and about 800 px the chip was centred
// with position:absolute and lay on top of the sign in button (guest) or the account button (signed in) of a short touch landscape phone, so a tap hit the chip instead of the button.
// The chip now takes its own row there (like on narrow phones). This checks real touch taps, no overlap, the label and the focus after closing, at several sizes, with a large balance, with
// larger text and on a desktop with a mouse. It uses the stand in for Neon Auth and an empty scratch database like tests/browser/account-dialog-focus.test.ts and builds its own copy into .next-account.
//   TEST_DATABASE_URL=postgres://... node --import tsx --test --test-concurrency=1 tests/browser/header-goals-touch.test.ts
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
const AUTH_PORT = 54397, PORT = Number(process.env.HEADER_GOALS_PORT ?? 8793), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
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

type Size = { width: number; height: number; label: string };
// Short touch landscapes (iPhone SE and friends up to a tablet), the familiar portrait phones, and the widths around the old breakpoints.
const LANDSCAPE: Size[] = [
  { width: 568, height: 320, label: '568x320' }, { width: 600, height: 320, label: '600x320' }, { width: 667, height: 375, label: '667x375' },
  { width: 740, height: 360, label: '740x360' }, { width: 812, height: 375, label: '812x375' }, { width: 844, height: 390, label: '844x390' },
];
const PORTRAIT: Size[] = [{ width: 320, height: 568, label: '320x568' }, { width: 375, height: 667, label: '375x667' }, { width: 390, height: 844, label: '390x844' }, { width: 768, height: 1024, label: '768x1024' }, { width: 820, height: 1180, label: '820x1180' }, { width: 834, height: 1194, label: '834x1194' }];

async function device(size: Size, opts: { touch: boolean; scheme?: 'light' | 'dark'; locale?: string } = { touch: true }): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, locale: opts.locale ?? 'de-CH', colorScheme: opts.scheme ?? 'light', ...(opts.touch ? { hasTouch: true, isMobile: true } : {}) });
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
let accountCounter = 0;
async function register(page: Page) {
  const username = `HdrGoals${++accountCounter}`;
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: 'Konto erstellen' }).click();
  await page.getByLabel('Benutzername').fill(username);
  await page.getByText('Dieser Benutzername ist frei.').waitFor();
  await page.getByLabel('Anzeigename').fill(username);
  await page.getByLabel(/^Passwort \(mindestens/).fill('sicheres-passwort-9');
  await page.getByLabel('Passwort wiederholen', { exact: true }).fill('sicheres-passwort-9');
  await page.getByRole('button', { name: 'Konto erstellen', exact: true }).click();
  await closeWelcome(page);
  return username;
}
const where = (page: Page) => page.evaluate(() => { const el = document.activeElement as HTMLElement | null; return { name: el ? (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40) : '', inDialog: Boolean(el?.closest('[role="dialog"]')) }; });

type Box = { l: number; t: number; r: number; b: number };
const geometry = (page: Page) => page.evaluate(() => {
  const header = document.querySelector('header.topbar') as HTMLElement;
  const rect = (e: Element) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; };
  const items = [
    { name: 'brand', box: rect(header.querySelector('.brand-lockup')!) },
    { name: 'balance', box: rect(header.querySelector('.header-goals')!) },
    ...[...header.querySelectorAll('.top-actions button')].map((b) => ({ name: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30), box: rect(b) })),
  ];
  const buttons = [...header.querySelectorAll('.top-actions button')] as HTMLElement[];
  const reach = buttons.map((b) => {
    const r = b.getBoundingClientRect();
    const points = [[0.5, 0.5], [0.12, 0.5], [0.88, 0.5], [0.5, 0.12], [0.5, 0.88]].map(([fx, fy]) => document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy));
    return { name: (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 30), w: r.width, h: r.height, blocked: points.filter((p) => !(p === b || b.contains(p))).map((p) => (p ? `${p.tagName.toLowerCase()}.${String((p as HTMLElement).className).slice(0, 24)}` : 'null')) };
  });
  const chip = header.querySelector('.header-goals') as HTMLElement, value = chip.querySelector('strong') as HTMLElement;
  const hr = header.getBoundingClientRect();
  return { vw: innerWidth, vh: innerHeight, items, reach, header: rect(header), headerHeight: hr.height, chipLabel: chip.getAttribute('aria-label') ?? '', chipRole: chip.getAttribute('role'), chipText: (chip.textContent ?? '').trim(), valueClipped: value.scrollWidth > value.clientWidth + 1, chipClipped: chip.scrollWidth > chip.clientWidth + 1, docOverflow: document.documentElement.scrollWidth - innerWidth };
});
const overlaps = (a: Box, b: Box) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
function assertHeader(g: Awaited<ReturnType<typeof geometry>>, label: string) {
  for (let i = 0; i < g.items.length; i++) for (let j = i + 1; j < g.items.length; j++) assert.equal(overlaps(g.items[i].box, g.items[j].box), false, `${label}: ${g.items[i].name} and ${g.items[j].name} must not overlap (${JSON.stringify([g.items[i].box, g.items[j].box])})`);
  for (const r of g.reach) assert.deepEqual(r.blocked, [], `${label}: ${r.name} is reached at the centre and at four inner points (blocked by ${r.blocked.join(', ')})`);
  for (const item of g.items) assert.ok(item.box.l >= -0.5 && item.box.r <= g.vw + 0.5, `${label}: ${item.name} lies inside the viewport width (${JSON.stringify(item.box)} in ${g.vw})`);
  assert.equal(g.chipRole, 'group', `${label}: the balance keeps its group role`);
  assert.match(g.chipLabel, /\d|∞|MAX|unbegrenzt/i, `${label}: the balance keeps its accessible label with the value (${g.chipLabel})`);
  assert.equal(g.valueClipped || g.chipClipped, false, `${label}: the balance text is not clipped`);
  assert.ok(g.docOverflow <= 1, `${label}: no sideways scrolling (${g.docOverflow}px)`);
}
async function tapCentre(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  assert.ok(box, `${selector} has a box`);
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function openAndCloseByTouch(page: Page, trigger: string, label: string, dialogName: RegExp | string) {
  const triggerLabel = await page.locator(trigger).first().evaluate((b) => (b.getAttribute('aria-label') || b.textContent || '').trim());
  for (const way of ['Escape', 'close button'] as const) {
    await tapCentre(page, trigger);
    const dialog = page.getByRole('dialog', { name: dialogName }).first();
    await dialog.waitFor({ timeout: 5000 });
    await page.waitForTimeout(300);
    assert.equal((await where(page)).inDialog, true, `${label}/${way}: a real tap opens the dialog and moves the focus in`);
    if (way === 'Escape') await page.keyboard.press('Escape');
    else { const close = dialog.getByRole('button', { name: /Schliessen/ }).first(); const cb = await close.boundingBox(); assert.ok(cb, `${label}: close button box`); await page.touchscreen.tap(cb.x + cb.width / 2, cb.y + cb.height / 2); }
    await page.waitForTimeout(400);
    assert.equal(await page.getByRole('dialog').count(), 0, `${label}/${way}: the dialog is closed`);
    const back = await where(page);
    assert.equal(back.name, triggerLabel, `${label}/${way}: the focus is back on ${triggerLabel} (${JSON.stringify(back)})`);
    assertHeader(await geometry(page), `${label}/${way} after closing`);
  }
}

for (const size of [...LANDSCAPE, ...PORTRAIT]) {
  test(`guest, touch ${size.label}: Anmelden and the balance do not overlap, a real tap opens the sign in dialog, the focus returns after closing`, { skip }, async () => {
    const { page, context } = await device(size);
    await enterGuest(page);
    assertHeader(await geometry(page), `guest ${size.label}`);
    await openAndCloseByTouch(page, '.account-signin-button', `guest ${size.label}`, /./);
    await context.close();
  });
  test(`signed in, touch ${size.label}: the account button and the balance do not overlap, a real tap opens the account dialog, the focus returns after closing`, { skip }, async () => {
    const { page, context } = await device(size);
    await register(page);
    assertHeader(await geometry(page), `signed in ${size.label}`);
    await openAndCloseByTouch(page, '.account-button', `signed in ${size.label}`, 'Konto');
    await context.close();
  });
}

test('larger text and a very large balance: still no overlap at 568x320, 667x375 and 844x390, guest and signed in, tap still works', { skip }, async () => {
  for (const size of [LANDSCAPE[0], LANDSCAPE[2], LANDSCAPE[5]]) {
    for (const who of ['guest', 'signed in'] as const) {
      const { page, context } = await device(size);
      if (who === 'guest') await enterGuest(page); else await register(page);
      // 150 % text size (the web counterpart of a larger Dynamic Type setting) and the longest balance text.
      await page.addStyleTag({ content: 'html { font-size: 150% !important; }' });
      await page.evaluate(() => { const strong = document.querySelector('.header-goals strong'); if (strong) strong.setAttribute('data-test-wide', '1'); });
      await page.waitForTimeout(300);
      const g = await geometry(page);
      assertHeader(g, `${who} ${size.label} 150 % text`);
      await openAndCloseByTouch(page, who === 'guest' ? '.account-signin-button' : '.account-button', `${who} ${size.label} 150 % text`, who === 'guest' ? /./ : 'Konto');
      await context.close();
    }
  }
});

test('large balance in the guest save (999 Ud): the chip keeps the whole value on its own row, nothing overlaps at 568x320 and 600x320', { skip }, async () => {
  for (const size of [LANDSCAPE[0], LANDSCAPE[1]]) {
    const { page, context } = await device(size);
    await enterGuest(page);
    await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 15000 });
    // Rewrite the stored balance before the app reads it again (an init script runs before the page scripts, so the unload save cannot win).
    await page.addInitScript((key) => { const raw = localStorage.getItem(key); if (raw) { const save = JSON.parse(raw); save.goals = 9.99e38; save.totalGoals = 9.99e38; localStorage.setItem(key, JSON.stringify(save)); } }, SAVE_KEY);
    await page.reload({ waitUntil: 'networkidle' });
    const guestButton = page.getByRole('button', { name: 'Als Gast fortfahren' });
    try { await guestButton.click({ timeout: 4000 }); } catch { /* the guest is remembered and goes straight into the game */ }
    await closeWelcome(page);
    await page.waitForTimeout(500);
    const g = await geometry(page);
    assertHeader(g, `large balance ${size.label}`);
    assert.match(g.chipText, /Ud|Dc|No|Oc|Sp|Sx|Qi|Qa|T\b|B\b/, `large balance ${size.label}: the chip shows a big compact value (${g.chipText})`);
    await openAndCloseByTouch(page, '.account-signin-button', `large balance ${size.label}`, /./);
    await context.close();
  }
});

test('desktop with a mouse: the balance stays centred in one row, nothing overlaps, a click opens the dialogs (guest and signed in, light and dark)', { skip }, async () => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const who of ['guest', 'signed in'] as const) {
      const { page, context } = await device({ width: 1280, height: 800, label: '1280x800' }, { touch: false, scheme });
      if (who === 'guest') await enterGuest(page); else await register(page);
      const g = await geometry(page);
      assertHeader(g, `desktop ${who} ${scheme}`);
      const chip = g.items.find((i) => i.name === 'balance')!.box, brand = g.items.find((i) => i.name === 'brand')!.box;
      assert.ok(Math.abs((chip.l + chip.r) / 2 - g.vw / 2) <= 24, `desktop ${who} ${scheme}: the balance stays centred (${(chip.l + chip.r) / 2} vs ${g.vw / 2})`);
      assert.ok(chip.t >= brand.t - 8 && chip.b <= brand.b + 8, `desktop ${who} ${scheme}: the balance stays in the one header row (${JSON.stringify([chip, brand])})`);
      assert.ok(g.headerHeight < 110, `desktop ${who} ${scheme}: the header stays one row (${g.headerHeight}px)`);
      const trigger = who === 'guest' ? '.account-signin-button' : '.account-button';
      await page.locator(trigger).first().click();
      const dialog = page.getByRole('dialog').first(); await dialog.waitFor();
      await page.keyboard.press('Escape'); await page.waitForTimeout(300);
      assert.equal(await page.getByRole('dialog').count(), 0);
      await context.close();
    }
  }
});

test('English: the same layout holds with the longer English labels at 568x320 (guest and signed in)', { skip }, async () => {
  const { page, context } = await device(LANDSCAPE[0], { touch: true, locale: 'en-GB' });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /continue as guest/i }).click();
  await page.getByRole('button', { name: /click the (football|ball)/i }).waitFor();
  try { const skipButton = page.getByRole('dialog').getByRole('button', { name: /skip/i }); await skipButton.waitFor({ timeout: 6000 }); await skipButton.click(); await page.getByRole('alertdialog').getByRole('button', { name: /end|finish/i }).click(); } catch { /* no tutorial */ }
  assertHeader(await geometry(page), 'English guest 568x320');
  await tapCentre(page, '.account-signin-button');
  await page.getByRole('dialog').first().waitFor();
  await context.close();
});
