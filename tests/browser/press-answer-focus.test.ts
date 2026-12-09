// Press conference after a finished match (Notion 42faff63-6658-811d-b161-cab9ee724acf): a keyboard answer must not drop the focus to the page.
// The answer buttons disappear when the answer is saved; after a successful Enter or Space answer the focus moves once to the visible answer (the quote), only if the
// person has not moved on. Pointer and touch answers, failed answers, a reload and other matches never move focus. Isolated synthetic saves, Chromium only; no claim about
// WebKit, Safari or VoiceOver. The polite reward toast is not asserted here: it waits in a priority queue behind other toasts of the fixture match (a red card toast, for example), so its timing is
// not deterministic; the change leaves showToast untouched. Part 1 runs the real app with the finished match fixture of the smoke test, part 2 drives the real panel component in an isolated page
// (esbuild bundle, no app server) so that the asynchronous success and failure and the "already moved on" cases are deterministic.
//   node --import tsx --test --test-concurrency=1 tests/browser/press-answer-focus.test.ts   (part 1 needs a build in .next)
/* eslint-disable @typescript-eslint/no-explicit-any -- evaluated page results are plain objects */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { advanceCupMatch, beginSeasonCupMatch, getStarXISelection, normalizeGameFeatures, resumeCupMatch, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { prepareCareerMatch } from '../../app/career-data.ts';
import { WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.PRESS_FOCUS_PORT ?? 8931), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown>, bundle = '';

/** The finished match of the smoke test: a season match played to its end, 30 seconds ago, so the press conference is open. */
function finishedMatch(now: number): GameFeatures {
  const f: any = normalizeGameFeatures(structuredClone(baseSave.features as GameFeatures));
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 97).slice(0, 120).map((p) => p.id) });
  f.nextEventAt = now + 1e9; f.nextVarAt = now + 1e9; f.transferSaga.nextAt = now + 1e9;
  const g: any = normalizeGameFeatures(f);
  g.cup = beginSeasonCupMatch(g.cup, g.seasonMode, now, getStarXISelection(g.starXI.ownedIds, g.starXI.lineupIds), g.starXI.formationPositions, g.starXI.lineupIds, g.starXI.benchIds);
  prepareCareerMatch(g);
  for (let i = 0; i < 2000 && g.cup.active; i++) {
    if (g.cup.matchPaused) g.cup = resumeCupMatch(g.cup, g.cup.lastTickAt);
    g.cup = advanceCupMatch(g.cup, 85, Math.min(g.cup.matchEndsAt, g.cup.lastTickAt + 20000), Math.random, getStarXISelection(g.starXI.ownedIds, g.starXI.lineupIds), g.starXI.formationPositions).cup;
  }
  const shift = now - 30000 - g.cup.matchEndsAt;
  g.cup = { ...g.cup, matchStartedAt: g.cup.matchStartedAt + shift, matchEndsAt: g.cup.matchEndsAt + shift, lastTickAt: g.cup.lastTickAt + shift };
  return g;
}

const HARNESS_ENTRY = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { PressConferencePanel } from ${JSON.stringify(resolve('app/press-conference-panel.tsx'))};
import { answerPressConference } from ${JSON.stringify(resolve('app/press-conference.ts'))};
const root = createRoot(document.getElementById('root'));
const h = { features: null, calls: [], resolvers: [], mode: 'manual' };
function render() {
  flushSync(() => root.render(React.createElement(PressConferencePanel, { features: h.features, busy: false, reward: 1200, format: String,
    onAnswer: (matchId, questionId, index) => { h.calls.push([matchId, questionId, index]); if (h.mode === 'sync') return undefined; return new Promise((ok, fail) => h.resolvers.push({ ok, fail, call: [matchId, questionId, index] })); } })));
}
h.init = (features) => { h.features = features; h.calls = []; h.resolvers = []; render(); };
h.save = (matchId, shift) => { const f = h.features, c = h.calls[h.calls.length - 1], r = answerPressConference(f.press, f.cup, f.club.name, matchId ?? c[0], c[1], (c[2] + (shift ?? 0)) % 3, Date.now()); f.press = r.press; render(); };
h.otherMatch = () => { const f = h.features, c = h.calls[h.calls.length - 1]; const r = answerPressConference(f.press, f.cup, f.club.name, c[0], c[1], c[2], Date.now());
  f.press = { ...r.press, last: { ...r.press.last, matchId: 'another-match' } }; f.cup = { ...f.cup, careerMatchId: 'another-match' }; render(); };
