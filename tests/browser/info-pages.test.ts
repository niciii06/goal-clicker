// Browser proof of the public information pages (Notion AdSense ticket), run after npm run build:
//   node --import tsx --test --test-concurrency=1 tests/browser/info-pages.test.ts
// A visitor without a session reads the game introduction, the guide, the FAQ and the about page in German and English on a
// 390 px touch phone and a 1280 px desktop, in both colour schemes: readable text (contrast), no sideways scroll, touch targets
// of 44 px, a visible keyboard focus, working navigation and language links, and a clear way into the game.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';
import { INFO_PAGE_KEYS, INFO_PATHS } from '../../app/info/info-content.ts';
import { TUTORIAL_STORAGE_KEY } from '../../app/game/constants.ts';
import { measure } from './theme-measure.ts';

const PORT = Number(process.env.INFO_PORT ?? 8841), BASE = `http://127.0.0.1:${PORT}`;
let server: ChildProcess | undefined, browser: Browser;
before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ } } });

const PHONE = { name: 'phone 390', width: 390, height: 844, touch: true }, DESKTOP = { name: 'desktop 1280', width: 1280, height: 900, touch: false };
const PAGES = (['de', 'en'] as const).flatMap((lang) => INFO_PAGE_KEYS.map((key) => ({ lang, key, path: INFO_PATHS[lang][key] })));

for (const [viewport, scheme] of [[PHONE, 'light'], [DESKTOP, 'dark'], [PHONE, 'dark'], [DESKTOP, 'light']] as const) {
  test(`all information pages: readable, no sideways scroll, 44 px targets, visible focus (${viewport.name}, ${scheme})`, async () => {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, locale: 'de-CH', colorScheme: scheme, ...(viewport.touch ? { hasTouch: true, isMobile: true } : {}) });
    await context.addInitScript('globalThis.__name = (fn) => fn;');
    const errors: string[] = [];
    for (const { lang, key, path } of PAGES) {
      const page = await context.newPage(); page.on('pageerror', (e) => errors.push(`${path}: ${e.message}`));
      const response = await page.goto(BASE + path, { waitUntil: 'networkidle' });
      assert.equal(response?.status(), 200, path);
      assert.equal(await page.locator('html').getAttribute('lang'), lang, `${path}: page language`);
      assert.equal(await page.locator('h1').count(), 1, `${path}: exactly one main heading`);
      assert.ok((await page.locator('h1').innerText()).length > 10);
      assert.ok((await page.locator('main').innerText()).length > 600, `${path}: real text`);
      // The page reads without a session or any game state.
      assert.equal(await page.locator('.clicker-layout, .account-card').count(), 0, `${path}: no game or login on an information page`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 1, `${path}: sideways scroll ${overflow}px`);
      const small = await page.evaluate(() => [...document.querySelectorAll('a')].filter((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && (r.height < 43.5 || r.width < 43.5) && !a.closest('main p, main li'); }).map((a) => `${a.textContent?.trim()} ${Math.round(a.getBoundingClientRect().width)}x${Math.round(a.getBoundingClientRect().height)}`));
      assert.deepEqual(small, [], `${path}: touch targets under 44 px`);
      // Keyboard: the first Tab stop is the skip link and it shows; the next ones are navigation links with a visible outline.
      await page.keyboard.press('Tab');
      const skip = await page.evaluate(() => { const el = document.activeElement as HTMLElement; const r = el.getBoundingClientRect(); return { text: el.textContent, top: r.top, visible: r.top >= 0 && r.height > 0 }; });
      assert.ok(skip.visible, `${path}: the skip link shows on focus (${JSON.stringify(skip)})`);
      await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
      const outline = await page.evaluate(() => { const style = getComputedStyle(document.activeElement as HTMLElement); return { width: parseFloat(style.outlineWidth), style: style.outlineStyle }; });
      assert.ok(outline.style !== 'none' && outline.width >= 2, `${path}: visible keyboard focus (${JSON.stringify(outline)})`);
      const { findings } = await measure(page, scheme);
      assert.deepEqual(findings, [], `${path} ${viewport.name} ${scheme}`);
      if (key === 'faq') assert.ok(await page.locator('main h2').count() >= 12, `${path}: the questions are headings`);
      await page.close();
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('navigation: start page footer to the guide, language link, header link and the way into the game', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-CH', hasTouch: true, isMobile: true });
  await context.addInitScript('globalThis.__name = (fn) => fn;');
  await context.addInitScript(`localStorage.setItem(${JSON.stringify(TUTORIAL_STORAGE_KEY)}, JSON.stringify({ status: 'done' }));`);
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ timeout: 20000 });
  // A brand new club would see the welcome dialog first; the links sit below the game.
  await page.keyboard.press('Escape');
  await page.getByRole('navigation', { name: 'Mehr über Goal Clicker' }).getByRole('link', { name: 'Anleitung' }).first().click();
  await page.waitForURL('**/anleitung');
  assert.equal(await page.locator('h1').innerText(), 'Anleitung: so spielst du Goal Clicker');
  assert.equal(await page.getByRole('navigation', { name: 'Informationen zu Goal Clicker' }).first().getByRole('link', { name: 'Anleitung' }).getAttribute('aria-current'), 'page');
  await page.getByRole('link', { name: 'Diese Seite auf Englisch lesen' }).click();
  await page.waitForURL('**/en/guide');
  // After a move without reload the attribute follows once the page has rendered (LangSync), not at the very moment the address changes.
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.match(await page.locator('h1').innerText(), /How to play/);
  await page.getByRole('navigation', { name: 'Information about Goal Clicker' }).first().getByRole('link', { name: 'FAQ' }).click();
  await page.waitForURL('**/en/faq');
  await page.getByRole('link', { name: 'Play now' }).first().click();
  await page.waitForURL(BASE + '/');
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ timeout: 20000 });
  await context.close();
});

test('an existing player still lands in the game: the information pages change nothing about the start', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Fussball anklicken' }).waitFor({ timeout: 20000 });
  assert.equal(await page.locator('html').getAttribute('lang'), 'de');
  await page.goto(BASE + '/kader', { waitUntil: 'networkidle' });
  assert.equal(new URL(page.url()).pathname, '/kader');
  assert.equal(await page.locator('h1').filter({ hasText: 'Goal Clicker:' }).count(), 0);
  await context.close();
});
