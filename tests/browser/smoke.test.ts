// Browser smoke test against the production build served by next start.
// Run with: npm run test:browser (CI runs it after npm test, which builds .next).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { SEASON_MODE_MATCHES_PER_SEASON, SPECIAL_CARD_PACK, STAR_PACKS, TOURNAMENTS, advanceCupMatch, beginSeasonCupMatch, getStarXISelection, initialGameFeatures, normalizeGameFeatures, resumeCupMatch, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { getPlayerMilestones, prepareCareerMatch } from '../../app/career-data.ts';
import { ALBUM_MILESTONES_STORAGE_KEY, TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { createJourney, fixtureFor } from '../../app/travel-data.ts';
import { TUTORIAL_INTRO_PAGES } from '../../app/tutorial.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';
import { UPGRADES } from '../../app/game/upgrades.ts';
import { getPackUnlockLeague, getShopReachedLeague, getUpgradeUnlockLeague, isLeagueContentUnlocked } from '../../app/season-progression.ts';
import { applyGamePrestige } from '../../app/game/prestige.ts';
import { buildSaveFile } from '../../app/game/save-export.ts';
import { SYNCED_SAVE_KEYS } from '../../app/cloud-save-rules.ts';
import type { CloudSaveKeys } from '../../app/cloud-save-rules.ts';

const PORT = Number(process.env.SMOKE_PORT ?? 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3';
const VIEWPORTS = [{ name: 'desktop', width: 1280, height: 900 }, { name: 'mobile', width: 390, height: 844 }, { name: 'tablet portrait', width: 834, height: 1194 }, { name: 'tablet landscape', width: 1194, height: 834 }] as const;
const TABS = ['Home', 'Spiele', 'Saison', 'Kader', 'Karriere', 'Packs & Album', 'Club & Mehr'];
// Nothing is expected to fail to load.
const IGNORED_URL = /^$/;

let server: ChildProcess | undefined;
let browser: Browser;
let baseSave: Record<string, unknown> & { features: GameFeatures };

async function waitForServer(timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try { if ((await fetch(BASE)).ok) return; } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Server on ${BASE} did not start`);
}

before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first (npm test builds .next).');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true, env: { ...process.env, PORT: String(PORT) } });
  await waitForServer(120000);
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage({ locale: 'de-CH' });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!);
  await page.close();
});

after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } }
});

function richFeatures(now: number) {
  const f = normalizeGameFeatures(structuredClone(baseSave.features));
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 97).slice(0, 120).map((p) => p.id) });
  // Random full screen events would make the run non deterministic.
  f.nextEventAt = now + 1e9; f.nextVarAt = now + 1e9; f.transferSaga.nextAt = now + 1e9;
  return normalizeGameFeatures(f);
}

function save(features: GameFeatures, now: number) {
  return JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, stars: 10, features, lastSaved: now });
}

function liveMatch(now: number) {
  const f = richFeatures(now);
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, now, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds);
  prepareCareerMatch(f);
  return f;
}

function finishedMatch(now: number) {
  const f = liveMatch(now);
  for (let i = 0; i < 2000 && f.cup.active; i++) {
    if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt);
    f.cup = advanceCupMatch(f.cup, 85, Math.min(f.cup.matchEndsAt, f.cup.lastTickAt + 20000), Math.random, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions).cup;
  }
  const shift = now - 30000 - f.cup.matchEndsAt;
  f.cup = { ...f.cup, matchStartedAt: f.cup.matchStartedAt + shift, matchEndsAt: f.cup.matchEndsAt + shift, lastTickAt: f.cup.lastTickAt + shift };
  return f;
}

/** `whatsNewSeen: false` leaves the newest release notes unread, so the "Was ist neu" window opens. */
async function openWithSave(viewport: { width: number; height: number }, saveJson: string, colorScheme: 'light' | 'dark' = 'light', whatsNewSeen = true, touch = false) {
  // `touch` emulates a phone: coarse pointer (media query pointer: coarse) and a mobile viewport.
  const page = await browser.newPage({ viewport, colorScheme, locale: 'de-CH', ...(touch ? { hasTouch: true, isMobile: true } : {}) });
  // tsx keeps function names with a __name helper; functions passed to page.evaluate need it in the browser too.
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('response', (response) => { if (response.status() >= 400 && !IGNORED_URL.test(response.url())) problems.push(`${response.status()} ${response.url()}`); });
  page.on('console', (message) => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`); });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(([key, value, seenKey, seen]) => { localStorage.clear(); localStorage.setItem(key, value); if (seen) localStorage.setItem(seenKey, seen); }, [SAVE_KEY, saveJson, WHATS_NEW_STORAGE_KEY, whatsNewSeen ? WHATS_NEW[0].id : '']);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  return { page, problems };
}

// The phone tab bar (up to 780 px) shows five sections: Saison opens under Spiele and Karriere under Club, as a link in their sub navigation.
const COMPACT_PARENT: Record<string, string> = { Saison: 'Spiele', Karriere: 'Club & Mehr' };
async function openTab(page: Page, name: string) {
  const button = page.getByRole('button', { name, exact: true }).first();
  if (await button.count()) { await button.click(); await page.waitForTimeout(700); return true; }
  const parent = COMPACT_PARENT[name] && page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: COMPACT_PARENT[name], exact: true });
  if (!parent || !(await parent.count())) return false;
  await parent.click();
  await page.waitForTimeout(400);
  const link = page.getByRole('link', { name, exact: true });
  if (!(await link.count())) return false;
  await link.click(); await page.waitForTimeout(700); return true;
}

/** Layout checks: horizontal overflow, overlapping text and text that hardly differs from its background. */
async function layoutProblems(page: Page) {
  await page.evaluate('globalThis.__name ??= (fn) => fn;');
  return page.evaluate(() => {
    // Computed colours can be color(srgb …) or oklab(…) after color-mix(); a canvas turns any of them into RGBA.
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const parse = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
    const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
    const visible = (e: Element) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > .2 && r.width > 2 && r.height > 2; };
    const hidden = (e: Element) => Boolean(e.closest('canvas,svg,script,style,[aria-hidden=true],.toast,[role=status],button:disabled')) || Boolean(e.closest('details:not([open])') && !e.closest('summary'));
    const fixed = (e: Element) => { for (let a: Element | null = e; a; a = a.parentElement) { const p = getComputedStyle(a).position; if (p === 'fixed' || p === 'sticky') return true; } return false; };
    const ownText = (e: Element) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent ?? '').join('').trim();
    const texts = [...document.querySelectorAll('body *')].filter((e) => ownText(e) && !hidden(e) && !fixed(e) && visible(e));
    const problems: string[] = [];
    if (document.documentElement.scrollWidth - innerWidth > 1) problems.push(`horizontal overflow ${document.documentElement.scrollWidth - innerWidth}px`);
    for (const e of texts) {
      const text = ownText(e);
      if (!/[A-Za-zÄÖÜäöü0-9]{2}/.test(text)) continue; // symbols and emoji
      let bg: number[] | null = null;
      for (let a: Element | null = e; a; a = a.parentElement) { const s = getComputedStyle(a); if (s.backgroundImage !== 'none') break; const c = parse(s.backgroundColor); if (c.length < 4 || c[3] > .5) { bg = c; break; } }
      if (!bg) continue;
      const fg = parse(getComputedStyle(e).color), a = lum(fg), b = lum(bg), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
      if (ratio < 2) problems.push(`low contrast ${ratio.toFixed(2)}: "${text.slice(0, 40)}"`);
    }
    const clipOf = (e: Element) => { let box = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 }; for (let a = e.parentElement; a; a = a.parentElement) { const s = getComputedStyle(a); if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const r = a.getBoundingClientRect(); box = { l: Math.max(box.l, r.left), t: Math.max(box.t, r.top), r: Math.min(box.r, r.right), b: Math.min(box.b, r.bottom) }; } } return box; };
    const rects = texts.map((e) => { const range = document.createRange(); range.selectNodeContents(e); const c = clipOf(e), s = getComputedStyle(e), clipsSelf = s.overflowX !== 'visible' || s.textOverflow === 'ellipsis'; const own = e.getBoundingClientRect(); return { e, size: parseFloat(s.fontSize), list: [...range.getClientRects()].map((r) => ({ l: Math.max(r.left, c.l, clipsSelf ? own.left : -1e9), t: Math.max(r.top, c.t), r: Math.min(r.right, c.r, clipsSelf ? own.right : 1e9), b: Math.min(r.bottom, c.b) })).filter((r) => r.r - r.l > 1 && r.b - r.t > 1) }; });
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const x = rects[i], y = rects[j];
      if (x.e.contains(y.e) || y.e.contains(x.e)) continue;
      for (const p of x.list) for (const q of y.list) {
        // Glyph boxes include generous line height; compare the central part of each line only.
        const ph = (p.b - p.t) * .25, qh = (q.b - q.t) * .25;
        const w = Math.min(p.r, q.r) - Math.max(p.l, q.l), h = Math.min(p.b - ph, q.b - qh) - Math.max(p.t + ph, q.t + qh);
        if (w > 4 && h > 2) problems.push(`overlap: "${ownText(x.e).slice(0, 30)}" / "${ownText(y.e).slice(0, 30)}"`);
      }
    }
    return [...new Set(problems)].slice(0, 15);
  });
}

for (const viewport of VIEWPORTS) for (const colorScheme of ['light', 'dark'] as const) {
  test(`${viewport.name} ${colorScheme}: every tab loads without errors, overflow, overlapping or unreadable text`, async () => {
    const now = Date.now();
    const { page, problems } = await openWithSave(viewport, save(richFeatures(now), now), colorScheme);
    for (const tab of TABS) {
      assert.ok(await openTab(page, tab), `tab ${tab} missing`);
      const found = await layoutProblems(page);
      assert.deepEqual(found, [], `${viewport.name} ${colorScheme} / ${tab}`);
    }
    assert.deepEqual(problems, []);
    await page.close();
  });
}

test('click combo reaches x1,5 and the daily reward can be claimed once', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave(VIEWPORTS[0], save(richFeatures(now), now));
  // On Home the ball can start below the fold (its centre lies outside a 900 px high window): scroll it into view first, otherwise the mouse clicks miss it.
  const ballButton = page.getByRole('button', { name: 'Fussball anklicken' });
  await ballButton.scrollIntoViewIfNeeded();
  const ball = await ballButton.boundingBox();
  for (let i = 0; i < 22; i++) await page.mouse.click(ball!.x + ball!.width / 2, ball!.y + ball!.height / 2);
  assert.match(await page.locator('.combo-label').innerText(), /COMBO x1,5|COMBO x2/);
  await page.getByRole('button', { name: /Prämie abholen/ }).click();
  await page.waitForTimeout(500);
  assert.match(await page.locator('.daily-reward').innerText(), /abgeholt/);
  assert.equal(await page.getByRole('button', { name: /Prämie abholen/ }).count(), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

test('a live interactive match draws the 2D pitch with stands and the match tabs work', async () => {
  for (const viewport of VIEWPORTS) {
    const now = Date.now();
    const { page, problems } = await openWithSave(viewport, save(liveMatch(now), now));
    const sounds: string[] = [];
    page.on('response', (response) => { if (response.url().includes('/sounds/') && response.ok()) sounds.push(response.url()); });
    assert.ok(await openTab(page, 'Spiele · LIVE'), 'live tab missing');
    const canvas = page.locator('canvas.gc-viewer-pitch').first();
    await canvas.waitFor({ timeout: 15000 });
    // A blank canvas compresses to a few hundred bytes; pitch, players and stands need far more.
    // The render worker loads its chunks first, so wait for its first frame instead of a fixed time.
    let size = 0;
    for (const until = Date.now() + 8000; Date.now() < until && size <= 15000; await page.waitForTimeout(250)) size = (await canvas.screenshot()).length;
    assert.ok(size > 15000, 'canvas looks empty');
    for (const tab of ['Live Ticker', 'Statistik', '2D', 'Wechsel']) {
      await page.getByRole('button', { name: tab, exact: true }).first().click();
      await page.waitForTimeout(500);
      assert.deepEqual((await layoutProblems(page)).filter((p) => !p.startsWith('overlap')), [], `${viewport.name} / ${tab}`);
    }
    // The stadium sound loads its crowd recordings once the match is on screen.
    assert.ok(['crowd-murmur', 'crowd-applause', 'crowd-ooh'].every((name) => sounds.some((url) => url.includes(name))), `stadium sounds: ${sounds.join(', ')}`);
    assert.deepEqual(problems, []);
    await page.close();
  }
});

test('a real mouse drag in the live substitution editor lights up the drop targets', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave(VIEWPORTS[0], save(liveMatch(now), now));
  assert.ok(await openTab(page, 'Spiele · LIVE'), 'live tab missing');
  await page.getByRole('button', { name: 'Wechsel', exact: true }).first().click();
  const source = page.locator('.starxi-pitch-slot[draggable="true"]').nth(7);
  await source.waitFor({ timeout: 10000 });
  const box = (await source.boundingBox())!;
  // Chrome fires pointercancel when the native drag starts; the highlight has to survive it.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(box.x + box.width / 2 + i * 25, box.y + box.height / 2 - i * 8); await page.waitForTimeout(30); }
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.squad-dragging').count(), 1);
  assert.ok(await page.locator('.squad-drop-ready').count() > 0, 'no drop target lit up');
  await page.mouse.up();
  assert.deepEqual(problems, []);
  await page.close();
});

test('the press conference appears after a finished match and accepts one answer', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave(VIEWPORTS[1], save(finishedMatch(now), now));
  assert.ok(await openTab(page, 'Spiele'), 'games tab missing');
  const panel = page.locator('.press-conference');
  await panel.waitFor({ timeout: 10000 });
  await panel.locator('.press-answers button').first().click();
  await page.waitForTimeout(500);
  assert.match(await page.locator('.press-conference').innerText(), /BEANTWORTET/);
  assert.deepEqual(await layoutProblems(page), []);
  assert.deepEqual(problems, []);
  await page.close();
});

