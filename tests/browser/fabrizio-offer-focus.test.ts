// Fabrizio Kaufangebot (Notion: Transferangebot ohne vorausgewählten Verkauf öffnen), nach npm run build:
//   node --import tsx --test --test-concurrency=1 tests/browser/fabrizio-offer-focus.test.ts
// Das Angebot öffnet sich von selbst. Der Fokus liegt danach auf der Überschrift (tabIndex -1), nicht auf «Verkaufen»:
// Enter oder Leertaste direkt danach verkaufen und behalten nichts, das Angebot bleibt offen. Tab und Shift+Tab erreichen
// die drei Aktionen wie bisher, Escape und «Später entscheiden» schliessen ohne Entscheid, der Fokus kehrt zurück, und ein
// bewusst gewähltes Verkaufen oder Behalten wirkt wie bisher. Andere Fabrizio Meldungen fokussieren weiter «Weiter».
// Nur synthetische Gastspielstände im lokalen Produktionsbuild.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { initialGameFeatures, normalizeGameFeatures, resolveTransferInsiderEvent, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import type { GameFeatures, TransferOffer } from '../../app/feature-data.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';

const PORT = Number(process.env.FABRIZIO_FOCUS_PORT ?? 8856), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
const DEVICES = [
  { name: 'phone 320', viewport: { width: 320, height: 568 }, touch: true },
  { name: 'phone 390', viewport: { width: 390, height: 844 }, touch: true },
  { name: 'desktop 1280', viewport: { width: 1280, height: 900 }, touch: false },
] as const;
const LABELS = {
  de: { sell: /^Verkaufen · /, keep: 'Behalten', later: 'Später entscheiden', continue: 'Weiter' },
  en: { sell: /^Sell · /, keep: 'Keep', later: 'Decide later', continue: 'Continue' },
} as const;
type Locale = keyof typeof LABELS;
type Saved = { goals: number; offer: TransferOffer | null; owned: string[] };

let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown> & { features: GameFeatures };
before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!); await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ } } });

/** A fresh paid offer from the game's own generator (fixed seed), so the dialog opens by itself on load. */
function offerFeatures(now: number) {
  const f = initialGameFeatures(now);
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 97).slice(0, 120).map((p) => p.id) });
  f.nextEventAt = now + 1e9; f.nextVarAt = now + 1e9;
  for (let seed = 1; seed < 400; seed++) {
    let s = (seed * 2654435761) >>> 0;
    const random = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 1e9) / 1e9; };
    const { features } = resolveTransferInsiderEvent(f, random, now);
    if (features.transferSaga.pendingOffer && features.transferSaga.pendingOffer.fee > 0) { features.transferSaga.nextAt = now + 1e9; return features; }
  }
  throw new Error('no paid offer for the fixture');
}
/** A contract end (free transfer): an announcement without a decision. */
function contractEndFeatures(now: number) {
  const f = offerFeatures(now);
  const event = f.transferSaga.latestEvent!;
  return normalizeGameFeatures({ ...f, transferSaga: { ...f.transferSaga, pendingOffer: null, latestEvent: { ...event, id: `contract-end-${now}`, outcome: 'sale', fee: 0 } } });
}

async function open(device: (typeof DEVICES)[number], locale: Locale, features: GameFeatures): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext({ viewport: device.viewport, locale: locale === 'de' ? 'de-CH' : 'en-GB', ...(device.touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  const save = JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, stars: 10, features, lastSaved: Date.now() });
  await page.evaluate(([key, value, tutorial, seenKey, seen, localeKey, chosen]) => { localStorage.clear(); localStorage.setItem(key, value); localStorage.setItem(tutorial, JSON.stringify({ status: 'done' })); localStorage.setItem(seenKey, seen); localStorage.setItem(localeKey, chosen); }, [SAVE_KEY, save, TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, LOCALE_STORAGE_KEY, locale]);
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.transfer-insider-takeover[role="dialog"]').waitFor({ timeout: 15000 });
  await page.waitForTimeout(600);
  return { context, page, errors };
}
const dialogCount = (page: Page) => page.locator('.transfer-insider-takeover').count();
/** The stored game after the next autosave. */
async function saved(page: Page): Promise<Saved> {
  await page.waitForTimeout(2600);
  return page.evaluate((key) => { const s = JSON.parse(localStorage.getItem(key) || '{}'); return { goals: Number(s.goals), offer: s.features?.transferSaga?.pendingOffer ?? null, owned: s.features?.starXI?.ownedIds ?? [] }; }, SAVE_KEY);
}
const focused = (page: Page) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null;
  const rect = el?.getBoundingClientRect();
  return { tag: el?.tagName.toLowerCase() ?? '', text: (el?.textContent ?? '').trim(), tabIndex: el?.getAttribute('tabindex') ?? null, inDialog: Boolean(el?.closest('.transfer-insider-takeover')), focusVisible: Boolean(el?.matches(':focus-visible')), outline: el ? getComputedStyle(el).outlineStyle : '', fullyVisible: rect ? rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth : false };
});
async function press(page: Page, key: string) { await page.keyboard.press(key); await page.waitForTimeout(150); return focused(page); }

