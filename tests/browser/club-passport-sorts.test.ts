// Club passport heading and leaderboard sort controls with enlarged text: both regions stay inside their own card, readable, apart and operable.
//   npm run build && node --import tsx --test --test-concurrency=1 tests/browser/club-passport-sorts.test.ts
// Text enlargement is simulated in Chromium (the --text tokens and every px font size in the style sheets grow by the factor); it is not iOS Dynamic
// Type and not Safari. Only these two regions are asserted. Page level overflow from other sources (mode switch, trophy heading, device settings) is
// logged as NOTE, never asserted and never hidden here.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Locator, Page } from 'playwright-core';
import { WHATS_NEW_STORAGE_KEY, TUTORIAL_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.PASSPORT_SORTS_PORT ?? 8816), BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3', MANY_TRIPS = 1234;
let server: ChildProcess | undefined, browser: Browser;
let baseSave: Record<string, unknown>;

before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true, env: { ...process.env, PORT: String(PORT) } });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage({ locale: 'de-CH' });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!);
  await page.close();
});
after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } }
});

const TOKENS: Record<string, number> = { caption2: 11, caption: 12, footnote: 13, subhead: 15, callout: 16, body: 17, title3: 20, title2: 22, title1: 28, large: 34 };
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

// Real touch through the DevTools protocol at the element's centre, mapped through the page scale. Playwright's own tap uses unscaled CSS pixels,
// which misses by the scale when other sources make the page wider than the screen (the emulated browser then shrinks the page to fit).
async function tapAtPageScale(page: Page, target: Locator) {
  const spot = await target.evaluate((el) => { const r = el.getBoundingClientRect(), vv = window.visualViewport!; return { x: (r.left + r.width / 2 - vv.offsetLeft) * vv.scale, y: (r.top + r.height / 2 - vv.offsetTop) * vv.scale }; });
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [spot] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
}

function saveWith(trips: number) {
  const features = structuredClone(baseSave.features) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  features.travel = { ...features.travel, stats: { ...(features.travel?.stats ?? {}), trips, km: 0, countries: [], furthest: null, opponents: {} } };
  return JSON.stringify({ ...baseSave, features, lastSaved: Date.now() });
}

type Passport = { baselineFits: boolean; fits: string[]; wrapped: boolean; badgeLines: number; badge: string; badgeFont: number; titleFont: number; pageOverflow: number };
function measurePassport(): Passport {
  const card = document.querySelector('.club-passport') as HTMLElement, heading = card.querySelector('.club-passport-heading') as HTMLElement;
  const [titleBlock, badge] = [heading.children[0] as HTMLElement, heading.children[1] as HTMLElement];
  const cs = getComputedStyle(card), cr = card.getBoundingClientRect();
  const inner = { left: cr.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), right: cr.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth) };
  const fits: string[] = [];
  const check = (name: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (r.left < inner.left - 0.5 || r.right > inner.right + 0.5) fits.push(`${name} outside its card: ${Math.round(r.left)}..${Math.round(r.right)} vs ${Math.round(inner.left)}..${Math.round(inner.right)}`);
    if (el.scrollWidth > el.clientWidth + 1) fits.push(`${name} clipped: scrollWidth ${el.scrollWidth} > ${el.clientWidth}`);
  };
  check('title block', titleBlock); check('badge', badge);
  for (const text of Array.from(titleBlock.children) as HTMLElement[]) check(`title block ${text.tagName.toLowerCase()}`, text);
  const a = titleBlock.getBoundingClientRect(), b = badge.getBoundingClientRect();
  if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) fits.push('title block and badge overlap');
  const range = document.createRange(); range.selectNodeContents(badge);
  const badgeLines = new Set(Array.from(range.getClientRects()).map((q) => Math.round(q.top))).size;
  // A/B oracle: temporarily restore the original rules (non wrapping row, nowrap badge, shrinking title block) and see whether that row fits the card.
  const saved = [heading, titleBlock, badge].map((el) => el.getAttribute('style'));
  heading.style.flexWrap = 'nowrap'; titleBlock.style.cssText += ';flex:0 1 auto;max-width:none;overflow-wrap:normal'; badge.style.cssText += ';flex-shrink:1;max-width:none;white-space:nowrap;overflow-wrap:normal';
  const t0 = titleBlock.getBoundingClientRect(), y0 = badge.getBoundingClientRect();
  const baselineFits = y0.right <= inner.right + 0.5 && t0.right <= inner.right + 0.5 && t0.right <= y0.left + 0.5 && titleBlock.scrollWidth <= titleBlock.clientWidth + 1;
  [heading, titleBlock, badge].forEach((el, i) => { if (saved[i] === null) el.removeAttribute('style'); else el.setAttribute('style', saved[i]!); });
  return { baselineFits, fits, wrapped: b.top >= a.bottom - 1, badgeLines, badge: (badge.textContent || '').trim(), badgeFont: parseFloat(getComputedStyle(badge).fontSize), titleFont: parseFloat(getComputedStyle(titleBlock.querySelector('h4')!).fontSize), pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
}

