// Home with enlarged text (iOS Textgroesse, Android Schriftgroesse): no horizontal page overflow at 320x568, 568x320 and 390x844 with 100, 150 and 200 % text.
// Found by the Notion ticket "Home mit grosser Schrift": the mode switch, the season chip, the shop balance, the season card and a few headings did not wrap and widened the page.
// The text only enlargement is simulated in Chromium (all font sizes and the --text tokens grow, boxes in px stay), it is not iOS Dynamic Type and not Safari.
// The page is a touch phone (isMobile), where an overflowing element would widen the layout viewport; the fixed tab bar and the dialogs would then shift out of view, so this is measured via visualViewport.
//   TEST_DATABASE_URL=postgres://... node --import tsx --test --test-concurrency=1 tests/browser/home-enlarged-text.test.ts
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
// This file migrates and truncates the account tables: it only runs against a local server and a database whose name says it is disposable. Checked before anything connects.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
export function unsafeDatabaseReason(url: string): string | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return 'TEST_DATABASE_URL is not a URL'; }
  if (!LOCAL_HOSTS.has(parsed.hostname)) return `refused: TEST_DATABASE_URL host "${parsed.hostname}" is not local`;
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!/(test|scratch|tmp|temp|rehearsal|disposable)/i.test(name)) return `refused: database "${name}" is not named like a disposable test database (test, scratch, tmp, rehearsal)`;
  return null;
}
const AUTH_PORT = 54393, PORT = Number(process.env.HOME_ENLARGED_PORT ?? 8795), BASE = `http://127.0.0.1:${PORT}`;
const env = {
  ...process.env, NEXT_DIST_DIR: '.next-account', NEON_AUTH_BASE_URL: `http://127.0.0.1:${AUTH_PORT}/neondb/auth`,
  NEON_AUTH_COOKIE_SECRET: 'browser-test-cookie-secret-0123456789abcdef', LEGACY_PASSWORD_DATABASE_URL: databaseUrl, AUTH_SESSION_CACHE_SECONDS: '0', DATABASE_URL: databaseUrl,
};
let admin: postgres.Sql, auth: ReturnType<typeof startMockNeonAuth>, server: ChildProcess | undefined, browser: Browser;
const problems: string[] = [];

before(async () => {
  if (!databaseUrl) return;
  const unsafe = unsafeDatabaseReason(databaseUrl);
  if (unsafe) throw new Error(unsafe);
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
const TOKENS: Record<string, number> = { caption2: 11, caption: 12, footnote: 13, subhead: 15, callout: 16, body: 17, title3: 20, title2: 22, title1: 28, large: 34 };
// Text only enlargement: the --text tokens and every px font size in the style sheets grow by the factor.
async function enlargeText(page: Page, factor: number) {
  await page.addStyleTag({ content: `html:root{${Object.entries(TOKENS).map(([name, size]) => `--text-${name}:${size * factor}px !important;`).join('')}}` });
  await page.evaluate((f) => {
    const walk = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        const styled = rule as CSSStyleRule & { cssRules?: CSSRuleList };
        if (styled.style && /^[\d.]+px$/.test(styled.style.fontSize)) styled.style.fontSize = `${parseFloat(styled.style.fontSize) * f}px`;
        if (styled.cssRules) walk(styled.cssRules);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) { try { walk(sheet.cssRules); } catch { /* cross origin */ } }
  }, factor);
}

type Lang = { locale: string; guest: string; skip: RegExp; end: RegExp; ball: string; tab: string; create: string };
const DE: Lang = { locale: 'de-CH', guest: 'Als Gast fortfahren', skip: /Überspringen/, end: /Beenden/, ball: 'Fussball anklicken', tab: 'Konto erstellen', create: 'Konto erstellen' };
const EN: Lang = { locale: 'en-US', guest: 'Continue as guest', skip: /Skip/, end: /End|Finish|Exit/, ball: 'Click the football', tab: 'Create account', create: 'Create account' };

async function device(width: number, height: number, lang: Lang): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width, height }, locale: lang.locale, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  page.on('pageerror', (error) => problems.push(error.message));
  return { page, context };
}
async function closeWelcome(page: Page, lang: Lang) {
  await page.locator('.hero-football, button[aria-label]').first().waitFor();
  const skipButton = page.getByRole('dialog').getByRole('button', { name: lang.skip });
  try { await skipButton.waitFor({ timeout: 6000 }); await skipButton.click(); await page.getByRole('alertdialog').getByRole('button', { name: lang.end }).click(); } catch { /* no tutorial */ }
}
async function enterGuest(page: Page, lang: Lang) {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: lang.guest }).click();
  await closeWelcome(page, lang);
}
let counter = 0;
async function register(page: Page, lang: Lang) {
  const username = `HomeText${++counter}`;
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: lang.tab }).click();
  await page.locator('input[autocomplete="username"]').first().fill(username);
  await page.locator('input[autocomplete="nickname"], input[name="displayName"]').first().fill(username).catch(() => undefined);
  for (const field of await page.locator('input[type="password"]').all()) await field.fill('sicheres-passwort-9');
  await page.getByRole('button', { name: lang.create, exact: true }).click();
  await closeWelcome(page, lang);
}

