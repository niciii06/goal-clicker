// Club trophy room heading with enlarged text: the title block and the tally badge stay inside their own card, readable and apart.
//   npm run build && node --import tsx --test --test-concurrency=1 tests/browser/club-trophy-heading.test.ts
// The text enlargement is simulated in Chromium (the --text tokens and every px font size in the style sheets grow by the factor); it is not
// iOS Dynamic Type and not Safari. Only the heading and the tally are asserted. Overflow elsewhere on the page is logged, never hidden here.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { TOURNAMENTS } from '../../app/feature-data.ts';
import { WHATS_NEW_STORAGE_KEY, TUTORIAL_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.TROPHY_HEADING_PORT ?? 8815), BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3';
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

const TROPHIES_PER_CUP = 1234;
function saveWith(trophies: boolean) {
  const features = structuredClone(baseSave.features) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (trophies) features.cup = { ...features.cup, trophies: Object.fromEntries(TOURNAMENTS.map((t) => [t.id, TROPHIES_PER_CUP])) };
  return JSON.stringify({ ...baseSave, features, lastSaved: Date.now() });
}

type Result = { baselineFits: boolean; tallyLines: number; fits: string[]; tally: string; tallyFont: number; titleFont: number; tallyContrast: number; wrapped: boolean; pageOverflow: number; stripOverflowX: string; gridInside: boolean };
async function measureHeading(page: Page): Promise<Result> {
  return page.evaluate(() => {
    const card = document.querySelector('.trophy-room') as HTMLElement, heading = document.querySelector('.trophy-room-heading') as HTMLElement;
    const [titleBlock, tally] = [heading.children[0] as HTMLElement, heading.children[1] as HTMLElement];
    const cs = getComputedStyle(card), cr = card.getBoundingClientRect();
    const inner = { left: cr.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), right: cr.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth) };
    const fits: string[] = [];
    const check = (name: string, el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      if (r.left < inner.left - 0.5 || r.right > inner.right + 0.5) fits.push(`${name} outside its card: ${Math.round(r.left)}..${Math.round(r.right)} vs ${Math.round(inner.left)}..${Math.round(inner.right)}`);
      if (el.scrollWidth > el.clientWidth + 1) fits.push(`${name} clipped: scrollWidth ${el.scrollWidth} > ${el.clientWidth}`);
    };
    check('title block', titleBlock); check('tally', tally);
    for (const text of Array.from(titleBlock.children) as HTMLElement[]) check(`title block ${text.tagName.toLowerCase()}`, text);
    const a = titleBlock.getBoundingClientRect(), b = tally.getBoundingClientRect();
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) fits.push('title block and tally overlap');
    const grid = document.querySelector('.trophy-grid') as HTMLElement, gr = grid.getBoundingClientRect();
    const norm = (c: string) => { const x = document.createElement('canvas').getContext('2d')!; x.fillStyle = '#000'; x.fillStyle = c; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
    const lum = (c: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const fg = lum(norm(getComputedStyle(tally).color)), bg = lum(norm(getComputedStyle(tally).backgroundColor));
    const strip = document.querySelector('.feature-tabs > div') as HTMLElement;
    // A/B oracle: temporarily restore the original rules (one non wrapping row, nowrap tally, shrinking title block) and check whether that row fits the card.
    // When it does, the refined layout has to keep that very row (no early wrapping, the tally stays on one line).
    const saved = [heading.getAttribute('style'), titleBlock.getAttribute('style'), tally.getAttribute('style')];
    heading.style.flexWrap = 'nowrap'; titleBlock.style.cssText += ';flex:0 1 auto;max-width:none;overflow-wrap:normal'; tally.style.cssText += ';flex-shrink:1;max-width:none;white-space:nowrap;overflow-wrap:normal';
    const t0 = titleBlock.getBoundingClientRect(), y0 = tally.getBoundingClientRect();
    const baselineFits = y0.right <= inner.right + 0.5 && t0.right <= inner.right + 0.5 && t0.right <= y0.left + 0.5 && titleBlock.scrollWidth <= titleBlock.clientWidth + 1;
    [heading, titleBlock, tally].forEach((el, i) => { if (saved[i] === null) el.removeAttribute('style'); else el.setAttribute('style', saved[i]); });
    const range = document.createRange(); range.selectNodeContents(tally);
    const tallyLines = new Set(Array.from(range.getClientRects()).map((q) => Math.round(q.top))).size;
    return { baselineFits, tallyLines, fits, tally: (tally.textContent || '').trim(), tallyFont: parseFloat(getComputedStyle(tally).fontSize), titleFont: parseFloat(getComputedStyle(titleBlock.querySelector('h4')!).fontSize),
      tallyContrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05), wrapped: b.top >= a.bottom - 1, pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      stripOverflowX: getComputedStyle(strip).overflowX, gridInside: gr.left >= inner.left - 0.5 && gr.right <= inner.right + 0.5 };
  });
}

