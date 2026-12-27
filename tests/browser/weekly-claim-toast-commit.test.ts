// Wochenziele: Die Meldung nach dem Abholen folgt nur einem übernommenen Abholen (app/weekly-claim-toast.ts). React darf einen
// Updater wiederholen (StrictMode, Entwicklungsbuild) oder in einem Render rechnen, der nie übernommen wird. Echte Hook und echtes
// claimWeeklyGoal in Chromium, ohne Server und ohne Produktionsbuild:
// * ein Abholen in einem Übergang, dessen Render nie fertig wird: keine Meldung, nichts abgeholt;
// * zwei Tipps im selben Moment: eine Prämie, genau eine Meldung, erst nach dem Übernehmen;
// * ein schon abgeholtes Ziel beim Laden (Neuladen, Cloud Spielstand): keine Meldung;
// * ein abgelehnter oder nie übernommener Tipp, danach ein ersetzter Spielstand mit diesem Ziel abgeholt: keine Meldung.
// Part of npm run test:browser; on its own: node --import tsx --test tests/browser/weekly-claim-toast-commit.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { initialGameFeatures, normalizeGameFeatures } from '../../app/feature-data.ts';
import { getWeekKey, getWeeklyCounters } from '../../app/weekly-goals.ts';

const now = Date.now(), week = getWeekKey(now);
const FRAGMENTS = `${week}:1:leagueWins`, PACK = `${week}:3:matchWins`;
function features(claimed: string[]) {
  const f = initialGameFeatures(now);
  f.weekly = { week, division: f.seasonMode.highestDivision, baseline: getWeeklyCounters(f, 0), claimed, goals: [
    { id: FRAGMENTS, metric: 'leagueWins', target: 2, reward: { kind: 'fragments', amount: 40 } },
    { id: `${week}:2:packsOpened`, metric: 'packsOpened', target: 4, reward: { kind: 'fragments', amount: 60 } },
    { id: PACK, metric: 'matchWins', target: 1, reward: { kind: 'pack', packId: 'reward-1' } },
  ] };
  f.chronicle.totals.leagueWins += 2; f.chronicle.totals.wins += 2;
  return normalizeGameFeatures(f);
}

// The claim exactly as the game dispatches it: requestToast(goalId), then a pure updater.
const ENTRY = `import { StrictMode, Suspense, startTransition, use, useEffect, useState } from "react"; import { createRoot } from "react-dom/client";
import { claimWeeklyGoal } from "./app/weekly-goals"; import { normalizeGameFeatures } from "./app/feature-data";
import { useWeeklyClaimToast } from "./app/weekly-claim-toast";
const never = new Promise(() => {});
function Never() { use(never); return null; }
const claimUpdater = (id) => (current) => { const features = normalizeGameFeatures(current.features); return claimWeeklyGoal(features, id, Date.now(), 0).ok ? { ...current, features } : current; };
function App({ initial }) {
  const [game, setGame] = useState({ features: initial });
  const [stuck, setStuck] = useState(false);
  useEffect(() => { window.__committed = () => ({ claimed: game.features.weekly.claimed, fragments: game.features.starXI.fragments, packs: game.features.earnedPacks.map((p) => p.id) }); });
  const requestToast = useWeeklyClaimToast(game.features, 0, (goal) => window.__toasts.push(goal.id + " " + JSON.stringify(window.__committed())));
  const claim = (id) => { requestToast(id); setGame(claimUpdater(id)); };
  return <>
    <button id="claim" onClick={() => claim(window.__goal)}>claim</button>
    <button id="replace" onClick={() => setGame({ features: window.__replacement })}>replace</button>
    <button id="stuck" onClick={() => startTransition(() => { claim(window.__goal); setStuck(true); })}>stuck</button>
    <Suspense fallback={<p>waiting</p>}>{stuck ? <Never /> : <p id="ready">ready</p>}</Suspense>
  </>;
}
window.__toasts = [];
createRoot(document.getElementById("root")).render(<StrictMode><App initial={window.__initial} /></StrictMode>);`;