// The page must not be wider than the screen: nothing scrolls sideways and the layout viewport was not widened by an overflowing element (innerWidth, visualViewport and the fixed tab bar agree).
async function assertNoOverflow(page: Page, label: string) {
  const info = await page.evaluate(() => {
    const de = document.documentElement; const vv = window.visualViewport!;
    const nav = document.querySelector('nav.section-navigation')?.getBoundingClientRect();
    return { scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, innerWidth: window.innerWidth, vv: vv.width, navLeft: nav?.left ?? 0, navRight: nav?.right ?? 0 };
  });
  assert.equal(info.scrollWidth, info.clientWidth, `${label}: the page scrolls sideways (${info.scrollWidth} > ${info.clientWidth})`);
  assert.equal(info.innerWidth, Math.round(info.vv), `${label}: the layout viewport was widened (${info.innerWidth} vs ${info.vv})`);
  assert.ok(info.navLeft >= -0.5 && info.navRight <= info.vv + 0.5, `${label}: the tab bar leaves the screen (${info.navLeft}..${info.navRight})`);
}

// The controls named in the ticket are fully visible, keep 44 x 44 pt and still work with a real tap on a visible coordinate.
async function assertControls(page: Page, label: string) {
  const widthOfScreen = await page.evaluate(() => window.visualViewport!.width);
  for (const selector of ['.mode-switch button', '.shop-tabs .tab-button']) {
    const buttons = page.locator(selector);
    const count = await buttons.count();
    assert.ok(count >= 2, `${label}: ${selector} found`);
    for (let i = 0; i < count; i++) {
      const button = buttons.nth(i);
      await button.scrollIntoViewIfNeeded();
      const rect = (await button.boundingBox())!;
      const name = ((await button.textContent()) ?? '').trim();
      assert.ok(rect.x >= -0.5 && rect.x + rect.width <= widthOfScreen + 0.5, `${label}: "${name}" lies inside the screen (${Math.round(rect.x)}..${Math.round(rect.x + rect.width)})`);
      assert.ok(rect.width >= 44 && rect.height >= 44, `${label}: "${name}" keeps 44 x 44 (${Math.round(rect.width)} x ${Math.round(rect.height)})`);
      assert.ok(name.length > 0, `${label}: ${selector} keeps its name`);
    }
  }
  // A real tap on the second shop tab selects it: the tab is brought to a visible, uncovered spot first and the tap goes to exactly that coordinate.
  const tab = page.locator('.shop-tabs .tab-button').nth(1);
  const wasActive = /active/.test((await tab.getAttribute('class')) ?? '');
  assert.equal(wasActive, false, `${label}: the second shop tab starts unselected`);
  const point = await tab.evaluate((element) => {
    const vv = window.visualViewport!;
    for (const block of ['center', 'end', 'start'] as const) {
      element.scrollIntoView({ block, behavior: 'instant' });
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === element || element.contains(hit)) && rect.top >= 0 && rect.bottom <= vv.height && rect.left >= 0 && rect.right <= vv.width) return { x, y, width: rect.width, height: rect.height };
    }
    return null;
  });
  assert.ok(point, `${label}: the 44 px shop tab can be brought fully into view and uncovered (nothing sticky covers it)`);
  assert.ok(point!.width >= 44 && point!.height >= 44, `${label}: the visible shop tab is 44 x 44 (${Math.round(point!.width)} x ${Math.round(point!.height)})`);
  await page.touchscreen.tap(point!.x, point!.y);
  assert.match((await tab.getAttribute('class')) ?? '', /active/, `${label}: a tap selects the shop tab`);
  assert.equal(await page.locator('.shop-tabs .tab-button.active').count(), 1, `${label}: exactly one shop tab is selected`);
}

