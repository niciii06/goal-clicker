// Special card growth through a real, completed Solo match (Notion 41daff63-6658-812f-8b2e-d96d2e9e0765), Chromium only, isolated synthetic guest save.
// The save is seeded BEFORE the kickoff (Champ Simu fielded with four career points, optionally a legacy growth baseline); the match is started with the real
// "Match starten" button and played to the final whistle by the app itself while the page clock runs forward (only the halftime button is pressed, as a player would).
// The result, the points and the OVR are never seeded or patched: the app writes them. No claim about WebKit, Safari or VoiceOver.
//   node --import tsx --test --test-concurrency=1 tests/browser/special-card-growth-match.test.ts   (needs a build in .next; two plays of about two minutes each)
/* eslint-disable @typescript-eslint/no-explicit-any -- evaluated page results are plain objects */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { beginSeasonCupMatch, getStarXIPlayer, getStarXISelection, normalizeGameFeatures, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import { emptyPlayerStats, getCareerCard, prepareCareerMatch } from '../../app/career-data.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.SPECIAL_GROWTH_MATCH_PORT ?? 8888), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3', SIMU = 'star-champ-simu', T0 = 1_900_000_000_000;
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, any>;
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

const readSave = (page: Page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), SAVE_KEY) as Promise<any>;
function seedFeatures(now: number, base: number) {
  const f: any = normalizeGameFeatures(structuredClone(baseSave.features));
  const pool = STAR_XI_PLAYERS.filter((p) => !p.isCustom && !p.potential && p.cardType !== 'icon').sort((a, b) => a.rating - b.rating).slice(0, 40);
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: [SIMU, ...pool.map((p) => p.id)], pinnedPlayerIds: [SIMU] });
  const control = f.starXI.lineupIds.find((id: string) => id && id !== SIMU)!;
  f.career.players[SIMU] = { ...emptyPlayerStats(), appearances: 4, points: base + 4, minutes: 360, ratedMatches: 4 };
  if (base) f.career.growthBase[SIMU] = { points: base };
  f.career.players[control] = { ...emptyPlayerStats(), appearances: 4, points: 4, minutes: 360, ratedMatches: 4 };
  f.nextEventAt = now + 1e12; f.nextVarAt = now + 1e12; f.transferSaga.nextAt = now + 1e12;
  return { features: normalizeGameFeatures(f), control };
}
type Outcome = 'draw' | 'win' | 'loss';
const outcomeOf = (home: number, away: number): Outcome => (home === away ? 'draw' : home > away ? 'win' : 'loss');
const POINTS: Record<Outcome, number> = { draw: 1, win: 3, loss: 0 };
/** Buttons a player presses to get past a pause of the live match: halftime, an injury pause without a substitution, a generic pause, extra time. */
const PAUSE_BUTTONS = [/Zweite Halbzeit/, /Ohne Wechsel weiterspielen/, /Weiterspielen/, /Verlängerung starten/, /Zweite Hälfte der Verlängerung/];
const MAX_STEPS = 520; // one fake second each: a season match needs about 215 of them with its pauses
/**
 * Plays one Solo season match with the real UI, from a tightly controlled start: the page clock is installed and PAUSED before the page loads, so the only time that passes
 * is the one this helper adds (one second per step, the interval of the app's own match timer); Math.random is a constant. The match is seeded by its kickoff time, so one
 * `kick` is one reproducible match. A harness failure (the match did not finish and persist) throws with the state it stopped in; the points are never looked at before
 * exactly one match is recorded, and the expected result class is asserted explicitly.
 */
