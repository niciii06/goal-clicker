// Keyboard focus after "Weiterspielen" / "Continue playing" and "Zweite Halbzeit" / "Second half" in the interactive 2D match (Notion: Apple Design Skill, alle Buttons erneut prüfen).
// Both buttons remove themselves (the pause row, the half time card). Used from the keyboard, the focus now moves to the pressed view button of the row below
// (2D, ticker or statistics) with a visible ring, and the next Tab continues from there. A mouse or touch press leaves the focus alone, and so does a focus that
// already sits on another control. Synthetic guest, isolated browser contexts, nothing is sent anywhere.
//   node --import tsx --test tests/browser/match-resume-focus.test.ts   (needs a build in .next)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { advanceCupMatch, beginSeasonCupMatch, getStarXISelection, initialGameFeatures, normalizeGameFeatures, resumeCupMatch, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { emptyPlayerStats, prepareCareerMatch } from '../../app/career-data.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.RESUME_FOCUS_PORT ?? 8865), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3', VIEW_KEY = 'goal-clicker-interactive-view';
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown>;
before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true, env: { ...process.env, PORT: String(PORT) } });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } } });

/** A season match paused for a substitution (until 1500 s) or paused at half time (until 2690 s). Nothing moves while the page is measured. */
function match(state: 'paused' | 'halftime'): GameFeatures {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the synthetic save is built field by field
  const f: any = initialGameFeatures(1000011);
  for (const p of STAR_XI_PLAYERS.filter((x) => x.potential)) f.career.players[p.id] = { ...emptyPlayerStats(), points: 200 };
  f.starXI = setBestStarXI({ ...f.starXI, formationId: '433', ownedIds: STAR_XI_PLAYERS.map((p) => p.id) }, [], { career: f.career });
  f.nextEventAt = Date.now() + 1e9; f.nextVarAt = Date.now() + 1e9; f.transferSaga.nextAt = Date.now() + 1e9;
  const until = state === 'halftime' ? 2690 : 1500, start = Date.now() - (state === 'halftime' ? 150000 : 120000);
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, start, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds); prepareCareerMatch(f);
  let now = start;
  for (let i = 0; i < 80 && f.cup.active && f.cup.simulation.time < until; i++) { if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt); now = Math.max(now, f.cup.lastTickAt) + 3000; f.cup = advanceCupMatch(f.cup, 85, now, Math.random, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions).cup; }
  if (state === 'paused') { if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt); f.cup.matchPaused = true; f.cup.simulation.status = 'editing'; f.cup.simulation.buffer = []; f.cup.simulation.pauseRequested = false; }
  return f;
}

async function open(width: number, height: number, touch: boolean, locale: 'de' | 'en', state: 'paused' | 'halftime', view: string) {
  const context = await browser.newContext({ viewport: { width, height }, locale: locale === 'de' ? 'de-CH' : 'en-GB', ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.goto(BASE, { waitUntil: 'domcontentloaded' }); await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY);
  await page.evaluate(([k, v, seen, id, tut, lk, loc, vk, vv]) => { localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(seen, id); localStorage.setItem(tut, JSON.stringify({ status: 'done' })); localStorage.setItem(lk, loc); localStorage.setItem(vk, vv); },
    [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features: normalizeGameFeatures(match(state)), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY, locale, VIEW_KEY, view]);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' }); await page.waitForTimeout(1800);
  return { page, context };
}
const where = (page: Page) => page.evaluate(() => { const e = document.activeElement as HTMLElement; const cs = getComputedStyle(e); return { tag: e.tagName.toLowerCase(), text: (e.textContent ?? '').trim(), pressed: e.getAttribute('aria-pressed'), inControls: Boolean(e.closest('.gc-interactive-controls')), visible: e.matches(':focus-visible'), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }; });
const CASES = [['desktop 1280', 1280, 900, false], ['phone 390', 390, 844, true]] as const;

for (const [label, w, h, touch] of CASES) for (const locale of ['de', 'en'] as const) {
  test(`pause row: Enter on Continue playing keeps the focus on the active view button (${label} ${locale})`, async () => {
    const { page, context } = await open(w, h, touch, locale, 'paused', 'ticker');
    try {
      const button = page.locator('.gc-interactive-pause button'); await button.waitFor();
      await button.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(600);
      assert.equal(await page.locator('.gc-interactive-pause').count(), 0, 'the pause row is gone');
      const at = await where(page);
      assert.deepEqual([at.tag, at.pressed, at.inControls, at.visible, at.ring], ['button', 'true', true, true, true], `focus lands on the pressed view button with a visible ring (${JSON.stringify(at)})`);
      await page.keyboard.press('Tab');
      const next = await where(page);
      assert.ok(next.inControls && next.pressed !== 'true' && next.tag === 'button', `next Tab goes to the following control, not to the page start (${JSON.stringify(next)})`);
    } finally { await context.close(); }
  });
  test(`half time card: Enter on Second half keeps the focus on 2D (${label} ${locale})`, async () => {
    const { page, context } = await open(w, h, touch, locale, 'halftime', 'pitch');
    try {
      const button = page.locator('.gc-halftime-actions button.primary'); await button.waitFor();
      await button.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(900);
      assert.equal(await page.locator('.gc-halftime-cover').count(), 0, 'the half time card is gone');
      const at = await where(page);
      assert.deepEqual([at.tag, at.text, at.pressed, at.visible, at.ring], ['button', '2D', 'true', true, true], `focus lands on 2D with a visible ring (${JSON.stringify(at)})`);
      await page.keyboard.press('Tab');
      const next = await where(page); assert.ok(next.inControls && next.text !== '2D', `next Tab goes to the ticker button (${JSON.stringify(next)})`);
    } finally { await context.close(); }
  });
}

for (const [label, w, h, touch] of CASES) {
  test(`pointer and touch presses do not move the focus (${label})`, async () => {
    for (const state of ['paused', 'halftime'] as const) {
      const { page, context } = await open(w, h, touch, 'de', state, 'pitch');
      try {
        const button = page.locator(state === 'paused' ? '.gc-interactive-pause button' : '.gc-halftime-actions button.primary'); await button.waitFor();
        await button.scrollIntoViewIfNeeded();
        if (touch) await button.tap(); else await button.click();
        await page.waitForTimeout(900);
        assert.equal(await page.locator(state === 'paused' ? '.gc-interactive-pause' : '.gc-halftime-cover').count(), 0, `${state}: resumed`);
        const at = await where(page);
        assert.ok(!(at.inControls && at.visible), `${state}: a pointer press does not put a focus ring on a view button (${JSON.stringify(at)})`);
      } finally { await context.close(); }
    }
  });
}

test('a focus that already moved to another control is not taken away', async () => {
  const { page, context } = await open(1280, 900, false, 'de', 'paused', 'pitch');
  try {
    const button = page.locator('.gc-interactive-pause button'); await button.waitFor();
    await button.focus();
    // Enter starts the resume; before React removes the row the user's focus is already on the ticker button.
    await page.evaluate(() => { const b = document.querySelector('.gc-interactive-pause button') as HTMLElement; b.addEventListener('click', () => { (document.querySelectorAll('.gc-interactive-controls button')[2] as HTMLElement).focus(); }, { once: true, capture: true }); });
    await page.keyboard.press('Enter'); await page.waitForTimeout(600);
    const at = await where(page);
    assert.equal(at.text, 'Live Ticker', `focus stays on the ticker button (${JSON.stringify(at)})`);
  } finally { await context.close(); }
});