test('the leaderboard tab lists co-op worlds and marks your own', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave(VIEWPORTS[1], save(richFeatures(now), now));
  const sorts: string[] = [];
  // The test server has no database; the API answer is the one leaderboard-api.ts builds.
  await page.route('**/api/leaderboard?**', (route) => {
    const sort = new URL(route.request().url()).searchParams.get('sort') ?? 'goals';
    sorts.push(sort);
    return route.fulfill({ json: { sort, entries: [
      { rank: 1, roomName: 'Torfabrik Bümpliz mit einem sehr langen Weltnamen', players: ['Nicolas', 'Silvan', 'Anna', 'Ben'], totalGoals: 9.4e12, bestLeague: 1, trophies: 12, mine: false },
      { rank: 2, roomName: 'Meine Welt', players: ['Nicolas'], totalGoals: 1.2e9, bestLeague: 6, trophies: 1, mine: true },
    ] } });
  });
  assert.ok(await openTab(page, 'Club & Mehr'));
  await page.getByRole('tab', { name: 'Rangliste' }).click();
  assert.equal(new URL(page.url()).pathname, '/club/rangliste');
  await page.locator('.leaderboard-list li').nth(1).waitFor({ timeout: 10000 });
  assert.match(await page.locator('.leaderboard-list li.mine').innerText(), /Deine Welt/);
  await page.getByRole('radio', { name: 'Liga' }).click();
  await page.locator('.leaderboard-value', { hasText: 'Liga 1' }).waitFor({ timeout: 10000 });
  assert.deepEqual(sorts, ['goals', 'league']);
  assert.deepEqual(await layoutProblems(page), []);
  assert.deepEqual(problems, []);
  await page.close();
});

test('every tab has its own address, and switching tabs or going back keeps the game running', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave(VIEWPORTS[0], save(richFeatures(now), now));
  const current = () => page.locator('nav[aria-label="Hauptnavigation"] [aria-current="page"]').getAttribute('aria-label');
  await openTab(page, 'Kader');
  assert.equal(new URL(page.url()).pathname, '/kader');
  // State that lives only in the mounted game: it survives tab changes and the back button.
  await page.getByLabel('Spieler im Reservekader suchen').fill('Zidane');
  await openTab(page, 'Spiele');
  assert.equal(new URL(page.url()).pathname, '/spiele');
  await openTab(page, 'Club & Mehr');
  await page.getByRole('tab', { name: 'Wochenziele' }).click();
  assert.equal(new URL(page.url()).pathname, '/club/missionen');
  await page.goBack(); await page.goBack(); await page.goBack();
  await page.waitForTimeout(500);
  assert.equal(new URL(page.url()).pathname, '/kader');
  assert.equal(await current(), 'Kader');
  assert.equal(await page.getByLabel('Spieler im Reservekader suchen').inputValue(), 'Zidane', 'the game was not reloaded');
  // Direct links open their tab; other spellings lead to the real address; unknown paths do not exist.
  await page.goto(`${BASE}/Karriere`, { waitUntil: 'networkidle' });
  assert.equal(new URL(page.url()).pathname, '/karriere');
  assert.equal(await current(), 'Karriere');
  await page.goto(`${BASE}/packs/album`, { waitUntil: 'networkidle' });
  assert.equal(await current(), 'Packs & Album');
  assert.equal(await page.getByRole('tab', { name: 'Sammelalbum' }).getAttribute('aria-selected'), 'true');
  assert.equal((await fetch(`${BASE}/gibt-es-nicht`)).status, 404);
  assert.deepEqual(problems, []);
  await page.close();
});

// Phone tab bar (Notion: Mobile Navigation, fünf Hauptbereiche): five sections up to 780 px, Saison under Spiele and
// Karriere under Club as sub tabs, the parent current on /saison and /karriere; wide screens keep all seven.
const PHONE_SECTIONS = ['Home', 'Spiele', 'Kader', 'Packs & Album', 'Club & Mehr'];
const navEntries = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('nav.section-navigation button')].filter((button) => button.getClientRects().length > 0).map((button) => {
  const box = button.getBoundingClientRect(), label = button.querySelector<HTMLElement>('.tab-label-short');
  const shown = label && getComputedStyle(label).display !== 'none' ? label : button.querySelector<HTMLElement>('.tab-label-full');
  return { name: button.getAttribute('aria-label'), current: button.getAttribute('aria-current'), width: box.width, height: box.height, top: box.top, bottom: box.bottom, cut: shown ? shown.scrollWidth > shown.clientWidth + 0.5 : true, icon: Boolean(button.querySelector('.svg-icon')) };
}));
/** The links of a phone sub navigation that carry aria-current, with its value (one at a time). */
const subnavCurrent = (nav: ReturnType<Page['getByRole']>) => nav.locator('a[aria-current]').evaluateAll((links) => links.map((link) => [link.textContent, link.getAttribute('aria-current')]));
const currentEntry = (page: Page) => page.locator('nav[aria-label="Hauptnavigation"] [aria-current="page"]').getAttribute('aria-label');

for (const width of [320, 390]) for (const colorScheme of ['light', 'dark'] as const) {
  test(`phone ${width} ${colorScheme}: five sections with icon and label, Saison under Spiele and Karriere under Club`, async () => {
    const now = Date.now();
    const f = richFeatures(now);
    f.earnedPacks = [{ id: 'nav-test-pack', packId: 'reward-1', earnedAt: now - 1000 }] as GameFeatures['earnedPacks'];
    const { page, problems } = await openWithSave({ width, height: 700 }, save(f, now), colorScheme, true, true);
    const entries = await navEntries(page);
    assert.deepEqual(entries.map((entry) => entry.name), PHONE_SECTIONS, 'exactly five sections');
    for (const entry of entries) {
      assert.ok(entry.width >= 44 && entry.height >= 44, `${entry.name}: ${entry.width} x ${entry.height}`);
      assert.ok(entry.icon && !entry.cut, `${entry.name}: icon and full label`);
      assert.ok(entry.bottom <= 700, `${entry.name}: inside the screen`);
    }
    assert.equal(await currentEntry(page), 'Home');
    // The Packs dot stays.
    assert.ok(await page.locator('nav.section-navigation button[aria-label="Packs & Album"] .tab-live-dot.action').isVisible(), 'Packs keeps its dot');
    // Spiele: a labelled sub navigation of links (no tabs), Saison one tap further; Spiele stays current on /saison.
    await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: 'Spiele', exact: true }).tap();
    await page.waitForURL('**/spiele');
    const games = page.getByRole('navigation', { name: 'Spiele und Saison' });
    assert.ok(await games.isVisible());
    assert.deepEqual(await games.getByRole('link').allInnerTexts(), ['Spiele', 'Saison']);
    assert.equal(await page.getByRole('tablist').count(), 0, 'no tab roles under Spiele');
    assert.deepEqual(await subnavCurrent(games), [['Spiele', 'page']]);
    const seasonLink = games.getByRole('link', { name: 'Saison', exact: true });
    assert.equal(await seasonLink.getAttribute('href'), '/saison');
    const seasonBox = (await seasonLink.boundingBox())!;
    assert.ok(seasonBox.height >= 44 && seasonBox.width >= 44, `Saison link ${seasonBox.width} x ${seasonBox.height}`);
    await seasonLink.tap();
    await page.waitForURL('**/saison');
    await page.locator('.season-hub-table').first().waitFor();
    assert.equal(await currentEntry(page), 'Spiele');
    assert.deepEqual(await subnavCurrent(games), [['Saison', 'page']]);
    // Club: Club and Karriere as links above the unchanged club sub tabs; Club stays current on /karriere.
    await page.getByRole('navigation', { name: 'Hauptnavigation' }).getByRole('button', { name: 'Club & Mehr', exact: true }).tap();
    await page.waitForURL('**/club');
    const club = page.getByRole('navigation', { name: 'Club und Karriere' });
    assert.deepEqual(await club.getByRole('link').allInnerTexts(), ['Club', 'Karriere']);
    assert.deepEqual(await subnavCurrent(club), [['Club', 'page']]);
    assert.deepEqual(await page.getByRole('tablist', { name: 'Club World' }).getByRole('tab').allInnerTexts(), ['Clubprofil', 'Fabrizio', 'Wochenziele', 'Rangliste', 'Verlauf']);
    await club.getByRole('link', { name: 'Karriere', exact: true }).tap();
    await page.waitForURL('**/karriere');
    await page.getByText('Deine Spieler entwickeln Geschichte.', { exact: true }).first().waitFor();
    assert.equal(await currentEntry(page), 'Club & Mehr');
    assert.deepEqual(await subnavCurrent(club), [['Karriere', 'page']]);
    // Back and forward walk the same addresses and keep the parent current.
    await page.goBack(); await page.waitForURL('**/club'); assert.equal(await currentEntry(page), 'Club & Mehr');
    await page.goBack(); await page.waitForURL('**/saison'); assert.equal(await currentEntry(page), 'Spiele');
    await page.goBack(); await page.waitForURL('**/spiele'); assert.equal(await currentEntry(page), 'Spiele');
    await page.goForward(); await page.waitForURL('**/saison'); assert.equal(await currentEntry(page), 'Spiele');
    // The bar does not cover the end of the page.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    const covered = await page.evaluate(() => {
      const nav = document.querySelector('nav.section-navigation')!.getBoundingClientRect();
      const last = [...document.querySelectorAll<HTMLElement>('main button, main a, main summary')].filter((element) => element.getClientRects().length > 0).at(-1)!.getBoundingClientRect();
      return last.bottom > nav.top;
    });
    assert.equal(covered, false, 'the last control of the page ends above the tab bar');
    assert.deepEqual(await layoutProblems(page), [], `${width} ${colorScheme}: layout on /saison`);
    assert.deepEqual(problems, []);
    await page.close();
  });
}

test('phone: direct links to /saison and /karriere open them with the parent current, without a different first frame', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave({ width: 390, height: 844 }, save(richFeatures(now), now), 'light', true, true);
  for (const [path, parent, child] of [['/saison', 'Spiele', 'Saison'], ['/karriere', 'Club & Mehr', 'Karriere'], ['/Saison', 'Spiele', 'Saison']] as const) {
    // The server HTML (before any script) already hides Saison and Karriere in the phone tab bar.
    const html = await (await fetch(`${BASE}${path.toLowerCase()}`)).text();
    assert.match(html, /class="[^"]*nav-wide-only[^"]*"[^>]*aria-label="Saison"|aria-label="Saison"[^>]*class="[^"]*nav-wide-only/);
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, path.toLowerCase());
    assert.deepEqual((await navEntries(page)).map((entry) => entry.name), PHONE_SECTIONS);
    assert.equal(await currentEntry(page), parent);
    assert.equal(await page.getByRole('link', { name: child, exact: true }).getAttribute('aria-current'), 'page');
  }
  // A club sub page: Club is the current entry of its sub navigation (aria-current="true", not the page itself).
  await page.goto(`${BASE}/club/fabrizio`, { waitUntil: 'networkidle' });
  assert.equal(await currentEntry(page), 'Club & Mehr');
  assert.deepEqual(await subnavCurrent(page.getByRole('navigation', { name: 'Club und Karriere' })), [['Club', 'true']]);
  assert.deepEqual(problems, []);
  await page.close();
});

