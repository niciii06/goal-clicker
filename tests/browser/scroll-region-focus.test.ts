// Scroll regions of the interactive match (Notion: Apple Design Skill, Bildlaufbereiche per Tastatur): the scorer lists of the scoreboard and the Live Ticker are keyboard stops
// (tabindex 0) exactly while they really overflow, so WebKit and Firefox reach them like Chromium does, and they are no stops while nothing scrolls. Synthetic guest,
// isolated browser contexts, nothing is sent anywhere.
//   node --import tsx --test tests/browser/scroll-region-focus.test.ts   (needs a build in .next)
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

const PORT = Number(process.env.SCROLL_FOCUS_PORT ?? 8866), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3', VIEW_KEY = 'goal-clicker-interactive-view';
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

/** A paused season match. `long`: well into the first half with six goals of long names (the away list has two entries that wrap on a phone); `short`: early, no goals. */
function match(kind: 'long' | 'short'): GameFeatures {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the synthetic save is built field by field
  const f: any = initialGameFeatures(1000011);
  for (const p of STAR_XI_PLAYERS.filter((x) => x.potential)) f.career.players[p.id] = { ...emptyPlayerStats(), points: 200 };
  f.starXI = setBestStarXI({ ...f.starXI, formationId: '433', ownedIds: STAR_XI_PLAYERS.map((p) => p.id) }, [], { career: f.career });
  f.nextEventAt = Date.now() + 1e9; f.nextVarAt = Date.now() + 1e9; f.transferSaga.nextAt = Date.now() + 1e9;
  const until = kind === 'long' ? 2600 : 200, start = Date.now() - 120000;
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, start, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds); prepareCareerMatch(f);
  let now = start;
  for (let i = 0; i < 80 && f.cup.active && f.cup.simulation.time < until; i++) { if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt); now = Math.max(now, f.cup.lastTickAt) + 3000; f.cup = advanceCupMatch(f.cup, 85, now, Math.random, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions).cup; }
  if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt);
  if (kind === 'long') {
    // Six complete goal events, no dependency on what the simulation happened to produce: the product normaliser drops a goal without a positive createdAt (and a JSON round trip turns a missing one into null),
    // so every field it reads is set here. Timestamps lie inside the match window, scores run coherently (home 4, away 2), ids are unique.
    const names = ['Alexandros Papadopoulos-Karagiannis', 'Zoltan Szabo', 'Bartholomew Featherstonehaugh', 'Li Wei', 'Jean-Baptiste Emanuel', 'Nicolas Tchouameni-Boateng'];
    const window = f.cup.lastTickAt - f.cup.matchStartedAt; let home = 0, away = 0;
    f.cup.matchEvents = names.map((scorer, i) => {
      const side = i % 3 === 2 ? 'away' : 'home'; if (side === 'home') home++; else away++;
      return { id: `syn-goal-${i}`, side, scorerId: null, scorer, minute: 6 + i * 7, createdAt: f.cup.matchStartedAt + Math.floor(window * (i + 1) / (names.length + 1)), homeScore: home, awayScore: away, ratingImpacts: {}, pattern: 'header', assistName: i % 2 ? 'Konstantinos Mavropanos-Delaporte' : undefined };
    });
    f.cup.homeScore = home; f.cup.awayScore = away; f.cup.lastGoal = f.cup.matchEvents[f.cup.matchEvents.length - 1];
  } else { f.cup.matchEvents = []; f.cup.homeScore = 0; f.cup.awayScore = 0; f.cup.lastGoal = undefined; }
  f.cup.matchPaused = true; f.cup.simulation.status = 'editing'; f.cup.simulation.buffer = []; f.cup.simulation.pauseRequested = false;
  // One normalize / serialize / normalize round trip, as the app does on load, must keep the fixture intact before the browser ever sees it.
  const round = normalizeGameFeatures(JSON.parse(JSON.stringify(normalizeGameFeatures(f))));
  const counts = [round.cup.matchEvents.filter((e) => e.side === 'home').length, round.cup.matchEvents.filter((e) => e.side === 'away').length];
  assert.deepEqual(counts, kind === 'long' ? [4, 2] : [0, 0], `fixture "${kind}" survives normalize, JSON and normalize (home/away goals ${JSON.stringify(counts)})`);
  assert.ok(round.cup.active && round.cup.matchPaused && round.cup.phase !== 'penalties', `fixture "${kind}" is an active paused match (active ${round.cup.active}, paused ${round.cup.matchPaused}, phase ${round.cup.phase})`);
  return f;
}

