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

type Start = { score: [number, number]; taken: [number, number] };
/** A synthetic season match in the shoot-out: 2:2 after 120 minutes, 1:1 in penalties after two each (or `level`), the club shoots (`home`) or keeps (`away`). */
function shootout(turn: 'home' | 'away', level: Start = { score: [1, 1], taken: [2, 2] }): GameFeatures {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the synthetic save is built field by field
  const f: any = initialGameFeatures(1000011);
  for (const p of STAR_XI_PLAYERS.filter((x) => x.potential)) f.career.players[p.id] = { ...emptyPlayerStats(), points: 200 };
  f.starXI = setBestStarXI({ ...f.starXI, formationId: '433', ownedIds: STAR_XI_PLAYERS.map((p) => p.id) }, [], { career: f.career });
  f.nextEventAt = Date.now() + 1e9; f.nextVarAt = Date.now() + 1e9; f.transferSaga.nextAt = Date.now() + 1e9;
  const start = Date.now() - 120000;
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, start, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds); prepareCareerMatch(f);
  f.cup = { ...f.cup, phase: 'penalties', homeScore: 2, awayScore: 2, penaltyHomeScore: level.score[0], penaltyAwayScore: level.score[1], penaltyHomeTaken: level.taken[0], penaltyAwayTaken: level.taken[1], penaltyTurn: turn, penaltyEvents: [], penaltyMessage: 'Synthetischer Test.', matchPaused: false };
  return f;
}