test('wide screens keep all seven main tabs and show no extra sub tabs under Spiele, Saison or Karriere', async () => {
  const now = Date.now();
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[2], { name: 'at the breakpoint', width: 781, height: 900 }]) {
    const { page, problems } = await openWithSave(viewport, save(richFeatures(now), now));
    assert.deepEqual((await navEntries(page)).map((entry) => entry.name), ['Home', 'Spiele', 'Saison', 'Kader', 'Karriere', 'Packs & Album', 'Club & Mehr'], viewport.name);
    for (const [tab, path] of [['Spiele', '/spiele'], ['Saison', '/saison'], ['Karriere', '/karriere']] as const) {
      await openTab(page, tab);
      assert.equal(new URL(page.url()).pathname, path);
      assert.equal(await currentEntry(page), tab, `${viewport.name}: ${tab} current`);
      assert.equal(await page.getByRole('tablist').count(), 0, `${viewport.name}: no sub tabs on ${path}`);
      assert.equal(await page.locator('nav.compact-subnav:visible').count(), 0, `${viewport.name}: no phone sub navigation on ${path}`);
    }
    await openTab(page, 'Club & Mehr');
    assert.deepEqual(await page.getByRole('tablist', { name: 'Club World' }).getByRole('tab').allInnerTexts(), ['Clubprofil', 'Fabrizio', 'Wochenziele', 'Rangliste', 'Verlauf'], `${viewport.name}: club sub tabs unchanged`);
    assert.deepEqual(problems, []);
    await page.close();
  }
});

test('phone keyboard: the sub navigation links take focus in order with a visible focus ring and open with Enter', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave({ width: 390, height: 844 }, save(richFeatures(now), now));
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' });
  const games = page.getByRole('navigation', { name: 'Spiele und Saison' });
  await games.getByRole('link', { name: 'Spiele', exact: true }).focus();
  const focused = () => page.evaluate(() => { const element = document.activeElement as HTMLElement; const style = getComputedStyle(element); return { text: element.textContent, tag: element.tagName, ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 }; });
  await page.keyboard.press('Tab');
  assert.deepEqual(await focused(), { text: 'Saison', tag: 'A', ring: true });
  await page.keyboard.press('Shift+Tab');
  assert.equal((await focused()).text, 'Spiele');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForURL('**/saison');
  assert.equal(await currentEntry(page), 'Spiele');
  assert.deepEqual(await subnavCurrent(games), [['Saison', 'page']]);
  // Back and forward after keyboard navigation.
  await page.goBack(); await page.waitForURL('**/spiele');
  assert.deepEqual(await subnavCurrent(games), [['Spiele', 'page']]);
  await page.goForward(); await page.waitForURL('**/saison');
  assert.deepEqual(await subnavCurrent(games), [['Saison', 'page']]);
  // Club and Karriere the same way.
  await page.goto(`${BASE}/club`, { waitUntil: 'networkidle' });
  await page.getByRole('navigation', { name: 'Club und Karriere' }).getByRole('link', { name: 'Club', exact: true }).focus();
  await page.keyboard.press('Tab');
  assert.deepEqual(await focused(), { text: 'Karriere', tag: 'A', ring: true });
  await page.keyboard.press('Enter');
  await page.waitForURL('**/karriere');
  assert.equal(await currentEntry(page), 'Club & Mehr');
  assert.deepEqual(problems, []);
  await page.close();
});

test('switching from co-op back to single player asks first', async () => {
  const now = Date.now();
  const { page } = await openWithSave(VIEWPORTS[0], save(richFeatures(now), now));
  const single = page.getByRole('button', { name: 'Singleplayer', exact: true });
  const coop = page.getByRole('button', { name: 'Koop Multiplayer', exact: true });
  await single.click();
  assert.equal(await page.getByRole('alertdialog').count(), 0, 'no question while already in single player');
  await coop.click();
  await single.click();
  const dialog = page.getByRole('alertdialog', { name: 'Zum Singleplayer wechseln?' });
  await dialog.waitFor({ timeout: 3000 });
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  assert.equal(await dialog.count(), 0);
  assert.match(await coop.getAttribute('class') ?? '', /active/, 'cancel stays in co-op');
  await single.click();
  await page.keyboard.press('Escape');
  assert.match(await coop.getAttribute('class') ?? '', /active/, 'Escape stays in co-op');
  await single.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Wechseln' }).click();
  assert.match(await single.getAttribute('class') ?? '', /active/, 'confirm switches to single player');
  await page.close();
});

test('the "Was ist neu" window opens once for an existing game and stays closed after reading', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave(VIEWPORTS[1], save(richFeatures(now), now), 'light', false);
  const dialog = page.getByRole('dialog', { name: WHATS_NEW[0].title });
  await dialog.waitFor();
  assert.deepEqual(await layoutProblems(page), []);
  await dialog.getByRole('button', { name: 'Verstanden' }).click();
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), WHATS_NEW_STORAGE_KEY), WHATS_NEW[0].id);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  assert.equal(await page.getByRole('dialog', { name: WHATS_NEW[0].title }).count(), 0, 'shown only once');
  assert.deepEqual(problems, []);
  await page.close();
  // A brand new player (fresh browser storage) starts without the window.
  const fresh = await browser.newPage({ viewport: VIEWPORTS[1], locale: 'de-CH' });
  await fresh.goto(BASE, { waitUntil: 'networkidle' });
  await fresh.waitForTimeout(1200);
  assert.equal(await fresh.getByRole('dialog', { name: WHATS_NEW[0].title }).count(), 0, 'no release notes for a new game');
  assert.equal(await fresh.evaluate((key) => localStorage.getItem(key), WHATS_NEW_STORAGE_KEY), WHATS_NEW[0].id);
  await fresh.close();
});

/** A brand new game opens the free welcome pack first; its walkout covers the game until it is taken over. */
/** Takes over the walkout of the welcome pack (opened from the shop at the tutorial's shop step). */
async function closeWelcomePack(page: Page) {
  const reveal = page.locator('.star-reveal');
  await reveal.waitFor({ timeout: 10000 });
  const takeOver = reveal.getByRole('button', { name: /^Weiter/ });
  await takeOver.waitFor({ timeout: 20000 });
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('.star-reveal .star-walkout-dismiss')?.disabled, undefined, { timeout: 20000 });
  await takeOver.click();
  await reveal.waitFor({ state: 'detached', timeout: 10000 });
}

test('a new player gets the welcome window first (no walkout), then guided tasks that tick off; ending asks about the welcome pack', async () => {
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[1]]) {
    const page = await browser.newPage({ viewport, locale: 'de-CH' });
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    await page.goto(BASE, { waitUntil: 'networkidle' });
    const intro = page.getByRole('dialog', { name: TUTORIAL_INTRO_PAGES[0].title });
    await intro.waitFor();
    assert.equal(await page.locator('.star-reveal').count(), 0, `${viewport.name}: no walkout on the first start`);
    assert.deepEqual(await layoutProblems(page), [], `${viewport.name}: welcome window layout`);
    for (const pageInfo of TUTORIAL_INTRO_PAGES.slice(1)) {
      await page.getByRole('dialog').getByRole('button', { name: 'Weiter' }).click();
      await page.getByRole('dialog', { name: pageInfo.title }).waitFor();
    }
    await page.getByRole('dialog').getByRole('button', { name: "Los geht's" }).click();
    const coach = page.getByRole('region', { name: 'Tutorial' });
    await coach.waitFor();
    assert.match(await coach.innerText(), /SCHRITT 1 \/ 5/);
    assert.deepEqual(await layoutProblems(page), [], `${viewport.name}: tutorial card layout`);
    const ball = page.getByRole('button', { name: 'Fussball anklicken' });
    await ball.scrollIntoViewIfNeeded();
    for (let i = 0; i < 50; i++) await ball.click({ delay: 5 });
    await page.waitForFunction(() => /SCHRITT 2 \/ 5/.test(document.querySelector('.tutorial-coach')?.textContent ?? ''), undefined, { timeout: 10000 });
    // The guided path: only the tab of the step is open, the shop (and its welcome pack) and the co-op mode wait for later.
    // The phone tab bar has no Saison and Karriere (they open under Spiele and Club, which are locked too).
    for (const locked of viewport.width <= 780 ? ['Spiele', 'Kader', 'Packs & Album', 'Club & Mehr'] : ['Spiele', 'Saison', 'Kader', 'Karriere', 'Packs & Album', 'Club & Mehr']) assert.equal(await page.getByRole('button', { name: locked, exact: true }).first().isDisabled(), true, `${viewport.name}: ${locked} is locked at step 2`);
    assert.equal(await page.getByRole('button', { name: 'Home', exact: true }).first().isDisabled(), false);
    assert.equal(await page.getByRole('button', { name: /^Koop Multiplayer/ }).isDisabled(), true, `${viewport.name}: co-op mode waits for the end`);
    assert.equal(await page.getByRole('button', { name: 'Willkommenspack öffnen' }).count(), 0, `${viewport.name}: invisible before its step`);
    // The progress survives a reload.
    await page.waitForTimeout(2500);
    await page.reload({ waitUntil: 'networkidle' });
    await coach.waitFor();
    assert.match(await coach.innerText(), /SCHRITT 2 \/ 5/);
    // Ending asks first: keeping on playing changes nothing, confirming gives the pack up for good.
    await coach.getByRole('button', { name: 'Tutorial beenden' }).click();
    const warning = page.getByRole('alertdialog');
    await warning.waitFor();
    assert.match(await warning.innerText(), /Wenn du das Tutorial jetzt abbrichst, erhältst du das Willkommenspack nicht\./);
    await warning.getByRole('button', { name: 'Weiter spielen' }).click();
    assert.equal(await coach.count(), 1, 'the tutorial goes on after "Weiter spielen"');
    await coach.getByRole('button', { name: 'Tutorial beenden' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Beenden' }).click();
    assert.equal(await coach.count(), 0);
    assert.equal(JSON.parse((await page.evaluate((key) => localStorage.getItem(key), TUTORIAL_STORAGE_KEY))!).status, 'done');
    await page.waitForTimeout(2500);
    const endedSave = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!);
    assert.equal(endedSave.features.welcomePack, 'forfeited');
    assert.equal(endedSave.features.starXI.lineupIds.filter(Boolean).length, 11, `${viewport.name}: ending the tutorial early still leaves a full starting eleven`);
    assert.equal(await page.getByRole('button', { name: 'Kader', exact: true }).first().isDisabled(), false, `${viewport.name}: the lock is gone`);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    assert.equal(await page.getByRole('region', { name: 'Tutorial' }).count(), 0, `${viewport.name}: ended stays ended`);
    // Club & Mehr starts it again; the forfeited pack does not come back.
    await openTab(page, 'Club & Mehr');
    await page.getByRole('button', { name: 'Tutorial erneut starten' }).click();
    await intro.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await intro.count(), 0, 'Escape skips the welcome window');
    await openTab(page, 'Packs & Album');
    assert.equal(await page.getByRole('button', { name: 'Willkommenspack öffnen' }).count(), 0, `${viewport.name}: forfeited for good`);
    assert.deepEqual(problems, []);
    await page.close();
  }
});

test('skipping the restarted welcome window while a tutorial step ticks off keeps it closed (no stale update)', async () => {
  // The tutorial ticks steps off one timer slot later. Escape pressed in exactly that gap used to be undone by the older
  // result, so the welcome window came back and covered the page (the sporadic "account-overlay intercepts" timeout).
  const page = await browser.newPage({ viewport: VIEWPORTS[0], locale: 'de-CH' });
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('dialog').getByRole('button', { name: 'Überspringen' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Beenden' }).click();
  const ball = page.getByRole('button', { name: 'Fussball anklicken' });
  await ball.scrollIntoViewIfNeeded();
  for (let i = 0; i < 50; i++) await ball.click({ delay: 5 });
  await page.waitForTimeout(2500);
  await openTab(page, 'Club & Mehr');
  // Escape right after the next zero delay timer is set while the welcome window is open: the deferred tick of the restart.
  await page.evaluate(() => {
    const flag = window as unknown as { armed?: boolean; hit?: boolean };
    const original = window.setTimeout.bind(window);
    window.setTimeout = ((handler: TimerHandler, delay?: number, ...rest: unknown[]) => {
      if (flag.armed && !delay && document.querySelector('.tutorial-dialog')) { flag.armed = false; flag.hit = true; queueMicrotask(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))); }
      return original(handler, delay, ...rest);
    }) as typeof window.setTimeout;
    flag.armed = true;
  });
  await page.getByRole('button', { name: 'Tutorial erneut starten' }).click();
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => (window as unknown as { hit?: boolean }).hit), true, 'the gap was hit');
  assert.equal(await page.locator('.tutorial-dialog').count(), 0, 'the welcome window stays closed');
  assert.equal(JSON.parse((await page.evaluate((key) => localStorage.getItem(key), TUTORIAL_STORAGE_KEY))!).status, 'done');
  await openTab(page, 'Packs & Album');
  await page.close();
});