let browser: Browser, script: string;
before(async () => {
  script = (await build({ stdin: { contents: ENTRY, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', logLevel: 'silent', define: { 'process.env.NODE_ENV': '"development"' } })).outputFiles[0].text;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); });

async function open(claimed: string[]) {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
  await page.evaluate((initial) => { (window as unknown as { __initial: unknown }).__initial = initial; }, features(claimed) as unknown as Record<string, unknown>);
  await page.addScriptTag({ content: script });
  await page.waitForSelector('#ready');
  return page;
}
const toasts = (page: Page) => page.evaluate(() => [...(window as unknown as { __toasts: string[] }).__toasts]);
const OPEN = `${week}:2:packsOpened`;
const committed = (page: Page) => page.evaluate(() => (window as unknown as { __committed: () => { claimed: string[]; fragments: number; packs: string[] } }).__committed());

test('a claim whose render never commits shows no message and collects nothing', async () => {
  const page = await open([]);
  const start = await committed(page);
  await page.evaluate((id) => { (window as unknown as { __goal: string }).__goal = id; (document.getElementById('stuck') as HTMLButtonElement).click(); }, PACK);
  await page.waitForTimeout(600);
  assert.deepEqual(await toasts(page), [], 'no message for an update React never committed');
  assert.deepEqual(await committed(page), start);
  await page.close();
});

test('two taps in the same moment: one reward, one message, sent after the claim is committed', async () => {
  const page = await open([]);
  const start = await committed(page);
  await page.evaluate((id) => { (window as unknown as { __goal: string }).__goal = id; const button = document.getElementById('claim') as HTMLButtonElement; button.click(); button.click(); }, FRAGMENTS);
  await page.waitForFunction(() => (window as unknown as { __toasts: string[] }).__toasts.length > 0, null, { timeout: 2000 });
  await page.waitForTimeout(400);
  const end = await committed(page);
  assert.deepEqual(end.claimed, [FRAGMENTS]);
  assert.equal(end.fragments, start.fragments + 40);
  assert.deepEqual(await toasts(page), [`${FRAGMENTS} ${JSON.stringify(end)}`], 'exactly one message, and the committed state already holds the claim');
  // A later tap on the collected goal is refused: no second reward, no message.
  await page.evaluate(() => (document.getElementById('claim') as HTMLButtonElement).click());
  await page.waitForTimeout(400);
  assert.deepEqual(await committed(page), end);
  assert.equal((await toasts(page)).length, 1);
  await page.close();
});

test('goals already collected when the game loads show no message', async () => {
  const page = await open([FRAGMENTS, PACK]);
  await page.waitForTimeout(400);
  assert.deepEqual(await toasts(page), []);
  assert.deepEqual((await committed(page)).claimed, [FRAGMENTS, PACK]);
  await page.close();
});

test('a refused or never committed tap does not wait for a later save that holds the goal as collected', async () => {
  for (const [button, id] of [['claim', OPEN], ['stuck', PACK]] as const) {
    const page = await open([]);
    await page.evaluate(([button, id]) => { (window as unknown as { __goal: string }).__goal = id; (document.getElementById(button) as HTMLButtonElement).click(); }, [button, id] as const);
    await page.waitForTimeout(400);
    assert.deepEqual(await toasts(page), [], `${button}: the tap itself shows nothing`);
    await page.evaluate((replacement) => { (window as unknown as { __replacement: unknown }).__replacement = replacement; (document.getElementById('replace') as HTMLButtonElement).click(); }, features([id]) as unknown as Record<string, unknown>);
    await page.waitForTimeout(400);
    assert.deepEqual((await committed(page)).claimed, [id], `${button}: the replaced save is shown`);
    assert.deepEqual(await toasts(page), [], `${button}: no message for a goal collected in a loaded save`);
    await page.close();
  }
});
