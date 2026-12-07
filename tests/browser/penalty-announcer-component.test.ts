// PenaltyAnnouncer as a real React component in Chromium (Notion 42faff63-6658-813e-a2b8-d59a2f5fed97, WCAG 4.1.3). A season match cannot be steered into a second
// shoot-out deterministically, so this mounts the shipped component (bundled from app/penalty-announcer.tsx) and feeds it the event lists a game produces: unrelated
// renders, one kick at a time, the deciding kick, a state loaded after mount, and a following shoot-out. It checks DOM updates of the status regions in Chromium; it makes no
// claim about VoiceOver or any other screen reader.
//   node --import tsx --test tests/browser/penalty-announcer-component.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';

const ENTRY = `
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { PenaltyAnnouncer } from './app/penalty-announcer';
import { chooseLocale, resetLocaleForTests } from './app/i18n/runtime';
const root = createRoot(document.getElementById('root'));
window.penalty = {
  locale: (l) => (l === 'en' ? chooseLocale('en') : resetLocaleForTests()),
  render: (events, tick) => flushSync(() => root.render(<><PenaltyAnnouncer events={events} scope="kick" /><PenaltyAnnouncer events={events} scope="result" /><i>{tick}</i></>)),
};`;

let browser: Browser, bundle: string;
before(async () => {
  const out = await build({ stdin: { contents: ENTRY, resolveDir: process.cwd(), loader: 'tsx', sourcefile: 'entry.tsx' }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' });
  bundle = out.outputFiles[0].text;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); });

type Kick = { id: string; side: 'home' | 'away'; playerId: null; player: string; direction: 'left'; keeperDirection: 'right'; outcome: 'goal' | 'save' | 'miss'; createdAt: number; homeScore: number; awayScore: number; homeTaken: number; awayTaken: number };
let n = 0;
const kick = (side: 'home' | 'away', outcome: Kick['outcome'], score: [number, number], taken: [number, number]): Kick => ({ id: `k${++n}`, side, playerId: null, player: side === 'home' ? 'Mara Keller' : 'Jon Weber', direction: 'left', keeperDirection: 'right', outcome, createdAt: n, homeScore: score[0], awayScore: score[1], homeTaken: taken[0], awayTaken: taken[1] });

async function harness(locale: 'de' | 'en') {
  const context = await browser.newContext(); const page = await context.newPage();
  await page.setContent('<main id="root"></main>'); await page.addScriptTag({ content: bundle });
  await page.evaluate((l) => (window as unknown as { penalty: { locale: (x: string) => void } }).penalty.locale(l), locale);
  // Every non-empty text a region ever shows, per region (0 = kick region inside the dialog, 1 = result region outside).
  await page.evaluate(() => { const w = window as unknown as { log: string[][]; watch: () => void }; w.log = [[], []];
    w.watch = () => document.querySelectorAll('[role="status"]').forEach((r, i) => new MutationObserver(() => { const t = (r.textContent ?? '').trim(); if (t) w.log[i].push(t); }).observe(r, { childList: true, subtree: true, characterData: true })); });
  const render = (events: Kick[], tick = 0) => page.evaluate(([e, t]) => (window as unknown as { penalty: { render: (a: unknown, b: unknown) => void } }).penalty.render(e, t), [events, tick] as const);
  const texts = () => page.locator('[role="status"]').evaluateAll((all) => all.map((e) => (e.textContent ?? '').trim()));
  const log = () => page.evaluate(() => (window as unknown as { log: string[][] }).log);
  return { context, page, render, texts, log, watch: () => page.evaluate(() => (window as unknown as { watch: () => void }).watch()) };
}
async function run(page: Page, ms = 50) { await page.waitForTimeout(ms); }

for (const locale of ['de', 'en'] as const) {
  test(`announces each kick once, the deciding kick from the persistent region, and nothing stale in a following shoot-out (${locale})`, async () => {
    const h = await harness(locale);
    try {
      const open = locale === 'de' ? /Als Nächstes/ : /next\./, won = locale === 'de' ? /Elfmeterschiessen gewonnen, 3:0\.$/ : /Penalty shoot-out won, 3:0\.$/;
      /** A club that scores and an opponent that misses five times: open after five kicks, decided 3:0 by the opponent's third miss. */
      const shootout = () => [kick('home', 'goal', [1, 0], [1, 0]), kick('away', 'miss', [1, 0], [1, 1]), kick('home', 'goal', [2, 0], [2, 1]), kick('away', 'save', [2, 0], [2, 2]), kick('home', 'goal', [3, 0], [3, 2]), kick('away', 'save', [3, 0], [3, 3])];
      // Mount with an empty list: two regions, both polite status, both empty.
      await h.render([]); await h.watch();
      assert.deepEqual(await h.page.locator('[role="status"]').evaluateAll((all) => all.map((e) => [e.getAttribute('aria-live'), e.getAttribute('aria-atomic')])), [['polite', 'true'], ['polite', 'true']]);
      assert.deepEqual(await h.texts(), ['', '']);
      const first = shootout();
      // Unrelated renders with equal content in a fresh array announce nothing.
      await h.render(first.slice(0, 1), 1); await run(h.page); let log = await h.log();
      assert.equal(log[0].length, 1, 'first kick announced in the kick region'); assert.equal(log[1].length, 0);
      for (let tick = 2; tick < 6; tick++) await h.render(first.slice(0, 1).map((k) => ({ ...k })), tick);
      await run(h.page); log = await h.log(); assert.equal(log[0].length, 1, 'no duplicates on unrelated renders'); assert.match(log[0][0], open);
      // Kicks that leave it open: one each, always the kick region.
      for (let i = 2; i <= 5; i++) await h.render(first.slice(0, i));
      await run(h.page); log = await h.log();
      assert.equal(log[0].length, 5, `five open kicks: one announcement each (${JSON.stringify(log[0])})`); assert.equal(log[1].length, 0, 'the result region is silent while the shoot-out is open');
      // The deciding kick: one announcement from the persistent result region, none from the kick region.
      await h.render(first); await run(h.page); log = await h.log();
      assert.equal(log[0].length, 5, 'the kick region says nothing for the deciding kick'); assert.equal(log[1].length, 1, 'the result region announces the deciding kick once');
      assert.match(log[1][0], won); assert.doesNotMatch(log[1][0], open, 'no next role after the end');
      for (let tick = 7; tick < 11; tick++) await h.render(first.map((k) => ({ ...k })), tick);
      await run(h.page); log = await h.log(); assert.equal(log[1].length, 1, 'no replay on unrelated renders after the end');
      // A state loaded after mount (cloud or co-op replacement) is silent.
      const loaded = [kick('home', 'goal', [1, 0], [1, 0]), kick('away', 'goal', [1, 1], [1, 1]), kick('home', 'save', [1, 1], [2, 1])];
      await h.render(loaded); await run(h.page); log = await h.log(); assert.deepEqual([log[0].length, log[1].length], [5, 1], 'a replaced list is not announced');
      // The next shoot-out: the list is reset (stale text cleared), then its first kick is announced and the old result is not repeated.
      await h.render([]); await run(h.page);
      assert.deepEqual(await h.texts(), ['', ''], 'no stale announcement when the next shoot-out starts');
      const second = shootout();
      await h.render(second.slice(0, 1)); await run(h.page); log = await h.log();
      assert.equal(log[0].length, 6, 'the first kick of the next shoot-out is announced'); assert.equal(log[1].length, 1, 'the earlier result is not replayed');
      assert.equal((await h.texts())[1], '', 'the result region holds no stale text during the next shoot-out');
      for (let i = 2; i <= second.length; i++) await h.render(second.slice(0, i));
      await run(h.page); log = await h.log();
      assert.equal(log[1].length, 2, 'the second shoot-out is decided once more and announced once'); assert.match(log[1][1], won); assert.equal(log[0].length, 10, 'and its open kicks were announced one each');
    } finally { await h.context.close(); }
  });
}

test('mounting with a finished shoot-out in the list, or loading it after mount, is silent', async () => {
  const h = await harness('en');
  try {
    const done = [kick('home', 'goal', [1, 0], [1, 0]), kick('away', 'miss', [1, 0], [1, 1]), kick('home', 'goal', [2, 0], [2, 1]), kick('away', 'miss', [2, 0], [2, 2]), kick('home', 'goal', [3, 0], [3, 2]), kick('away', 'miss', [3, 0], [3, 3])];
    await h.render(done); await h.watch(); await run(h.page);
    assert.deepEqual(await h.texts(), ['', ''], 'mounting with a finished list announces nothing');
    const fresh = await harness('en');
    try { await fresh.render([]); await fresh.watch(); await fresh.render(done); await run(fresh.page); assert.deepEqual(await fresh.log(), [[], []], 'loading a finished list after mount announces nothing'); } finally { await fresh.context.close(); }
  } finally { await h.context.close(); }
});