test('the welcome pack opens once from the shop at its tutorial step: one walkout, no odds, then the season match is the last step', async () => {
  const now = Date.now();
  const features = richFeatures(now);
  features.welcomePack = 'available';
  const { page, problems } = await openWithSave(VIEWPORTS[0], save(features, now));
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [TUTORIAL_STORAGE_KEY, JSON.stringify({ status: 'active', done: ['clicks', 'upgrade', 'lineup'], visited: ['squad'] })] as [string, string]);
  await page.reload({ waitUntil: 'networkidle' });
  const coach = page.getByRole('region', { name: 'Tutorial' });
  await coach.waitFor();
  assert.match(await coach.innerText(), /SCHRITT 4 \/ 5/);
  await openTab(page, 'Packs & Album');
  const card = page.getByRole('article', { name: 'Willkommenspack' });
  await card.waitFor();
  assert.doesNotMatch(await card.innerText(), /Chance|Wahrscheinlichkeit|%/);
  assert.deepEqual(await layoutProblems(page), []);
  await card.getByRole('button', { name: 'Willkommenspack öffnen' }).click();
  await closeWelcomePack(page);
  await page.waitForFunction(() => /SCHRITT 5 \/ 5/.test(document.querySelector('.tutorial-coach')?.textContent ?? ''), undefined, { timeout: 10000 });
  assert.equal(await page.getByRole('article', { name: 'Willkommenspack' }).count(), 0, 'given once');
  await page.waitForTimeout(2500);
  assert.equal(JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!).features.welcomePack, 'claimed');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  assert.equal(await page.getByRole('button', { name: 'Packs & Album', exact: true }).first().isDisabled(), true, 'the shop closes with its step, the pack is not offered again');
  assert.match(await page.getByRole('region', { name: 'Tutorial' }).innerText(), /SCHRITT 5 \/ 5/);
  assert.deepEqual(problems, []);
  await page.close();
});

// Status toasts sit above the bottom navigation on a phone, exactly where the welcome pack button of the shop lies. While the
// pack is offered, the toasts move to the top, so the button stays visible and tappable and is still opened once.
test('on a phone status toasts never cover the welcome pack; it opens once during them, and the toast returns to the bottom afterwards', async () => {
  const now = Date.now();
  const features = richFeatures(now);
  features.welcomePack = 'available';
  // A real phone: touch input, coarse pointer, mobile viewport.
  const { page, problems } = await openWithSave(VIEWPORTS[1], save(features, now), 'light', true, true);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [TUTORIAL_STORAGE_KEY, JSON.stringify({ status: 'active', done: ['clicks', 'upgrade', 'lineup'], visited: ['squad'] })] as [string, string]);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('region', { name: 'Tutorial' }).waitFor();
  await openTab(page, 'Packs & Album');
  const card = page.getByRole('article', { name: 'Willkommenspack' });
  await card.waitFor();
  // Where the page starts depends on the font: with the wider fallback font of the CI runner (DejaVu Sans) the card is 17 px taller and
  // everything above it 38 px, so the button begins at 798 px, behind the fixed navigation (772 to 836 px), and the first sample hit the
  // navigation although no toast was involved (CI run 45187295906). A player scrolls the button into the free area. The test does the same
  // and puts it where the toast problem occurs: its lower edge 8 px above the navigation, right where a toast at the bottom would sit.
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find((element) => /Willkommenspack öffnen/.test(element.getAttribute('aria-label') || element.textContent || ''))!;
    const nav = document.querySelector('nav.section-navigation')!.getBoundingClientRect();
    scrollBy({ top: button.getBoundingClientRect().bottom - (nav.top - 8), behavior: 'instant' });
  });
  // Ready when the position no longer changes for several frames.
  await page.waitForFunction(() => new Promise<boolean>((resolve) => {
    const button = [...document.querySelectorAll('button')].find((element) => /Willkommenspack öffnen/.test(element.getAttribute('aria-label') || element.textContent || ''))!;
    let last = -1, same = 0;
    const frame = () => { const top = button.getBoundingClientRect().top; same = top === last ? same + 1 : 0; last = top; if (same >= 5) resolve(true); else requestAnimationFrame(frame); };
    frame();
  }), undefined, { timeout: 5000 });
  // The savings goal pins of the other packs answer with a status toast each time they are tapped ("Sparziel gesetzt" / "entfernt"), one after the other.
  const tapOtherPack = (n: number) => page.evaluate((index) => {
    const pins = [...document.querySelectorAll<HTMLElement>('.savings-pin')].filter((pin) => !pin.closest('.welcome-pack-card'));
    pins[index % Math.max(1, pins.length)]?.click();
  }, n);
  const sample = () => page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find((element) => /Willkommenspack öffnen/.test(element.getAttribute('aria-label') || element.textContent || ''))!;
    const b = button.getBoundingClientRect(), toast = document.querySelector('.toast')?.getBoundingClientRect();
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return { b: [b.left, b.top, b.width, b.height], toast: toast ? [toast.left, toast.top, toast.width, toast.height] : null, buttonHit: Boolean(top && (top === button || button.contains(top))), inView: b.top >= 0 && b.bottom <= innerHeight };
  });
  let withToast = 0;
  const covered: string[] = [];
  for (let i = 0; i < 30; i++) {
    if (i % 4 === 0) await tapOtherPack(i);
    const r = await sample();
    if (r.toast) {
      withToast++;
      const [bx, by, bw, bh] = r.b, [tx, ty, tw, th] = r.toast;
      if (tx < bx + bw && tx + tw > bx && ty < by + bh && ty + th > by) covered.push(`sample ${i}: toast ${JSON.stringify(r.toast.map(Math.round))} covers the button ${JSON.stringify(r.b.map(Math.round))}`);
      assert.ok(ty >= 0 && ty + th <= 844, 'the toast stays on screen');
    }
    assert.ok(r.buttonHit && r.inView, `sample ${i}: the pack button is visible and the touch point hits it`);
    await page.waitForTimeout(200);
  }
  assert.ok(withToast >= 20, `the messages are still shown (${withToast} of 30 samples with a toast)`);
  assert.deepEqual(covered, []);
  // Tapping the pack while a message is on screen opens it, once.
  await tapOtherPack(1);
  await card.getByRole('button', { name: 'Willkommenspack öffnen' }).tap({ timeout: 3000 });
  await closeWelcomePack(page);
  await page.waitForFunction(() => /SCHRITT 5 \/ 5/.test(document.querySelector('.tutorial-coach')?.textContent ?? ''), undefined, { timeout: 10000 });
  assert.equal(await page.getByRole('article', { name: 'Willkommenspack' }).count(), 0, 'given once');
  await page.waitForTimeout(2500);
  assert.equal(JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!).features.welcomePack, 'claimed');
  // Without the offered pack the toast is back at the bottom, above the navigation, as before.
  await tapOtherPack(2);
  await page.locator('.toast').waitFor({ timeout: 3000 });
  const after = (await page.locator('.toast').boundingBox())!;
  assert.ok(after.y > 844 / 2, `the toast is back at the bottom (top at ${Math.round(after.y)} px)`);
  assert.deepEqual(problems, []);
  await page.close();
});

test('the first starting eleven is built by the player through the real lineup actions; the guide follows the steps', async () => {
  const page = await browser.newPage({ viewport: VIEWPORTS[0], locale: 'de-CH' });
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  for (let i = 0; i < TUTORIAL_INTRO_PAGES.length - 1; i++) await page.getByRole('dialog').getByRole('button', { name: 'Weiter' }).click();
  await page.getByRole('dialog').getByRole('button', { name: "Los geht's" }).click();
  const coach = page.getByRole('region', { name: 'Tutorial' });
  const ball = page.getByRole('button', { name: 'Fussball anklicken' });
  for (let i = 0; i < 50; i++) await ball.click({ delay: 5 });
  await page.waitForFunction(() => /SCHRITT 2 \/ 5/.test(document.querySelector('.tutorial-coach')?.textContent ?? ''), undefined, { timeout: 10000 });
  // Step 2 asks for an upgrade; the guide moves on to the squad by itself afterwards.
  assert.match(await page.locator('.app-shell').getAttribute('data-tutorial-step') ?? '', /upgrade/);
  await page.locator('.shop-card').getByRole('button', { name: /Kaufen|kaufen/ }).first().click();
  await page.waitForFunction(() => /SCHRITT 3 \/ 5/.test(document.querySelector('.tutorial-coach')?.textContent ?? ''), undefined, { timeout: 10000 });
  assert.match(page.url(), /\/kader$/, 'the guide opens the squad tab');
  assert.match(await coach.innerText(), /0 \/ 11/, 'no place is filled for the new club');
  assert.equal(await page.getByRole('button', { name: 'Spiele', exact: true }).first().isDisabled(), true, 'Spiele waits for its step');
  assert.deepEqual(await layoutProblems(page), []);
  // Two places by hand: tap a place, then a fitting card.
  for (let place = 0; place < 2; place++) {
    await page.locator('[data-squad-area="lineup"]').nth(place).click();
    await page.locator('.starxi-reserve-list > div').filter({ hasText: /Auf [A-Z]+ einsetzen/ }).first().locator('button').first().click();
    await page.waitForFunction((count) => new RegExp(`${count} / 11`).test(document.querySelector('.tutorial-coach')?.textContent ?? ''), place + 1, { timeout: 10000 });
  }
  assert.match(await coach.innerText(), /2 \/ 11/);
  assert.match(await coach.innerText(), /SCHRITT 3 \/ 5/, 'two of eleven places do not finish the step');
  // The rest through the real "Beste Startelf" action (with its preview); the last place completes the step and the guide goes to the shop.
  await page.getByRole('button', { name: /Beste Startelf/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: /^Übernehmen/ }).click();
  await page.waitForFunction(() => /SCHRITT 4 \/ 5/.test(document.querySelector('.tutorial-coach')?.textContent ?? ''), undefined, { timeout: 15000 });
  assert.match(page.url(), /\/packs$/, 'the guide opens the shop for the welcome pack');
  await page.getByRole('article', { name: 'Willkommenspack' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Kader', exact: true }).first().isDisabled(), true, 'the squad closes again once its step is done');
  await page.waitForTimeout(2500);
  const saved = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!);
  assert.equal(saved.features.starXI.lineupIds.filter(Boolean).length, 11);
  assert.deepEqual(problems, []);
  await page.close();
});

test('the standings: Pkt is the last column, every form box names its match on hover, focus and tap', async () => {
  const now = Date.now();
  const features = richFeatures(now);
  const ids = features.seasonMode.table.map((team) => team.id);
  features.seasonMode.results = [
    { matchday: 1, homeId: 'club', awayId: ids[1], homeScore: 2, awayScore: 1 },
    { matchday: 2, homeId: ids[2], awayId: 'club', homeScore: 0, awayScore: 3 },
    { matchday: 3, homeId: 'club', awayId: ids[3], homeScore: 1, awayScore: 1 },
  ];
  for (const viewport of [VIEWPORTS[0], { width: 768, height: 1024 }]) {
    const { page, problems } = await openWithSave(viewport, save(features, now));
    await openTab(page, 'Saison');
    const header = await page.locator('.season-hub-table thead th').allInnerTexts();
    assert.deepEqual(header.slice(-2), ['Form', 'Pkt'], `${viewport.width}: points last, form directly before`);
    const chips = page.locator('.season-form-chip');
    const tip = page.locator('.season-form-tip');
    await chips.first().hover();
    assert.equal(await tip.innerText(), `Spieltag 1 · Heim · ${features.club.name} 2:1 ${features.seasonMode.table[1].name}`);
    const shell = (await page.locator('.season-hub-table-shell').first().boundingBox())!;
    const box = (await tip.boundingBox())!;
    assert.ok(box.x >= shell.x - 1 && box.x + box.width <= shell.x + shell.width + 1, `${viewport.width}: the tip is not cut off`);
    await page.mouse.move(2, 2);
    assert.equal(await tip.count(), 0, 'it leaves with the mouse');
    await chips.nth(1).focus();
    assert.match(await tip.innerText(), /^Spieltag 2 · Auswärts · /);
    await page.keyboard.press('Escape');
    assert.equal(await tip.count(), 0, 'Escape closes it');
    await chips.nth(2).click();
    assert.match(await tip.innerText(), /^Spieltag 3 · Heim · /);
    await chips.nth(2).click();
    assert.equal(await tip.count(), 0, 'a second tap closes it');
    assert.deepEqual(problems, []);
    await page.close();
  }
});

test('an existing game never sees the tutorial', async () => {
  const now = Date.now();
  const { page, problems } = await openWithSave(VIEWPORTS[1], save(richFeatures(now), now));
  assert.equal(await page.getByRole('dialog', { name: TUTORIAL_INTRO_PAGES[0].title }).count(), 0);
  assert.equal(await page.getByRole('region', { name: 'Tutorial' }).count(), 0);
  assert.equal(JSON.parse((await page.evaluate((key) => localStorage.getItem(key), TUTORIAL_STORAGE_KEY))!).status, 'done');
  assert.deepEqual(problems, []);
  await page.close();
});

test('the album switch shows milestone ratings or the original ratings and remembers the choice', async () => {
  const now = Date.now();
  const f = richFeatures(now);
  const player = STAR_XI_PLAYERS.find((p) => p.id === f.starXI.lineupIds[0])!;
  const milestone = getPlayerMilestones(f.career, player).find((m) => m.bonus === 3)!;
  f.career.milestoneCards[player.id] = [milestone.id];
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[1]]) {
    const { page, problems } = await openWithSave(viewport, save(f, now));
    await openTab(page, 'Packs & Album');
    await page.getByRole('tab', { name: 'Sammelalbum' }).click();
    await page.getByLabel('Sammelalbum durchsuchen').fill(player.name);
    const card = page.locator('.career-album-card').filter({ hasText: player.name }).first();
    const toggle = page.getByRole('switch', { name: /Meilensteinboni/ });
    await toggle.waitFor();
    assert.equal(await toggle.isChecked(), true, `${viewport.name}: an account sees the milestone bonus by default`);
    assert.equal(await card.locator('b').first().innerText(), String(Math.min(100, player.rating + 3)));
    assert.deepEqual(await layoutProblems(page), [], `${viewport.name}: album with bonus`);
    await toggle.click();
    assert.equal(await card.locator('b').first().innerText(), String(player.rating));
    assert.equal(await card.locator('em').count(), 0);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), ALBUM_MILESTONES_STORAGE_KEY), 'off');
    assert.deepEqual(await layoutProblems(page), [], `${viewport.name}: album with original ratings`);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1200);
    await openTab(page, 'Packs & Album');
    await page.getByRole('tab', { name: 'Sammelalbum' }).click();
    assert.equal(await page.getByRole('switch', { name: /Meilensteinboni/ }).isChecked(), false, 'the choice is remembered');
    assert.deepEqual(problems, []);
    await page.close();
  }
});

