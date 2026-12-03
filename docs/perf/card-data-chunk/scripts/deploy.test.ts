// Returning player after a release: the HTTP cache is warmed with the previous build (c4ab9c0), then the same origin
// serves the current build (e968f29) and the page is loaded again on a throttled phone. Variant A = main, S = card data
// chunk. Alternating order per run; Sites-like revalidation through deploy-proxy.mjs (ports 8850 A, 8851 S).
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { normalizeGameFeatures, setBestStarXI, STAR_XI_PLAYERS } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/feature-data.ts';
import { WHATS_NEW } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/whats-new.ts';
const V = { A: { front: 'http://127.0.0.1:8850', prev: 8832, cur: 8830 }, S: { front: 'http://127.0.0.1:8851', prev: 8833, cur: 8831 } } as const;
const RUNS = Number(process.env.AB_RUNS ?? 4), SAVE_KEY = 'goalClickerSiteSaveV3';
const ROUTES = [{ path: '/spiele', panel: '.app-shell.section-cup .cup-panel' }, { path: '/kader', panel: '.app-shell.section-squad .feature-panel' }, { path: '/packs', panel: '.app-shell.section-packs .feature-panel' }];
const NET = { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 };
const target = (front: string, port: number) => fetch(`${front}/__target?port=${port}`).then((r) => r.text());
async function main() {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  await target(V.A.front, V.A.cur);
  const seed = await browser.newPage(); await seed.goto(V.A.front + '/', { waitUntil: 'networkidle' });
  await seed.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  const base = JSON.parse((await seed.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await seed.close();
  const f = normalizeGameFeatures(structuredClone(base.features));
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 95).slice(0, 60).map((p) => p.id) });
  const returning = JSON.stringify({ ...base, goals: 4e6, totalGoals: 9e6, seasons: 3, features: normalizeGameFeatures(f), lastSaved: Date.now() });
  const results: Record<string, number[]> = {}; const notes: string[] = [];
  for (let run = 0; run < RUNS; run++) for (const route of ROUTES) for (const save of ['fresh', 'returning'] as const) for (const build of (run % 2 ? ['S', 'A'] : ['A', 'S']) as ('A' | 'S')[]) {
    const v = V[build];
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block', locale: 'de-CH' });
    await context.addInitScript('globalThis.__name = (fn) => fn;');
    await context.addInitScript(([news, saveKey, saveValue]) => {
      if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
      localStorage.setItem('goalClickerLocaleV1', 'de'); localStorage.setItem('goalClickerTutorialV1', JSON.stringify({ status: 'done', done: [], visited: [] })); localStorage.setItem('goalClickerWhatsNewSeenV1', news);
      if (saveValue) localStorage.setItem(saveKey, saveValue);
    }, [WHATS_NEW[0]!.id, SAVE_KEY, save === 'returning' ? returning : '']);
    // Yesterday: the previous release, fully loaded (fills the HTTP cache), unthrottled.
    await target(v.front, v.prev);
    const warm = await context.newPage(); await warm.goto(v.front + route.path, { waitUntil: 'networkidle', timeout: 120000 }); await warm.waitForTimeout(500); await warm.close();
    // Today: the current release on a throttled phone, same cache.
    await target(v.front, v.cur);
    const page = await context.newPage(); const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', NET); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let bytes = 0, js = 0, requests = 0, notModified = 0, fromCache = 0; const types = new Map<string, string>();
    cdp.on('Network.responseReceived', (e) => { types.set(e.requestId, e.type); if (e.response.status === 304) notModified++; if (e.response.fromDiskCache || e.response.fromMemoryCache) fromCache++; });
    cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; requests++; if (types.get(e.requestId) === 'Script') js += e.encodedDataLength; });
    const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && /hydrat/i.test(m.text())) errors.push(m.text()); });
    await page.addInitScript((panel) => { (window as any).__ready = 0; const poll = () => { const el = document.querySelector(panel as string) as HTMLElement | null; if (el && el.offsetHeight > 0 && (el.innerText || '').trim().length > 20) { (window as any).__ready = performance.now(); return; } requestAnimationFrame(poll); }; requestAnimationFrame(poll); }, route.panel);
    await page.goto(v.front + route.path, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => (window as any).__ready > 0, undefined, { timeout: 120000, polling: 200 });
    const ready = await page.evaluate(() => Math.round((window as any).__ready)); const jsAtReady = js;
    const dialogs = await page.locator('[role="dialog"], [role="alertdialog"]').count();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    const key = `${route.path} ${save} ${build}`;
    (results[key] ??= []).push(ready); (results[`${key} jsReady`] ??= []).push(Math.round(jsAtReady / 1024)); (results[`${key} all`] ??= []).push(Math.round(bytes / 1024));
    (results[`${key} 304`] ??= []).push(notModified); (results[`${key} req`] ??= []).push(requests);
    if (errors.length || dialogs) notes.push(`${key} run ${run + 1}: errors=${errors.length} dialogs=${dialogs} ${errors.slice(0, 2).join(' | ')}`);
    console.log(`run ${run + 1} ${key}: ready ${ready} ms, jsAtReady ${Math.round(jsAtReady / 1024)} KiB, all ${Math.round(bytes / 1024)} KiB, ${requests} req, ${notModified}x 304`);
    await context.close();
  }
  await browser.close();
  writeFileSync(process.env.AB_OUT ?? '/dev/null', JSON.stringify({ results, notes }, null, 1));
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  for (const route of ROUTES) for (const save of ['fresh', 'returning']) { const k = (b: string, s = '') => results[`${route.path} ${save} ${b}${s}`]; const d = k('A').map((a, i) => k('S')[i] - a); console.log(`SUMMARY ${route.path} ${save}: A ${k('A').join('/')} | S ${k('S').join('/')} | paired Δ ${d.join('/')} | jsReady A ${median(k('A', ' jsReady'))} S ${median(k('S', ' jsReady'))} KiB | all A ${median(k('A', ' all'))} S ${median(k('S', ' all'))} KiB | 304 A ${median(k('A', ' 304'))} S ${median(k('S', ' 304'))}`); }
  if (notes.length) console.log('NOTES', notes);
}
main();