// The five tab navigation keeps all five tabs inside the screen at 44 pt or more.
async function assertFiveTabs(page: Page, label: string) {
  const tabs = await page.evaluate(() => [...document.querySelectorAll('nav.section-navigation button')].map((b) => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height, width: r.width, name: (b.getAttribute('aria-label') || b.textContent || '').trim() }; }).filter((t) => t.width > 0));
  assert.equal(tabs.length, 5, `${label}: five tabs`);
  const vw = await page.evaluate(() => window.visualViewport!.width);
  for (const t of tabs) { assert.ok(t.left >= -0.5 && t.right <= vw + 0.5, `${label}: tab "${t.name}" inside the screen`); assert.ok(t.height >= 44 && t.width >= 44, `${label}: tab "${t.name}" is at least 44 x 44`); assert.ok(t.name.length > 0, `${label}: tab keeps its name`); }
}

// The sign in or account dialog opens, lies inside the screen with its close button, closes on a real tap and hands the focus back.
async function assertDialog(page: Page, label: string, opener: string) {
  await page.locator(opener).scrollIntoViewIfNeeded();
  await page.focus(opener); await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog').filter({ has: page.locator('.account-dialog-close') }).first();
  await dialog.waitFor();
  assert.equal(await dialog.getAttribute('aria-modal'), 'true', `${label}: the dialog is modal`);
  const info = await page.evaluate(() => {
    const box = document.querySelector('.account-dialog')!.getBoundingClientRect(); const close = document.querySelector('.account-dialog-close')!.getBoundingClientRect(); const vv = window.visualViewport!;
    return { inside: box.left >= -0.5 && box.right <= vv.width + 0.5, closeInside: close.left >= -0.5 && close.right <= vv.width + 0.5 && close.top >= -0.5 && close.bottom <= vv.height + 0.5, closeW: close.width, closeH: close.height, cx: close.left + close.width / 2, cy: close.top + close.height / 2 };
  });
  assert.ok(info.inside, `${label}: the dialog lies inside the screen`);
  assert.ok(info.closeInside, `${label}: the close button lies fully inside the visual viewport`);
  assert.ok(info.closeW >= 44 && info.closeH >= 44, `${label}: the close button keeps 44 x 44`);
  await page.touchscreen.tap(info.cx, info.cy);
  assert.equal(await page.locator('.account-dialog').count(), 0, `${label}: a tap on the close button closes the dialog`);
  assert.equal(await page.evaluate((selector) => document.activeElement === document.querySelector(selector), opener), true, `${label}: the focus returns to the opener`);
}

