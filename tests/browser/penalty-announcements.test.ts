// Penalty shoot-out dialog (Notion 42faff63-6658-813e-a2b8-d59a2f5fed97): the three direction buttons sit in a named group, and one persistently mounted polite status region
// announces each taken penalty once (outcome plus who acts next), not when the dialog opens and not on unrelated re-renders. This checks the rendered accessibility tree
// and the region's DOM updates in Chromium; it makes no claim about VoiceOver or any other screen reader. Synthetic guest, isolated browser contexts.
//   node --import tsx --test tests/browser/penalty-announcements.test.ts   (needs a build in .next)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { beginSeasonCupMatch, getStarXISelection, initialGameFeatures, normalizeGameFeatures, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { emptyPlayerStats, prepareCareerMatch } from '../../app/career-data.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.PENALTY_A11Y_PORT ?? 8867), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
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

/** A synthetic season match in the shoot-out: 2:2 after 120 minutes, 1:1 in penalties after two each, the club shoots (`home`) or keeps (`away`). */
function shootout(turn: 'home' | 'away'): GameFeatures {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the synthetic save is built field by field
  const f: any = initialGameFeatures(1000011);
  for (const p of STAR_XI_PLAYERS.filter((x) => x.potential)) f.career.players[p.id] = { ...emptyPlayerStats(), points: 200 };
  f.starXI = setBestStarXI({ ...f.starXI, formationId: '433', ownedIds: STAR_XI_PLAYERS.map((p) => p.id) }, [], { career: f.career });
  f.nextEventAt = Date.now() + 1e9; f.nextVarAt = Date.now() + 1e9; f.transferSaga.nextAt = Date.now() + 1e9;
  const start = Date.now() - 120000;
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, start, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds); prepareCareerMatch(f);
  f.cup = { ...f.cup, phase: 'penalties', homeScore: 2, awayScore: 2, penaltyHomeScore: 1, penaltyAwayScore: 1, penaltyHomeTaken: 2, penaltyAwayTaken: 2, penaltyTurn: turn, penaltyEvents: [], penaltyMessage: 'Synthetischer Test.', matchPaused: false };
  return f;
}

