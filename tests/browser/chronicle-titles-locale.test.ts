// Clubgeschichte, Titel auf Englisch im echten Spiel (Produktionsbuild, next start), nur ein synthetischer Gastspielstand. Run by hand after
// npm run build, not part of npm run test:browser:
//   node --import tsx --test --test-concurrency=1 tests/browser/chronicle-titles-locale.test.ts
// Meistertitel einer Liga erscheinen auf Englisch übersetzt («Chaosliga champions», «League 15 champions»), der Pokal eines gewonnenen
// Turniers wie im Trophäenraum («Stadium Cup»); Hall of Fame, eigene und unbekannte Titel bleiben, Deutsch Zeichen für Zeichen. Gewechselt wird mit der echten Sprachwahl im Club, zurück in die Karriere ohne
// Neuladen, danach Neuladen. Die gespeicherten Titel im Spielstand bleiben bei jedem Schritt gleich.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { initialGameFeatures, normalizeGameFeatures } from '../../app/feature-data.ts';
import { recordChronicleSeason, recordChronicleTournamentTitle } from '../../app/club-chronicle.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';

const PORT = Number(process.env.CHRONICLE_PORT ?? 8833), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
const DE = ['Meister Chaosliga', 'Meisterschaft der Herzen', 'Stadionpokal', 'Hall of Fame', 'Meister Liga 15', 'Meister Chaosliga'];
const EN = ['Meister Chaosliga', 'Meisterschaft der Herzen', 'Stadium Cup', 'Hall of Fame', 'League 15 champions', 'Chaosliga champions'];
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

/** The same titles as tests/club-chronicle.test.ts: two league champions, Hall of Fame, a tournament, a custom and an unknown title. */
function features() {
  const f = initialGameFeatures(Date.UTC(2026, 10, 9, 12));
  const row = (id: string, name: string) => ({ id, name, played: 10, points: 25, wins: 8, draws: 1, losses: 1, goalsFor: 30, goalsAgainst: 8 });
  const season = (id: string, leagueLabel: string, seasonOutcome: string, at: number) => recordChronicleSeason(f, { id, season: 1, topScorer: null, bestPlayerId: null, at, leagueLabel, entry: { seasonOutcome, division: 1, finalTable: [row('club', f.club.name), row('o1', 'FC Rivalen')] } as never });
  const start = Date.UTC(2026, 10, 9, 12);
  season('s-chaos', 'Chaosliga', 'promoted', start + 1000);
  season('s-liga', 'Liga 15', 'promoted', start + 2000);
  season('s-hof', 'Liga 1', 'hall-of-fame', start + 3000);
  recordChronicleTournamentTitle(f, 'run-1', 'stadium', 'Stadionpokal', start + 4000);
  f.chronicle.titles.push({ id: 'league:custom', kind: 'league', label: 'Meisterschaft der Herzen', at: start + 5000, prestige: 0 }, { id: 'custom:1', kind: 'tournament', label: 'Meister Chaosliga', at: start + 6000, prestige: 0 });
  f.nextEventAt = Date.now() + 1e9; f.nextVarAt = Date.now() + 1e9; f.transferSaga.nextAt = Date.now() + 1e9;
  return normalizeGameFeatures(f);
}
const titles = (page: Page) => page.$$eval('.chronicle-titles strong', (list) => list.map((el) => el.textContent ?? ''));
const storedTitles = (page: Page) => page.evaluate((key) => JSON.stringify((JSON.parse(localStorage.getItem(key)!).features.chronicle.titles as { id: string; kind: string; label: string }[]).map((t) => [t.id, t.kind, t.label])), SAVE_KEY);
async function pickLanguage(page: Page, locale: 'de' | 'en') {
  await page.locator('nav.section-navigation button').nth(6).click();
  const radio = page.locator(`[role="radio"][lang="${locale}"]`).first();
  await radio.scrollIntoViewIfNeeded(); await radio.click();
  await page.waitForFunction((l) => document.documentElement.lang === l, locale);
  // Back to Career without reloading: the main navigation on wide screens, the Club sub-navigation on phones.
  const wide = page.locator('nav.section-navigation button').nth(4);
  if (await wide.isVisible()) await wide.click(); else await page.locator('.compact-subnav li').nth(1).locator('a, button').first().click();
  await page.waitForSelector('.chronicle-titles strong');
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) test(`chronicle titles ${viewport.width}px: DE → EN → DE without reload, then reload, stored titles unchanged`, async () => {
  const f = features();
  const save = { ...baseSave, features: f, lastSaved: Date.now() };
  const expectedStored = JSON.stringify(f.chronicle.titles.map((t) => [t.id, t.kind, t.label]));
  const page = await browser.newPage({ viewport, locale: 'de-CH' });
  await page.addInitScript(([key, value, news, newsId, tut, lk, careerView]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(key, value); localStorage.setItem(news, newsId); localStorage.setItem(tut, JSON.stringify({ status: 'done', done: [], visited: [] })); localStorage.setItem(lk, 'de'); localStorage.setItem(careerView, 'chronicle'); sessionStorage.setItem('seeded', '1'); } }, [SAVE_KEY, JSON.stringify(save), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY, 'gc-career-view'] as const);
  await page.goto(`${BASE}/karriere`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.chronicle-titles strong');
  assert.deepEqual(await titles(page), DE);
  assert.equal(await storedTitles(page), expectedStored);
  await pickLanguage(page, 'en');
  assert.deepEqual(await titles(page), EN);
  assert.equal(await page.locator('.chronicle-titles').locator('xpath=ancestor::section[1]//h4').first().innerText(), 'Every cup, every title.');
  assert.equal(await storedTitles(page), expectedStored);
  await pickLanguage(page, 'de');
  assert.deepEqual(await titles(page), DE);
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('.chronicle-titles strong');
  assert.deepEqual(await titles(page), DE);
  await pickLanguage(page, 'en');
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('.chronicle-titles strong');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.deepEqual(await titles(page), EN);
  assert.equal(await storedTitles(page), expectedStored);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal overflow (${overflow}px)`);
  await page.close();
});
