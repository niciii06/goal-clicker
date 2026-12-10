// Containment of the account and guest sign in dialogs when text is enlarged (iOS Textgrösse, Android Schriftgrösse, 150 % and 200 %).
// Found by the read only audit of the scrolling Schliessen button: at 320 px the segmented theme picker was wider than the dialog and "Dunkel" was cut off.
// The text only enlargement is simulated in Chromium (all font sizes and the --text tokens grow, boxes in px stay), it is not an iOS Safari measurement.
// The pointer is a mouse so the layout viewport is not widened by overflow elsewhere on the page behind the dialog; only the dialog itself is judged.
//   TEST_DATABASE_URL=postgres://... node --import tsx --test --test-concurrency=1 tests/browser/account-dialog-enlarged-text.test.ts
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
const AUTH_PORT = 54390, PORT = Number(process.env.ENLARGED_TEXT_PORT ?? 8790), BASE = `http://127.0.0.1:${PORT}`;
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

async function device(width: number, height: number): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'de-CH', deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  page.on('pageerror', (error) => problems.push(error.message));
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
  const username = `Enlarged${++counter}`;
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

// Everything the dialog shows has to lie inside the dialog box: no horizontal scroll in the dialog and no control left or right of its inner edge.
async function assertContained(page: Page, label: string) {
  const info = await page.evaluate(() => {
    const dialog = document.querySelector('.account-dialog') as HTMLElement;
    const box = dialog.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const outside: string[] = [];
    for (const element of Array.from(dialog.querySelectorAll<HTMLElement>('button, input, select, a[href], summary, h4, p, label'))) {
      const rect = element.getBoundingClientRect();
      if (!rect.width) continue;
      if (rect.left < box.left - 0.5 || rect.right > box.right + 0.5) outside.push(`${(element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 20)} ${Math.round(rect.left)}..${Math.round(rect.right)} in ${Math.round(box.left)}..${Math.round(box.right)}`);
    }
    const close = dialog.querySelector('.account-dialog-close')!.getBoundingClientRect();
    return { scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth, outside, dialogInViewport: box.left >= -0.5 && box.right <= vw + 0.5, closeInViewport: close.left >= -0.5 && close.right <= vw + 0.5 };
  });
  assert.equal(info.scrollWidth, info.clientWidth, `${label}: the dialog scrolls sideways (${info.scrollWidth} > ${info.clientWidth})`);
  assert.deepEqual(info.outside, [], `${label}: controls leave the dialog box`);
  assert.ok(info.dialogInViewport && info.closeInViewport, `${label}: dialog and Schliessen lie inside the viewport`);
}

const SIZES = [[320, 568], [568, 320]] as const;
for (const [width, height] of SIZES) {
  for (const factor of [1, 1.5, 2]) {
    for (const flow of ['guest', 'account'] as const) {
      test(`${flow} dialog stays inside its box at ${width}x${height} with ${Math.round(factor * 100)} % text`, { skip, timeout: 120000 }, async () => {
        const { page, context } = await device(width, height);
        try {
          if (flow === 'guest') await enterGuest(page); else await register(page);
          if (factor !== 1) await enlargeText(page, factor);
          const opener = flow === 'guest' ? '.account-signin-button' : '.account-button';
          await page.focus(opener); await page.keyboard.press('Enter');
          await page.locator('.account-dialog').waitFor();
          await assertContained(page, `${flow} ${width}x${height} ${factor}`);
          // Every theme button can be reached and activated at this size (Dunkel was the one that was cut off).
          const dark = page.locator('.account-dialog #theme-picker-label + [role="radiogroup"]').getByRole('radio', { name: 'Dunkel' });
          await dark.scrollIntoViewIfNeeded();
          const rect = await dark.boundingBox();
          const dialogBox = await page.locator('.account-dialog').boundingBox();
          assert.ok(rect && dialogBox && rect.x >= dialogBox.x - 0.5 && rect.x + rect.width <= dialogBox.x + dialogBox.width + 0.5, 'Dunkel lies inside the dialog');
          await dark.click();
          assert.equal(await dark.getAttribute('aria-checked'), 'true', 'Dunkel is selected after the click');
          await page.locator('.account-dialog #theme-picker-label + [role="radiogroup"]').getByRole('radio', { name: 'Automatisch' }).click();
          await page.keyboard.press('Escape');
          assert.equal(await page.locator('.account-dialog').count(), 0, 'Escape closes the dialog');
        } finally { await context.close(); }
      });
    }
  }
}