test('"Kaderlücke schliessen" fills the free place with the best eleven and bench', async () => {
  const now = Date.now();
  const f = richFeatures(now);
  const required = f.starXI.lineupIds.filter(Boolean).length + f.starXI.benchIds.filter(Boolean).length;
  f.starXI.benchIds = f.starXI.benchIds.map((id, index) => index === 0 ? '' : id);
  f.transferSaga.vacancies = [{ area: 'bench', index: 0, requiredPlayers: required, createdAt: now }];
  const { page, problems } = await openWithSave(VIEWPORTS[0], save(f, now));
  await openTab(page, 'Spiele');
  const button = page.getByRole('button', { name: 'Kaderlücke schliessen' });
  await button.waitFor();
  assert.equal(await button.isEnabled(), true);
  await button.click();
  await page.waitForFunction(() => !document.querySelector('.cup-start.vacancy'), undefined, { timeout: 5000 });
  assert.equal(await page.getByRole('button', { name: 'Kaderlücke schliessen' }).count(), 0);
  assert.deepEqual(problems, []);
  await page.close();
});

test('Prestige opens from the Hall of Fame despite an incomplete squad, cancels cleanly and resets after confirming', async () => {
  const now = Date.now();
  const f = richFeatures(now);
  const specials = ['star-goat-nicu', 'star-maetthu'];
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: [...specials, ...f.starXI.ownedIds] });
  f.career.collectedIds = [];
  f.seasonMode = { ...f.seasonMode, division: 15, highestDivision: 15, hallOfFame: true, prestigeCount: 0 };
  // An open place in the eleven, a suspended player and an open squad slot do not matter for Prestige.
  const removed = f.starXI.lineupIds[4];
  f.starXI.lineupIds = f.starXI.lineupIds.map((id, index) => index === 4 ? '' : id);
  f.cup.suspendedPlayerIds = [f.starXI.lineupIds[6]];
  f.transferSaga.vacancies = [{ area: 'lineup', index: 4, requiredPlayers: 23, createdAt: now }];
  for (const viewport of [VIEWPORTS[1], VIEWPORTS[0]]) {
    // Bought Club Office levels: Prestige sets every one of them back to 0.
    const { page, problems } = await openWithSave(viewport, JSON.stringify({ ...JSON.parse(save(f, now)), upgrades: { boots: 12, ballboy: 30, golden: 2 } }));
    const stored = async () => JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!) as { goals: number; upgrades: Record<string, number>; features: GameFeatures };
    await openTab(page, 'Spiele');
    const start = page.getByRole('button', { name: 'Prestige starten' });
    await start.waitFor();
    assert.equal(await start.isEnabled(), true, `${viewport.name}: Prestige is not greyed out`);
    await start.click();
    const dialog = page.getByRole('dialog', { name: /Prestige 1 starten/ });
    await dialog.waitFor();
    assert.match(await dialog.innerText(), /\+10 % Tore/);
    assert.match(await dialog.innerText(), /GOAT Nicu/);
    assert.match(await dialog.innerText(), /44 Stufen → Stufe 0/);
    assert.deepEqual(await layoutProblems(page), [], `${viewport.name}: Prestige dialog`);
    // The strongest normal card is chosen already (Q71); cancelling changes nothing.
    assert.equal(await dialog.getByRole('group', { name: 'Normale Karte behalten' }).getByRole('radio', { checked: true }).count(), 1);
    // The home city of the new run starts on the current one (Bern for this save) and changes only here.
    assert.equal(await dialog.getByRole('group', { name: 'Heimstadt für den neuen Lauf' }).getByRole('radio', { checked: true, name: /Bern/ }).count(), 1);
    assert.equal(await dialog.getByRole('button', { name: 'Prestige 1 starten' }).isEnabled(), true);
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await page.waitForTimeout(2600);
    assert.equal((await stored()).features.seasonMode.prestigeCount, 0);
    assert.ok((await stored()).goals > 1e12);
    if (viewport === VIEWPORTS[1]) { assert.deepEqual(problems, []); await page.close(); continue; }
    // Confirm with one chosen normal card.
    await start.click();
    const keep = f.starXI.lineupIds[0];
    const keepName = STAR_XI_PLAYERS.find((player) => player.id === keep)!.name;
    await dialog.getByRole('radio', { name: new RegExp(keepName) }).check();
    await dialog.getByRole('button', { name: 'Prestige 1 starten' }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.waitForTimeout(2600);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    const after = await stored();
    assert.equal(after.features.seasonMode.prestigeCount, 1);
    assert.equal(after.features.seasonMode.division, 1);
    assert.ok(after.goals < 1e9, `goals reset (${after.goals})`);
    assert.deepEqual(after.upgrades, {}, 'every Club Office upgrade is back at level 0');
    const ownedSpecials = f.starXI.ownedIds.filter((id) => STAR_XI_PLAYERS.find((player) => player.id === id)?.isCustom);
    assert.ok(specials.every((id) => ownedSpecials.includes(id)));
    assert.deepEqual([...after.features.starXI.ownedIds].sort(), [...ownedSpecials, keep].sort());
    assert.match(await page.locator('.header-goals').innerText(), /Prestige 1 ·\s*\+10 % Tore/);
    // Club Office: exactly the same upgrades open and locked as in a fresh game in Liga 15.
    const freshLeague = getShopReachedLeague(0, normalizeGameFeatures(initialGameFeatures(now)).seasonMode);
    const freshLocked = UPGRADES.filter((upgrade) => !isLeagueContentUnlocked(getUpgradeUnlockLeague(upgrade.id), freshLeague)).map((upgrade) => upgrade.name).sort();
    assert.ok(freshLocked.length > 0 && freshLocked.length < UPGRADES.length, 'a fresh game has open and locked upgrades');
    assert.ok(await openTab(page, 'Home'));
    const office = page.locator('.shop-card');
    await office.getByRole('button', { name: 'Alle', exact: true, pressed: true }).click();
    assert.equal(await office.locator('.upgrade-item').count(), UPGRADES.length, `${viewport.name}: every Club Office upgrade listed`);
    assert.deepEqual((await office.locator('.upgrade-item.season-locked .upgrade-copy strong').allInnerTexts()).sort(), freshLocked, `${viewport.name}: Club Office locked like a fresh game in Liga 15`);
    // A card that left the squad is still in the album, marked as not in the squad.
    const removedName = STAR_XI_PLAYERS.find((player) => player.id === removed)!.name;
    await openTab(page, 'Packs & Album');
    // Decision of 16 November 2026: the shop is the one of a new game again, only the scrap pack at Liga 15.
    assert.equal(await page.locator('.star-pack-card.scrap.season-locked').count(), 0, `${viewport.name}: scrap pack open`);
    assert.equal(await page.locator('.star-pack-card.season-locked').count(), await page.locator('.star-pack-card').count() - 1, `${viewport.name}: every other pack locked again`);
    await page.getByRole('tab', { name: 'Sammelalbum' }).click();
    await page.getByLabel('Sammelalbum durchsuchen').fill(removedName);
    const card = page.locator('.career-album-card').filter({ hasText: removedName }).first();
    assert.match(await card.innerText(), /GESAMMELT[\s\S]*Nicht im Kader/);
    assert.deepEqual(problems, []);
    await page.close();
  }
});

test('a game chunk that fails to load shows the start error screen without an unhandled rejection; "Nochmals laden" starts the game', async () => {
  // Service worker blocked so every chunk request passes page.route. The game chunk is the one with this text of app/game-app.tsx.
  const page = await browser.newPage({ viewport: VIEWPORTS[1], locale: 'de-CH', serviceWorkers: 'block' });
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  let failing = true, aborted = 0;
  await page.route('**/_next/static/chunks/**', async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    if (failing && body.includes('Der Turnierlauf endet nach Runde')) { aborted++; await route.abort('failed'); return; }
    await route.fulfill({ response, body });
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Das Spiel konnte nicht gestartet werden.' }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(500);
  assert.ok(aborted > 0, 'the game chunk was requested and failed');
  // The failure is shown once, on the start error screen; it is not left over as an unhandled rejection.
  assert.deepEqual(pageErrors, []);
  failing = false;
  await page.getByRole('button', { name: 'Nochmals laden' }).click();
  await page.locator('.app-shell').waitFor({ timeout: 30000 });
  assert.equal(await page.getByRole('heading', { name: 'Das Spiel konnte nicht gestartet werden.' }).count(), 0);
  assert.deepEqual(pageErrors, []);
  // Requests still in flight must not reach the handler after the page is closed.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.close();
});

test('Prestige resets only after an explicit confirmation: Escape, a tap beside the dialog and a reload change nothing; a double tap resets once', async () => {
  const now = Date.now();
  const f = richFeatures(now);
  f.seasonMode = { ...f.seasonMode, division: 15, highestDivision: 15, hallOfFame: true, prestigeCount: 0 };
  const { page, problems } = await openWithSave(VIEWPORTS[1], JSON.stringify({ ...JSON.parse(save(f, now)), upgrades: { boots: 12, ballboy: 30 } }), 'light', true, true);
  const stored = async () => JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!) as { goals: number; upgrades: Record<string, number>; features: GameFeatures };
  const untouched = async (how: string) => {
    await page.waitForTimeout(2600);
    const state = await stored();
    assert.equal(state.features.seasonMode.prestigeCount, 0, `${how}: no Prestige`);
    assert.equal(state.features.seasonMode.hallOfFame, true, `${how}: still in the Hall of Fame`);
    assert.ok(state.goals > 1e12, `${how}: goals kept`);
    assert.deepEqual(state.upgrades, { boots: 12, ballboy: 30 }, `${how}: upgrades kept`);
  };
  const start = page.getByRole('button', { name: 'Prestige starten' });
  const dialog = page.getByRole('dialog', { name: /Prestige 1 starten/ });
  const open = async () => { await openTab(page, 'Spiele'); await start.waitFor(); await start.tap(); await dialog.waitFor(); };

  await open();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await untouched('Escape');

  await open();
  await page.locator('.account-overlay').tap({ position: { x: 4, y: 4 } });
  await dialog.waitFor({ state: 'detached' });
  await untouched('tap beside the dialog');

  // A reload while the dialog is open: the dialog is gone and nothing was reset.
  await open();
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  assert.equal(await dialog.count(), 0, 'reload closes the dialog');
  await untouched('reload with the dialog open');

  // A double tap on "Prestige starten" opens one dialog.
  await openTab(page, 'Spiele');
  await start.waitFor();
  await start.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await dialog.waitFor();
  assert.equal(await page.locator('.prestige-dialog').count(), 1, 'one dialog');

  // Two taps on the confirm button in the same task, before React renders again: the hardest double tap.
  // Counts every "Prestige gestartet" toast that appears from here on.
  await page.evaluate(() => {
    const counter = window as unknown as { __prestigeToasts: number };
    counter.__prestigeToasts = 0;
    new MutationObserver((records) => { for (const record of records) for (const node of record.addedNodes) if (node instanceof HTMLElement && node.textContent?.trim() === 'Prestige gestartet') counter.__prestigeToasts++; }).observe(document.body, { childList: true, subtree: true });
  });
  await dialog.getByRole('button', { name: 'Prestige 1 starten' }).evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
  await dialog.waitFor({ state: 'detached' });
  await page.waitForTimeout(2600);
  const after = await stored();
  assert.equal(after.features.seasonMode.prestigeCount, 1, 'exactly one Prestige');
  assert.equal(after.features.history.filter((entry) => /^Prestige \d+ gestartet$/.test(entry.title)).length, 1, 'one history entry');
  assert.deepEqual(after.upgrades, {});
  assert.equal(await page.evaluate(() => (window as unknown as { __prestigeToasts: number }).__prestigeToasts), 1, 'one confirmation toast');
  // Nothing offers a second reset on this screen, and a reload keeps exactly one.
  assert.equal(await start.count(), 0, 'no further Prestige start');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  assert.equal((await stored()).features.seasonMode.prestigeCount, 1);
  assert.deepEqual(problems, []);
  await page.close();
});