for (const device of DEVICES) for (const locale of ['de', 'en'] as const) {
  const L = LABELS[locale];
  test(`${device.name} ${locale}: Angebot öffnet mit Fokus auf der Überschrift, Enter und Leertaste entscheiden nichts, Tab erreicht alle Aktionen`, async () => {
    const { context, page, errors } = await open(device, locale, offerFeatures(Date.now()));
    try {
      const before = await saved(page);
      assert.ok(before.offer && before.offer.fee > 0, 'synthetic paid offer is pending');
      const start = await focused(page);
      assert.equal(start.tag, 'h2', `${device.name} ${locale}: initial focus on the heading, not on «${start.text}»`);
      assert.equal(start.tabIndex, '-1');
      assert.ok(start.inDialog && start.focusVisible && start.outline !== 'none', 'heading focus is visible');
      // The top of the scrolling dialog stays in view: no scroll, kicker and heading on screen.
      const top = await page.evaluate(() => { const overlay = document.querySelector('.transfer-insider-takeover') as HTMLElement; const kicker = overlay.querySelector('.transfer-insider-kicker')!.getBoundingClientRect(); const heading = overlay.querySelector('h2')!.getBoundingClientRect(); return { scrollTop: overlay.scrollTop, kickerTop: kicker.top, headingBottom: heading.bottom, height: innerHeight }; });
      assert.equal(top.scrollTop, 0, 'dialog not scrolled on open');
      assert.ok(top.kickerTop >= 0 && top.headingBottom <= top.height, `top of the dialog visible: ${JSON.stringify(top)}`);
      // Enter and Space on the neutral start sell or keep nothing.
      for (const key of ['Enter', ' ']) {
        const after = await press(page, key);
        assert.equal(after.tag, 'h2', `${key === ' ' ? 'Space' : key} keeps the focus on the heading`);
        assert.equal(await dialogCount(page), 1, 'dialog still open');
      }
      const afterKeys = await saved(page);
      assert.equal(afterKeys.offer?.id, before.offer!.id, 'offer still pending after Enter and Space');
      assert.ok(afterKeys.owned.includes(before.offer!.playerId!), 'player still in the club');
      assert.ok(Math.abs(afterKeys.goals - before.goals) < before.offer!.fee, 'no fee credited');
      // Shift+Tab from the heading reaches the last action, Tab then wraps through all three in order.
      const path = [await press(page, 'Shift+Tab'), await press(page, 'Tab'), await press(page, 'Tab'), await press(page, 'Tab'), await press(page, 'Tab')];
      assert.deepEqual(path.map((f) => f.inDialog), [true, true, true, true, true], 'focus stays in the dialog');
      assert.equal(path[0].text, L.later);
      assert.match(path[1].text, L.sell);
      assert.equal(path[2].text, L.keep);
      assert.equal(path[3].text, L.later);
      assert.match(path[4].text, L.sell);
      for (const step of path) assert.ok(step.fullyVisible && step.focusVisible, `«${step.text}» focused, visible and fully on screen`);
      // Escape closes without a decision and gives the focus back.
      await page.keyboard.press('Escape'); await page.waitForTimeout(300);
      assert.equal(await dialogCount(page), 0, 'Escape closes the dialog');
      assert.equal((await focused(page)).inDialog, false);
      assert.equal((await saved(page)).offer?.id, before.offer!.id, 'offer still pending after Escape');
      // Reopened (reload within the announcement window): the heading gets the focus again.
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('.transfer-insider-takeover[role="dialog"]').waitFor({ timeout: 15000 }); await page.waitForTimeout(600);
      assert.equal((await focused(page)).tag, 'h2', 'reopened dialog starts on the heading again');
      // «Später entscheiden» by keyboard closes without a decision.
      assert.equal((await press(page, 'Shift+Tab')).text, L.later);
      await page.keyboard.press('Enter'); await page.waitForTimeout(300);
      assert.equal(await dialogCount(page), 0, 'Later closes the dialog');
      assert.equal((await saved(page)).offer?.id, before.offer!.id, 'offer still pending after Later');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

for (const locale of ['de', 'en'] as const) {
  const L = LABELS[locale], device = DEVICES[1];
  test(`${device.name} ${locale}: bewusst gewähltes Verkaufen und Behalten wirken wie bisher`, async () => {
    // Sell: Tab to «Verkaufen», then Enter.
    {
      const { context, page, errors } = await open(device, locale, offerFeatures(Date.now()));
      try {
        const before = await saved(page);
        assert.match((await press(page, 'Tab')).text, L.sell);
        await page.keyboard.press('Enter'); await page.waitForTimeout(400);
        const after = await saved(page);
        assert.equal(after.offer, null, 'offer answered');
        assert.ok(!after.owned.includes(before.offer!.playerId!), 'player sold');
        assert.ok(after.goals - before.goals >= before.offer!.fee, 'fee credited');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
    // Keep: Tab twice to «Behalten», then Space.
    {
      const { context, page, errors } = await open(device, locale, offerFeatures(Date.now()));
      try {
        const before = await saved(page);
        await press(page, 'Tab');
        assert.equal((await press(page, 'Tab')).text, L.keep);
        await page.keyboard.press(' '); await page.waitForTimeout(400);
        const after = await saved(page);
        assert.equal(after.offer, null, 'offer answered');
        assert.ok(after.owned.includes(before.offer!.playerId!), 'player kept');
        assert.ok(after.goals - before.goals < before.offer!.fee, 'no fee for keeping');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
  });
}

test(`${DEVICES[1].name}: Vertragsende ohne Entscheid fokussiert weiter «Weiter»`, async () => {
  for (const locale of ['de', 'en'] as const) {
    const { context, page, errors } = await open(DEVICES[1], locale, contractEndFeatures(Date.now()));
    try {
      const start = await focused(page);
      assert.equal(start.tag, 'button');
      assert.equal(start.text, LABELS[locale].continue);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
