// Club, Missionen: Status der Wochenziele im echten Spiel (Produktionsbuild, next start), nur ein synthetischer Gastspielstand. Run by hand after
// npm run build, not part of npm run test:browser:
//   node --import tsx --test --test-concurrency=1 tests/browser/weekly-goal-status-locale.test.ts
// Ein offenes Ziel zeigt auf Deutsch unverändert «offen», auf Englisch «In progress»; ein erreichtes «Abholen» / «Collect», ein abgeholtes
// «Abgeholt» / «Collected». Gewechselt wird mit der echten Sprachwahl im Club und zurück in die Missionen ohne Neuladen, danach Neuladen.
// Knöpfe bleiben gleich gesperrt, die Fortschrittsbalken behalten den Zieltitel als Namen, die gespeicherten Wochenziele bleiben gleich.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { initialGameFeatures, normalizeGameFeatures } from '../../app/feature-data.ts';
import { getWeekKey, getWeeklyCounters } from '../../app/weekly-goals.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';

const PORT = Number(process.env.WEEKLY_PORT ?? 8834), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
// Erreicht, offen, abgeholt: [Knopftext, gesperrt].
const DE = [['Abholen', false], ['offen', true], ['Abgeholt', true]];
const EN = [['Collect', false], ['In progress', true], ['Collected', true]];
const BARS_DE = ['Ligasiege', 'Packfieber', 'Siegeswoche'], BARS_EN = ['League wins', 'Pack fever', 'Winning week'];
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

/** The current week with three goals: league wins reached, packs open, match wins already claimed; the baseline is complete. */
function features() {
  const now = Date.now(), week = getWeekKey(now);
  const f = initialGameFeatures(now);
  const baseline = getWeeklyCounters(f, 0);
  f.weekly = { week, division: f.seasonMode.highestDivision, baseline, claimed: [`${week}:3:matchWins`], goals: [
    { id: `${week}:1:leagueWins`, metric: 'leagueWins', target: 2, reward: { kind: 'fragments', amount: 40 } },
    { id: `${week}:2:packsOpened`, metric: 'packsOpened', target: 4, reward: { kind: 'fragments', amount: 60 } },
    { id: `${week}:3:matchWins`, metric: 'matchWins', target: 1, reward: { kind: 'fragments', amount: 80 } },
  ] };
  f.chronicle.totals.leagueWins += 2; f.chronicle.totals.wins += 2; // matchWins counts chronicle wins
  f.nextEventAt = now + 1e9; f.nextVarAt = now + 1e9; f.transferSaga.nextAt = now + 1e9;
  return normalizeGameFeatures(f);
}
const buttons = (page: Page) => page.$$eval('.weekly-goals .mission-row button', (list) => list.map((el) => [el.textContent ?? '', (el as HTMLButtonElement).disabled]));
const bars = (page: Page) => page.$$eval('.weekly-goals [role="progressbar"]', (list) => list.map((el) => el.getAttribute('aria-label') ?? ''));
const storedWeekly = (page: Page) => page.evaluate((key) => JSON.stringify(JSON.parse(localStorage.getItem(key)!).features.weekly), SAVE_KEY);
async function pickLanguage(page: Page, locale: 'de' | 'en') {
  await page.locator('nav.section-navigation button').nth(6).click();
  const radio = page.locator(`[role="radio"][lang="${locale}"]`).first();
  await radio.scrollIntoViewIfNeeded(); await radio.click();
  await page.waitForFunction((l) => document.documentElement.lang === l, locale);
  // Back to the missions without reloading: the Club World tab.
  await page.locator('.feature-tabs').getByRole('tab', { name: locale === 'de' ? 'Wochenziele' : 'Weekly goals', exact: true }).click();
  await page.waitForSelector('.weekly-goals .mission-row button');
}

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) test(`weekly goal status ${viewport.width}px: DE → EN → DE without reload, then reload, stored goals unchanged`, async () => {
  const f = features();
  const save = { ...baseSave, features: f, minigameWins: 0, lastSaved: Date.now() };
  const expectedStored = JSON.stringify(f.weekly);
  const page = await browser.newPage({ viewport, locale: 'de-CH' });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  await page.addInitScript(([key, value, news, newsId, tut, lk]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(key, value); localStorage.setItem(news, newsId); localStorage.setItem(tut, JSON.stringify({ status: 'done', done: [], visited: [] })); localStorage.setItem(lk, 'de'); sessionStorage.setItem('seeded', '1'); } }, [SAVE_KEY, JSON.stringify(save), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY] as const);
  await page.goto(`${BASE}/club/missionen`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.weekly-goals .mission-row button');
  assert.deepEqual(await buttons(page), DE);
  assert.deepEqual(await bars(page), BARS_DE);
  assert.equal(await storedWeekly(page), expectedStored);
  await pickLanguage(page, 'en');
  assert.deepEqual(await buttons(page), EN);
  assert.deepEqual(await bars(page), BARS_EN);
  assert.equal(await page.locator('.weekly-goals').getByText('offen', { exact: true }).count(), 0);
  await pickLanguage(page, 'de');
  assert.deepEqual(await buttons(page), DE);
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('.weekly-goals .mission-row button');
  assert.deepEqual(await buttons(page), DE);
  await pickLanguage(page, 'en');
  await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('.weekly-goals .mission-row button');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.deepEqual(await buttons(page), EN);
  assert.deepEqual(await bars(page), BARS_EN);
  assert.equal(await storedWeekly(page), expectedStored);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `no horizontal overflow (${overflow}px)`);
  await page.close();
});
