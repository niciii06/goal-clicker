// Isolated browser proof (run by hand after npm run build, not part of npm run test:browser):
//   node --import tsx --test --test-concurrency=1 tests/browser/redcard-feedback.test.ts
// A red card during a match must not put feedback over the score or over the Continue control: the status is announced, the match shows
// the card itself (events, feed), and no short toast or overlay catches the tap. Synthetic guest save, Chromium only (emulated touch at
// 390, desktop 834 and 1280, light and dark, 200% text, reduced motion). Local synthetic data only.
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
import { ACHIEVEMENTS, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.REDCARD_PORT ?? 8884), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';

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
  const context = await browser.newContext({ viewport: { width, height }, locale: 'de-CH', colorScheme: theme, reducedMotion: 'reduce', ...(width < 900 ? { hasTouch: true, isMobile: true } : {}) });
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
  const text = (e) => (e.textContent || '').trim();
  // The label of a row is a th inside tbody (not a td), the two values are its td neighbours.
  const rows = [...table.querySelectorAll('tbody tr')].map((tr) => ({ label: text(tr.querySelector('th')), home: text(tr.querySelector('th').previousElementSibling), away: text(tr.querySelector('th').nextElementSibling), cx: box(tr.querySelector('th')).cx, cells: tr.children.length, w: [...tr.children].map((c) => Math.round(c.getBoundingClientRect().width * 100) / 100) }));
  const heads = [...table.querySelectorAll('thead th')];
  return { inner, vw: innerWidth, overflow: document.documentElement.scrollWidth - innerWidth, card: box(card), score: box(score), table: box(table),
    rows, headTexts: heads.map(text), headCx: heads.length === 3 ? box(heads[1]).cx : NaN, headWidths: heads.map((h) => h.getBoundingClientRect().width),
    hiddenRows: [...table.querySelectorAll('tbody tr')].filter((tr) => !tr.getClientRects().length).length,
    fontSize: parseFloat(getComputedStyle(table.querySelector('tbody td')).fontSize), clipped: [...table.querySelectorAll('th, td')].filter((c) => c.scrollWidth > c.clientWidth + 1).length };
})()`;

/** One fixed moment for the saved game, the card and the page clock: nothing in the fixture depends on the wall clock of the test run. */
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
/** Builds the fixture with a seeded random generator and a fixed Date.now, so the score, the scorers and with them the layout are the same in every run. */
function seeded<T>(seed: number, build: () => T): T {
  const realRandom = Math.random, realNow = Date.now; let a = seed >>> 0;
  Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  Date.now = () => T0;
  try { return build(); } finally { Math.random = realRandom; Date.now = realNow; }
}
/** A halftime match with a red card for the club and enough scorers for the break card to be as tall as a real, busy half. */
function redCardMatch(extraScorers: number) {
  const f = match('halftime');
  const player = STAR_XI_PLAYERS.find((p) => f.starXI.lineupIds.includes(p.id))!;
  f.cup.cardEvents = [{ id: 'synthetic-red', side: 'home', playerId: player.id, player: player.name, reason: 'Notbremse', card: 'red', minute: 38, createdAt: T0 - 6000, homeScore: f.cup.homeScore, awayScore: f.cup.awayScore } as GameFeatures['cup']['cardEvents'][number]];
  const base = f.cup.matchEvents[0];
  for (let i = 0; i < extraScorers; i++) f.cup.matchEvents = [...f.cup.matchEvents, { ...base, id: `extra-${i}`, scorer: `Testspieler Nummer ${i + 1}`, minute: 3 + i } as typeof base];
  return f;
}
/** Opens the halftime card, freezes the page clock right away and lets fake time run in steps until the red card feedback has been shown (or shown never). */
async function frozen(width: number, height: number, theme: 'light' | 'dark', extra: number) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'de-CH', colorScheme: theme, reducedMotion: 'reduce', ...(width < 900 ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  const features = seeded(20261201, () => redCardMatch(extra));
  await page.addInitScript(([key, value, seenKey, seen]) => {
    try { if (sessionStorage.getItem('redcard-seeded')) return; sessionStorage.setItem('redcard-seeded', '1'); localStorage.clear(); localStorage.setItem(key, value); localStorage.setItem(seenKey, seen); localStorage.setItem('goalClickerTutorialV1', JSON.stringify({ version: 1, status: 'done' })); } catch { /* blocked */ }
  }, [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, achievements: ACHIEVEMENTS.map((a) => a.id), features: normalizeGameFeatures(features), lastSaved: T0 }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id] as const);
  // The page clock starts at the fixture's own moment and stands still: the red card (6 s old) is always inside the window in which the game announces it, however slowly the page loads. Time only moves in the small steps below.
  await page.clock.install({ time: T0 });
  await page.clock.pauseAt(T0 + 1000);
  // Live region proof (W3C ARIA22): the node that later carries the red card is inserted into the page, and its text at that moment and every later text change are recorded.
  await page.addInitScript(`(() => { window.__announce = { mountedTexts: [], texts: [] };
    const find = (node) => node && node.nodeType === 1 ? (node.getAttribute('data-announce') === 'red-card' ? node : node.querySelector('[data-announce="red-card"]')) : null;
    for (const name of ['appendChild', 'insertBefore']) { const real = Node.prototype[name]; Node.prototype[name] = function (child, ...rest) { const live = find(child); if (live && !live.__watched) { live.__watched = true; window.__announce.mountedTexts.push(live.textContent); window.__announce.node = live; new MutationObserver(() => window.__announce.texts.push(live.textContent)).observe(live, { childList: true, characterData: true, subtree: true }); } return real.call(this, child, ...rest); }; } })();`);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'domcontentloaded' });
  // Let the page start up with 2 ms of fake time per step (timers of 0 ms need a tick; the network runs in real time) until the break card is there.
  const continueButton = page.locator('.gc-halftime-actions .primary');
  let steps = 0;
  while (!(await continueButton.isVisible())) { if (++steps > 1500) throw new Error('the halftime card did not appear'); await page.clock.runFor(2); await page.waitForTimeout(20); }
  return { context, page };
}
/** What is on top of each sampled point of the given element: counts points that are covered by red card feedback or anything else. */
const COVER = `(selector) => {
  const el = document.querySelector(selector); if (!el) return null;
  const b = el.getBoundingClientRect(), pts = [];
  for (const fx of [0.08, 0.3, 0.5, 0.7, 0.92]) for (const fy of [0.15, 0.5, 0.85]) pts.push([b.left + b.width * fx, b.top + b.height * fy]);
  const seen = pts.filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
  const feedback = seen.filter(([x, y]) => document.elementFromPoint(x, y)?.closest('.toast, .gc-notification')).length;
  const blocked = seen.filter(([x, y]) => { const hit = document.elementFromPoint(x, y); return !(hit && (el.contains(hit) || hit.contains(el))); }).length;
  const blockers = [...new Set(seen.map(([x, y]) => document.elementFromPoint(x, y)).filter((hit) => hit && !(el.contains(hit) || hit.contains(el))).map((hit) => hit.tagName + '.' + hit.className))].join(' ');
  return { visible: seen.length, total: pts.length, feedback, blocked, blockers, top: b.top, bottom: b.bottom, left: b.left, right: b.right };
}`;
type Cover = { blockers: string; visible: number; total: number; feedback: number; blocked: number; top: number; bottom: number; left: number; right: number } | null;
const cover = (page: import('playwright-core').Page, selector: string) => page.evaluate(`(${COVER})(${JSON.stringify(selector)})`) as Promise<Cover>;
const feedbackNow = (page: import('playwright-core').Page) => page.evaluate(() => ({ toast: document.querySelector('.toast')?.textContent ?? null, note: document.querySelector('.gc-notification') ? true : false, status: [...document.querySelectorAll('[role="status"]')].map((e) => (e.textContent ?? '').trim()).filter((t) => /Notbremse/.test(t)) }));

/** Steps fake time (250 ms) up to 30 s and checks every moment at which red card feedback is on screen. Returns what was seen. */
async function observe(page: import('playwright-core').Page, check: () => Promise<void>) {
  const seen = { toast: false, note: false, status: false, moments: 0 };
  for (let i = 0; i < 120; i++) {
    const now = await feedbackNow(page);
    const toastIsRed = now.toast === 'Rote Karte';
    if (toastIsRed) seen.toast = true; if (now.note) seen.note = true; if (now.status.length) seen.status = true;
    if (toastIsRed || now.note || now.status.length) { seen.moments++; await check(); }
    await page.clock.runFor(250);
  }
  return seen;
}

// 844 high with a 220px scroll is the reported setup. In this synthetic fixture Continue lies higher there, so the second setup picks the
// phone height at which the old bottom toast (centre 103px above the bottom) lies exactly over the centre of Continue.
for (const [height, scroll] of [[844, 220], [0, 0]] as const) {
  test(`390x${height || 'aligned'} touch, reduced motion, scrolled ${scroll}px: red card feedback never covers the score or any part of Continue`, async () => {
    const { context, page } = await frozen(390, height || 844, 'light', 0);
    try {
      if (!height) for (let i = 0; i < 3; i++) { const mid = await page.evaluate(() => { const b = document.querySelector('.gc-halftime-actions .primary')!.getBoundingClientRect(); return (b.top + b.bottom) / 2; }); await page.setViewportSize({ width: 390, height: Math.round(mid + 103) }); await page.waitForTimeout(300); }
      if (scroll) { await page.mouse.move(195, 400); await page.mouse.wheel(0, scroll); await page.waitForTimeout(400); }
      const where = await cover(page, '.gc-halftime-actions .primary');
      console.log(`    390x${height || page.viewportSize()?.height}, scroll ${scroll}: Continue y ${where?.top.toFixed(0)}..${where?.bottom.toFixed(0)}, x ${where?.left.toFixed(0)}..${where?.right.toFixed(0)}`);
      const seen = await observe(page, async () => {
        for (const sel of ['.gc-halftime-actions .primary', '.gc-halftime-actions button:not(.primary)']) {
          const c = await cover(page, sel);
          assert.ok(c, `${sel} exists`); assert.equal(c.feedback, 0, `${sel}: no point is covered by red card feedback (${c.feedback} of ${c.visible}, by ${c.blockers})`); assert.equal(c.blocked, 0, `${sel}: every visible point reaches the button (${c.blocked} of ${c.visible} covered by ${c.blockers})`);
        }
        const score = await cover(page, '.gc-halftime-score b'); if (score && score.visible) assert.equal(score.feedback, 0, 'the visible score is not covered by red card feedback');
        const live = await cover(page, '.gc-viewer-score span'); if (live && live.visible) assert.equal(live.feedback, 0, 'the live score is not covered by red card feedback');
      });
      assert.ok(seen.status, 'the red card is still announced as a status (role=status)');
      assert.equal(seen.toast, false, 'no red card toast over the match');
      assert.equal(seen.note, false, 'no overlay notification inside the live match');
      assert.ok(seen.moments >= 6, `the geometry was checked at ${seen.moments} moments with feedback present`);
    } finally { await context.close(); }
  });
}

type Pg = import('playwright-core').Page;
/** Lets fake time run until red card feedback is on screen (a toast, the notification or the read-out status). */
async function untilFeedback(page: Pg) {
  for (let i = 0; i < 120; i++) {
    const now = await feedbackNow(page);
    if (now.toast === 'Rote Karte' || now.note || now.status.length) return now;
    await page.clock.runFor(250);
  }
  throw new Error('no red card feedback appeared');
}
/** The phone height at which the old bottom toast lies exactly over the centre of Continue (see above). */
async function alignHeight(page: Pg) {
  let mid = 0, height = 0;
  for (let i = 0; i < 4; i++) {
    mid = await page.evaluate(() => { const b = document.querySelector('.gc-halftime-actions .primary')!.getBoundingClientRect(); return (b.top + b.bottom) / 2; });
    height = Math.round(mid + 103);
    if (page.viewportSize()?.height === height) break;
    await page.setViewportSize({ width: 390, height }); await page.waitForTimeout(200);
  }
  mid = await page.evaluate(() => { const b = document.querySelector('.gc-halftime-actions .primary')!.getBoundingClientRect(); return (b.top + b.bottom) / 2; });
  assert.ok(Math.abs(page.viewportSize()!.height - 103 - mid) <= 2, `the old toast zone lies over the centre of Continue (viewport ${page.viewportSize()!.height}, centre ${mid})`);
}
const resumed = async (page: Pg) => { await page.clock.runFor(3000); await page.waitForTimeout(200); return (await page.locator('.gc-halftime-cover').count()) === 0 && (await page.locator('.gc-halftime-actions').count()) === 0; };

test('actual tap while the red card feedback is present: the part the toast used to cover and the rest of Continue both resume the match', async () => {
  for (const [label, fx] of [['the part the old toast covered (right of centre)', 0.62], ['the rest of Continue (left edge)', 0.1]] as const) {
    const { context, page } = await frozen(390, 844, 'light', 0);
    try {
      await alignHeight(page);
      const feedback = await untilFeedback(page);
      const b = (await cover(page, '.gc-halftime-actions .primary'))!;
      const x = b.left + (b.right - b.left) * fx, y = (b.top + b.bottom) / 2;
      assert.equal(b.blocked, 0, `${label}: nothing intercepts Continue (${b.blocked} of ${b.visible} points covered by ${b.blockers}; feedback now ${JSON.stringify(feedback)}, tap at ${x.toFixed(0)},${y.toFixed(0)})`);
      await page.touchscreen.tap(x, y);
      assert.equal(await resumed(page), true, `${label}: the tap at (${x.toFixed(0)}, ${y.toFixed(0)}) resumed the match while ${JSON.stringify(feedback)} was present`);
    } finally { await context.close(); }
  }
});

for (const key of ['Enter', 'Space'] as const) {
  test(`keyboard (${key}): Continue shows a visible focus ring, is not covered, and resumes the match`, async () => {
    const { context, page } = await frozen(390, 844, 'light', 0);
    try {
      await alignHeight(page); await untilFeedback(page);
      await page.keyboard.press('Tab'); await page.locator('.gc-halftime-actions .primary').focus();
      const focus = await page.evaluate(() => { const el = document.activeElement as HTMLElement, cs = getComputedStyle(el); return { onContinue: el.matches('.gc-halftime-actions .primary'), visible: el.matches(':focus-visible'), outline: `${cs.outlineStyle} ${cs.outlineWidth}`, shadow: cs.boxShadow }; });
      assert.equal(focus.onContinue, true); assert.equal(focus.visible, true, 'keyboard focus is :focus-visible');
      assert.ok((focus.outline !== 'none 0px' && !focus.outline.startsWith('none')) || focus.shadow !== 'none', `a focus indicator is drawn (${focus.outline}, ${focus.shadow})`);
      assert.equal((await cover(page, '.gc-halftime-actions .primary'))!.blocked, 0, 'the focused control is reachable');
      await page.keyboard.press(key);
      assert.equal(await resumed(page), true, `${key} resumed the match`);
    } finally { await context.close(); }
  });
}

const MATRIX = [['phone 390 light', 390, 844, 'light', 100], ['phone 390 dark', 390, 844, 'dark', 100], ['phone 390 light 200%', 390, 844, 'light', 200], ['tablet 834 light', 834, 1194, 'light', 100], ['desktop 1280 dark', 1280, 900, 'dark', 100], ['desktop 1280 light 200%', 1280, 900, 'light', 200]] as const;
for (const [label, width, height, theme, zoom] of MATRIX) {
  test(`${label}: feedback does not cover score or controls, the status and the match feed keep the red card, buttons keep 44px on touch`, async () => {
    const { context, page } = await frozen(width, height, theme, 0);
    try {
      if (zoom === 200) { await page.addStyleTag({ content: 'html { font-size: 200% !important; }' }); await page.waitForTimeout(300); }
      let scrolled = 0;
      const seen = await observe(page, async () => {
        for (const sel of ['.gc-halftime-actions .primary', '.gc-halftime-actions button:not(.primary)', '.gc-halftime-score b', '.gc-viewer-score span']) {
          const c = await cover(page, sel); if (!c || !c.visible) continue;
          assert.equal(c.feedback, 0, `${sel}: not covered by feedback`);
          if (sel.startsWith('.gc-halftime-actions')) { assert.equal(c.blocked, 0, `${sel}: reachable (covered by ${c.blockers})`); if (width < 900) assert.ok(c.bottom - c.top >= 43.5 && c.right - c.left >= 43.5, `${sel}: at least 44px (${c.right - c.left} x ${c.bottom - c.top})`); }
        }
        scrolled++;
      });
      assert.ok(seen.status, 'the red card is announced as a status'); assert.ok(seen.moments >= 6, `checked at ${seen.moments} moments with feedback present`);
      assert.equal(seen.toast, false, 'no red card toast');
      const text = await page.evaluate(() => document.body.textContent ?? '');
      assert.match(text, /sieht Rot/, 'the page names the red card');
      assert.match(await page.locator('.feed-card').innerText(), /Di Certo sieht Rot/, 'the persistent match feed (Stadionfunk) keeps the red card after the announcement is gone');
      console.log(`    ${label}: status ${seen.status}, toast ${seen.toast}, overlay ${seen.note}, checked ${seen.moments} moments`);
    } finally { await context.close(); }
  });
}

test('live region (ARIA22): the same node that was mounted empty receives the red card text once; no second status, no populated status mounted', async () => {
  const { context, page } = await frozen(390, 844, 'light', 0);
  try {
    await untilFeedback(page);
    const first = await page.evaluate(() => { const a = (window as unknown as { __announce: { mountedTexts: string[]; texts: string[]; node: Element } }).__announce; const live = document.querySelector('[data-announce="red-card"]'); return { mounts: a.mountedTexts, same: a.node === live, text: live?.textContent ?? null, attrs: [live?.getAttribute('role'), live?.getAttribute('aria-live'), live?.getAttribute('aria-atomic')], count: document.querySelectorAll('[data-announce="red-card"]').length, hidden: live ? getComputedStyle(live).position === 'absolute' && live.getBoundingClientRect().width <= 1 : false, others: [...document.querySelectorAll('[role="status"]')].filter((e) => e !== live && /Notbremse/.test(e.textContent ?? '')).length }; });
    assert.deepEqual(first.mounts, [''], 'the node was inserted empty, once, and was never re-created');
    assert.equal(first.same, true, 'the node in the page is the one that was mounted empty'); assert.equal(first.count, 1, 'exactly one red card live region');
    assert.match(first.text ?? '', /38′ · .* Notbremse.*/, 'the same node now carries the full message');
    assert.deepEqual(first.attrs, ['status', 'polite', 'true']); assert.equal(first.hidden, true, 'visually hidden');
    assert.equal(first.others, 0, 'no second status says the same thing (no double announcement)');
    // After the announcement time the text is cleared on the same node, nothing is mounted again.
    for (let i = 0; i < 40; i++) await page.clock.runFor(250);
    const after = await page.evaluate(() => { const a = (window as unknown as { __announce: { mountedTexts: string[]; texts: string[]; node: Element } }).__announce; return { mounts: a.mountedTexts.length, texts: a.texts, same: a.node === document.querySelector('[data-announce="red-card"]') }; });
    assert.equal(after.mounts, 1); assert.equal(after.same, true);
    assert.equal(after.texts.filter(Boolean).length, 1, `the message was set exactly once (${JSON.stringify(after.texts)})`); assert.equal(after.texts.at(-1), '', 'and cleared again');
  } finally { await context.close(); }
});