// Default size: the theme picker is still one row and its segments keep their size (the wrap only applies where the row would overflow).
test('at default text size the theme picker stays a single row', { skip, timeout: 120000 }, async () => {
  const { page, context } = await device(390, 844);
  try {
    await enterGuest(page);
    await page.focus('.account-signin-button'); await page.keyboard.press('Enter');
    await page.locator('.account-dialog').waitFor();
    const rows = await page.evaluate(() => [...document.querySelectorAll('.account-dialog .theme-picker')].map((picker) => { const tops = [...picker.querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().top)); return { n: tops.length, distinctTops: new Set(tops).size }; }));
    assert.ok(rows.length >= 1);
    for (const row of rows) assert.equal(row.distinctTops, 1, 'all segments sit on one line');
  } finally { await context.close(); }
});

// ---- Keyboard use of the two radio groups (Appearance, Language): conventional radio behaviour, one roving tab stop. ----
const THEME_GROUP = '.account-dialog #theme-picker-label + [role="radiogroup"]', LANGUAGE_GROUP = '.account-dialog #language-picker-label + [role="radiogroup"]';
const state = (page: Page, group: string) => page.evaluate((selector) => {
  const radios = [...document.querySelectorAll<HTMLElement>(`${selector} [role="radio"]`)];
  return { names: radios.map((r) => (r.textContent ?? '').trim()), checked: radios.findIndex((r) => r.getAttribute('aria-checked') === 'true'), focused: radios.findIndex((r) => r === document.activeElement), tabStops: radios.map((r) => r.tabIndex), theme: document.documentElement.dataset.theme ?? 'system', lang: document.documentElement.lang };
}, group);