async function open(width: number, height: number, touch: boolean, locale: 'de' | 'en', turn: 'home' | 'away') {
  const context = await browser.newContext({ viewport: { width, height }, locale: locale === 'de' ? 'de-CH' : 'en-GB', ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.goto(BASE, { waitUntil: 'domcontentloaded' }); await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY);
  await page.evaluate(([k, v, seen, id, tut, lk, loc]) => { localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(seen, id); localStorage.setItem(tut, JSON.stringify({ status: 'done' })); localStorage.setItem(lk, loc); },
    [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features: normalizeGameFeatures(shootout(turn)), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY, locale]);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' }); await page.locator('.cup-penalty-takeover').waitFor({ timeout: 15000 }); await page.waitForTimeout(800);
  return { page, context };
}
const CASES = [['desktop 1280', 1280, 900, false], ['phone 390', 390, 844, true]] as const;
const GROUP = { de: 'Richtung wählen', en: 'Choose a direction' } as const;
const SIZES: Record<number, [number, number]> = { 1280: [211, 184], 390: [106, 142] };
type Counted = HTMLElement & { __id?: number; __adds?: number };
const press = async (page: Page, touch: boolean, how: 'keyboard' | 'pointer') => {
  const button = page.locator('.cup-penalty-goal button').first();
  if (how === 'keyboard') { await button.focus(); await page.keyboard.press('Enter'); } else if (touch) await button.tap(); else await button.click();
  await page.waitForTimeout(500);
};

for (const [label, w, h, touch] of CASES) for (const locale of ['de', 'en'] as const) for (const turn of ['home', 'away'] as const) {
  test(`direction buttons sit in a named group, one persistent polite region announces each outcome once (${label} ${locale} ${turn})`, async () => {
    const { page, context } = await open(w, h, touch, locale, turn);
    try {
      const snap = await page.locator('.cup-penalty-takeover').ariaSnapshot();
      assert.match(snap, new RegExp(`group "${GROUP[locale]}"`), `the direction buttons are in a group named "${GROUP[locale]}"\n${snap}`);
      assert.equal((snap.match(/- button "/g) ?? []).length, 3, 'three direction buttons, labels unchanged');
      assert.equal(await page.locator('.cup-penalty-goal[role="group"] button').count(), 3);
      // Exactly one live region in the dialog, polite, atomic, empty on open (nothing is announced when the dialog appears).
      const region = page.locator('.cup-penalty-takeover [role="status"]');
      assert.equal(await region.count(), 1, 'exactly one status region');
      assert.deepEqual(await region.evaluate((e) => [e.getAttribute('aria-live'), e.getAttribute('aria-atomic'), (e.textContent ?? '').trim()]), ['polite', 'true', ''], 'polite, atomic and empty when the dialog opens');
      // Visual layout is untouched: the region is out of flow, the buttons keep their size, the dialog does not scroll.
      assert.equal(await region.evaluate((e) => getComputedStyle(e).position), 'absolute');
      const box = await page.locator('.cup-penalty-goal button').first().boundingBox(); const [bw, bh] = SIZES[w];
      assert.ok(Math.abs(box!.width - bw) < 2 && Math.abs(box!.height - bh) < 2, `button ${box!.width}x${box!.height} stays ${bw}x${bh}`);
      assert.equal(await page.locator('.cup-penalty-takeover').evaluate((e) => e.scrollHeight <= e.clientHeight + 1), true, 'the dialog does not scroll');
      // Count real announcements: the element stays the same and every taken penalty adds exactly one new child.
      await page.evaluate(() => { const r = document.querySelector('.cup-penalty-takeover [role="status"]') as Counted; r.__id = 7; r.__adds = 0; new MutationObserver((records) => { for (const m of records) if (m.addedNodes.length) r.__adds = (r.__adds ?? 0) + 1; }).observe(r, { childList: true, subtree: true, characterData: true }); });
      await page.waitForTimeout(3000); // unrelated ticks and re-renders must not replay anything
      const idle = await region.evaluate((e) => [(e as Counted).__adds, (e.textContent ?? '').trim()]);
      assert.deepEqual(idle, [0, ''], `nothing is announced without a penalty (${JSON.stringify(idle)})`);
      for (const [i, how] of (['keyboard', 'pointer'] as const).entries()) {
        await press(page, touch, how);
        const state = await region.evaluate((e) => ({ id: (e as Counted).__id, adds: (e as Counted).__adds, text: (e.textContent ?? '').trim() }));
        const visible = await page.evaluate(() => ({ message: (document.querySelector('.cup-penalty-prompt p') as HTMLElement).textContent!.trim(), role: (document.querySelector('.cup-penalty-prompt > span') as HTMLElement).textContent!.trim() }));
        assert.equal(state.id, 7, 'the very same region element persists');
        assert.equal(state.adds, i + 1, `exactly one announcement after press ${i + 1} (${how})`);
        assert.ok(state.text.includes(visible.message) && state.text.includes(visible.role), `the announcement carries the outcome and the next role: "${state.text}" vs "${visible.message}" / "${visible.role}"`);
        assert.ok(state.text.length < 220, 'concise');
      }
      await page.waitForTimeout(2500);
      assert.equal(await region.evaluate((e) => (e as Counted).__adds), 2, 'no replay on later ticks');
    } finally { await context.close(); }
  });
}

test('focus order, ring and focus position are unchanged after a penalty', async () => {
  const { page, context } = await open(1280, 900, false, 'de', 'home');
  try {
    const where = () => page.evaluate(() => { const e = document.activeElement as HTMLElement; return { text: (e.textContent ?? '').trim().replace(/\s+/g, ' '), ring: `${getComputedStyle(e).outlineStyle} ${getComputedStyle(e).outlineWidth}`, inGroup: Boolean(e.closest('.cup-penalty-goal')) }; });
    const first = await where(); assert.ok(first.inGroup && first.ring === 'solid 3px', `focus starts on the first direction with the app ring (${JSON.stringify(first)})`);
    const order: string[] = [first.text]; for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); order.push((await where()).text); }
    assert.deepEqual(order.map((t) => t.split(' ')[0].slice(0, 1)), ['↙', '↓', '↘', '↙'], `focus cycles left, centre, right, back to left (${order.join(' | ')})`);
    await page.keyboard.press('Enter'); await page.waitForTimeout(500);
    const after = await where(); assert.ok(after.inGroup && after.ring === 'solid 3px', `focus stays on a direction button after the penalty (${JSON.stringify(after)})`);
  } finally { await context.close(); }
});