async function open(width: number, height: number, touch: boolean, locale: 'de' | 'en', turn: 'home' | 'away', level?: Start) {
  const context = await browser.newContext({ viewport: { width, height }, locale: locale === 'de' ? 'de-CH' : 'en-GB', ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.goto(BASE, { waitUntil: 'domcontentloaded' }); await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY);
  await page.evaluate(([k, v, seen, id, tut, lk, loc]) => { localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(seen, id); localStorage.setItem(tut, JSON.stringify({ status: 'done' })); localStorage.setItem(lk, loc); },
    [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features: normalizeGameFeatures(shootout(turn, level)), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY, LOCALE_STORAGE_KEY, locale]);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' }); await page.locator('.cup-penalty-takeover').waitFor({ timeout: 15000 }); await page.waitForTimeout(800);
  return { page, context };
}
const GERMAN_WORDS = /\b(Tor|nach|trifft|verwandelt|scheitert|Torwart|Keeper ist|gewonnen|verloren|Elfmeterschiessen|Als Nächstes|verschiesst|hält|Du )\b/;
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
        const visible = await page.evaluate(() => (document.querySelector('.cup-penalty-prompt > span') as HTMLElement).textContent!.trim());
        assert.equal(state.id, 7, 'the very same region element persists');
        assert.equal(state.adds, i + 1, `exactly one announcement after press ${i + 1} (${how})`);
        // The sentence is written from the structured event in the player's language: it names the next role (matching what the dialog now shows) and no German leaks into English.
        assert.match(state.text, locale === 'de' ? /Als Nächstes (bist du im Tor|schiesst du)\.$/ : /You (are in goal|shoot) next\.$/, `the announcement ends with the next role: "${state.text}"`);
        assert.equal(/IM TOR|IN GOAL/.test(visible), /im Tor\.$|in goal next\.$/.test(state.text), `the announced next role matches the dialog ("${visible}" vs "${state.text}")`);
        if (locale === 'en') assert.doesNotMatch(state.text, GERMAN_WORDS, `no German in the English announcement: "${state.text}"`);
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

// ---- The kick that decides the shoot-out: the dialog disappears with it, the persistent region outside takes over (WCAG 4.1.3) ----
// Math.random decides the outcome of a kick. For one click the page's generator returns one constant, chosen with the pressed button so that the outcome is certain
// whatever else calls Math.random meanwhile (keeper or shot direction = floor(3 * value): 0 is left, 0.7 and 0.99 are right; a goal needs value < goalChance, a save needs the same
// direction and goalChance <= value < 0.9, a miss is any other non-goal): goal 0 with the right button, save 0.7 with the right button, miss 0.99 with the left button. The announcement
// text then proves the forcing worked.
const FORCE = { goal: { value: 0, button: 2 }, save: { value: 0.7, button: 2 }, miss: { value: 0.99, button: 0 } } as const;
async function pressForced(page: Page, touch: boolean, outcome: keyof typeof FORCE) {
  await page.evaluate((value) => { const original = Math.random; (window as unknown as { __restoreRandom: () => void }).__restoreRandom = () => { Math.random = original; }; Math.random = () => value; }, FORCE[outcome].value);
  const button = page.locator('.cup-penalty-goal button').nth(FORCE[outcome].button);
  if (touch) await button.tap(); else await button.click();
  await page.waitForTimeout(600);
  await page.evaluate(() => (window as unknown as { __restoreRandom?: () => void }).__restoreRandom?.());
}
type Watched = HTMLElement & { __log?: string[] };
const CLINCH = [
  // [name, turn, start, forced outcome, expected sentence per locale]
  ['the club keeper saves and the club wins', 'away', { score: [3, 1], taken: [4, 3] }, 'save', { de: /^Dein Torwart hält! .*Elfmeterschiessen gewonnen, 3:1\.$/, en: /^Your keeper saves! .*Penalty shoot-out won, 3:1\.$/ }],
  ['the club taker misses and the club loses', 'home', { score: [1, 3], taken: [3, 3] }, 'miss', { de: /setzt den Ball neben das Tor\. Elfmeterschiessen verloren, 1:3\.$/, en: /shoots wide\. Penalty shoot-out lost, 1:3\.$/ }],
  ['the club taker scores and the club wins', 'home', { score: [3, 1], taken: [3, 3] }, 'goal', { de: /^Tor! .* verwandelt nach rechts\. Elfmeterschiessen gewonnen, 4:1\.$/, en: /^Goal! .* scores to the right\. Penalty shoot-out won, 4:1\.$/ }],
] as const;

for (const [name, turn, start, outcome, expected] of CLINCH) for (const locale of ['de', 'en'] as const) {
  test(`deciding kick, ${name}: one result announcement outside the vanished dialog, localized, no next role (${locale})`, async () => {
    const { page, context } = await open(1280, 900, false, locale, turn, start as unknown as Start);
    try {
      // Two regions exist before the kick: one in the dialog, one persistent outside it; both empty, so opening the dialog announced nothing.
      assert.equal(await page.locator('[data-penalty-announcer]').count(), 2, 'one region inside the dialog and one persistent region outside');
      assert.equal(await page.locator('.cup-penalty-takeover [data-penalty-announcer="kick"]').count(), 1);
      assert.equal(await page.locator('[data-penalty-announcer="result"]').count(), 1);
      assert.deepEqual(await page.locator('[data-penalty-announcer]').evaluateAll((all) => all.map((e) => (e.textContent ?? '').trim())), ['', ''], 'nothing is announced when the dialog opens');
      // Record every non-empty text either region ever receives, and keep a handle on the persistent one.
      await page.evaluate(() => { document.querySelectorAll<Watched>('[data-penalty-announcer]').forEach((r, i) => { r.__log = []; r.setAttribute('data-probe', i === 0 ? 'first' : 'second');
        new MutationObserver(() => { const t = (r.textContent ?? '').trim(); if (t && r.__log!.at(-1) !== t) r.__log!.push(t); }).observe(r, { childList: true, subtree: true, characterData: true }); }); });
      const outside = await page.evaluate(() => { const all = [...document.querySelectorAll<Watched>('[data-penalty-announcer]')]; return all.findIndex((e) => !e.closest('.cup-penalty-takeover')); });
      assert.ok(outside >= 0, 'a region outside the dialog');
      await pressForced(page, false, outcome);
      assert.equal(await page.locator('.cup-penalty-takeover').count(), 0, 'the dialog is gone: the shoot-out is decided');
      const logs = await page.evaluate((o) => [...document.querySelectorAll<Watched>('[data-penalty-announcer]')].map((r) => r.__log ?? []).map((l, i) => ({ i, l, outside: i === o })), outside);
      const persistent = logs.find((x) => x.outside)!.l, inDialog = logs.filter((x) => !x.outside).flatMap((x) => x.l);
      assert.equal(persistent.length, 1, `exactly one result announcement from the persistent region (${JSON.stringify(logs)})`);
      assert.match(persistent[0], expected[locale], `localized final sentence: "${persistent[0]}"`);
      assert.deepEqual(inDialog, [], 'the dialog region said nothing for the deciding kick: one announcement per decision');
      assert.doesNotMatch(persistent[0], locale === 'de' ? /Als Nächstes/ : /\bnext\b/i, 'no invented next role');
      if (locale === 'en') assert.doesNotMatch(persistent[0], GERMAN_WORDS, `no German in the English announcement: "${persistent[0]}"`);
      // No replay on later renders and ticks.
      await page.waitForTimeout(3000);
      assert.equal((await page.evaluate(() => [...document.querySelectorAll<Watched>('[data-penalty-announcer]')].reduce((n, r) => n + (r.__log?.length ?? 0), 0))), 1, 'still exactly one announcement after unrelated ticks');
      // Reload: the shoot-out is over and saved; nothing is announced on load.
      await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(1000);
      assert.equal(await page.locator('.cup-penalty-takeover').count(), 0);
      assert.deepEqual(await page.locator('[data-penalty-announcer]').evaluateAll((all) => all.map((e) => (e.textContent ?? '').trim())), [''], 'reload announces nothing');
    } finally { await context.close(); }
  });
}

test('reload in the middle of a shoot-out announces nothing on load and the next kick still announces once', async () => {
  const { page, context } = await open(1280, 900, false, 'en', 'home');
  try {
    await pressForced(page, false, 'goal'); await pressForced(page, false, 'miss'); // the away kick is random: a goal or a miss, either way the shoot-out stays open
    await page.waitForTimeout(4000); // let the autosave run
    await page.reload({ waitUntil: 'networkidle' }); await page.locator('.cup-penalty-takeover').waitFor({ timeout: 15000 }); await page.waitForTimeout(800);
    assert.ok((await page.locator('.cup-penalty-dots i:not(.pending)').count()) >= 2, 'the saved kicks are back after the reload');
    assert.deepEqual(await page.locator('[data-penalty-announcer]').evaluateAll((all) => all.map((e) => (e.textContent ?? '').trim())), ['', ''], 'nothing is announced on load');
    await page.evaluate(() => { const r = document.querySelector('.cup-penalty-takeover [data-penalty-announcer]') as Watched; r.__log = []; new MutationObserver(() => { const t = (r.textContent ?? '').trim(); if (t) r.__log!.push(t); }).observe(r, { childList: true, subtree: true, characterData: true }); });
    await pressForced(page, false, 'goal');
    const log = await page.evaluate(() => (document.querySelector('.cup-penalty-takeover [data-penalty-announcer]') as Watched).__log);
    assert.equal(log?.length, 1, `exactly one announcement for the next kick (${JSON.stringify(log)})`);
  } finally { await context.close(); }
});
