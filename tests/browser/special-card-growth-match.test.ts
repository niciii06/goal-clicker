// Special card growth through a real, completed Solo match (Notion 41daff63-6658-812f-8b2e-d96d2e9e0765), Chromium only, isolated synthetic guest save.
// The save is seeded BEFORE the kickoff (Champ Simu fielded with four career points, optionally a legacy growth baseline); the match is started with the real
// "Match starten" button and played to the final whistle by the app itself while the page clock runs forward (only the halftime button is pressed, as a player would).
// The result, the points and the OVR are never seeded or patched: the app writes them. No claim about WebKit, Safari or VoiceOver.
//   node --import tsx --test --test-concurrency=1 tests/browser/special-card-growth-match.test.ts   (needs a build in .next)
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
/** Plays one Solo season match with the real UI. The match is seeded by its kickoff time, so a different `kick` is a different, reproducible match. */
async function playSolo(kick: number, base = 0) {
  const now = T0 + kick * 100_003, { features, control } = seedFeatures(now, base);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'de-CH' });
  try {
    const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn; Math.random = () => 0.5;');
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.evaluate(([k, v, sk, sv, tk]) => { localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(sk, sv); localStorage.setItem(tk, JSON.stringify({ status: 'done' })); },
      [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features, lastSaved: now }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY] as string[]);
    await page.clock.install({ time: now });
    await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' }); await page.clock.runFor(1500);
    await page.getByRole('button', { name: /^Spiele/ }).first().click(); await page.clock.runFor(1000);
    const start = (await readSave(page)).features;
    await page.locator('.competition-card-action').first().click(); await page.clock.runFor(1500);
    for (let i = 0; i < 200; i++) {
      await page.clock.runFor(4000);
      const s = (await readSave(page)).features; if (!s.cup.active && s.cup.matchStartedAt) break;
      const half = page.getByRole('button', { name: /Zweite Halbzeit/ }); if (await half.count()) await half.first().click().catch(() => undefined);
    }
    await page.clock.runFor(3000);
    const after = (await readSave(page)).features;
    await page.reload({ waitUntil: 'networkidle' }); await page.clock.runFor(1500);
    const reloaded = (await readSave(page)).features;
    const panel = async (id: string) => {
      await page.getByRole('button', { name: /^Karriere/ }).first().click(); await page.clock.runFor(1500);
      const sel = page.getByRole('combobox', { name: 'Karrierespieler wählen' }).first(); await sel.scrollIntoViewIfNeeded(); await sel.selectOption(id); await page.clock.runFor(500);
      return page.evaluate(() => { const g = document.querySelector('.career-growth'); return { growth: Boolean(g), tiles: document.querySelectorAll('.career-milestone-card').length, values: g ? [...g.querySelectorAll('.career-growth-values > div')].map((d) => (d.textContent ?? '').replace(/\s+/g, ' ').trim()) : [], status: g?.querySelector('.career-growth-status')?.textContent ?? '' }; });
    };
    const simuPanel = await panel(SIMU), controlPanel = await panel(control);
    const next: any = normalizeGameFeatures(structuredClone(reloaded)); next.cup = beginSeasonCupMatch(next.cup, next.seasonMode, now + 1e6, getStarXISelection(next.starXI.ownedIds, next.starXI.lineupIds), next.starXI.formationPositions, next.starXI.lineupIds, next.starXI.benchIds); prepareCareerMatch(next);
    return { start, after, reloaded, control, simuPanel, controlPanel, score: [after.cup.homeScore, after.cup.awayScore] as const, nextGrowth: next.cup.careerGrowth?.[SIMU], nextRating: getCareerCard(next.career, getStarXIPlayer(SIMU)!).growth!.rating, penalties: after.cup.penaltyEvents.length };
  } finally { await context.close(); }
}
const points = (r: { score: readonly [number, number] }) => (r.score[0] === r.score[1] ? 1 : r.score[0] > r.score[1] ? 3 : 0);

test('Solo: Champ Simu with 4 points plays a real match; a draw gives 4+1=5 and OVR 81, growth instead of milestones, no inflation after reload', { timeout: 600000 }, async () => {
  let r: Awaited<ReturnType<typeof playSolo>> | undefined;
  for (let kick = 1; kick <= 4 && !r; kick++) { const c = await playSolo(kick); if (c.score[0] === c.score[1] && !c.penalties) r = c; }
  assert.ok(r, 'a kickoff time with a draw exists within four tries');
  assert.equal(r!.start.career.players[SIMU].points, 4); assert.equal(r!.start.career.processedMatchIds.length, 0); assert.equal(r!.start.cup.active, false);
  assert.equal(r!.after.career.players[SIMU].points, 5, '4 + 1 draw point'); assert.equal(r!.after.career.players[SIMU].appearances, 5); assert.equal(r!.after.career.processedMatchIds.length, 1);
  assert.equal(r!.after.cup.careerGrowth?.[SIMU], 0, 'the match itself was played at 80');
  assert.deepEqual(r!.after.career.milestoneCards[SIMU] ?? [], [], 'no standard milestone card for the special card');
  assert.deepEqual(r!.after.career.growthBase[SIMU], { points: 0 }, 'growthBase untouched');
  assert.equal(r!.after.career.players[r!.control].points, 5, 'an ordinary card gets the same result points');
  assert.deepEqual(r!.reloaded.career.players[SIMU], r!.after.career.players[SIMU], 'a reload adds nothing'); assert.equal(r!.reloaded.career.processedMatchIds.length, 1);
  assert.equal(r!.simuPanel.growth, true); assert.equal(r!.simuPanel.tiles, 0); assert.deepEqual(r!.simuPanel.values.map((v: string) => v.replace(/\D+/g, ' ').trim()), ['81', '80', '100', '5']);
  assert.match(r!.simuPanel.status, /OVR 81 · Potenzial 100 · noch 5 Punkte bis 82/);
  assert.equal(r!.controlPanel.growth, false); assert.ok(r!.controlPanel.tiles > 0, 'the ordinary card keeps its milestone tiles');
  assert.equal(r!.nextGrowth, 1); assert.equal(r!.nextRating, 81, 'the next kickoff plays at 81');
});

test('Solo: a win or loss adds 3 or 0, and a legacy growth baseline counts only the points since the baseline', { timeout: 900000 }, async () => {
  const plain = await playSolo(5); const expected = 4 + points(plain);
  assert.equal(plain.after.career.players[SIMU].points, expected, `${plain.score.join(':')}`); assert.equal(plain.reloaded.career.players[SIMU].points, expected);
  assert.equal(getCareerCard(plain.reloaded.career, getStarXIPlayer(SIMU)!).growth!.rating, 80 + Math.floor(expected / 5));
  const legacy = await playSolo(6, 50); const expectedLegacy = 54 + points(legacy);
  assert.equal(legacy.after.career.players[SIMU].points, expectedLegacy); assert.deepEqual(legacy.after.career.growthBase[SIMU], { points: 50 });
  const since = expectedLegacy - 50; assert.equal(getCareerCard(legacy.reloaded.career, getStarXIPlayer(SIMU)!).growth!.rating, 80 + Math.floor(since / 5));
  assert.equal(legacy.simuPanel.values[3]?.replace(/\D+/g, ''), String(since), 'the panel shows the points since the baseline');
});