for (const [width, height] of SIZES) {
  for (const factor of [1, 2]) {
    for (const flow of ['guest', 'account'] as const) {
      test(`${flow} dialog: arrow keys, Home, End and Space choose Appearance and Language, Escape returns focus (${width}x${height}, ${Math.round(factor * 100)} % text)`, { skip, timeout: 150000 }, async () => {
        const { page, context } = await device(width, height);
        try {
          if (flow === 'guest') await enterGuest(page); else await register(page);
          if (factor !== 1) await enlargeText(page, factor);
          const opener = flow === 'guest' ? '.account-signin-button' : '.account-button';
          await page.focus(opener); await page.keyboard.press('Enter');
          await page.locator('.account-dialog').waitFor();
          // Appearance
          let s = await state(page, THEME_GROUP);
          const n = s.names.length; assert.ok(n >= 3, `three appearance options (${s.names})`);
          assert.deepEqual(s.tabStops.map((t) => t === 0), s.tabStops.map((_, i) => i === s.checked), 'only the chosen option is a tab stop');
          await page.locator(`${THEME_GROUP} [role="radio"]`).nth(s.checked).focus();
          const start = s.checked;
          await page.keyboard.press('ArrowRight'); s = await state(page, THEME_GROUP);
          assert.equal(s.checked, (start + 1) % n, 'ArrowRight chooses the next option'); assert.equal(s.focused, s.checked, 'focus follows the choice');
          assert.equal(s.tabStops[s.checked], 0, 'the tab stop moved with the choice');
          if (s.names[s.checked] !== 'Automatisch') assert.equal(s.theme, ({ Hell: 'light', Dunkel: 'dark' } as Record<string, string>)[s.names[s.checked]], 'the choice is applied');
          await page.keyboard.press('ArrowLeft'); s = await state(page, THEME_GROUP); assert.equal(s.checked, start, 'ArrowLeft goes back');
          await page.keyboard.press('ArrowUp'); s = await state(page, THEME_GROUP); assert.equal(s.checked, (start - 1 + n) % n, 'ArrowUp chooses the previous option (wraps at the start)');
          await page.keyboard.press('End'); s = await state(page, THEME_GROUP); assert.equal(s.checked, n - 1, 'End chooses the last option');
          await page.keyboard.press('ArrowDown'); s = await state(page, THEME_GROUP); assert.equal(s.checked, 0, 'ArrowDown wraps to the first option');
          await page.keyboard.press('Home'); s = await state(page, THEME_GROUP); assert.equal(s.checked, 0, 'Home chooses the first option');
          await page.keyboard.press('ArrowRight'); const second = (await state(page, THEME_GROUP)).checked;
          await page.keyboard.press('Space'); s = await state(page, THEME_GROUP); assert.equal(s.checked, second, 'Space keeps the focused choice');
          await page.keyboard.press('Home'); // leave the preference as found enough for the next steps (first option)
          await page.keyboard.press('Tab'); assert.equal(await page.evaluate((g) => Boolean(document.activeElement?.closest(g)), THEME_GROUP), false, 'one Tab leaves the group');
          // Language
          await page.locator(`${LANGUAGE_GROUP} [role="radio"]`).nth((await state(page, LANGUAGE_GROUP)).checked).focus();
          s = await state(page, LANGUAGE_GROUP);
          assert.deepEqual(s.tabStops.map((t) => t === 0), s.tabStops.map((_, i) => i === s.checked), 'language: only the chosen option is a tab stop');
          assert.equal(s.names[s.checked], 'Deutsch'); const de = s.checked, count = s.names.length;
          await page.keyboard.press('ArrowRight'); s = await state(page, LANGUAGE_GROUP);
          assert.equal(s.checked, (de + 1) % count, 'ArrowRight chooses the next language'); assert.equal(s.focused, s.checked, 'focus stays on the chosen language');
          assert.equal(s.lang, ({ Deutsch: 'de', English: 'en', Français: 'fr', Español: 'es' } as Record<string, string>)[s.names[s.checked]], 'the page language follows the choice');
          if (s.names[s.checked] === 'English') {
            assert.ok(await page.locator('.account-dialog').getByText('Appearance').count() >= 1, 'the dialog is translated');
            await assertContained(page, `${flow} ${width}x${height} ${factor} English`);
            for (const radio of await page.locator('.account-dialog [role="radio"]').all()) { await radio.scrollIntoViewIfNeeded(); assert.ok(await radio.isVisible(), 'every option is visible'); }
          }
          await page.keyboard.press('Home'); s = await state(page, LANGUAGE_GROUP); assert.equal(s.names[s.checked], 'Deutsch', 'Home returns to German'); assert.equal(s.lang, 'de');
          await page.keyboard.press('Escape');
          assert.equal(await page.locator('.account-dialog').count(), 0, 'Escape closes the dialog');
          assert.equal(await page.evaluate((o) => document.activeElement?.matches(o) ?? false, opener), true, 'focus returns to the opener');
        } finally { await context.close(); }
      });
    }
  }
}

test('touch: a tap chooses Appearance and Language as before (guest, 320x568, 200 % text)', { skip, timeout: 120000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, locale: 'de-CH', hasTouch: true });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  try {
    await enterGuest(page); await enlargeText(page, 2);
    await page.focus('.account-signin-button'); await page.keyboard.press('Enter'); await page.locator('.account-dialog').waitFor();
    const dark = page.locator(THEME_GROUP).getByRole('radio', { name: 'Dunkel' }); await dark.scrollIntoViewIfNeeded(); await dark.tap();
    assert.equal(await dark.getAttribute('aria-checked'), 'true'); assert.equal((await state(page, THEME_GROUP)).theme, 'dark');
    const en = page.locator(LANGUAGE_GROUP).getByRole('radio', { name: 'English' }); await en.scrollIntoViewIfNeeded(); await en.tap();
    assert.equal(await en.getAttribute('aria-checked'), 'true'); assert.equal((await state(page, LANGUAGE_GROUP)).lang, 'en');
    await page.locator(LANGUAGE_GROUP).getByRole('radio', { name: 'Deutsch' }).tap();
  } finally { await context.close(); }
});
