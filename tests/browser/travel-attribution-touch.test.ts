// Travel map credits (Notion: Apple Design Skill, alle Buttons erneut prüfen): «© OpenStreetMap» and «Kartenfehler melden» were links about 16 px high on touch.
// On a coarse pointer each link now has its own 44 x 44 px target and the credit line wraps under the map; the mouse layout is unchanged. Every request to openstreetmap.org
// is answered by this test (nothing leaves the machine), popups are caught and closed. Synthetic guest only.
//   node --import tsx --test tests/browser/travel-attribution-touch.test.ts   (needs a build in .next)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { TOURNAMENTS, normalizeGameFeatures } from '../../app/feature-data.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';
import { createJourney, fixtureFor } from '../../app/travel-data.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';

const PORT = Number(process.env.TRAVEL_ATTRIBUTION_PORT ?? 8795), BASE = `http://127.0.0.1:${PORT}`, SAVE_KEY = 'goalClickerSiteSaveV3';
let server: ChildProcess | undefined, browser: Browser, baseSave: Record<string, unknown>;
const external: string[] = [], tiles: string[] = [];

/** A valid 256 x 256 PNG (a flat map-blue square) built here, so the success case of the tile requests is answered locally and nothing reaches a tile provider. */
function tilePng(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const head = Buffer.alloc(4); head.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type, 'ascii'), data]); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(body)); return Buffer.concat([head, body, tail]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(256, 0); ihdr.writeUInt32BE(256, 4); ihdr[8] = 8; ihdr[9] = 2; // 8 bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: 256 }, () => [170, 211, 223]).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: 256 }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
const TILE = tilePng();

before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first.');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true, env: { ...process.env, PORT: String(PORT) } });
  for (let i = 0; i < 240; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage({ locale: 'de-CH' });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!);
  await page.close();
});
after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } }
});

type View = { n: string; w: number; h: number; touch: boolean; scheme: 'light' | 'dark' };
const VIEWS: View[] = [
  { n: '390 light', w: 390, h: 844, touch: true, scheme: 'light' }, { n: '390 dark', w: 390, h: 844, touch: true, scheme: 'dark' },
  { n: '320 light', w: 320, h: 640, touch: true, scheme: 'light' }, { n: '320 dark', w: 320, h: 640, touch: true, scheme: 'dark' },
];
const STATES = [['active', 600000], ['arrived', 3 * 86400000]] as const;

async function open(view: View, locale: 'de' | 'en', age: number, tileMode: 'blocked' | 'ok' = 'blocked') {
  external.length = 0; tiles.length = 0; // each case counts its own requests
  const context = await browser.newContext({ viewport: { width: view.w, height: view.h }, colorScheme: view.scheme, locale: locale === 'de' ? 'de-CH' : 'en-GB', ...(view.touch ? { hasTouch: true, isMobile: true } : {}) });
  // Nothing may reach the real map site: answer every request there ourselves and record it.
  // Map tiles are blocked on purpose: the failed tiles show the fallback notice, which must not touch the credit links.
  await context.route(/tile\.openstreetmap\.org/i, (route) => { tiles.push(route.request().url()); return tileMode === 'ok' ? route.fulfill({ status: 200, contentType: 'image/png', body: TILE }) : route.abort('blockedbyclient'); });
  await context.route(/^https?:\/\/(?!tile\.)[^/]*(openstreetmap\.org|fossgis|overpass)/i, (route) => { external.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>stub</title>' }); });
  const page = await context.newPage();
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY);
  const f = normalizeGameFeatures(structuredClone((baseSave as { features: never }).features));
  const fx = [fixtureFor(f, 'season'), ...TOURNAMENTS.map((t) => fixtureFor(f, 'tournament', t.id))].find((c) => c.away) ?? fixtureFor(f, 'tournament', 'stadium');
  const now = Date.now(); f.travel.journey = createJourney(fx, now - age, () => 0.5, f);
  f.nextEventAt = now + 1e9; f.nextVarAt = now + 1e9; f.transferSaga.nextAt = now + 1e9;
  await page.evaluate(([k, v, seen, tut, id, lk, loc]) => { localStorage.setItem(k, v); localStorage.setItem(seen, id); localStorage.setItem(tut, JSON.stringify({ status: 'done' })); localStorage.setItem(lk, loc); },
    [SAVE_KEY, JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, features: normalizeGameFeatures(f), lastSaved: now }), WHATS_NEW_STORAGE_KEY, TUTORIAL_STORAGE_KEY, WHATS_NEW[0].id, LOCALE_STORAGE_KEY, locale]);
  await page.goto(`${BASE}/spiele`, { waitUntil: 'networkidle' });
  await page.locator('.travel-attribution').waitFor({ state: 'attached', timeout: 15000 });
  if (tileMode === 'blocked') await page.locator('.travel-map-fallback').waitFor({ state: 'visible', timeout: 15000 });
  else { // success tiles: wait until the answered tile requests have stopped coming (bounded), then the failure banner must not exist
    let last = -1; for (let i = 0; i < 20 && tiles.length !== last; i++) { last = tiles.length; await page.waitForTimeout(500); }
    assert.ok(tiles.length > 0, 'the map asked for tiles (all answered locally)');
  }
  await page.locator('.travel-attribution').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  return { page, context };
}