h.settle = (how) => { const r = h.resolvers.shift(); if (how === 'ok') r.ok({ matchId: r.call[0], questionId: r.call[1], answerIndex: r.call[2] }); else if (how === 'none') r.ok(undefined); else if (how === 'other') r.ok({ matchId: r.call[0], questionId: r.call[1], answerIndex: (r.call[2] + 1) % 3 }); else r.fail(new Error('answer failed')); };
window.__h = h;
`;

before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  bundle = (await build({ stdin: { contents: HARNESS_ENTRY, resolveDir: resolve('.'), loader: 'tsx' }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' })).outputFiles[0].text;
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage(); await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await page.close();
});
after(async () => { await browser?.close(); if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } } });

// ---------- part 1: the real app, the finished match fixture ----------
type Device = { name: string; width: number; height: number; touch: boolean; scheme: 'light' | 'dark' };
const DEVICES: Device[] = [{ name: 'phone 390 light', width: 390, height: 844, touch: true, scheme: 'light' }, { name: 'phone 390 dark', width: 390, height: 844, touch: true, scheme: 'dark' }, { name: 'desktop 1280', width: 1280, height: 900, touch: false, scheme: 'light' }];
async function openApp(device: Device) {
  const now = Date.now();
  const context = await browser.newContext({ viewport: { width: device.width, height: device.height }, colorScheme: device.scheme, locale: 'de-CH', deviceScaleFactor: 2, ...(device.touch ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  const saveJson = JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, stars: 10, features: finishedMatch(now), lastSaved: now });
  await page.addInitScript(([k, v, sk, sv]) => { try { if (sessionStorage.getItem('press-seeded')) return; sessionStorage.setItem('press-seeded', '1'); localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(sk, sv); } catch { /* storage unavailable */ } }, [SAVE_KEY, saveJson, WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id]);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  const games = page.getByRole('button', { name: 'Spiele', exact: true }).first();
  if (await games.count()) { await games.click(); }
  await page.locator('.press-conference .press-answers button').first().waitFor({ timeout: 20000 });
  return { page, context };
}
const WHERE = () => (() => {
  const a = document.activeElement as HTMLElement, panel = document.querySelector('.press-conference');
  const cs = getComputedStyle(a);
  return { tag: a.tagName, inPanel: Boolean(panel && panel.contains(a)), onQuote: a.tagName === 'BLOCKQUOTE', visible: a.matches(':focus-visible'), outline: `${cs.outlineStyle} ${cs.outlineWidth}`, answered: Boolean(panel?.classList.contains('answered')), panels: document.querySelectorAll('.press-conference').length, buttons: panel ? panel.querySelectorAll('button').length : 0 };
})();
async function names(page: Page) { return page.locator('.press-answers button').evaluateAll((buttons) => buttons.map((b) => ({ name: (b.textContent ?? '').trim(), type: b.getAttribute('type') }))); }

for (const device of DEVICES) {
  for (const key of ['Enter', 'Space'] as const) {
    test(`${device.name}: ${key} on an answer moves focus once to the visible answer and answers once`, async () => {
      const { page, context } = await openApp(device);
      try {
        const before = await names(page);
        assert.equal(before.length, 3); for (const b of before) { assert.ok(b.name.length > 5, 'each answer button has its text as name'); assert.equal(b.type, 'button'); }
        await page.locator('.press-answers button').nth(1).focus(); await page.keyboard.press(key === 'Space' ? ' ' : 'Enter'); await page.waitForTimeout(700);
        const w = await page.evaluate(WHERE) as any;
        assert.equal(w.answered, true, 'the answer was saved'); assert.equal(w.panels, 1); assert.equal(w.buttons, 0, 'no answer button is left, so only one answer is possible');
        assert.equal(w.onQuote, true, `focus is on the visible answer (is on ${w.tag})`); assert.equal(w.inPanel, true); assert.equal(w.visible, true, 'the focus ring is shown'); assert.ok(!w.outline.startsWith('none'), `visible outline (${w.outline})`);
        await page.waitForTimeout(500); assert.equal(((await page.evaluate(WHERE)) as any).onQuote, true, 'focus stays there');
        await page.keyboard.press('Tab'); assert.equal(((await page.evaluate(WHERE)) as any).onQuote, false, 'Tab moves on from the answer');
      } finally { await context.close(); }
    });
  }
  test(`${device.name}: a pointer ${device.touch ? 'tap' : 'click'} answers without moving focus, a reload does not move it either`, async () => {
    const { page, context } = await openApp(device);
    try {
      const button = page.locator('.press-answers button').nth(2);
      if (device.touch) { await button.scrollIntoViewIfNeeded(); const box = (await button.boundingBox())!; await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); } else await button.click();
      await page.waitForTimeout(700);
      const w = await page.evaluate(WHERE) as any;
      assert.equal(w.answered, true); assert.equal(w.onQuote, false, `no focus move after a pointer answer (is on ${w.tag})`); assert.equal(w.tag, 'BODY');
      await page.reload({ waitUntil: 'networkidle' }); await page.waitForTimeout(800);
      const again = await page.evaluate(WHERE) as any;
      assert.equal(again.onQuote, false, 'a reload does not move focus'); assert.equal(again.answered, true, 'the answer is still shown');
    } finally { await context.close(); }
  });
}

// ---------- part 2: the real panel, deterministic asynchronous cases ----------
async function harness() {
  const now = Date.now(), features = finishedMatch(now);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-CH' });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.route('http://press.test/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><body><input id="other" aria-label="other"><div id="root"></div></body>' }));
  await page.goto('http://press.test/'); await page.addScriptTag({ content: bundle });
  await page.evaluate((f) => (window as any).__h.init(f), features);
  return { page, context };
}
const focusNow = (page: Page) => page.evaluate(() => { const a = document.activeElement as HTMLElement; return { tag: a.tagName, id: a.id, onQuote: a.tagName === 'BLOCKQUOTE' }; });
const frames = (page: Page, n = 4) => page.evaluate((count) => new Promise<void>((done) => { let i = 0; const step = () => (++i >= count ? done() : requestAnimationFrame(step)); requestAnimationFrame(step); }), n);
const pressFirst = async (page: Page, key: string) => { await page.locator('.press-answers button').first().focus(); await page.keyboard.press(key); };

test('async success: focus stays until the answer is saved, then moves once to the answer', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, 'Enter'); await frames(page);
    assert.equal((await focusNow(page)).tag, 'BUTTON', 'while the answer is on its way the button keeps focus');
    assert.equal(await page.evaluate(() => (window as any).__h.calls.length), 1, 'one Enter is one answer');
    await page.evaluate(() => (window as any).__h.settle('ok')); await frames(page);
    await page.evaluate(() => (window as any).__h.save());
    await frames(page); assert.equal((await focusNow(page)).onQuote, true, 'focus is on the answer after success');
    await page.keyboard.press('Enter'); await frames(page); assert.equal(await page.evaluate(() => (window as any).__h.calls.length), 1, 'Enter on the answer does not answer again');
    await page.evaluate(() => { const q = document.querySelector('blockquote')!; (window as any).__focusEvents = 0; q.addEventListener('focus', () => { (window as any).__focusEvents++; }); (window as any).__h.init((window as any).__h.features); });
    await frames(page); assert.equal(await page.evaluate(() => (window as any).__focusEvents), 0, 'later renders do not move focus again');
  } finally { await context.close(); }
});
test('async success where the result arrives before the call settles: focus moves when the action reports it, not before', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, ' '); await page.evaluate(() => (window as any).__h.save()); await frames(page);
    assert.equal((await focusNow(page)).onQuote, false, 'the result is on screen, but this action has not reported it yet');
    await page.evaluate(() => (window as any).__h.settle('ok')); await frames(page);
    assert.equal((await focusNow(page)).onQuote, true, 'Space answer: focus on the answer once the action reported it');
  } finally { await context.close(); }
});
test('another answer wins (co-op, same match and question, other index) before the local call is rejected: no focus move', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, 'Enter'); await frames(page);
    await page.evaluate(() => (window as any).__h.save(undefined, 1)); await frames(page);
    assert.equal((await focusNow(page)).onQuote, false, 'before the rejection: a result for the same question but another answer must not take focus');
    await page.evaluate(() => (window as any).__h.settle('fail')); await frames(page, 6);
    assert.equal((await focusNow(page)).onQuote, false, 'after the rejection: still no focus move');
  } finally { await context.close(); }
});
test('another answer wins and the local call then reports success or nothing: no focus move', async () => {
  for (const how of ['ok', 'none']) {
    const { page, context } = await harness();
    try {
      await pressFirst(page, 'Enter'); await page.evaluate(() => (window as any).__h.save(undefined, 2)); await frames(page);
      await page.evaluate((h) => (window as any).__h.settle(h), how); await frames(page, 6);
      assert.equal((await focusNow(page)).onQuote, false, `the shown answer is not the pressed one (call reported ${how})`);
    } finally { await context.close(); }
  }
});
test('a call that reports another answer than the pressed one never moves focus', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, 'Enter'); await page.evaluate(() => (window as any).__h.settle('other')); await page.evaluate(() => (window as any).__h.save()); await frames(page, 6);
    assert.equal((await focusNow(page)).onQuote, false);
  } finally { await context.close(); }
});
test('async failure: no focus move, and a later result from elsewhere does not steal focus', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, 'Enter'); await page.evaluate(() => (window as any).__h.settle('fail')); await frames(page, 6);
    assert.equal((await focusNow(page)).tag, 'BUTTON', 'the failed answer leaves focus on its button');
    assert.equal(await page.locator('.press-answers button').count(), 3, 'the answers stay available for another try');
    await page.locator('#other').focus(); await page.evaluate(() => (window as any).__h.save()); await frames(page);
    assert.deepEqual(await focusNow(page), { tag: 'INPUT', id: 'other', onQuote: false }, 'an answer saved elsewhere later does not take focus');
    // and without the person having moved at all: the failed button disappears because another device answered
    const second = await harness();
    try {
      await pressFirst(second.page, 'Enter'); await second.page.evaluate(() => (window as any).__h.settle('fail')); await frames(second.page, 6);
      await second.page.evaluate(() => (window as any).__h.save()); await frames(second.page);
      assert.equal((await focusNow(second.page)).onQuote, false, 'a failure ended the wish to move focus');
    } finally { await second.context.close(); }
  } finally { await context.close(); }
});
test('a call that reports nothing: a result from elsewhere does not take focus, before or after the call settles', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, 'Enter'); await page.evaluate(() => (window as any).__h.settle('none')); await frames(page);
    await page.evaluate(() => (window as any).__h.save()); await frames(page);
    assert.equal((await focusNow(page)).onQuote, false, 'the action reported nothing, so the wish has ended');
  } finally { await context.close(); }
});
test('a reported answer whose result never arrives: after the grace period nothing takes focus', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, 'Enter'); await page.evaluate(() => (window as any).__h.settle('ok')); await page.waitForTimeout(1800);
    await page.evaluate(() => (window as any).__h.save()); await frames(page);
    assert.equal((await focusNow(page)).onQuote, false, 'the wish to move focus has ended');
  } finally { await context.close(); }
});
test('pointer answer (mouse) never moves focus, even when saved asynchronously', async () => {
  const { page, context } = await harness();
  try {
    await page.locator('.press-answers button').nth(1).click(); await page.evaluate(() => (window as any).__h.settle('ok')); await page.evaluate(() => (window as any).__h.save()); await frames(page);
    assert.equal((await focusNow(page)).onQuote, false, 'no focus move after a click'); assert.equal((await focusNow(page)).tag, 'BODY');
  } finally { await context.close(); }
});
test('the person moved on before the result: focus is not taken', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, 'Enter'); await page.locator('#other').focus(); await page.evaluate(() => (window as any).__h.save()); await frames(page);
    assert.deepEqual(await focusNow(page), { tag: 'INPUT', id: 'other', onQuote: false });
    const second = await harness();
    try {
      await pressFirst(second.page, 'Enter'); await second.page.mouse.click(300, 600); await second.page.evaluate(() => (window as any).__h.save()); await frames(second.page);
      assert.equal((await focusNow(second.page)).onQuote, false, 'a pointer press elsewhere also counts as moving on');
    } finally { await second.context.close(); }
  } finally { await context.close(); }
});
test('a result for another match does not take focus', async () => {
  const { page, context } = await harness();
  try {
    await pressFirst(page, 'Enter'); await page.evaluate(() => (window as any).__h.otherMatch()); await frames(page);
    assert.equal((await focusNow(page)).onQuote, false, 'the answered match is not the one that was answered');
  } finally { await context.close(); }
});
