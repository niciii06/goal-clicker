// Ordinary Career milestone cards at large text (Notion 42faff63-6658-816a-a0c1-d37af9bed1e5). The nine cards of a normal player keep their content, order and progress; the column count follows the text size
// and long words wrap inside the card, so no card content runs out of its card or off the screen. Isolated synthetic guest save, a made up ordinary card; Chromium only. The text only enlargement is simulated
// (--text tokens, and in a second variant every px font size too); it is not iOS Dynamic Type, not Safari and not WebKit. The page wide overflow caused by other parts of /karriere (the Solo/Co-op switch, the
// filter panel, headings; see the #71 work) is only reported, not asserted: this fix does not claim to cure it.
//   node --import tsx --test --test-concurrency=1 tests/browser/career-milestone-layout.test.ts   (needs a build in .next)
/* eslint-disable @typescript-eslint/no-explicit-any -- evaluated page results are plain objects */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';
import { emptyPlayerStats } from '../../app/career-data.ts';
import { initialGameFeatures, normalizeGameFeatures, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.MILESTONE_LAYOUT_PORT ?? 8913), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
const ORDINARY = STAR_XI_PLAYERS.find((p) => !p.isCustom && !p.potential && p.cardType !== 'icon')!;
const TOKENS: Record<string, number> = { caption2: 11, caption: 12, footnote: 13, subhead: 15, callout: 16, body: 17, title3: 20, title2: 22, title1: 28, large: 34 };
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown>;
before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } } });

function fixture() {
  const f: any = initialGameFeatures(1000011);
  f.starXI.ownedIds = [...new Set([...f.starXI.ownedIds, ORDINARY.id])];
  f.career.players[ORDINARY.id] = { ...emptyPlayerStats(), appearances: 2, assists: 1, minutes: 180, ratedMatches: 2 };
  return f;
}
type Variant = 'normal' | 'tokens' | 'tokens+px';
async function open(locale: 'de' | 'en', width: number, scheme: 'light' | 'dark', variant: Variant) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: locale === 'en' ? 'en-GB' : 'de-CH', colorScheme: scheme, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  const seed = [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features: normalizeGameFeatures(fixture()), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY, locale];
  await page.addInitScript(([k, v, sk, sv, tk, lk, lv]) => {
    try { if (sessionStorage.getItem('milestone-seeded')) return; sessionStorage.setItem('milestone-seeded', '1'); localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(sk, sv); localStorage.setItem(tk, JSON.stringify({ status: 'done' })); localStorage.setItem(lk, lv); } catch { /* storage unavailable */ }
  }, seed);
  await page.goto(`${BASE}/karriere`, { waitUntil: 'networkidle' });
  await page.locator('.career-milestone-grid').first().waitFor({ timeout: 30000 });
  await page.locator('select').filter({ has: page.locator(`option[value="${ORDINARY.id}"]`) }).first().selectOption(ORDINARY.id); await page.waitForTimeout(300);
  if (variant !== 'normal') {
    await page.addStyleTag({ content: `html:root{${Object.entries(TOKENS).map(([n, s]) => `--text-${n}:${s * 2}px !important;`).join('')}}` });
    if (variant === 'tokens+px') await page.evaluate(() => {
      const walk = (rules: CSSRuleList) => { for (const rule of Array.from(rules) as any[]) { if (rule.style && /^[\d.]+px$/.test(rule.style.fontSize)) rule.style.fontSize = `${parseFloat(rule.style.fontSize) * 2}px`; if (rule.cssRules) walk(rule.cssRules); } };
      for (const sheet of Array.from(document.styleSheets)) { try { walk(sheet.cssRules); } catch { /* cross origin */ } }
    });
    await page.waitForTimeout(300);
  }
  return { page, context };
}
const MEASURE = () => (() => {
  const vw = window.visualViewport!.width, grid = document.querySelector('.career-milestone-grid')!, cards = [...grid.children];
  const name = (e: Element) => `${e.tagName.toLowerCase()}${typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : ''}`;
  const outOfCard: string[] = [], offScreen: string[] = [];
  for (const card of cards) { const c = card.getBoundingClientRect(); for (const e of [card, ...card.querySelectorAll('*')]) { const b = e.getBoundingClientRect(); if (!b.width) continue; if (b.right > c.right + 0.5 || b.left < c.left - 0.5) outOfCard.push(name(e)); if (b.right > vw + 0.5 || b.left < -0.5) offScreen.push(name(e)); } }
  // The shared awards grid keeps its own two column rule: a probe inside the same section.
  const probe = document.createElement('div'); probe.className = 'career-award-grid'; grid.parentElement!.appendChild(probe); const awardColumns = getComputedStyle(probe).gridTemplateColumns.split(' ').length; probe.remove();
  const stray = [...document.querySelectorAll('body *')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && b.right > vw + 0.5 && getComputedStyle(e).position !== 'fixed' && !grid.contains(e); }).map(name);
  return {
    tiles: cards.length, titles: cards.map((c) => (c.querySelector('strong')?.textContent ?? '').trim()), progress: cards.map((c) => { const p = c.querySelector('progress') as HTMLProgressElement; return `${p.value}/${p.max}`; }),
    bonuses: cards.map((c) => (c.querySelector('b')?.textContent ?? '').replace(/\s+/g, ' ').trim()), columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length, awardColumns,
    outOfCard: [...new Set(outOfCard)], offScreen: [...new Set(offScreen)], pageOverflow: document.documentElement.scrollWidth - Math.round(vw), otherOffenders: [...new Set(stray)],
  };
})();

const reference: Record<string, any> = {};
for (const locale of ['de', 'en'] as const) for (const width of [320, 390]) for (const scheme of ['light', 'dark'] as const) for (const variant of ['normal', 'tokens', 'tokens+px'] as Variant[]) {
  test(`${locale} ${width}px ${scheme} ${variant}: nine ordinary milestone cards stay inside their card and the screen`, async () => {
    const { page, context } = await open(locale, width, scheme, variant);
    try {
      const m = await page.evaluate(MEASURE) as any;
      assert.equal(m.tiles, 9, 'nine cards'); assert.equal(new Set(m.titles).size, 9, 'nine different titles');
      const ref = reference[locale] ??= { titles: m.titles, progress: m.progress, bonuses: m.bonuses };
      assert.deepEqual(m.titles, ref.titles, 'titles and order unchanged'); assert.deepEqual(m.progress, ref.progress, 'progress values unchanged'); assert.deepEqual(m.bonuses, ref.bonuses, 'bonus values unchanged');
      assert.deepEqual(m.outOfCard, [], 'no content leaves its card'); assert.deepEqual(m.offScreen, [], 'no card content leaves the screen');
      assert.equal(m.awardColumns, 2, 'the awards grid keeps its two columns');
      if (variant === 'normal' && width === 390) assert.equal(m.columns, 2, 'normal text on a phone keeps two columns');
      if (variant !== 'normal' || width === 320) assert.equal(m.columns, 1, 'large text or a very narrow screen uses one column');
      if (m.pageOverflow || m.otherOffenders.length) console.log(`note ${locale} ${width} ${scheme} ${variant}: page overflow ${m.pageOverflow}px from other parts of the page: ${m.otherOffenders.join(', ') || 'none'} (reported, not asserted)`);
    } finally { await context.close(); }
  });
}