const rect = (page: Page, sel: string) => page.evaluate((s) => Array.from(document.querySelectorAll(s)).map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, text: (e.textContent ?? '').trim(), href: e.getAttribute('href') }; }), sel);
const overlap = (a: { l: number; t: number; r: number; b: number }, b: { l: number; t: number; r: number; b: number }) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;

for (const locale of ['de', 'en'] as const) for (const view of VIEWS) for (const [state, age] of STATES) {
  test(`attribution links touch ${locale} ${view.n} ${state}`, async () => {
    const { page, context } = await open(view, locale, age);
    try {
      const links = await rect(page, '.travel-attribution a');
      assert.equal(links.length, 2);
      assert.deepEqual(links.map((l) => l.href), ['https://www.openstreetmap.org/copyright', 'https://www.openstreetmap.org/fixthemap']);
      assert.equal(links[0].text, '© OpenStreetMap');
      assert.equal(links[1].text, locale === 'de' ? 'Kartenfehler melden' : 'Report a map error');
      for (const l of links) { assert.ok(l.w >= 43.5 && l.h >= 43.5, `${l.text} is ${l.w}x${l.h}`); assert.ok(l.l >= -0.5 && l.r <= view.w + 0.5, `${l.text} inside viewport`); }
      assert.ok(!overlap(links[0], links[1]), 'links do not overlap each other');
      const wrap = (await rect(page, '.travel-map-wrap'))[0], credit = (await rect(page, '.travel-attribution'))[0];
      for (const l of links) assert.ok(l.l >= wrap.l - 0.5 && l.r <= wrap.r + 0.5 && l.b <= wrap.b + 0.5, 'links stay inside the map card');
      assert.ok((await rect(page, '.travel-attribution'))[0].text.includes('FOSSGIS / Overpass'), 'the inline credit text is still shown');
      for (const c of await rect(page, '.travel-map-controls button')) { assert.ok(!overlap(c, credit) , `map control ${c.text || 'button'} does not overlap the credit line`); assert.ok(c.w >= 43.5 && c.h >= 43.5, 'map controls keep 44 px'); }
      // Strict fallback checks: the notice is visible, a block row of its own below the links with a clear gap, and every link point up to its edges still hits the link.
      const fb = (await rect(page, '.travel-map-fallback'))[0];
      assert.ok(fb && fb.w > 0 && fb.h > 0, 'fallback notice is visible');
      assert.equal(await page.locator('.travel-map-fallback').evaluate((e) => getComputedStyle(e).display), 'block', 'fallback is a block row');
      for (const l of links) { assert.ok(!overlap(l, fb), `${l.text} does not overlap the fallback`); assert.ok(fb.t - l.b >= 4 - 0.5, `${l.text} to fallback gap ${fb.t - l.b}`); }
      for (const c of await rect(page, '.travel-map-controls button')) assert.ok(!overlap(c, fb), 'map controls do not overlap the fallback');
      assert.ok(fb.l >= wrap.l - 0.5 && fb.r <= wrap.r + 0.5 && fb.b <= wrap.b + 0.5, 'fallback stays inside the map card');
      const hits = await page.evaluate(() => Array.from(document.querySelectorAll('.travel-attribution a')).map((a) => { const r = a.getBoundingClientRect(); const pts = [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]]; return pts.every(([x, y]) => document.elementFromPoint(x, y)?.closest('a') === a); }));
      assert.deepEqual(hits, [true, true], 'all four corners of each link hit the link');
      assert.ok(tiles.length > 0 && tiles.every((u) => /^https:\/\/tile\.openstreetmap\.org\//.test(u)), 'only blocked tile traffic');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), true, 'no new horizontal overflow');
    } finally { await context.close(); }
  });
}

for (const locale of ['de', 'en'] as const) for (const view of [VIEWS[0], VIEWS[3]]) {
  test(`attribution keyboard and tap ${locale} ${view.n}`, async () => {
    const { page, context } = await open(view, locale, 600000);
    try {
      const sel = '.travel-attribution a';
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); (document.querySelector('.travel-map-controls button:last-child') as HTMLElement).focus(); });
      for (let i = 0; i < 2; i++) {
        await page.keyboard.press('Tab');
        const st = await page.evaluate((s) => { const e = document.activeElement as HTMLElement; const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); const w = document.querySelector('.travel-map-wrap')!.getBoundingClientRect(); const outline = parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset); return { isLink: e.matches(s), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2, ringInside: outline <= 0 || (r.left - outline >= w.left && r.bottom + outline <= w.bottom + 0.5), vis: e.matches(':focus-visible') }; }, sel);
        if (!st.isLink) { i--; continue; }
        assert.ok(st.ring && st.vis, 'visible focus ring on the link'); assert.ok(st.ringInside, 'ring not clipped by the map frame');
      }
      // Enter on the second link, then an ordinary tap on the first: both reach only our stub.
      const before = external.length;
      const popup1 = context.waitForEvent('page', { timeout: 8000 });
      await page.keyboard.press('Enter'); const p1 = await popup1; await p1.waitForURL(/openstreetmap/, { timeout: 8000 }); assert.match(p1.url(), /openstreetmap\.org\/fixthemap/); await p1.close();
      const popup2 = context.waitForEvent('page', { timeout: 8000 });
      await page.locator(sel).first().tap(); const p2 = await popup2; await p2.waitForURL(/openstreetmap/, { timeout: 8000 }); assert.match(p2.url(), /openstreetmap\.org\/copyright/); await p2.close();
      assert.ok(external.length >= before + 2 && external.every((u) => /openstreetmap\.org/.test(u)), 'both navigations were answered by the stub');
    } finally { await context.close(); }
  });
}

