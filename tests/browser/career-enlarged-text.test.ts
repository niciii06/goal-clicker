// Career page and shop with enlarged text (Notion 42caff63-6658-811f-91c3-f4336ea1e062, #71), without a database or a login: a synthetic local guest save.
// 1) /karriere at 390x844: the shared Solo/Co-op switch (.mode-switch) stays inside the visible width at 100 and 200 % text, wraps instead of overflowing, keeps its names and 44 px
//    touch targets, and nothing else on the page leaves the viewport (so an overflow cannot be blamed on a panel). "Before" is reproduced in the same page by switching the wrap off.
// 2) Short touch landscape 568x320 at 150 and 200 %: a shop tab becomes fully visible and uncovered inside the visual viewport at 44 x 44 CSS px and a real touch tap on that
//    visible coordinate selects it (no forced click, no tap outside the viewport).
// The text only enlargement is simulated in Chromium (--text tokens and px font sizes grow); it is not iOS Dynamic Type, not Safari and not WebKit.
//   node --import tsx --test --test-concurrency=1 tests/browser/career-enlarged-text.test.ts   (needs a build in .next)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { initialGameFeatures, normalizeGameFeatures } from '../../app/feature-data.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.CAREER_ENLARGED_PORT ?? 8893), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown>;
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

const TOKENS: Record<string, number> = { caption2: 11, caption: 12, footnote: 13, subhead: 15, callout: 16, body: 17, title3: 20, title2: 22, title1: 28, large: 34 };
// Text only enlargement: the --text tokens and every px font size in the style sheets grow by the factor.
async function enlargeText(page: Page, factor: number) {
  if (factor === 1) return;
  await page.addStyleTag({ content: `html:root{${Object.entries(TOKENS).map(([name, size]) => `--text-${name}:${size * factor}px !important;`).join('')}}` });
  await page.evaluate((f) => {
    const walk = (rules: CSSRuleList) => { for (const rule of Array.from(rules)) { const styled = rule as CSSStyleRule & { cssRules?: CSSRuleList }; if (styled.style && /^[\d.]+px$/.test(styled.style.fontSize)) styled.style.fontSize = `${parseFloat(styled.style.fontSize) * f}px`; if (styled.cssRules) walk(styled.cssRules); } };
    for (const sheet of Array.from(document.styleSheets)) { try { walk(sheet.cssRules); } catch { /* cross origin */ } }
  }, factor);
}
async function open(route: string, width: number, height: number, factor: number, font = '') {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'de-CH', deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  // Deterministic start: seed the synthetic save before the first navigation (once per page, guarded by a sessionStorage flag), so the live app never
  // races the writes and never measures the transient account screen. Then wait for the real controls before enlarging the text.
  const seed = [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, seasons: 14, features: normalizeGameFeatures(initialGameFeatures(1000011)), lastSaved: Date.now() }), WHATS_NEW_STORAGE_KEY, WHATS_NEW[0].id, TUTORIAL_STORAGE_KEY];
  await page.addInitScript(([k, v, sk, sv, tk]) => {
    try { if (sessionStorage.getItem('career-enlarged-seeded')) return; sessionStorage.setItem('career-enlarged-seeded', '1'); localStorage.clear(); localStorage.setItem(k, v); localStorage.setItem(sk, sv); localStorage.setItem(tk, JSON.stringify({ status: 'done' })); } catch { /* storage unavailable */ }
  }, seed);
  await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => { const visible = (el: Element | null) => { const r = el?.getBoundingClientRect(); return Boolean(r && r.width > 0 && r.height > 0); }; return location.pathname.startsWith('/karriere') ? visible(document.querySelector('.mode-switch button')) : visible(document.querySelector('.shop-tabs .tab-button')); }, undefined, { timeout: 30000 });
  await page.waitForTimeout(500);
  // font: a wider fallback face (CI machines without the app's first choice fonts use one) changes where text wraps, so the same checks run with it too.
  if (font) await page.addStyleTag({ content: `html, body, button, input, select, textarea { font-family: ${font}, sans-serif !important; }` });
  await enlargeText(page, factor); await page.waitForTimeout(300);
  return { page, context };
}
const SWITCH = () => (() => {
  const vv = window.visualViewport!, vw = vv.width, sw = document.querySelector('.mode-switch');
  const buttons = sw ? [...sw.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return { text: (b.textContent ?? '').trim(), l: r.left, r: r.right, w: r.width, h: r.height, clipped: b.scrollWidth > b.clientWidth + 1 }; }) : [];
  const outside = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && (r.right > vw + 1 || r.left < -1) && getComputedStyle(e).position !== 'fixed'; }).map((e) => `${e.tagName}.${typeof e.className === 'string' ? e.className.split(' ')[0] : ''}`.slice(0, 40));
  return { vw, layoutOverflow: document.documentElement.scrollWidth - vw, buttons, wrap: sw ? getComputedStyle(sw).flexWrap : null, outside: [...new Set(outside)], panel: [...document.querySelectorAll('.career-section')].filter((s) => { const r = s.getBoundingClientRect(); return r.right > vw + 1 || r.left < -1; }).length };
})();
type Switch = { vw: number; layoutOverflow: number; buttons: { text: string; l: number; r: number; w: number; h: number; clipped: boolean }[]; wrap: string | null; outside: string[]; panel: number };