async function playSolo(kick: number, expected: Outcome, base = 0) {
  const now = T0 + kick * 100_003, { features, control } = seedFeatures(now, base);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  try {
    const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn; Math.random = () => 0.5;');
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.evaluate(([k, v, sk, sv, tk]) => { localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(sk, sv); localStorage.setItem(tk, JSON.stringify({ status: 'done' })); },
      [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features, lastSaved: now }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY] as string[]);
    await page.clock.install({ time: now }); await page.clock.pauseAt(now + 1000);
    await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' }); await page.clock.runFor(1500);
    await page.getByRole('button', { name: /^Spiele/ }).first().click(); await page.clock.runFor(1000);
    const start = (await readSave(page)).features;
    assert.equal(start.cup.active, false); assert.equal(start.career.processedMatchIds.length, 0); assert.equal(start.career.players[SIMU].points, base + 4);
    await page.locator('.competition-card-action').first().click();
    await page.waitForTimeout(400); // React commits the kickoff and registers its one second timer at the kickoff time
    const pauses: string[] = []; let finished = false, last: any = null;
    for (let step = 0; step < MAX_STEPS && !finished; step++) {
      await page.clock.runFor(1000); await page.waitForTimeout(20);
      if (step % 5 !== 4) continue;
      last = (await readSave(page)).features;
      if (!last.cup.active && last.cup.matchStartedAt) { finished = true; break; }
      for (const name of PAUSE_BUTTONS) { const button = page.getByRole('button', { name }); if (await button.count()) { pauses.push(`${step}:${name.source}`); await button.first().click().catch(() => undefined); await page.waitForTimeout(150); break; } }
    }
    if (!finished) throw new Error(`HARNESS FAILURE: the match did not finish within ${MAX_STEPS} steps; stopped in ${JSON.stringify({ phase: last?.cup.phase, active: last?.cup.active, paused: last?.cup.matchPaused, timedPause: last?.cup.timedPause?.kind, injury: Boolean(last?.cup.lastInjury), score: [last?.cup.homeScore, last?.cup.awayScore], pauses })}`);
    await page.clock.runFor(3000); await page.waitForTimeout(300);
    const after = (await readSave(page)).features;
    // Exactly one match is processed and persisted BEFORE any points are looked at.
    assert.equal(after.cup.active, false, 'the match is over'); assert.equal(after.career.processedMatchIds.length, 1, 'exactly one match processed'); assert.equal(after.career.reports.length, 1); assert.equal(after.seasonMode.matchday, 1);
    assert.deepEqual([after.career.reports[0].homeScore, after.career.reports[0].awayScore], [after.cup.homeScore, after.cup.awayScore], 'the saved report is the match that was played');
    assert.equal(after.cup.penaltyEvents.length, 0, 'decided in the 90 minutes');
    const score = [after.cup.homeScore, after.cup.awayScore] as const, outcome = outcomeOf(score[0], score[1]);
    assert.equal(outcome, expected, `kickoff ${kick} is documented as a ${expected} but ended ${score.join(':')}: the harness is no longer deterministic`);
    await page.reload({ waitUntil: 'networkidle' }); await page.clock.runFor(1500);
    const reloaded = (await readSave(page)).features;
    assert.equal(reloaded.career.processedMatchIds.length, 1, 'the reload kept exactly one processed match');
    const panel = async (id: string) => {
      await page.getByRole('button', { name: /^Karriere/ }).first().click(); await page.clock.runFor(1500);
      const sel = page.getByRole('combobox', { name: 'Karrierespieler wählen' }).first(); await sel.scrollIntoViewIfNeeded(); await sel.selectOption(id); await page.clock.runFor(500);
      return page.evaluate(() => { const g = document.querySelector('.career-growth'); return { growth: Boolean(g), tiles: document.querySelectorAll('.career-milestone-card').length, values: g ? [...g.querySelectorAll('.career-growth-values > div')].map((d) => (d.textContent ?? '').replace(/\s+/g, ' ').trim()) : [], status: g?.querySelector('.career-growth-status')?.textContent ?? '' }; });
    };
    const simuPanel = await panel(SIMU), controlPanel = await panel(control);
    const next: any = normalizeGameFeatures(structuredClone(reloaded)); next.cup = beginSeasonCupMatch(next.cup, next.seasonMode, now + 1e6, getStarXISelection(next.starXI.ownedIds, next.starXI.lineupIds), next.starXI.formationPositions, next.starXI.lineupIds, next.starXI.benchIds); prepareCareerMatch(next);
    return { start, after, reloaded, control, simuPanel, controlPanel, score, outcome, pauses, nextGrowth: next.cup.careerGrowth?.[SIMU], nextRating: getCareerCard(next.career, getStarXIPlayer(SIMU)!).growth!.rating };
  } finally { await context.close(); }
}

// Documented kickoff times (kick n = T0 + n * 100003 ms) and the result each one produces with this harness; the scan that found them is in the PR notes.
const DRAW_KICK = 10, WIN_KICK = 2;

test('Solo: Champ Simu with 4 points plays a real draw: 4+1=5, OVR 80 to 81, growth instead of milestones, no inflation after reload', { timeout: 240000 }, async () => {
  const r = await playSolo(DRAW_KICK, 'draw');
  assert.equal(r.after.career.players[SIMU].points, 5, '4 + 1 draw point'); assert.equal(r.after.career.players[SIMU].appearances, 5);
  assert.equal(r.after.cup.careerGrowth?.[SIMU], 0, 'the match itself was played at 80');
  assert.deepEqual(r.after.career.milestoneCards[SIMU] ?? [], [], 'no standard milestone card for the special card');
  assert.deepEqual(r.after.career.growthBase[SIMU], { points: 0 }, 'growthBase untouched');
  assert.equal(r.after.career.players[r.control].points, 5, 'an ordinary card gets the same result points');
  assert.deepEqual(r.reloaded.career.players[SIMU], r.after.career.players[SIMU], 'a reload adds nothing');
  assert.equal(r.simuPanel.growth, true); assert.equal(r.simuPanel.tiles, 0); assert.deepEqual(r.simuPanel.values.map((v: string) => v.replace(/\D+/g, ' ').trim()), ['81', '80', '100', '5']);
  assert.match(r.simuPanel.status, /OVR 81 · Potenzial 100 · noch 5 Punkte bis 82/);
  assert.equal(r.controlPanel.growth, false); assert.ok(r.controlPanel.tiles > 0, 'the ordinary card keeps its milestone tiles');
  assert.equal(r.nextGrowth, 1); assert.equal(r.nextRating, 81, 'the next kickoff plays at 81');
});

test('Solo: a legacy growth baseline with a real win: 54 total points, 57 after the match, 7 since the baseline, OVR 81', { timeout: 240000 }, async () => {
  const r = await playSolo(WIN_KICK, 'win', 50);
  assert.equal(r.start.career.players[SIMU].points, 54); assert.equal(r.after.career.players[SIMU].points, 54 + POINTS.win, '54 + 3 for the win'); assert.equal(r.after.career.players[SIMU].appearances, 5);
  assert.deepEqual(r.after.career.growthBase[SIMU], { points: 50 }, 'the legacy baseline is untouched');
  assert.deepEqual(r.reloaded.career.players[SIMU], r.after.career.players[SIMU], 'a reload adds nothing');
  assert.equal(getCareerCard(r.reloaded.career, getStarXIPlayer(SIMU)!).growth!.rating, 81);
  assert.equal(r.simuPanel.growth, true); assert.deepEqual(r.simuPanel.values.map((v: string) => v.replace(/\D+/g, ' ').trim()), ['81', '80', '100', '7'], 'the panel shows the 7 points since the baseline');
  assert.match(r.simuPanel.status, /OVR 81 · Potenzial 100 · noch 3 Punkte bis 82/);
  assert.equal(r.controlPanel.growth, false);
});