async function open(width: number, height: number, touch: boolean, locale: 'de' | 'en', kind: 'long' | 'short') {
  const context = await browser.newContext({ viewport: { width, height }, locale: locale === 'de' ? 'de-CH' : 'en-GB', ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  // Deterministic bootstrap: the synthetic save is seeded by an init script, so it is in place before the app's first read of /spiele (no default save is ever loaded first and overwritten late).
  // One seed per fresh context; the session flag keeps a later navigation of the same tab from seeding again.
  const seed = [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features: normalizeGameFeatures(match(kind)), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY, locale, VIEW_KEY, 'ticker'];
  await page.addInitScript(([k, v, seen, id, tut, lk, loc, vk, vv]) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1'); localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(seen, id); localStorage.setItem(tut, JSON.stringify({ status: 'done' })); localStorage.setItem(lk, loc); localStorage.setItem(vk, vv);
  }, seed as [string, string, string, string, string, string, string, string, string]);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' }); await page.locator('.gc-interactive-ticker').waitFor({ timeout: 15000 })
    .catch(async (error) => { // Log what the page really holds before blaming the timeout: a fixture without a valid active match looks the same as a slow page.
      const held = await page.evaluate((k) => { try { const c = JSON.parse(localStorage.getItem(k) ?? '{}').features?.cup ?? {}; return { cupActive: c.active, phase: c.phase, paused: c.matchPaused, goals: Array.isArray(c.matchEvents) ? c.matchEvents.length : null, url: location.pathname }; } catch { return 'unreadable save'; } }, SAVE_KEY);
      throw new Error(`ticker not shown (${error instanceof Error ? error.message.split('\n')[0] : error}); the page holds ${JSON.stringify(held)}`); });
  // Both fixture states must really be loaded: the long match shows its six synthetic goals (four home, two away) in the two scorer lists, the short one none.
  const want = kind === 'long' ? [4, 2] : [0, 0];
  await page.waitForFunction(([a, b]) => { const z = document.querySelectorAll('.gc-score-scorers'); return z.length === 2 && z[0].querySelectorAll('span').length === a && z[1].querySelectorAll('span').length === b; }, want, { timeout: 10000 })
    .catch(async () => { throw new Error(`fixture "${kind}" not loaded: scorer rows ${JSON.stringify(await page.locator('.gc-score-scorers').evaluateAll((all) => all.map((e) => e.querySelectorAll('span').length)))}, wanted ${JSON.stringify(want)}`); });
  await page.waitForTimeout(800);
  return { page, context };
}
/** The three regions as they are rendered: the explicit tabindex attribute, whether they really overflow, their name and height. */
const regions = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('.gc-score-scorers, .gc-interactive-ticker')).map((e) => { const h = e as HTMLElement; return { kind: h.classList.contains('gc-interactive-ticker') ? 'ticker' : 'scorers', tabindex: h.getAttribute('tabindex'), role: h.getAttribute('role'), name: h.getAttribute('aria-label'), overflow: h.scrollHeight > h.clientHeight + 1, height: Math.round(h.clientHeight), entries: h.children.length }; }));
const stopsFromScoreboard = async (page: Page, count: number) => {
  await page.evaluate(() => { (document.activeElement as HTMLElement)?.blur(); const sb = document.querySelector('.gc-interactive-match .gc-viewer-scoreboard') as HTMLElement; sb.scrollIntoView({ block: 'start' }); const probe = document.createElement('span'); probe.tabIndex = -1; sb.prepend(probe); probe.focus(); });
  const stops: { cls: string; text: string; ring: string }[] = [];
  for (let i = 0; i < count; i++) { await page.keyboard.press('Tab'); stops.push(await page.evaluate(() => { const e = document.activeElement as HTMLElement; const cs = getComputedStyle(e); return { cls: (e.getAttribute('class') || e.tagName).split(' ')[0], text: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 16), ring: `${cs.outlineStyle} ${cs.outlineWidth}` }; })); }
  return stops;
};
const CASES = [['desktop 1280', 1280, 900, false], ['phone 390', 390, 844, true]] as const;

