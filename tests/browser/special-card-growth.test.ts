// Career page, milestone area of a special card (Notion 41daff63-6658-812f-8b2e-d96d2e9e0765). A special card grows through its own match points (80 to 100) and collects no
// milestones, so the area shows its growth (current, start, maximum, match points, rest to the next level, "maximum reached" in words, the rule as visible text) and not the nine ordinary
// milestone tiles. An ordinary card keeps its tiles. Synthetic isolated saves, Chromium only; no claim about WebKit, Safari or VoiceOver.
//   node --import tsx --test --test-concurrency=1 tests/browser/special-card-growth.test.ts   (needs a build in .next)
/* eslint-disable @typescript-eslint/no-explicit-any -- evaluated page results are plain objects */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { getStarXIPlayer, initialGameFeatures, normalizeGameFeatures, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import { emptyPlayerStats } from '../../app/career-data.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.SPECIAL_GROWTH_PORT ?? 8887), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
const SPECIAL = getStarXIPlayer('star-champ-simu')!, ORDINARY = STAR_XI_PLAYERS.find((p) => !p.isCustom && !p.potential && p.cardType !== 'icon')!;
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

function fixture(points: number, base = 0) {
  const f: any = initialGameFeatures(1000011);
  f.starXI.ownedIds = [...new Set([...f.starXI.ownedIds, SPECIAL.id, ORDINARY.id])];
  f.career.players[SPECIAL.id] = { ...emptyPlayerStats(), appearances: 2, assists: 1, points, minutes: 180, ratedMatches: 2 };
  f.career.players[ORDINARY.id] = { ...emptyPlayerStats(), appearances: 2, assists: 1, minutes: 180, ratedMatches: 2 };
  if (base) f.career.growthBase[SPECIAL.id] = { points: base };
  return f;
}
async function open(points: number, opts: { locale?: 'de' | 'en'; width?: number; height?: number; scheme?: 'light' | 'dark'; base?: number; fontPercent?: number } = {}) {
  const { locale = 'de', width = 1280, height = 900, scheme = 'light', base = 0, fontPercent = 100 } = opts;
  const context = await browser.newContext({ viewport: { width, height }, locale: locale === 'en' ? 'en-GB' : 'de-CH', colorScheme: scheme, ...(width < 900 ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(([k, v, sk, sv, tk, lk, lv]) => { localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(sk, sv); localStorage.setItem(tk, JSON.stringify({ status: 'done' })); localStorage.setItem(lk, lv); },
    [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features: normalizeGameFeatures(fixture(points, base)), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY, locale] as string[]);
  await page.goto(`${BASE}/karriere`, { waitUntil: 'networkidle' });
  // Large text: every text token of the app is scaled (the app sizes its text by these tokens, not by rem), as Dynamic Type at a large setting would.
  if (fontPercent !== 100) await page.addStyleTag({ content: `:root { ${Object.entries({ caption2: 11, caption: 12, footnote: 13, subhead: 15, callout: 16, body: 17, title3: 20, title2: 22, title1: 28, large: 34 }).map(([k, v]) => `--text-${k}: ${v * fontPercent / 100}px !important;`).join(' ')} }` });
  await page.waitForTimeout(800);
  return { page, context };
}
const picker = (page: Page, locale: 'de' | 'en') => page.getByRole('combobox', { name: locale === 'en' ? 'Choose career player' : 'Karrierespieler wählen' });
async function choose(page: Page, id: string, locale: 'de' | 'en' = 'de') { const sel = picker(page, locale).first(); await sel.scrollIntoViewIfNeeded(); await sel.selectOption(id); await page.waitForTimeout(250); }
/** What the milestone area shows right now. */
const AREA = () => (() => {
  const grid = document.querySelector('.career-growth, .career-milestone-grid'), sec = grid?.closest('section');
  if (!sec) return null;
  const g = sec.querySelector('.career-growth');
  const val = (label: RegExp) => { const dt = [...sec.querySelectorAll('.career-growth-values dt')].find((e) => label.test(e.textContent ?? '')); return dt ? (dt.nextElementSibling?.textContent ?? '').replace(/\s+/g, ' ').trim() : null; };
  return { eyebrow: sec.querySelector('.eyebrow')?.textContent ?? '', tiles: sec.querySelectorAll('.career-milestone-card').length, growth: Boolean(g),
    values: g ? [...sec.querySelectorAll('.career-growth-values > div')].map((d) => (d.textContent ?? '').replace(/\s+/g, ' ').trim()) : [], current: val(/^(Aktuell|Current)$/), start: val(/^Start$/), cap: val(/^Maximum$/), points: val(/^(Matchpunkte|Match points)$/),
    status: g?.querySelector('.career-growth-status')?.textContent?.trim() ?? '', levels: g?.querySelector(':scope > small')?.textContent?.trim() ?? '', rules: g?.querySelector('.career-growth-rules')?.textContent?.trim() ?? '',
    progress: g ? { max: (g.querySelector('progress') as HTMLProgressElement).max, value: (g.querySelector('progress') as HTMLProgressElement).value } : null,
    overflow: document.documentElement.scrollWidth - innerWidth, clipped: g ? [...g.querySelectorAll('dt, dd, p, small')].filter((e) => e.scrollWidth > e.clientWidth + 1).length : 0,
    outside: g ? [...g.querySelectorAll('.career-growth-values > div')].filter((d) => { const a = d.getBoundingClientRect(), b = g.getBoundingClientRect(); return a.left < b.left - 1 || a.right > b.right + 1; }).length : 0 };
})();

const GROWTH_CASES: [number, string, string, string, string][] = [
  // points, current, status (de), levels (de), points shown
  [0, '80', 'noch 5 Punkte bis 81', '0 von 20 Stufen erreicht', '0'],
  [45, '89', 'noch 5 Punkte bis 90', '9 von 20 Stufen erreicht', '45'],
  [100, '100', 'Maximales Potenzial erreicht', '20 von 20 Stufen erreicht', '100'],
  [130, '100', 'Maximales Potenzial erreicht', '20 von 20 Stufen erreicht', '130'],
];
for (const [points, current, status, levels, shown] of GROWTH_CASES) {
  test(`Champ Simu with ${points} match points shows growth instead of the milestone tiles (DE)`, async () => {
    const { page, context } = await open(points);
    try {
      await choose(page, SPECIAL.id);
      const a = await page.evaluate(AREA) as Record<string, any>; 
      assert.equal(a.tiles, 0, 'no ordinary milestone tile'); assert.equal(await page.locator('.career-milestone-grid').count(), 0); assert.equal(a.growth, true);
      assert.match(a.eyebrow, /SPEZIALKARTEN-ENTWICKLUNG/, 'a clear heading');
      assert.match(a.current, new RegExp(`^${current}\\b`)); assert.match(a.start, /^80\b/); assert.match(a.cap, /^100\b/); assert.match(a.points, new RegExp(`^${shown}$`));
      assert.ok(a.status.includes(status), `status "${a.status}"`); assert.equal(a.levels, levels);
      assert.deepEqual(a.progress, { max: 20, value: Number(levels.split(' ')[0]) });
      assert.match(a.rules, /^Spezialkarten wachsen/, 'the established German term'); assert.match(a.rules, /Sieg 3, Unentschieden 1, Niederlage 0/, 'the rule is visible text, not a title only'); assert.match(a.rules, /Alle 5 Punkte \+1 OVR/);
      if (points >= 100) assert.match(a.status, /★/, 'the maximum is in words and a star, not colour only');
      assert.equal(a.values.length, 4); assert.equal(a.overflow, 0); assert.equal(a.clipped, 0); assert.equal(a.outside, 0);
    } finally { await context.close(); }
  });
}
test('English: the same values, heading, rule and maximum', async () => {
  const { page, context } = await open(45, { locale: 'en' });
  try {
    await choose(page, SPECIAL.id, 'en');
    const a = await page.evaluate(AREA) as Record<string, any>; 
    assert.equal(a.tiles, 0); assert.equal(await page.locator('select[aria-label="Choose career player"]').count(), 1, 'neutral English picker name'); assert.match(a.eyebrow, /SPECIAL CARD GROWTH/); assert.match(a.current, /^89\b/); assert.match(a.start, /^80\b/); assert.match(a.cap, /^100\b/); assert.equal(a.points, '45');
    assert.match(a.status, /5 points to 90/); assert.equal(a.levels, '9 of 20 levels reached'); assert.match(a.rules, /win 3, draw 1, loss 0/); assert.doesNotMatch(JSON.stringify(a), /Spezial|Stufen|Matchpunkte/);
  } finally { await context.close(); }
  const max = await open(130, { locale: 'en' });
  try { await choose(max.page, SPECIAL.id, 'en'); const a = await max.page.evaluate(AREA) as Record<string, any>; assert.match(a.status, /★ Maximum potential reached: OVR 100/); assert.equal(a.current.match(/^\d+/)![0], '100'); } finally { await max.context.close(); } 
});
test('with a growth baseline the shown points and the start value are the ones since the baseline (legacy save)', async () => {
  // growthBase 50: 70 total points are 20 since the baseline, 4 levels, 84. The card starts at its own 80 again.
  const { page, context } = await open(70, { base: 50 });
  try {
    await choose(page, SPECIAL.id);
    const a = await page.evaluate(AREA) as Record<string, any>; 
    assert.equal(a.points, '20'); assert.match(a.current, /^84\b/); assert.match(a.start, /^80\b/); assert.ok(a.status.includes('noch 5 Punkte bis 85'), a.status); assert.equal(a.levels, '4 von 20 Stufen erreicht');
  } finally { await context.close(); }
});
test('control: an ordinary card keeps its nine milestone tiles, and switching back and forth leaves no stale state', async () => {
  const { page, context } = await open(45);
  try {
    await choose(page, ORDINARY.id);
    let a = await page.evaluate(AREA) as Record<string, any>; 
    assert.equal(a.tiles, 9); assert.equal(a.growth, false); assert.match(a.eyebrow, /MEILENSTEINE/); assert.equal(await page.locator('.career-growth').count(), 0);
    const ovr = await page.locator('.career-milestone-card > b').allTextContents(); assert.ok(ovr.every((t) => Number.parseInt(t) > ORDINARY.rating), `tiles show the standard bonus values (${ovr.join(',')})`);
    await choose(page, SPECIAL.id); a = await page.evaluate(AREA) as Record<string, any>; assert.equal(a.tiles, 0); assert.equal(a.growth, true);
    await choose(page, ORDINARY.id); a = await page.evaluate(AREA) as Record<string, any>; assert.equal(a.tiles, 9); assert.equal(a.growth, false);
  } finally { await context.close(); }
});
for (const [label, width, height, fontPercent] of [['phone 390', 390, 844, 100], ['phone 390 large text 200%', 390, 844, 200], ['desktop 1280 large text 200%', 1280, 900, 200]] as const) for (const scheme of ['light', 'dark'] as const) {
  test(`layout without overflow or clipping (${label}, ${scheme})`, async () => {
    const { page, context } = await open(100, { width, height, scheme, fontPercent });
    try {
      await choose(page, SPECIAL.id);
      const a = await page.evaluate(AREA) as Record<string, any>; 
      assert.equal(a.growth, true); assert.equal(a.overflow, 0, 'no horizontal page overflow'); assert.equal(a.clipped, 0, 'no clipped text'); assert.equal(a.outside, 0, 'every value stays inside the card');
      const fs = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.career-growth-status')!).fontSize)); assert.ok(fs >= 16 * (fontPercent / 100) - .5, `readable status (${fs}px)`);
    } finally { await context.close(); }
  });
}
test('focus: the player picker keeps the visible app ring and focus after a change, the growth block adds no tab stop', async () => {
  const { page, context } = await open(45);
  try {
    const sel = picker(page, 'de').first(); await sel.scrollIntoViewIfNeeded(); await sel.focus(); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(300);
    const state = await page.evaluate(() => { const e = document.activeElement as HTMLElement, cs = getComputedStyle(e); return { tag: e.tagName, ring: `${cs.outlineStyle} ${cs.outlineWidth}`, label: e.getAttribute('aria-label') }; });
    assert.equal(state.tag, 'SELECT'); assert.match(state.ring, /^(solid|auto) [1-9]/, `a visible focus ring (${state.ring})`);
    await choose(page, SPECIAL.id);
    assert.equal(await page.locator('.career-growth :is(a[href],button,input,select,textarea,[tabindex]):not([tabindex="-1"])').count(), 0, 'no extra tab stop inside the growth block');
    // The picker is shared by the growth view and the milestone tiles, so its name is neutral and stays the same when the card type changes.
    assert.equal(await sel.getAttribute('aria-label'), 'Karrierespieler wählen'); await choose(page, ORDINARY.id); assert.equal(await sel.getAttribute('aria-label'), 'Karrierespieler wählen'); assert.equal(await page.locator('.career-growth').count(), 0); await choose(page, SPECIAL.id);
    assert.equal(await page.locator('.career-growth').getAttribute('role'), 'group'); assert.match((await page.locator('.career-growth').getAttribute('aria-label')) ?? '', /Entwicklung von Champ Simu/);
  } finally { await context.close(); }
});