// Notion P0 Prestige, decision B: a save that prestiged before runHighestDivision existed keeps its unlocks until its
// next Prestige. The rule is covered in tests/prestige-unlocks.test.ts; this covers the real way such a save arrives
// in a browser: "Spielstand aus Datei laden" (file input, confirmation, one automatic reload, load and autosave).
test('save file import: an older Prestige save keeps its unlocks and +10 %, a save after a Prestige relocks with +20 %; one reload each, album and history stay', async () => {
  const now = Date.now();
  const f = richFeatures(now);
  f.career.collectedIds = STAR_XI_PLAYERS.slice(0, 300).map((player) => player.id);
  f.career.claimedAlbumRewards = ['base'];
  f.earnedPacks = [{ id: 'kept-reward', packId: 'reward-1', earnedAt: now - 5000 }] as GameFeatures['earnedPacks'];
  f.chronicle = { ...f.chronicle, seasons: [{ id: 'old-season', season: 3, prestige: 1, division: 3, place: 3, points: 15, wins: 4, draws: 3, losses: 3, goalsFor: 12, goalsAgainst: 10, outcome: 'stayed', topScorer: null, bestPlayerId: null, at: now - 9000 }] } as GameFeatures['chronicle'];
  // Older Prestige save: prestiged once, now in tier 3 (Liga 13) with Liga 1 as its best, without runHighestDivision; it bought late Club Office upgrades.
  const lateUpgrade = UPGRADES.find((upgrade) => getUpgradeUnlockLeague(upgrade.id) <= 3)!.id;
  const legacyFeatures = structuredClone(f) as GameFeatures;
  legacyFeatures.seasonMode = { ...legacyFeatures.seasonMode, prestigeCount: 1, division: 3, highestDivision: 15, hallOfFame: false, matchday: 4 };
  delete legacyFeatures.seasonMode.runHighestDivision;
  type SaveState = Record<string, unknown> & { upgrades: Record<string, number>; features: GameFeatures };
  const legacy: SaveState = { ...JSON.parse(save(legacyFeatures, now)), upgrades: { boots: 4, ballboy: 2, [lateUpgrade]: 1 } };
  // The same club right after its next Prestige (the real reset of app/game/prestige.ts): tracked from Liga 15.
  const hof = { ...legacy, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, stars: 10, seasons: 14, features: normalizeGameFeatures({ ...structuredClone(legacyFeatures), seasonMode: { ...legacyFeatures.seasonMode, division: 15, hallOfFame: true, matchday: 0 } }) };
  const reset = applyGamePrestige(hof, hof.features.starXI.lineupIds.find(Boolean)!, now, 'smoke-import');
  assert.equal(reset.error, '');
  const tracked: SaveState = { ...reset.game, lastSaved: now };
  assert.equal(tracked.features.seasonMode.runHighestDivision, 1);
  assert.equal(tracked.features.seasonMode.prestigeCount, 2);

  const freshLeague = getShopReachedLeague(0, normalizeGameFeatures(initialGameFeatures(now)).seasonMode);
  const freshLocked = UPGRADES.filter((upgrade) => !isLeagueContentUnlocked(getUpgradeUnlockLeague(upgrade.id), freshLeague)).map((upgrade) => upgrade.name).sort();
  assert.ok(freshLocked.length > 0);
  const freshLockedPacks = [...STAR_PACKS.map((pack) => pack.id), SPECIAL_CARD_PACK.id].filter((id) => !isLeagueContentUnlocked(getPackUnlockLeague(id), freshLeague)).length;
  assert.ok(freshLockedPacks > 0);
  async function shop(page: Page) {
    const header = (await page.locator('.header-goals').innerText()).replace(/\s+/g, ' ');
    assert.ok(await openTab(page, 'Home'));
    const office = page.locator('.shop-card');
    const all = office.getByRole('button', { name: 'Alle', exact: true });
    if (await all.getAttribute('aria-pressed') !== 'true') await all.click();
    const locked = (await office.locator('.upgrade-item.season-locked .upgrade-copy strong').allInnerTexts()).sort();
    assert.ok(await openTab(page, 'Packs & Album'));
    return { header, locked, lockedPacks: await page.locator('.star-pack-card.season-locked').count() };
  }
  async function importSave(from: SaveState, file: SaveState) {
    const { page, problems } = await openWithSave(VIEWPORTS[0], JSON.stringify(from));
    const stored = async () => JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!) as SaveState;
    const before = await shop(page);
    // Full document loads from here on; same-document navigation between tabs does not count.
    let loads = 0;
    page.on('load', () => { loads += 1; });
    // Like a real export: the game plus the synced keys of this browser (What's new seen, tutorial, album milestones).
    const keys = await page.evaluate((names) => Object.fromEntries(names.map((name) => [name, localStorage.getItem(name)]).filter(([, value]) => value !== null)), SYNCED_SAVE_KEYS.filter((key) => key !== SAVE_KEY));
    const text = JSON.stringify(buildSaveFile({ ...keys, [SAVE_KEY]: JSON.stringify(file) } as CloudSaveKeys));
    assert.ok(await openTab(page, 'Club & Mehr'));
    await page.locator('.save-file-controls input[type=file]').setInputFiles({ name: 'goal-clicker-spielstand.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    const dialog = page.getByRole('alertdialog', { name: 'Spielstand aus Datei laden?' });
    await dialog.waitFor();
    // The game on screen is stored in this browser first (no file download is involved, see tests/browser/save-import-recovery.test.ts).
    await dialog.getByRole('button', { name: 'Spielstand ersetzen' }).click();
    await page.waitForLoadState('networkidle');
    // Several autosaves (every 2.2 s) run on the imported game; none of them may reload the page again.
    await page.waitForTimeout(7000);
    assert.equal(loads, 1, 'exactly one automatic reload after the import');
    const copy = await page.evaluate(() => JSON.parse(localStorage.getItem('goalClickerImportRecoveryV1') ?? 'null') as { keys: Record<string, string> } | null);
    assert.equal((JSON.parse(copy!.keys[SAVE_KEY]) as SaveState).features.seasonMode.prestigeCount, from.features.seasonMode.prestigeCount, 'the replaced game is stored as the copy');
    assert.equal(await page.locator('[role=dialog], [role=alertdialog]').count(), 0, 'no dialog after the import');
    const after = await shop(page);
    const state = await stored();
    assert.equal(loads, 1, 'still one reload');
    // Album and history come from the file unchanged.
    assert.deepEqual(state.features.career.collectedIds, file.features.career.collectedIds);
    assert.deepEqual(state.features.career.claimedAlbumRewards, ['base']);
    assert.deepEqual(state.features.chronicle.seasons.map((season) => season.id), ['old-season']);
    assert.deepEqual(state.features.earnedPacks.map((pack) => pack.id), ['kept-reward']);
    assert.equal(state.features.starXI.fragments, file.features.starXI.fragments);
    assert.deepEqual(problems, []);
    await page.close();
    return { before, after, state };
  }

  // An older Prestige save over a game right after a Prestige: untracked, every unlock and its upgrade levels stay, +10 %.
  const old = await importSave(tracked, legacy);
  assert.match(old.before.header, /Prestige 2 · \+20 % Tore/);
  assert.match(old.after.header, /Prestige 1 · \+10 % Tore/);
  assert.equal('runHighestDivision' in old.state.features.seasonMode, false, 'still untracked after the autosaves');
  assert.equal(old.state.features.seasonMode.prestigeCount, 1);
  assert.deepEqual(old.state.upgrades, legacy.upgrades);
  assert.deepEqual(old.after.locked, [], 'every Club Office upgrade stays open');
  assert.equal(old.after.lockedPacks, 0, 'every pack stays open');

  // The save after the Prestige over the older one: tracked from Liga 15, locked like a new game, +20 %.
  const next = await importSave(legacy, tracked);
  assert.match(next.before.header, /Prestige 1 · \+10 % Tore/);
  assert.match(next.after.header, /Prestige 2 · \+20 % Tore/);
  assert.equal(next.state.features.seasonMode.runHighestDivision, 1);
  assert.deepEqual(next.state.upgrades, {});
  assert.deepEqual(next.after.locked, freshLocked, 'Club Office locked like a new game in Liga 15');
  assert.equal(next.after.lockedPacks, freshLockedPacks, 'buyable packs locked like a new game in Liga 15');
});

test('winning the league on the last matchday shows the trophy celebration', async () => {
  for (const viewport of [VIEWPORTS[0], VIEWPORTS[1]]) {
    const now = Date.now();
    const f = richFeatures(now);
    // Last matchday, the club far ahead: whatever the score, it ends the season first.
    f.seasonMode = { ...f.seasonMode, matchday: SEASON_MODE_MATCHES_PER_SEASON - 1, table: f.seasonMode.table.map((team) => ({ ...team, played: SEASON_MODE_MATCHES_PER_SEASON - 1, points: team.id === 'club' ? 99 : 0 })) };
    // The earlier matchdays of the season are in the history, as in a real season.
    f.seasonMode.history = Array.from({ length: SEASON_MODE_MATCHES_PER_SEASON - 1 }, (_, index) => ({ id: `season-match-${now - 1e6 + index}-${index + 1}`, division: f.seasonMode.division, matchday: index + 1, opponent: 'Testgegner', opponentRating: 70, clubScore: 2, opponentScore: 0, outcome: 'win' as const, completedSeason: false, seasonOutcome: null, createdAt: now - 1e6 + index }));
    // The match is played almost to the end; the browser plays the last seconds and records the final table.
    f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, now, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds);
    prepareCareerMatch(f);
    for (let i = 0; i < 2000 && f.cup.active && f.cup.matchEndsAt - f.cup.lastTickAt > 3000; i++) {
      if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt);
      f.cup = advanceCupMatch(f.cup, 85, Math.min(f.cup.matchEndsAt - 2500, f.cup.lastTickAt + 20000), Math.random, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions).cup;
    }
    if (f.cup.matchPaused) f.cup = resumeCupMatch(f.cup, f.cup.lastTickAt);
    const shift = now - f.cup.lastTickAt;
    f.cup = { ...f.cup, matchStartedAt: f.cup.matchStartedAt + shift, matchEndsAt: f.cup.matchEndsAt + shift, lastTickAt: f.cup.lastTickAt + shift, restartAt: f.cup.restartAt === undefined ? undefined : f.cup.restartAt + shift, timedPause: undefined };
    const { page, problems } = await openWithSave(viewport, save(f, now));
    const celebration = page.getByRole('dialog', { name: /holt den Titel/ });
    await celebration.waitFor({ timeout: 20000 });
    await page.waitForTimeout(2200);
    assert.match(await celebration.innerText(), /MEISTER/);
    assert.deepEqual(await layoutProblems(page), [], `${viewport.name}: trophy layout`);
    await celebration.getByRole('button', { name: 'Weiter' }).click();
    assert.equal(await celebration.count(), 0);
    // A goal in the last seconds vibrates; Chrome refuses that before the first tap, which a real player has made.
    assert.deepEqual(problems.filter((problem) => !problem.includes('navigator.vibrate')), []);
    await page.close();
  }
});