for (const [label, w, h, touch] of CASES) for (const locale of ['de', 'en'] as const) {
  test(`overflowing regions are explicit keyboard stops with the app ring, the rest is not (${label} ${locale})`, async () => {
    const { page, context } = await open(w, h, touch, locale, 'long');
    try {
      const r = await regions(page);
      const home = r.filter((x) => x.kind === 'scorers')[0], away = r.filter((x) => x.kind === 'scorers')[1], ticker = r.find((x) => x.kind === 'ticker')!;
      assert.deepEqual([home.entries, home.overflow, home.tabindex], [4, true, '0'], `four goal list scrolls and is a stop (${JSON.stringify(home)})`);
      assert.deepEqual([ticker.role, ticker.overflow, ticker.tabindex], ['log', true, '0'], `long ticker scrolls, keeps role log and is a stop (${JSON.stringify(ticker)})`);
      assert.ok(ticker.name && ticker.name.length > 2, 'the ticker keeps its name');
      // The two goal list of the away club: only a phone wraps the long names into more than two lines.
      assert.equal(away.entries, 2); assert.equal(away.overflow, touch, `two long names overflow only on the phone (${JSON.stringify(away)})`);
      assert.equal(away.tabindex, touch ? '0' : null, `${touch ? 'wrapped two goal list is a stop' : 'non overflowing two goal list is no stop'} (${JSON.stringify(away)})`);
      for (const x of [home, away]) assert.ok(x.height >= 30 && x.height <= 40, `score card list keeps its two line height (${x.height}px)`);
      const stops = await stopsFromScoreboard(page, touch ? 4 : 3);
      const expected = touch ? ['gc-score-scorers', 'gc-score-scorers', 'gc-viewer-events'] : ['gc-score-scorers', 'gc-viewer-events'];
      assert.deepEqual(stops.slice(0, expected.length).map((s) => s.cls), expected, `Tab order: ${JSON.stringify(stops)}`);
      for (const s of stops.slice(0, expected.length)) assert.equal(s.ring, 'solid 3px', `app focus ring on ${s.cls} (${s.ring})`);
      assert.equal(stops[expected.length].cls, 'BUTTON', `next stop is the Continue button (${stops[expected.length].text})`);
      // Reverse Tab from the Continue button reaches the ticker first (WebKit skipped it when it was no explicit stop).
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.evaluate(() => (document.activeElement as HTMLElement).getAttribute('role')), 'log', 'Shift+Tab from Continue lands on the ticker');
      // And the focused ticker scrolls with the keyboard.
      // The wait ends as soon as the list has moved (WebKit scrolls smoothly and Playwright sees the compositor late); it is bounded, and a failure says whether the key did nothing at all.
      const list = page.locator('.gc-interactive-ticker'), before = await list.evaluate((e) => e.scrollTop), pageBefore = await page.evaluate(() => scrollY);
      await page.keyboard.press('PageDown');
      const moved = await page.waitForFunction((b) => (document.querySelector('.gc-interactive-ticker') as HTMLElement).scrollTop > b, before, { timeout: 4000 }).then(() => true, () => false);
      if (!moved) { await page.keyboard.press('ArrowDown'); await page.waitForTimeout(600); }
      const after = await list.evaluate((e) => ({ top: e.scrollTop, max: e.scrollHeight - e.clientHeight, focused: document.activeElement === e }));
      assert.ok(moved, `PageDown scrolls the focused ticker (scrollTop ${before} to ${after.top} of ${after.max}, still focused ${after.focused}; ArrowDown afterwards ${after.top > before ? 'did scroll: a late PageDown, not a dead keyboard' : 'did not scroll either: the keyboard does not reach the list'})`);
      assert.equal(await page.evaluate(() => scrollY), pageBefore, 'the page itself does not scroll');
    } finally { await context.close(); }
  });
}

