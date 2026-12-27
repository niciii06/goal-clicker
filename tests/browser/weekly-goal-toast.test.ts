// Club, Missionen: Meldung beim Abholen eines Wochenziels im echten Spiel (Produktionsbuild, next start), nur synthetische Gastspielstände.
// Part of npm run test:browser; on its own after npm run build:
//   node --import tsx --test --test-concurrency=1 tests/browser/weekly-goal-toast.test.ts
// Der Club verdient passiv Tore (ein Balljunge), damit beim Abholen wie im echten Spiel Tore auf den Zustand warten. Jedes Abholen zeigt
// genau eine Meldung, auf Englisch mit englischer Prämie («+40 fragments», «Small reward pack»). Ein zweiter Tipp im selben Moment wird
// abgelehnt: keine zweite Prämie und keine Meldung. Nach dem Neuladen bleibt alles abgeholt, ohne neue Meldung und ohne zweite Prämie.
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

const PORT = Number(process.env.WEEKLY_TOAST_PORT ?? 8835), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
const EXPECTED = {
  de: { fragments: 'Ligasiege geschafft · +40 Fragmente', pack: 'Siegeswoche geschafft · Kleines Prämienpack liegt bei den Packs bereit', claimed: 'Abgeholt' },
  en: { fragments: 'League wins done · +40 fragments', pack: 'Winning week done · Small reward pack is waiting with the packs', claimed: 'Collected' },
} as const;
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

/** The current week: league wins reached (40 fragments), packs open, match wins reached (reward pack); no random event interrupts. */
function features() {
  const now = Date.now(), week = getWeekKey(now);
  const f = initialGameFeatures(now);
  f.weekly = { week, division: f.seasonMode.highestDivision, baseline: getWeeklyCounters(f, 0), claimed: [], goals: [
    { id: `${week}:1:leagueWins`, metric: 'leagueWins', target: 2, reward: { kind: 'fragments', amount: 40 } },
    { id: `${week}:2:packsOpened`, metric: 'packsOpened', target: 4, reward: { kind: 'fragments', amount: 60 } },
    { id: `${week}:3:matchWins`, metric: 'matchWins', target: 1, reward: { kind: 'pack', packId: 'reward-1' } },
  ] };
  f.chronicle.totals.leagueWins += 2; f.chronicle.totals.wins += 2;
  f.nextEventAt = now + 1e9; f.nextVarAt = now + 1e9; f.transferSaga.nextAt = now + 1e9;
  return normalizeGameFeatures(f);
}
type Stored = { claimed: string[]; fragments: number; packs: string[] };
const stored = (page: Page) => page.evaluate((key) => { const f = JSON.parse(localStorage.getItem(key)!).features; return { claimed: f.weekly.claimed, fragments: f.starXI.fragments, packs: f.earnedPacks.map((p: { id: string }) => p.id) }; }, SAVE_KEY) as Promise<Stored>;
const toasts = (page: Page) => page.evaluate(() => [...(window as unknown as { __toasts: string[] }).__toasts]);
const buttons = (page: Page) => page.$$eval('.weekly-goals .mission-row button', (list) => list.map((el) => [el.textContent ?? '', (el as HTMLButtonElement).disabled]));
/** Two taps in the same moment, before React renders the disabled button: the second claim is rejected inside the update. */
const doubleTap = (page: Page, index: number) => page.$$eval('.weekly-goals .mission-row button', (list, i) => { const button = list[i] as HTMLButtonElement; button.click(); button.click(); }, index);

for (const locale of ['de', 'en'] as const) test(`weekly goal toast ${locale}: one reward and one message per claim, none on rejection, none after reload`, async () => {
  const f = features(), week = f.weekly!.week, expected = EXPECTED[locale];
  const save = { ...baseSave, features: f, upgrades: { ...(baseSave.upgrades as Record<string, number>), ballboy: 1 }, minigameWins: 0, lastSaved: Date.now() };
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: locale === 'de' ? 'de-CH' : 'en-GB', hasTouch: true, isMobile: true });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  await page.addInitScript(([key, value, news, newsId, tut, lk, lang]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(key, value); localStorage.setItem(news, newsId); localStorage.setItem(tut, JSON.stringify({ status: 'done', done: [], visited: [] })); localStorage.setItem(lk, lang); sessionStorage.setItem('seeded', '1'); } }, [SAVE_KEY, JSON.stringify(save), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY, locale] as const);
  // Every text a toast shows, in order (the queue already merges identical texts).
  await page.addInitScript(() => { const seen: string[] = []; (window as unknown as { __toasts: string[] }).__toasts = seen; new MutationObserver(() => { const text = document.querySelector('.toast')?.textContent; if (text && seen[seen.length - 1] !== text) seen.push(text); }).observe(document, { subtree: true, childList: true, characterData: true }); });
  await page.goto(`${BASE}/club/missionen`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.weekly-goals .mission-row button');
  await page.waitForTimeout(700); // passive ticks are waiting for the state, as during real play
  const start = await stored(page);
  assert.deepEqual(start.claimed, []);
  const startToasts = (await toasts(page)).length;

  await doubleTap(page, 0);
  await page.waitForFunction((n) => (window as unknown as { __toasts: string[] }).__toasts.length > n, startToasts, { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(900);
  await doubleTap(page, 2);
  await page.waitForFunction(([n, text]) => (window as unknown as { __toasts: string[] }).__toasts.slice(n as number).includes(text as string), [startToasts, expected.pack] as const, { timeout: 12000 }).catch(() => {});
  await page.waitForTimeout(3500); // a stray rejection message would follow in the queue
  assert.deepEqual((await toasts(page)).slice(startToasts), [expected.fragments, expected.pack], 'one message per successful claim, none for the rejected second tap');

  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key)!).features.weekly.claimed.length === 2, SAVE_KEY, { timeout: 20000 });
  const end = await stored(page);
  assert.deepEqual([...end.claimed].sort(), [`${week}:1:leagueWins`, `${week}:3:matchWins`]);
  assert.equal(end.fragments, start.fragments + 40, 'fragments paid exactly once');
  assert.deepEqual(end.packs.filter((id) => id.startsWith('weekly-')), [`weekly-${week}:3:matchWins`], 'reward pack stored exactly once');
  assert.deepEqual((await buttons(page)).map(([, disabled]) => disabled), [true, true, true]);

  await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('.weekly-goals .mission-row button');
  await page.waitForTimeout(1500);
  assert.deepEqual(await toasts(page), [], 'no message after reload');
  const reloaded = await buttons(page);
  assert.deepEqual([reloaded[0], reloaded[2]], [[expected.claimed, true], [expected.claimed, true]]);
  assert.equal(reloaded[1][1], true);
  assert.deepEqual(await stored(page), end);
  await page.close();
});