test('while the team travels the match choice is hidden; it comes back without a journey', async () => {
  const now = Date.now();
  const f = richFeatures(now);
  const fixture = [fixtureFor(f, 'season'), ...TOURNAMENTS.map((t) => fixtureFor(f, 'tournament', t.id))].find((candidate) => candidate.away)!;
  f.travel.journey = createJourney(fixture, now, () => 0.5, f);
  const { page, problems } = await openWithSave(VIEWPORTS[1], save(f, now));
  await openTab(page, 'Spiele');
  await page.getByRole('region', { name: 'Auswärtsreise' }).waitFor();
  assert.equal(await page.getByRole('region', { name: 'Saisonspiele und Turniere' }).count(), 0, 'no match choice while travelling');
  // The server keeps solo journeys in the database, which this test server does not have.
  assert.deepEqual(problems.filter((problem) => !problem.endsWith('/api/travel')), []);
  await page.close();
  const home = await openWithSave(VIEWPORTS[1], save(richFeatures(now), now));
  await openTab(home.page, 'Spiele');
  await home.page.getByRole('region', { name: 'Saisonspiele und Turniere' }).waitFor();
  await home.page.close();
});

test('the layout checker itself reports overlapping text, unreadable text and horizontal overflow', async () => {
  const page = await browser.newPage({ viewport: { width: 400, height: 600 }, locale: 'de-CH' });
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.setContent(`<body style="margin:0;background:#fff">
    <p style="position:absolute;top:20px;left:10px;margin:0;font-size:20px">Erster Text</p>
    <p style="position:absolute;top:22px;left:14px;margin:0;font-size:20px">Zweiter Text</p>
    <p style="margin:120px 0 0;color:#eeeeee">Kaum lesbar</p>
    <div style="width:900px">Zu breit</div></body>`);
  const found = (await layoutProblems(page)).join(' | ');
  assert.match(found, /overlap: "Erster Text"/);
  assert.match(found, /low contrast .*Kaum lesbar/);
  assert.match(found, /horizontal overflow/);
  await page.close();
});

// Touch targets (Apple HIG: controls are at least 44 x 44 pt, CLAUDE.md "Frontend"). The buttons below were 26 to 40 px
// high on a phone: the coarse pointer rules in base.css lost the cascade to later 40 px rules, and some chips and rows
// had no rule at all. The test measures real layout on a touch viewport, light and dark, on the screens that show them.
const TOUCH_SCREENS: { path: string; label: string; features: (now: number) => GameFeatures; selectors: string[] }[] = [
  { path: '/', label: 'Home', features: richFeatures, selectors: ['.buy-button', '.next-step-chip', '.bulk-options button', '.season-roadmap > summary'] },
  { path: '/packs', label: 'Packs', features: (now) => { const f = richFeatures(now); f.starXI.fragments = 200000; return f; }, selectors: ['.feature-buy-button'] },
  { path: '/kader', label: 'Kader', features: richFeatures, selectors: ['.starxi-best-button', '.card-favorite-toggle', '.starxi-filter-row button', '.starxi-pagination button', '.starxi-squad-tools .mode-secondary'] },
  { path: '/saison', label: 'Saison', features: richFeatures, selectors: ['.season-hub-day-card > summary'] },
  { path: '/karriere', label: 'Karriere', features: richFeatures, selectors: ['.career-view-switch button'] },
  { path: '/club', label: 'Club', features: richFeatures, selectors: ['.club-choice-row button'] },
  { path: '/spiele', label: 'Spiele (Reise)', features: (now) => { const f = richFeatures(now); f.travel.journey = createJourney(fixtureFor(f, 'tournament', 'stadium'), now - 600000, () => 0.5, f); return normalizeGameFeatures(f); }, selectors: ['.travel-map-controls button', '.season-overview > summary'] },
];
const SIZE_OF = `(selector) => [...document.querySelectorAll(selector)].filter((e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !e.disabled; }).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10]; })`;

for (const colorScheme of ['light', 'dark'] as const) {
  test(`touch targets ${colorScheme}: the buttons of the 44 px patch are at least 44 x 44 on a phone`, async () => {
    const failures: string[] = [];
    for (const screen of TOUCH_SCREENS) {
      const now = Date.now();
      const { page, problems } = await openWithSave({ width: 390, height: 844 }, save(screen.features(now), now), colorScheme, true, true);
      await page.goto(BASE + screen.path, { waitUntil: 'networkidle' });
      await page.waitForTimeout(800);
      assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true, 'the viewport has a coarse pointer');
      for (const selector of screen.selectors) {
        const sizes = (await page.evaluate(`(${SIZE_OF})(${JSON.stringify(selector)})`)) as [number, number][];
        if (!sizes.length) { failures.push(`${screen.label}: nothing matches ${selector} (the check would be empty)`); continue; }
        const small = sizes.filter(([w, h]) => w < 44 || h < 44);
        if (small.length) failures.push(`${screen.label} ${selector}: ${small.length} of ${sizes.length} below 44 px, smallest ${Math.min(...small.map(([w]) => w))} x ${Math.min(...small.map(([, h]) => h))}`);
      }
      // The travel screen asks /api/travel, which has no database in this run (503); everything else must be clean.
      assert.deepEqual(problems.filter((problem) => !problem.includes('/api/travel')), []);
      await page.close();
    }
    assert.deepEqual(failures, []);
  });
}

// The "Prestige bereit" pill in the header was 110 x 22.5 px. On a touch phone its tap area is 44 px high (a transparent
// border around the unchanged pill), light and dark, German and English, on the narrowest phone (320 px) and a normal one,
// without overlap, without leaving the screen and without growing the header; with a mouse it stays the compact pill.
const PRESTIGE_READY = (now: number) => { const f = richFeatures(now); f.seasonMode = { ...f.seasonMode, division: 15, highestDivision: 15, hallOfFame: true, prestigeCount: 0 }; return f; };
const PILL = `(() => {
  const e = document.querySelector('.header-prestige-ready'); if (!e) return null;
  const r = e.getBoundingClientRect(), s = getComputedStyle(e), box = document.querySelector('.header-goals').getBoundingClientRect();
  const topbar = document.querySelector('header.topbar');
  const others = [...topbar.querySelectorAll('button, a[href], input, select')].filter((o) => o !== e && !e.contains(o)).filter((o) => { const q = o.getBoundingClientRect(); return q.width > 0 && Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 1; }).map((o) => o.tagName.toLowerCase() + '.' + (o.getAttribute('class') || ''));
  const visual = { h: r.height - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth), w: r.width - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth) };
  return { w: r.width, h: r.height, left: r.left, right: r.right, visualH: visual.h, visualW: visual.w, goalsH: box.height, goalsTop: box.top, overflow: document.documentElement.scrollWidth - innerWidth, others, text: e.textContent.trim(), width: innerWidth };
})()`;
test('touch targets: the Prestige ready pill has a 44 px tap area on a phone and keeps its compact look', async () => {
  const failures: string[] = [];
  for (const colorScheme of ['light', 'dark'] as const) for (const width of [320, 390]) for (const locale of ['de', 'en']) {
    const now = Date.now();
    const { page, problems } = await openWithSave({ width, height: 844 }, save(PRESTIGE_READY(now), now), colorScheme, true, true);
    await page.evaluate((value) => localStorage.setItem('goalClickerLocaleV1', value), locale);
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.header-prestige-ready').waitFor({ timeout: 10000 });
    const label = `${width} px ${locale} ${colorScheme}`;
    const pill = (await page.evaluate(PILL)) as { w: number; h: number; left: number; right: number; visualH: number; visualW: number; goalsH: number; overflow: number; others: string[]; text: string; width: number };
    if (pill.w < 44 || pill.h < 44) failures.push(`${label}: tap area ${pill.w} x ${pill.h}`);
    if (pill.left < 0 || pill.right > pill.width) failures.push(`${label}: pill leaves the screen (${pill.left} to ${pill.right})`);
    if (pill.visualH > 30) failures.push(`${label}: the visible pill grew to ${pill.visualH} px`);
    if (pill.overflow > 0) failures.push(`${label}: sideways scrolling ${pill.overflow} px`);
    if (pill.others.length) failures.push(`${label}: overlaps ${pill.others.join(', ')}`);
    if (!/Prestige/.test(pill.text)) failures.push(`${label}: unexpected text "${pill.text}"`);
    assert.deepEqual(problems.filter((problem) => !problem.includes('/api/travel')), []);
    await page.close();
  }
  assert.deepEqual(failures, []);
  // With a mouse nothing changes: the compact pill, no transparent border.
  const now = Date.now();
  const { page } = await openWithSave({ width: 1280, height: 900 }, save(PRESTIGE_READY(now), now));
  await page.locator('.header-prestige-ready').waitFor({ timeout: 10000 });
  assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), false);
  const compact = (await page.evaluate(PILL)) as { h: number; visualH: number };
  assert.ok(compact.h < 30 && compact.h === compact.visualH, `the pill keeps its compact height with a mouse (${compact.h} px)`);
  await page.close();
});

// Automatic audit of every visible button on the covered screens (and one dialog) on a touch phone. A new or changed button
// that is smaller than 44 x 44 fails here unless it is listed below with a reason. The list is the only place to excuse a button.
const BUTTON_SELECTOR = 'button, summary, [role="button"], [role="tab"], [role="switch"]';
const BUTTON_EXCEPTIONS: { selector: string; reason: string }[] = [];
/** Live match: opens the live tab and one of its views, like the player does. */
const liveView = (view: string) => async (page: Page) => {
  assert.ok(await openTab(page, 'Spiele · LIVE'), 'live tab missing');
  await page.locator('canvas.gc-viewer-pitch').first().waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: view, exact: true }).first().click();
  await page.waitForTimeout(600);
};
const AUDIT_SCREENS: { path: string; label: string; features: (now: number) => GameFeatures; state?: (page: Page) => Promise<void> }[] = [
  ...TOUCH_SCREENS.map(({ path, label, features }) => ({ path, label, features })),
  { path: '/spiele', label: 'Spiele (Auswahl)', features: richFeatures },
  { path: '/kader', label: 'Kader, Dialog Beste Startelf', features: (now) => { const f = richFeatures(now); f.starXI.lineupIds = [...f.starXI.lineupIds].reverse(); return f; }, state: async (page) => { await page.locator('button.starxi-best-button').click(); await page.getByRole('alertdialog').waitFor(); await page.waitForTimeout(400); } },
  // The running live match in each of its four views (the fixture of the live match smoke test).
  ...['2D', 'Live Ticker', 'Statistik', 'Wechsel'].map((view) => ({ path: '/spiele', label: `Live Match, ${view}`, features: liveMatch, state: liveView(view) })),
  // The away journey after arrival: the map with its controls and the button that starts the match.
  // After the final whistle: the press conference answers.
  { path: '/spiele', label: 'Nach dem Spiel, Pressekonferenz', features: finishedMatch, state: async (page) => { await page.locator('.press-conference').waitFor({ timeout: 10000 }); } },
  { path: '/spiele', label: 'Reise, angekommen', features: (now) => { const f = richFeatures(now); f.travel.journey = createJourney(fixtureFor(f, 'tournament', 'stadium'), now - 3 * 86400000, () => 0.5, f); return normalizeGameFeatures(f); }, state: async (page) => { await page.locator('.travel-start').waitFor({ timeout: 10000 }); } },
];
const AUDIT_BUTTONS = `((selector, exceptions) => {
  const sig = (el) => el.tagName.toLowerCase() + (el.getAttribute('class') || '').split(/\\s+/).filter(Boolean).slice(0, 2).map((name) => '.' + name).join('');
  const rows = [];
  for (const el of document.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    if (r.width <= 2 && r.height <= 2) continue; // visually hidden helpers (clipped to one pixel)
    if (s.visibility === 'hidden' || s.display === 'none' || el.closest('[hidden], [aria-hidden="true"]')) continue;
    if (exceptions.some((selector) => el.matches(selector))) continue;
    rows.push({ sig: sig(el), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, text: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 24) });
  }
  return rows;
})`;