test('negative control: nothing overflows, so there is no scroll region stop', async () => {
  const { page, context } = await open(1280, 900, false, 'de', 'short');
  try {
    const r = await regions(page);
    assert.ok(r.every((x) => !x.overflow), `nothing scrolls in the early match (${JSON.stringify(r)})`);
    assert.ok(r.every((x) => x.tabindex === null), `no explicit tabindex on regions that do not scroll (${JSON.stringify(r)})`);
    const stops = await stopsFromScoreboard(page, 1);
    assert.ok(!['gc-score-scorers', 'gc-viewer-events'].includes(stops[0].cls), `first Tab goes straight to the controls (${JSON.stringify(stops)})`);
  } finally { await context.close(); }
});

test('the stop follows the layout: viewport width and text size toggle it without a reload', async () => {
  const { page, context } = await open(1280, 900, false, 'de', 'long');
  try {
    const away = () => page.locator('.gc-score-scorers').nth(1).getAttribute('tabindex');
    // Bounded, condition based: wait until the away list's real geometry says it overflows (or not) and the explicit tabindex agrees, then assert. No fixed sleep.
    const settle = async (overflowing: boolean) => {
      await page.waitForFunction(([want]) => { const e = document.querySelectorAll('.gc-score-scorers')[1] as HTMLElement | undefined; return Boolean(e) && (e!.scrollHeight > e!.clientHeight + 1) === want && (e!.getAttribute('tabindex') === '0') === want; }, [overflowing], { timeout: 5000 });
    };
    assert.equal(await away(), null, 'wide window: the two goal list fits');
    await page.setViewportSize({ width: 390, height: 844 }); await settle(true);
    assert.equal(await away(), '0', 'narrow window: the names wrap and the list becomes a stop');
    await page.setViewportSize({ width: 1280, height: 900 }); await settle(false);
    assert.equal(await away(), null, 'wide again: no stop');
    await page.addStyleTag({ content: '.gc-score-scorers { font-size: 34px !important; }' }); await settle(true);
    assert.equal(await away(), '0', 'larger text: the list overflows and becomes a stop');
  } finally { await context.close(); }
});

test('content layout changes while the box stays fixed toggle the stop both ways', async () => {
  const { page, context } = await open(1280, 900, false, 'de', 'long');
  try {
    const away = page.locator('.gc-score-scorers').nth(1);
    const probe = () => away.evaluate((e) => ({ tabindex: e.getAttribute('tabindex'), h: e.clientHeight, w: e.clientWidth, sh: e.scrollHeight }));
    const start = await probe();
    assert.deepEqual([start.tabindex, start.sh <= start.h + 1], [null, true], `wide window, the two goal list fits (${JSON.stringify(start)})`);
    // Only the text of the entries gets larger: the outer box keeps its size, no viewport change, no content change.
    await page.addStyleTag({ content: '.gc-score-scorers span { font-size: 42px !important; }' }); await page.waitForTimeout(500);
    const grown = await probe();
    assert.ok(grown.sh > grown.h + 1, `the content now overflows (${JSON.stringify(grown)})`);
    assert.deepEqual([grown.h, grown.w], [start.h, start.w], 'the outer box keeps its fixed size');
    assert.equal(grown.tabindex, '0', `the overflowing list became a keyboard stop (${JSON.stringify(grown)})`);
    // And back: removing the rule makes it fit again and removes the stop.
    await page.evaluate(() => { for (const s of Array.from(document.querySelectorAll('style'))) if ((s.textContent ?? '').includes('font-size: 42px')) s.remove(); }); await page.waitForTimeout(500);
    const back = await probe();
    assert.deepEqual([back.tabindex, back.sh <= back.h + 1, back.h, back.w], [null, true, start.h, start.w], `fits again, no stop, same box (${JSON.stringify(back)})`);
  } finally { await context.close(); }
});

test('negative controls stay stops-free: a fitting list and a fitting early ticker do not become stops', async () => {
  const { page, context } = await open(1280, 900, false, 'de', 'short');
  try {
    await page.addStyleTag({ content: '.gc-score-scorers span { color: red !important; }' }); await page.waitForTimeout(500);
    const r = await regions(page);
    assert.ok(r.every((x) => !x.overflow && x.tabindex === null), `a style change without overflow adds no stop (${JSON.stringify(r)})`);
  } finally { await context.close(); }
});