type Sorts = { baselineFits: boolean; fits: string[]; rows: number; buttons: { label: string; w: number; h: number; lines: number }[]; labels: string[]; fontSize: number; pageOverflow: number };
function measureSorts(): Sorts {
  const group = document.querySelector('.leaderboard-sorts') as HTMLElement, panel = group.parentElement as HTMLElement;
  const cs = getComputedStyle(panel), pr = panel.getBoundingClientRect();
  const inner = { left: pr.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), right: pr.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth) };
  const buttons = Array.from(group.querySelectorAll('button')) as HTMLElement[];
  const fits: string[] = [];
  const check = (name: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (r.left < inner.left - 0.5 || r.right > inner.right + 0.5) fits.push(`${name} outside its card: ${Math.round(r.left)}..${Math.round(r.right)} vs ${Math.round(inner.left)}..${Math.round(inner.right)}`);
    if (el.scrollWidth > el.clientWidth + 1) fits.push(`${name} clipped: scrollWidth ${el.scrollWidth} > ${el.clientWidth}`);
  };
  check('sort group', group); buttons.forEach((button, i) => check(`sort button ${i + 1}`, button));
  const gr = group.getBoundingClientRect();
  for (const button of buttons) { const r = button.getBoundingClientRect(); if (r.left < gr.left - 0.5 || r.right > gr.right + 0.5) fits.push(`${button.textContent} leaves the sort group`); }
  const rects = buttons.map((button) => button.getBoundingClientRect());
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    if (Math.min(rects[i].right, rects[j].right) - Math.max(rects[i].left, rects[j].left) > 1 && Math.min(rects[i].bottom, rects[j].bottom) - Math.max(rects[i].top, rects[j].top) > 1) fits.push(`sort buttons ${i + 1} and ${j + 1} overlap`);
  }
  const lines = (el: HTMLElement) => { const range = document.createRange(); range.selectNodeContents(el); return new Set(Array.from(range.getClientRects()).map((q) => Math.round(q.top))).size; };
  const measured = buttons.map((button) => { const r = button.getBoundingClientRect(); return { label: (button.textContent || '').trim(), w: Math.round(r.width), h: Math.round(r.height), lines: lines(button) }; });
  const rows = new Set(rects.map((r) => Math.round(r.top))).size;
  // A/B oracle with the original rules: one non wrapping pill with non wrapping labels.
  const saved = [group, ...buttons].map((el) => el.getAttribute('style'));
  group.style.cssText += ';flex-wrap:nowrap;max-width:none'; buttons.forEach((button) => { button.style.cssText += ';min-width:auto;white-space:nowrap;overflow-wrap:normal;flex-shrink:1'; });
  const o = group.getBoundingClientRect();
  const baselineFits = o.right <= inner.right + 0.5 && buttons.every((button) => button.scrollWidth <= button.clientWidth + 1);
  [group, ...buttons].forEach((el, i) => { if (saved[i] === null) el.removeAttribute('style'); else el.setAttribute('style', saved[i]!); });
  return { baselineFits, fits, rows, buttons: measured, labels: measured.map((m) => m.label), fontSize: parseFloat(getComputedStyle(buttons[0]).fontSize), pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
}