const VIEWPORTS = [{ name: 'phone 320', width: 320, height: 568, touch: true }, { name: 'phone 390', width: 390, height: 844, touch: true }, { name: 'desktop 1280', width: 1280, height: 800, touch: false }];
const SCALES = [1, 1.5, 2];
for (const viewport of VIEWPORTS) for (const scheme of ['light', 'dark'] as const) {
  test(`club trophy heading, ${viewport.name}, ${scheme}: fits its card at 100, 150 and 200 % text`, async () => {
    for (const manyTrophies of [false, true]) for (const factor of SCALES) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, colorScheme: scheme, locale: 'de-CH', ...(viewport.touch ? { hasTouch: true, isMobile: true } : {}) });
      try {
        await page.addInitScript('globalThis.__name = (fn) => fn;');
        const problems: string[] = []; page.on('pageerror', (error) => problems.push(error.message));
        await page.goto(BASE, { waitUntil: 'domcontentloaded' });
        await page.evaluate(([key, value, seenKey, tutorialKey, seenId]) => { localStorage.clear(); localStorage.setItem(key, value); localStorage.setItem(seenKey, seenId); localStorage.setItem(tutorialKey, JSON.stringify({ status: 'done' })); }, [SAVE_KEY, saveWith(manyTrophies), WHATS_NEW_STORAGE_KEY, TUTORIAL_STORAGE_KEY, WHATS_NEW[0].id]);
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForTimeout(800);
        // Normal navigation: the Club tab, the Club profile sub tab is the default panel.
        await page.getByRole('button', { name: 'Club & Mehr', exact: true }).first().click();
        await page.locator('.trophy-room-heading').waitFor();
        if (factor !== 1) await enlargeText(page, factor);
        await page.waitForTimeout(300);
        const label = `${viewport.name} ${scheme} x${factor}${manyTrophies ? ' many trophies' : ''}`;
        const r = await measureHeading(page);
        // TROPHY_HEADING_TABLE=1 prints one row per case and does not assert (used for the before and after comparison).
        if (process.env.TROPHY_HEADING_TABLE) { console.log(`ROW ${label} | ${r.fits.length ? r.fits.join('; ') : 'fits'} | original row fits ${r.baselineFits} | wrapped ${r.wrapped} | tally lines ${r.tallyLines} | page overflow ${r.pageOverflow}px | tally ${r.tallyContrast.toFixed(2)}:1`); continue; }
        assert.deepEqual(r.fits, [], `${label}: heading must fit its card`);
        assert.ok(r.tallyFont >= 13 * factor - 0.5 && r.titleFont >= 16 * factor - 0.5, `${label}: text keeps its enlarged size (${r.tallyFont}px, ${r.titleFont}px)`);
        assert.ok(r.tallyContrast >= 4.5, `${label}: tally contrast ${r.tallyContrast.toFixed(2)}`);
        assert.ok(r.gridInside, `${label}: trophy grid stays inside the card`);
        assert.equal(r.stripOverflowX, 'auto', `${label}: tab strip still scrolls internally`);
        const digits = r.tally.replace(/\D/g, '');
        assert.equal(digits, manyTrophies ? String(TROPHIES_PER_CUP * TOURNAMENTS.length) : '0', `${label}: tally counts ${r.tally}`);
        if (factor === 1 && viewport.name === 'desktop 1280') assert.equal(r.wrapped, false, `${label}: normal desktop keeps one row`);
        // Regression: wherever the original single row fits the card (390 normal, desktop), the refined layout keeps it, with a one line tally.
        if (r.baselineFits) { assert.equal(r.wrapped, false, `${label}: the original row fits, so it must not wrap`); assert.equal(r.tallyLines, 1, `${label}: the tally keeps one line`); }
        if (factor === 1 && viewport.width >= 390) assert.ok(r.baselineFits && !r.wrapped, `${label}: normal text at 390 and above stays one row`);
        assert.deepEqual(problems, []);
        // Not asserted, only reported: page level overflow can have other sources (the heading is not one of them when the checks above pass).
        if (r.pageOverflow > 0) console.log(`NOTE ${label}: page overflow ${r.pageOverflow}px (heading fits: ${r.fits.length === 0}, wrapped: ${r.wrapped})`);
      } finally { await page.close(); }
    }
  });
}