for (const factor of [1, 1.5, 2]) {
  test(`/karriere 390x844, text ${factor * 100}%: the shared Solo/Co-op switch stays inside the viewport and wraps`, async () => {
    const { page, context } = await open('/karriere', 390, 844, factor);
    try {
      const now = await page.evaluate(SWITCH) as Switch;
      assert.equal(now.buttons.length, 2, 'both modes are there'); assert.match(now.buttons.map((b) => b.text).join('|'), /Singleplayer.*\|.*Koop/i, 'names unchanged');
      for (const b of now.buttons) { assert.ok(b.l >= -0.5 && b.r <= now.vw + 0.5, `"${b.text}" inside the width (${b.l.toFixed(1)}..${b.r.toFixed(1)} of ${now.vw})`); assert.ok(b.h >= 44 && b.w >= 44, `"${b.text}" is ${b.w.toFixed(0)} x ${b.h.toFixed(0)} (44 x 44 minimum)`); assert.equal(b.clipped, false, `"${b.text}" is not clipped`); }
      assert.equal(now.layoutOverflow, 0, 'no horizontal layout overflow');
      assert.deepEqual(now.outside, [], 'no element of the page leaves the viewport, so no panel can be blamed for the width');
      assert.equal(now.panel, 0, 'no career panel is wider than the viewport');
      if (factor === 1) assert.equal(new Set(now.buttons.map((b) => Math.round(b.l))).size, 2, 'at normal size the two modes stay side by side');
      if (factor === 2) {
        assert.equal(new Set(now.buttons.map((b) => Math.round(b.l))).size, 1, 'at 200 % the modes stack instead of overflowing');
        // Before: the same page without the wrap reproduces the overflow of the Solo/Co-op switch itself.
        await page.addStyleTag({ content: '.mode-switch { flex-wrap: nowrap !important; } .mode-switch button { white-space: nowrap !important; min-width: auto !important; }' }); await page.waitForTimeout(200);
        const before = await page.evaluate(SWITCH) as Switch;
        assert.ok(before.buttons.some((b) => b.l < -0.5 || b.r > before.vw + 0.5), `without the wrap a mode button leaves the viewport (${before.buttons.map((b) => `${b.l.toFixed(0)}..${b.r.toFixed(0)}`).join(' ')} of ${before.vw})`);
        assert.equal(before.panel, 0, 'and it is the switch, not a career panel');
      }
    } finally { await context.close(); }
  });
}

for (const [factor, font] of [[1.5, ''], [2, ''], [1.5, "'DejaVu Sans'"], [2, "'DejaVu Sans'"]] as const) {
  test(`short touch landscape 568x320, text ${factor * 100}%${font ? ', wide fallback font' : ''}: a real tap selects a fully visible, uncovered 44 x 44 shop tab`, async () => {
    const { page, context } = await open('/home', 568, 320, factor, font);
    try {
      const tab = page.locator('.shop-tabs .tab-button').nth(1);
      assert.equal(/active/.test((await tab.getAttribute('class')) ?? ''), false, 'the second shop tab starts unselected');
      const probe = () => tab.evaluate((element) => {
        const vv = window.visualViewport!, rect = element.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2, hit = document.elementFromPoint(x, y);
        const inside = rect.top >= 0 && rect.bottom <= vv.height && rect.left >= 0 && rect.right <= vv.width;
        return { x, y, w: rect.width, h: rect.height, inside, uncovered: Boolean(hit && (hit === element || element.contains(hit))), cover: hit ? `${hit.tagName}.${typeof hit.className === 'string' ? hit.className.split(' ')[0] : ''}` : 'none', vh: vv.height, top: rect.top, bottom: rect.bottom };
      });
      // Bring it into view the way a user scrolls (the tab bar is fixed, the header scrolls away in short landscape); try centre, end, start.
      let found: Awaited<ReturnType<typeof probe>> | null = null; const tried: string[] = [];
      for (const block of ['center', 'end', 'start'] as const) {
        await tab.evaluate((e, b) => e.scrollIntoView({ block: b, behavior: 'instant' }), block); await page.waitForTimeout(150);
        const p = await probe(); tried.push(`${block}: top ${p.top.toFixed(0)} bottom ${p.bottom.toFixed(0)} of ${p.vh.toFixed(0)}, covered by ${p.uncovered ? 'nothing' : p.cover}`);
        if (p.inside && p.uncovered) { found = p; break; }
      }
      assert.ok(found, `the shop tab can be brought fully into the viewport and uncovered: ${tried.join(' | ')}`);
      assert.ok(found!.w >= 44 && found!.h >= 44, `the visible shop tab is ${found!.w.toFixed(0)} x ${found!.h.toFixed(0)} (44 x 44 minimum)`);
      await page.touchscreen.tap(found!.x, found!.y); await page.waitForTimeout(150);
      assert.match((await tab.getAttribute('class')) ?? '', /active/, 'a tap on that visible coordinate selects the tab');
      assert.equal(await tab.getAttribute('aria-pressed'), 'true'); assert.equal(await page.locator('.shop-tabs .tab-button.active').count(), 1, 'exactly one shop tab is selected');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.visualViewport!.width); assert.equal(overflow, 0, 'no horizontal overflow');
    } finally { await context.close(); }
  });
}