const VIEWPORTS = [{ name: 'phone 320', width: 320, height: 568, touch: true }, { name: 'phone 390', width: 390, height: 844, touch: true }, { name: 'desktop 1280', width: 1280, height: 800, touch: false }];
const SCALES = [1, 1.5, 2];
for (const viewport of VIEWPORTS) for (const scheme of ['light', 'dark'] as const) {
  test(`club passport heading and leaderboard sorts, ${viewport.name}, ${scheme}: fit their cards at 100, 150 and 200 % text`, async () => {
    for (const factor of SCALES) for (const trips of [0, MANY_TRIPS]) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, colorScheme: scheme, locale: 'de-CH', ...(viewport.touch ? { hasTouch: true, isMobile: true } : {}) });
      try {
        await page.addInitScript('globalThis.__name = (fn) => fn;');
        const problems: string[] = []; page.on('pageerror', (error) => problems.push(error.message));
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        await page.evaluate(([key, value, seenKey, tutorialKey, seenId]) => { localStorage.clear(); localStorage.setItem(key, value); localStorage.setItem(seenKey, seenId); localStorage.setItem(tutorialKey, JSON.stringify({ status: 'done' })); }, [SAVE_KEY, saveWith(trips), WHATS_NEW_STORAGE_KEY, TUTORIAL_STORAGE_KEY, WHATS_NEW[0].id]);
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForTimeout(800);
        const label = `${viewport.name} ${scheme} x${factor} ${trips ? `${trips} trips` : 'no trips'}`;
        const table = Boolean(process.env.PASSPORT_SORTS_TABLE);

        // Club profile: the passport heading.
        await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click();
        await page.locator('.club-passport-heading').waitFor();
        if (factor !== 1) await enlargeText(page, factor);
        await page.waitForTimeout(300);
        const passport = await page.evaluate(measurePassport);
        // Club leaderboard tab: the sort controls.
        await page.locator('.feature-tabs button').filter({ hasText: /Rangliste/ }).first().click();
        await page.locator('.leaderboard-sorts').waitFor();
        await page.waitForTimeout(300);
        const sorts = await page.evaluate(measureSorts);

        if (table) { console.log(`ROW ${label} | passport ${passport.fits.length ? passport.fits.join('; ') : 'fits'} (original row fits ${passport.baselineFits}, wrapped ${passport.wrapped}, badge lines ${passport.badgeLines}) | sorts ${sorts.fits.length ? sorts.fits.join('; ') : 'fit'} (original fits ${sorts.baselineFits}, rows ${sorts.rows}) | overflow ${passport.pageOverflow}/${sorts.pageOverflow}px`); continue; }

        assert.deepEqual(passport.fits, [], `${label}: passport heading must fit its card`);
        assert.ok(passport.badgeFont >= 13 * factor - 0.5 && passport.titleFont >= 16 * factor - 0.5, `${label}: passport text keeps its enlarged size`);
        assert.equal(passport.badge.replace(/\D/g, ''), String(trips), `${label}: badge count ${passport.badge}`);
        if (passport.baselineFits) { assert.equal(passport.wrapped, false, `${label}: the original passport row fits, so it must not wrap`); assert.equal(passport.badgeLines, 1, `${label}: badge keeps one line`); }
        assert.deepEqual(sorts.fits, [], `${label}: sort controls must fit their card`);
        assert.ok(sorts.fontSize >= 14 * factor - 0.5 || sorts.fontSize >= 13 * factor - 0.5, `${label}: sort labels keep their enlarged size (${sorts.fontSize}px)`);
        assert.deepEqual(sorts.labels, ['Tore', 'Liga', 'Trophäen'], `${label}: labels unchanged`);
        for (const button of sorts.buttons) assert.ok(button.h >= 44 && button.w >= 44, `${label}: ${button.label} is ${button.w}x${button.h}, needs 44x44`);
        if (sorts.baselineFits) { assert.equal(sorts.rows, 1, `${label}: the original sort row fits, so it must stay one row`); assert.ok(sorts.buttons.every((button) => button.lines === 1), `${label}: labels keep one line`); }
        if (factor === 1 && viewport.width >= 390) assert.ok(passport.baselineFits && !passport.wrapped && sorts.baselineFits && sorts.rows === 1, `${label}: normal text at 390 and above keeps both rows`);

        // Sort behaviour, ordinary operation: tap or click each option, then the keyboard.
        const radios = page.locator('.leaderboard-sorts [role=radio]');
        const checked = async () => radios.evaluateAll((els) => els.map((el) => el.getAttribute('aria-checked')));
        const before = await checked(); assert.equal(before.filter((v) => v === 'true').length, 1, `${label}: exactly one sort is selected`);
        for (const index of [1, 2, 0]) {
          // The fixed bottom navigation can cover content near the viewport edge; like a person, scroll the option to the middle first.
          await radios.nth(index).evaluate((el) => el.scrollIntoView({ block: 'center' }));
          if (!viewport.touch) await radios.nth(index).click();
          else if (sorts.pageOverflow === 0) await radios.nth(index).tap();
          else await tapAtPageScale(page, radios.nth(index)); // other sources overflow the page, so the emulated page scale is below 1
          assert.equal((await checked())[index], 'true', `${label}: option ${index + 1} selected by ordinary ${viewport.touch ? 'tap' : 'click'}`);
        }
        // Sequential focus starts after the note above the sorts, so the first Tab lands on the first option.
        await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); document.querySelector('.leaderboard-note')!.scrollIntoView({ block: 'center' }); });
        if (viewport.touch) await page.locator('.leaderboard-note').tap(); else await page.locator('.leaderboard-note').click();
        const focusSeen: string[] = [];
        for (let i = 0; i < 120 && focusSeen.length < 3; i++) {
          await page.keyboard.press('Tab');
          const info = await page.evaluate(() => { const e = document.activeElement as HTMLElement; if (!e || !e.closest('.leaderboard-sorts')) return null; const s = getComputedStyle(e), r = e.getBoundingClientRect(), vw = document.documentElement.clientWidth; const o = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth); return { label: (e.textContent || '').trim(), outline: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2, visible: r.left - o >= -0.5 && r.right + o <= vw + 0.5 }; });
          if (!info) continue;
          assert.ok(info.outline, `${label}: ${info.label} shows a visible keyboard focus ring`);
          assert.ok(info.visible, `${label}: ${info.label} focus ring lies inside the visible page`);
          focusSeen.push(info.label);
        }
        assert.deepEqual(focusSeen, ['Tore', 'Liga', 'Trophäen'], `${label}: keyboard reaches all three sorts in order`);
        await page.keyboard.press('Space');
        assert.equal((await checked())[2], 'true', `${label}: Space selects the focused sort`);
        assert.deepEqual(problems, []);
        // Not asserted, only reported: other sources (mode switch, trophy heading, device settings) can still overflow the page.
        if (passport.pageOverflow > 0 || sorts.pageOverflow > 0) console.log(`NOTE ${label}: page overflow ${passport.pageOverflow}px on the profile, ${sorts.pageOverflow}px on the leaderboard (own regions fit: ${passport.fits.length + sorts.fits.length === 0})`);
      } finally { await page.close(); }
    }
  });
}