test('attribution on a mouse desktop keeps its overlay in the map corner', async () => {
  const { page, context } = await open({ n: 'desktop', w: 1280, h: 800, touch: false, scheme: 'light' }, 'de', 600000);
  try {
    const cs = await page.locator('.travel-attribution').evaluate((e) => { const s = getComputedStyle(e); return { position: s.position, bottom: s.bottom, right: s.right }; });
    assert.deepEqual(cs, { position: 'absolute', bottom: '0px', right: '0px' });
    assert.ok((await rect(page, '.travel-attribution a')).every((l) => l.h < 30), 'compact credit links on a mouse');
    assert.equal(await page.locator('.travel-map-fallback').evaluate((e) => getComputedStyle(e).position), 'absolute', 'mouse fallback stays an overlay');
    // The mouse layout is deliberately untouched. (Known and not part of this change: its fallback box ends about 1.5 px below the top of the credit line.)
  } finally { await context.close(); }
});

// Success tiles: no fallback banner, so the credit line sits at the bottom edge of the rounded, clipping map card (12 px radius, overflow hidden). The whole rectangle of each link must stay visible,
// i.e. all four corner points hit the link and not the card behind it. Tile requests are answered with a local PNG.
for (const locale of ['de', 'en'] as const) for (const view of VIEWS) for (const [state, age] of STATES) {
  test(`attribution links with loaded tiles, no fallback: whole rectangle hit ${locale} ${view.n} ${state}`, async () => {
    const { page, context } = await open(view, locale, age, 'ok');
    try {
      assert.equal(await page.locator('.travel-map-fallback').count(), 0, 'no fallback banner when the tiles load');
      const links = await rect(page, '.travel-attribution a');
      assert.deepEqual(links.map((l) => l.href), ['https://www.openstreetmap.org/copyright', 'https://www.openstreetmap.org/fixthemap']);
      for (const l of links) { assert.ok(l.w >= 43.5 && l.h >= 43.5, `${l.text} is ${l.w}x${l.h}`); assert.ok(l.l >= -0.5 && l.r <= view.w + 0.5, `${l.text} inside viewport`); }
      const wrap = (await rect(page, '.travel-map-wrap'))[0];
      for (const l of links) assert.ok(l.l >= wrap.l - 0.5 && l.r <= wrap.r + 0.5 && l.b <= wrap.b + 0.5, 'links stay inside the map card');
      assert.ok(!overlap(links[0], links[1]), 'links do not overlap each other');
      const credit = (await rect(page, '.travel-attribution'))[0];
      for (const c of await rect(page, '.travel-map-controls button')) { assert.ok(!overlap(c, credit), 'map controls do not overlap the credit line'); assert.ok(c.w >= 43.5 && c.h >= 43.5, 'map controls keep 44 px'); }
      const corners = await page.evaluate(() => Array.from(document.querySelectorAll('.travel-attribution a')).map((a) => { const r = a.getBoundingClientRect(); const pts = [[r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]];
        return pts.map(([x, y]) => { const hit = document.elementFromPoint(x, y); return Boolean(hit && a.contains(hit)); }); }));
      assert.deepEqual(corners, [[true, true, true, true], [true, true, true, true]], `all four corners of each link hit the link (${JSON.stringify(corners)})`);
      assert.ok(tiles.every((u) => /^https:\/\/tile\.openstreetmap\.org\//.test(u)), 'only tile traffic, answered locally');
      assert.deepEqual(external, [], 'no other outbound request left the test');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1), true, 'no horizontal overflow');
    } finally { await context.close(); }
  });
}