for (const colorScheme of ['light', 'dark'] as const) {
  test(`touch audit ${colorScheme}: every visible button of the covered screens and one dialog, the live match, the press conference and the arrived journey are at least 44 x 44 on a phone, except the documented ones`, async () => {
    const failures: string[] = [];
    let checked = 0;
    for (const screen of AUDIT_SCREENS) {
      const now = Date.now();
      const { page, problems } = await openWithSave({ width: 390, height: 844 }, save(screen.features(now), now), colorScheme, true, true);
      await page.goto(BASE + screen.path, { waitUntil: 'networkidle' });
      await page.waitForTimeout(800);
      if (screen.state) await screen.state(page);
      assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true, 'the viewport has a coarse pointer');
      const rows = (await page.evaluate(`${AUDIT_BUTTONS}(${JSON.stringify(BUTTON_SELECTOR)}, ${JSON.stringify(BUTTON_EXCEPTIONS.map((exception) => exception.selector))})`)) as { sig: string; w: number; h: number; text: string }[];
      assert.ok(rows.length > 3, `${screen.label}: the audit found only ${rows.length} buttons (the check would be empty)`);
      checked += rows.length; if (process.env.AUDIT_VERBOSE) console.log('AUDIT', screen.label, rows.length, 'buttons, smallest', Math.min(...rows.map((row) => Math.min(row.w, row.h))));
      const groups = new Map<string, { n: number; w: number; h: number; text: string }>();
      for (const row of rows) {
        if (row.w >= 44 && row.h >= 44) continue;
        const group = groups.get(row.sig) ?? { n: 0, w: 999, h: 999, text: row.text };
        groups.set(row.sig, { n: group.n + 1, w: Math.min(group.w, row.w), h: Math.min(group.h, row.h), text: group.text });
      }
      for (const [sig, group] of groups) failures.push(`${screen.label} ${sig}: ${group.n} below 44 px, smallest ${group.w} x ${group.h} ("${group.text}")`);
      assert.deepEqual(problems.filter((problem) => !problem.includes('/api/travel')), []);
      await page.close();
    }
    assert.ok(checked > 150, `${checked} buttons audited`);
    assert.deepEqual(failures, []);
  });
}

test('touch targets: with a mouse the compact sizes stay, only a coarse pointer gets the large targets', async () => {
  const now = Date.now();
  const { page } = await openWithSave({ width: 1280, height: 900 }, save(richFeatures(now), now));
  await page.goto(`${BASE}/kader`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), false);
  const sizes = (await page.evaluate(`(${SIZE_OF})('.card-favorite-toggle')`)) as [number, number][];
  assert.ok(sizes.length > 0);
  assert.ok(sizes.every(([w, h]) => w === 32 && h === 32), 'the favourite star keeps its compact 32 px with a mouse');
  // Career: with a mouse the statistics pills keep their compact 32 px and the filter reset button gets no 44 px minimum.
  await page.goto(`${BASE}/karriere`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(500);
  const pills = (await page.evaluate(`(${SIZE_OF})('.player-stats-heading button')`)) as [number, number][];
  assert.ok(pills.length === 2, 'the Karriere / Saison pills are found');
  assert.ok(pills.every(([, h]) => h === 32), `the statistics pills keep their compact 32 px with a mouse (${JSON.stringify(pills)})`);
  const minimum = (await page.evaluate(`[...document.querySelectorAll('.career-filters button')].map((e) => getComputedStyle(e).minHeight)`)) as string[];
  assert.ok(minimum.length > 0 && minimum.every((value) => value !== '44px'), `the filter reset button has no 44 px minimum with a mouse (${JSON.stringify(minimum)})`);
  // The kickoff checklist (here: the open press conference after a match) keeps its 36 px action buttons with a mouse.
  await page.close();
  const kickoff = await openWithSave({ width: 1280, height: 900 }, save(finishedMatch(now), now));
  assert.ok(await openTab(kickoff.page, 'Spiele'), 'games tab missing');
  await kickoff.page.locator('.kickoff-checklist .mode-secondary').first().waitFor({ timeout: 10000 });
  const actions = (await kickoff.page.evaluate(`(${SIZE_OF})('.kickoff-checklist .mode-secondary')`)) as [number, number][];
  assert.ok(actions.length > 0 && actions.every(([, h]) => h === 36), `the kickoff action buttons keep their compact 36 px with a mouse (${JSON.stringify(actions)})`);
  await kickoff.page.close();
});

// The Shop filter (All / Clicks / Automatic) is one filtered list, not tabs with panels: a named group of ordinary buttons with aria-pressed.
for (const colorScheme of ['light', 'dark'] as const) for (const locale of ['de', 'en'] as const) for (const input of ['keyboard', 'touch'] as const) {
  test(`shop filter ${colorScheme} ${locale} ${input}: a named group of buttons with exactly one aria-pressed that follows the visible state and the list`, async () => {
    const now = Date.now();
    const touch = input === 'touch';
    const { page, problems } = await openWithSave(touch ? { width: 390, height: 844 } : { width: 1280, height: 900 }, save(richFeatures(now), now), colorScheme, true, touch);
    await page.evaluate((value) => localStorage.setItem('goalClickerLocaleV1', value), locale);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const names = locale === 'de' ? ['Alle', 'Klicks', 'Automatisch'] : ['All', 'Clicks', 'Automatic'];
    const groupName = locale === 'de' ? 'Shop Filter' : 'Shop filter';
    const group = page.getByRole('group', { name: groupName, exact: true });
    assert.equal(await group.count(), 1, 'one named filter group');
    assert.equal(await page.locator('.shop-card [role="tab"], .shop-card [role="tablist"], .shop-card [role="tabpanel"]').count(), 0, 'no tab roles in the shop');
    const buttons = group.getByRole('button');
    assert.deepEqual(await buttons.allInnerTexts(), names, 'the three filters in order');
    const rows = async () => page.locator('.shop-card .upgrade-item').count();
    const state = async () => ({
      pressed: await buttons.evaluateAll((els) => els.map((el) => el.getAttribute('aria-pressed'))),
      active: await buttons.evaluateAll((els) => els.map((el) => el.classList.contains('active'))),
      current: await buttons.evaluateAll((els) => els.map((el) => el.getAttribute('aria-selected') ?? el.getAttribute('aria-current'))),
    });
    const expectOne = async (index: number, label: string) => {
      const s = await state();
      assert.deepEqual(s.pressed, [0, 1, 2].map((i) => (i === index ? 'true' : 'false')), `${label}: exactly one pressed button, every other one explicitly false`);
      assert.deepEqual(s.active, [0, 1, 2].map((i) => i === index), `${label}: the pressed button is the visibly active one`);
      assert.deepEqual(s.current, [null, null, null], `${label}: no aria-selected or aria-current`);
      assert.equal(await group.getByRole('button', { pressed: true }).count(), 1, `${label}: the accessibility tree reports one pressed button`);
      assert.equal(await group.getByRole('button', { name: names[index], exact: true, pressed: true }).count(), 1, `${label}: it is ${names[index]}`);
    };
    await expectOne(0, 'start');
    const all = await rows();
    assert.ok(all > 3, 'the unfiltered list has rows');
    const counts = new Map<number, number>();
    const press = async (index: number) => {
      const button = buttons.nth(index);
      if (touch) { await button.scrollIntoViewIfNeeded(); const box = (await button.boundingBox())!; assert.ok(box.width >= 44 && box.height >= 44, `touch target ${names[index]} is ${box.width} x ${box.height}`); await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); } else { await button.focus(); await page.keyboard.press(index === 1 ? 'Enter' : ' '); }
      await page.waitForTimeout(250);
    };
    for (const index of [1, 2, 0]) {
      await press(index);
      await expectOne(index, names[index]);
      counts.set(index, await rows());
      if (!touch) assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''), names[index], 'focus stays on the pressed button');
    }
    const clicks = counts.get(1)!, auto = counts.get(2)!;
    assert.ok(clicks > 0 && auto > 0 && clicks < all && auto < all, 'each filter narrows the list');
    assert.equal(all, UPGRADES.length, 'All lists every upgrade');
    assert.equal(clicks, UPGRADES.filter((upgrade) => upgrade.kind === 'click').length, 'Clicks lists exactly the click upgrades');
    assert.equal(auto, UPGRADES.filter((upgrade) => upgrade.kind === 'auto').length, 'Automatic lists exactly the automatic upgrades');
    assert.equal(counts.get(0), all, 'All restores the full list');
    if (!touch) { await buttons.nth(0).focus(); await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), names[1], 'ordinary buttons: Tab moves to the next filter'); }
    assert.deepEqual(problems, [], 'no page errors');
    await page.close();
  });
}

// The purchase amount (x1 / x10 / x100 / MAX) is a named group of ordinary buttons with aria-pressed, exactly one pressed, saved as a setting and without buying anything.
for (const colorScheme of ['light', 'dark'] as const) for (const locale of ['de', 'en'] as const) for (const input of ['keyboard', 'touch'] as const) {
  test(`purchase amount ${colorScheme} ${locale} ${input}: exactly one aria-pressed button, prices and quantities follow it without buying, the choice survives a reload`, async () => {
    const now = Date.now();
    const touch = input === 'touch';
    const { page, problems } = await openWithSave(touch ? { width: 390, height: 844 } : { width: 1280, height: 900 }, save(richFeatures(now), now), colorScheme, true, touch);
    await page.evaluate(([value, key]) => { localStorage.setItem('goalClickerLocaleV1', value); localStorage.removeItem(key); }, [locale, 'goal-clicker-purchase-mode']);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    const modes = ['1', '10', '100', 'max'];
    const labels = ['x1', 'x10', 'x100', 'MAX'];
    const groupName = locale === 'de' ? 'Kaufmenge' : 'Purchase amount';
    const open = () => page.getByRole('group', { name: groupName, exact: true });
    assert.equal(await open().count(), 1, 'one named amount group');
    const buttons = () => open().getByRole('button');
    assert.deepEqual(await buttons().allInnerTexts(), labels, 'the four amounts in order');
    assert.deepEqual(await buttons().evaluateAll((els) => els.map((el) => el.getAttribute('type'))), ['button', 'button', 'button', 'button'], 'ordinary buttons');
    const expectOne = async (index: number, label: string) => {
      assert.deepEqual(await buttons().evaluateAll((els) => els.map((el) => el.getAttribute('aria-pressed'))), [0, 1, 2, 3].map((i) => (i === index ? 'true' : 'false')), `${label}: exactly one pressed, the others explicitly false`);
      assert.deepEqual(await buttons().evaluateAll((els) => els.map((el) => el.classList.contains('active'))), [0, 1, 2, 3].map((i) => i === index), `${label}: the pressed button is the visibly active one`);
      assert.equal(await open().getByRole('button', { pressed: true }).count(), 1, `${label}: the accessibility tree reports one pressed button`);
      assert.equal(await open().getByRole('button', { name: labels[index], exact: true, pressed: true }).count(), 1, `${label}: it is ${labels[index]}`);
      assert.equal(await page.evaluate(() => localStorage.getItem('goal-clicker-purchase-mode')), label === 'start' ? null : modes[index], `${label}: the saved setting (nothing is stored before the first choice)`);
    };
    const upgrades = () => page.evaluate((key) => JSON.stringify(JSON.parse(localStorage.getItem(key)!).upgrades), SAVE_KEY);
    const row = () => page.locator('.shop-card .upgrade-item.affordable:not(.season-locked)').first().locator('.buy-button');
    const readRow = async () => ({ text: (await row().innerText()).replace(/\s+/g, ' ').trim(), label: await row().locator('small').innerText() });
    const press = async (index: number) => {
      const button = buttons().nth(index);
      if (touch) { await button.scrollIntoViewIfNeeded(); const box = (await button.boundingBox())!; assert.ok(box.width >= 44 && box.height >= 44, `touch target ${labels[index]} is ${box.width} x ${box.height}`); await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); } else { await button.focus(); await page.keyboard.press(index % 2 === 0 ? 'Enter' : ' '); }
      await page.waitForTimeout(250);
    };
    const upgradesBefore = await upgrades();
    await expectOne(0, 'start');
    const seen = [await readRow()];
    for (const index of [1, 2, 3]) { await press(index); await expectOne(index, labels[index]); seen.push(await readRow()); }
    assert.ok(seen[1].label.includes('x10') && seen[2].label.includes('x100') && seen[3].label.startsWith('MAX'), `the buy button names the amount: ${JSON.stringify(seen)}`);
    assert.notEqual(seen[0].text, seen[1].text, 'the price or quantity changes between x1 and x10');
    assert.equal(new Set(seen.map((entry) => entry.text)).size, 4, 'each amount shows its own price and quantity');
    assert.equal(await upgrades(), upgradesBefore, 'choosing an amount buys nothing');
    await press(1);
    await expectOne(1, 'x10 again');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await expectOne(1, 'after a reload');
    assert.deepEqual(await readRow(), seen[1], 'the row shows x10 again after the reload');
    assert.equal(await upgrades(), upgradesBefore, 'still nothing bought');
    assert.deepEqual(problems, [], 'no page errors');
    await page.close();
  });
}
