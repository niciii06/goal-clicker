// /spiele with an active service worker, main (A) against PR #50 (S), on local vinext builds behind sw-proxy.mjs.
//   cold   - fresh browser context, current release, throttled phone.
//   return - fresh browser context: yesterday's release loaded twice unthrottled (the second load runs under the
//            service worker, which fills its cache), then today's release on a throttled phone in the same context.
// Every measurement has its own context (own service worker, Cache Storage, HTTP cache): nothing is shared between
// runs or builds. No save: only the locale, tutorial and "Was ist neu" flags are set, as in deploy.test.ts.
// Readiness: the cup panel is visible with text, polled per animation frame. Bytes: sent by the proxy (gzip).
import { writeFileSync } from 'node:fs';
import { chromium } from '/home/user/goal-clicker/node_modules/playwright-core/index.mjs';

const RUNS = Number(process.env.RUNS ?? 6);
const NEWS = process.env.NEWS_ID;
const V = { A: { front: 'http://127.0.0.1:8850', prev: Number(process.env.A_PREV ?? 8830), cur: Number(process.env.A_CUR ?? 8834) }, S: { front: 'http://127.0.0.1:8851', prev: Number(process.env.S_PREV ?? 8831), cur: Number(process.env.S_CUR ?? 8835) } };
const PANEL = '.app-shell.section-cup .cup-panel';
const get = (url) => fetch(url).then((r) => r.text());

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
const rows = [];

async function measure(build, scenario, run) {
  const v = V[build];
  await get(`${v.front}/__throttle?on=0`);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'allow', locale: 'de-CH' });
  let external = 0; context.on('request', (r) => { if (new URL(r.url()).hostname !== '127.0.0.1') external++; });
  await context.addInitScript('globalThis.__name = (fn) => fn;');
  await context.addInitScript((news) => {
    if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
    localStorage.setItem('goalClickerLocaleV1', 'de'); localStorage.setItem('goalClickerTutorialV1', JSON.stringify({ status: 'done', done: [], visited: [] })); localStorage.setItem('goalClickerWhatsNewSeenV1', news);
  }, NEWS);
  let warm = null;
  if (scenario === 'return') {
    await get(`${v.front}/__target?port=${v.prev}`);
    const page = await context.newPage();
    await page.goto(v.front + '/spiele', { waitUntil: 'networkidle', timeout: 120000 });
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload({ waitUntil: 'networkidle', timeout: 120000 });
    await page.waitForTimeout(1000);
    warm = await page.evaluate(async () => { let n = 0; for (const k of await caches.keys()) n += (await (await caches.open(k)).keys()).length; return { controlled: Boolean(navigator.serviceWorker.controller), cached: n }; });
    await page.close();
  }
  await get(`${v.front}/__target?port=${v.cur}`);
  await get(`${v.front}/__stats`);
  await get(`${v.front}/__throttle?on=1`);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((panel) => { window.__ready = 0; const poll = () => { const el = document.querySelector(panel); if (el && el.offsetHeight > 0 && (el.innerText || '').trim().length > 20) { window.__ready = performance.now(); return; } requestAnimationFrame(poll); }; requestAnimationFrame(poll); }, PANEL);
  await page.goto(v.front + '/spiele', { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__ready > 0, undefined, { timeout: 180000, polling: 200 });
  const ready = await page.evaluate(() => Math.round(window.__ready));
  const atReady = JSON.parse(await get(`${v.front}/__stats`));
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(3000);
  const after = JSON.parse(await get(`${v.front}/__stats`));
  const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
  await get(`${v.front}/__throttle?on=0`);
  const row = { run, build, scenario, ready, kibAtReady: Math.round(atReady.bytes / 1024), kibTotal: Math.round((atReady.bytes + after.bytes) / 1024), requests: atReady.requests + after.requests, notModified: atReady.notModified + after.notModified, controlled, warm, errors, external };
  rows.push(row); console.log(JSON.stringify(row));
  await context.close();
}

for (let run = 1; run <= RUNS; run++) for (const scenario of ['cold', 'return']) for (const build of run % 2 ? ['A', 'S'] : ['S', 'A']) await measure(build, scenario, run);
await browser.close();
writeFileSync(process.env.OUT ?? '/dev/null', JSON.stringify(rows, null, 1));
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
for (const scenario of ['cold', 'return']) {
  const pick = (b, k) => rows.filter((r) => r.build === b && r.scenario === scenario).sort((x, y) => x.run - y.run).map((r) => r[k]);
  const d = pick('A', 'ready').map((a, i) => pick('S', 'ready')[i] - a);
  console.log(`SUMMARY ${scenario}: ready A ${pick('A', 'ready').join('/')} | S ${pick('S', 'ready').join('/')} | paired Δ(S−A) ${d.join('/')} (median ${median(d)}, S faster in ${d.filter((x) => x < 0).length}/${d.length}) | KiB at ready A ${median(pick('A', 'kibAtReady'))} S ${median(pick('S', 'kibAtReady'))} | total A ${median(pick('A', 'kibTotal'))} S ${median(pick('S', 'kibTotal'))} | errors ${rows.filter((r) => r.scenario === scenario).reduce((n, r) => n + r.errors.length, 0)} | external ${rows.reduce((n, r) => n + r.external, 0)}`);
}
