// Isolated browser proof (run by hand after npm run build, not part of npm run test:browser):
//   node --import tsx --test --test-concurrency=1 tests/browser/stats-table-width.test.ts
// The statistics tab of the interactive match: the table is limited to a comfortable width and stays on the same vertical axis as
// the score above it (390, 834, 1280 px, 200% text, light and dark), shows all 11 rows in the same order and does not add overflow.
// "Before" is reproduced in the same page by switching the limit off (the old width was the full card, 1136 px at 1280 px).
// The half time card keeps its own limit. Chromium only; local synthetic saves only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';
import { advanceCupMatch, beginSeasonCupMatch, getStarXISelection, initialGameFeatures, normalizeGameFeatures, resumeCupMatch, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { emptyPlayerStats, prepareCareerMatch } from '../../app/career-data.ts';
import { WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.STATS_WIDTH_PORT ?? 8883), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
const MAX = 560, AXIS_TOLERANCE = 0.6;
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown>;
before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!); await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ } } });

/** A match in its second half, paused for a substitution, or paused at half time (nothing moves while the page is measured). */
function match(mode: 'paused' | 'halftime') {
  const f = initialGameFeatures(1000011);
  for (const p of STAR_XI_PLAYERS.filter((player) => player.potential)) f.career.players[p.id] = { ...emptyPlayerStats(), points: 200 };
  f.starXI = setBestStarXI({ ...f.starXI, formationId: '433' as GameFeatures['starXI']['formationId'], ownedIds: STAR_XI_PLAYERS.map((p) => p.id) }, [], { career: f.career });
  f.nextEventAt = Date.now() + 1e9; f.nextVarAt = Date.now() + 1e9; f.transferSaga.nextAt = Date.now() + 1e9;
  const start = Date.now() - 120000, selection = () => getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds);
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, start, selection(), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds);
  prepareCareerMatch(f);
  let now = start;
  for (let i = 0; i < 80 && f.cup.active; i++) {
    const s = f.cup.simulation!;
    if (mode === 'halftime' ? s.status === 'halftime' && f.cup.matchPaused : s.time >= 1500) break;
    if (f.cup.matchPaused && !(mode === 'halftime' && s.status === 'halftime')) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt);
    now = Math.max(now, f.cup.lastTickAt) + 3000;
    f.cup = advanceCupMatch(f.cup, 85, now, Math.random, selection(), f.starXI.formationPositions).cup;
  }
  if (mode === 'paused') { if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt); f.cup.matchPaused = true; f.cup.simulation!.status = 'editing'; f.cup.simulation!.buffer = []; f.cup.simulation!.pauseRequested = false; }
  return f;
}
async function open(width: number, height: number, theme: 'light' | 'dark', features: GameFeatures, view: 'stats' | 'pitch') {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'de-CH', colorScheme: theme, ...(width < 900 ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  // Deterministic start: the synthetic save is written once, before the first navigation (sessionStorage flag), so the live app never races the writes; then the visible UI is awaited.
  await page.addInitScript(([key, value, seenKey, seen, viewKey, viewValue]) => {
    try { if (sessionStorage.getItem('stats-width-seeded')) return; sessionStorage.setItem('stats-width-seeded', '1'); localStorage.clear(); localStorage.setItem(key, value); localStorage.setItem(seenKey, seen); localStorage.setItem(viewKey, viewValue); } catch { /* storage unavailable */ }
  }, [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, features: normalizeGameFeatures(features), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, 'goal-clicker-interactive-view', view]);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' });
  await page.locator('.gc-interactive-match').first().waitFor({ state: 'visible', timeout: 30000 });
  return { context, page };
}
const MEASURE = `(() => {
  const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, w: b.width, cx: (b.left + b.right) / 2 }; };
  const card = document.querySelector('.gc-interactive-match'), score = card && card.querySelector('.gc-viewer-score span');
  const table = card && card.querySelector(':scope > table.gc-match-statistics');
  if (!card || !score || !table) return null;
  const cs = getComputedStyle(card), inner = card.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  return { inner, vw: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth, card: box(card), score: box(score), table: box(table),
    rows: [...table.querySelectorAll('tbody tr')].map((tr) => (tr.querySelector('td:nth-child(2)') || {}).textContent || ''),
    head: [...table.querySelectorAll('thead th')].length, hiddenRows: [...table.querySelectorAll('tbody tr')].filter((tr) => !tr.getClientRects().length).length,
    fontSize: parseFloat(getComputedStyle(table.querySelector('td')).fontSize), clipped: [...table.querySelectorAll('th, td')].filter((c) => c.scrollWidth > c.clientWidth + 1).length };
})()`;
type Measure = { inner: number; vw: number; overflow: number; card: { l: number; r: number; w: number; cx: number }; score: { cx: number }; table: { l: number; r: number; w: number; cx: number }; rows: string[]; head: number; hiddenRows: number; fontSize: number; clipped: number };

let reference: string[] | undefined;
for (const theme of ['light', 'dark'] as const) for (const [label, width, height] of [['phone 390', 390, 844], ['tablet 834', 834, 1194], ['desktop 1280', 1280, 900]] as const) for (const zoom of [100, 200]) {
  test(`statistics table is limited and shares the score axis (${label}, ${theme}, text ${zoom}%)`, async () => {
    const { context, page } = await open(width, height, theme, match('paused'), 'stats');
    try {
      await page.waitForSelector('.gc-interactive-match > table.gc-match-statistics');
      if (zoom === 200) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await page.waitForTimeout(300);
      const now = await page.evaluate(MEASURE) as Measure;
      assert.ok(now, 'card, score and table are measurable');
      assert.equal(now.head, 3, 'home, label, away header cells');
      assert.equal(now.rows.length, 11, 'all 11 statistics are present'); assert.equal(now.hiddenRows, 0, 'no statistic row is hidden');
      reference ??= now.rows; assert.deepEqual(now.rows, reference, 'same rows in the same order everywhere');
      assert.ok(now.table.w <= MAX + 0.5, `table is at most ${MAX}px wide (is ${now.table.w})`);
      assert.ok(now.table.w >= Math.min(now.inner, MAX) - 1, `table uses the card content width up to ${MAX}px (is ${now.table.w} of ${now.inner})`);
      assert.ok(Math.abs(now.table.cx - now.score.cx) <= AXIS_TOLERANCE, `table centre ${now.table.cx} equals score centre ${now.score.cx}`);
      assert.ok(now.table.l >= now.card.l - 0.5 && now.table.r <= now.card.r + 0.5, 'table stays inside the card');
      assert.equal(now.overflow, 0, 'no horizontal page overflow');
      assert.equal(now.clipped, 0, 'no clipped cell');
      assert.ok(now.fontSize >= 14.9 * (zoom / 100), `readable text (${now.fontSize}px)`);
      if (zoom === 100 && width >= 834) {
        // Before: the same page without the limit reproduces the old full card width.
        await page.addStyleTag({ content: '.gc-interactive-match > .gc-match-statistics { max-width: none !important; }' });
        const before = await page.evaluate(MEASURE) as Measure;
        assert.ok(before.table.w > MAX + 100, `without the limit the table fills the card (${before.table.w}px)`);
        assert.ok(Math.abs(before.table.cx - before.score.cx) <= AXIS_TOLERANCE, 'the old table was centred as well');
        assert.deepEqual(before.rows, now.rows, 'the limit changes no value');
        console.log(`    ${label} ${theme}: before ${Math.round(before.table.w)}px, after ${Math.round(now.table.w)}px, axis offset ${Math.abs(now.table.cx - now.score.cx).toFixed(2)}px`);
      }
    } finally { await context.close(); }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`the half time card keeps its own limit (${theme})`, async () => {
    const { context, page } = await open(1280, 900, theme, match('halftime'), 'pitch');
    try {
      await page.waitForSelector('.gc-halftime-cover table.gc-match-statistics');
      const w = await page.evaluate(() => document.querySelector('.gc-halftime-cover table.gc-match-statistics')!.getBoundingClientRect().width);
      assert.ok(w <= 440.5, `half time table stays at most 440px (is ${w})`);
    } finally { await context.close(); }
  });
}