const SIZES = [[320, 568], [568, 320], [390, 844]] as const;
for (const [width, height] of SIZES) {
  for (const factor of [1, 1.5, 2]) {
    test(`guest Home has no horizontal overflow at ${width}x${height} with ${Math.round(factor * 100)} % text`, { skip, timeout: 120000 }, async () => {
      const { page, context } = await device(width, height, DE);
      try {
        await enterGuest(page, DE);
        if (factor !== 1) await enlargeText(page, factor);
        const label = `guest ${width}x${height} ${factor}`;
        await assertNoOverflow(page, label);
        await assertControls(page, label);
        await assertFiveTabs(page, label);
        await assertNoOverflow(page, `${label} after tap`);
        await assertDialog(page, label, '.account-signin-button');
      } finally { await context.close(); }
    });
  }
}
// The account flow at the two tightest sizes at 150 and 200 %, the English strings once at the tightest portrait and landscape size.
for (const [width, height] of [[320, 568], [568, 320]] as const) {
  for (const factor of [1.5, 2]) test(`account Home has no horizontal overflow at ${width}x${height} with ${Math.round(factor * 100)} % text`, { skip, timeout: 120000 }, async () => {
    const { page, context } = await device(width, height, DE);
    try {
      await register(page, DE);
      await enlargeText(page, factor);
      const label = `account ${width}x${height} ${factor}`;
      await assertNoOverflow(page, label);
      await assertControls(page, label);
      await assertFiveTabs(page, label);
      await assertDialog(page, label, '.account-button');
    } finally { await context.close(); }
  });
  test(`English guest Home has no horizontal overflow at ${width}x${height} with 200 % text`, { skip, timeout: 120000 }, async () => {
    const { page, context } = await device(width, height, EN);
    try {
      await enterGuest(page, EN);
      await enlargeText(page, 2);
      const label = `en guest ${width}x${height} 2`;
      await assertNoOverflow(page, label);
      await assertControls(page, label);
      await assertFiveTabs(page, label);
    } finally { await context.close(); }
  });
}

// Default size: the rows stay single rows (the wrapping only applies where a row would overflow).
test('at default text size the mode switch, shop header and shop tabs stay single rows', { skip, timeout: 120000 }, async () => {
  const { page, context } = await device(390, 844, DE);
  try {
    await enterGuest(page, DE);
    const rows = await page.evaluate(() => ['.mode-switch button', '.shop-tabs .tab-button'].map((selector) => ({ selector, distinctTops: new Set([...document.querySelectorAll(selector)].map((e) => Math.round(e.getBoundingClientRect().top))).size })));
    for (const row of rows) assert.equal(row.distinctTops, 1, `${row.selector} sits on one line`);
    // The shop heading and the balance share a row (their boxes overlap vertically; the balance is bottom aligned).
    const header = await page.evaluate(() => { const [left, balance] = [...document.querySelectorAll('.shop-header > *')].map((e) => e.getBoundingClientRect()); return { overlap: balance.top < left.bottom && left.top < balance.bottom }; });
    assert.equal(header.overlap, true, 'the shop balance stays beside the heading');
  } finally { await context.close(); }
});

// The sticky header only gives way in a short touch landscape; portrait phones, tablets and desktop keep it sticky.
test('the top bar is sticky except in a short touch landscape', { skip, timeout: 120000 }, async () => {
  for (const [width, height, touch, expected] of [[568, 320, true, 'static'], [667, 375, true, 'static'], [390, 844, true, 'sticky'], [768, 1024, true, 'sticky'], [1280, 800, false, 'sticky']] as const) {
    const context = await browser.newContext({ viewport: { width, height }, locale: 'de-CH', ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const page = await context.newPage();
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    page.on('pageerror', (error) => problems.push(error.message));
    try {
      await enterGuest(page, DE);
      assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.topbar')!).position), expected, `${width}x${height} touch=${touch}`);
    } finally { await context.close(); }
  }
});

// The guard runs before any migration or truncate, without a database.
test('refuses database targets that are not local and disposable', () => {
  for (const url of ['postgres://u:p@db.example.com:5432/goalclicker_test', 'postgres://u:p@10.0.0.5/goalclicker_test', 'postgres://u:p@ep-cool-123.eu-central-1.aws.neon.tech/neondb', 'postgres://u:p@localhost:5432/goalclicker', 'postgres://u:p@127.0.0.1/postgres', 'not a url']) {
    assert.ok(unsafeDatabaseReason(url), `${url} is refused`);
  }
  for (const url of ['postgres://postgres:postgres@localhost:5432/goalclicker_test', 'postgres://u@127.0.0.1:55432/gc_scratch', 'postgres://u@[::1]:5432/tmp_account']) assert.equal(unsafeDatabaseReason(url), null, `${url} is accepted`);
});
