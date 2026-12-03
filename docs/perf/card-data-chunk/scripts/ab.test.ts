// A/B readiness of two running vinext builds (A main, B variant), mobile throttled, cold cache, alternating runs.
import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { normalizeGameFeatures, setBestStarXI, STAR_XI_PLAYERS } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/feature-data.ts';
import { WHATS_NEW } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/whats-new.ts';
const SERVERS = { A: 'http://127.0.0.1:8840', B: 'http://127.0.0.1:8841' };
const ROUTES_ENV = process.env.ROUTES;
const RUNS = Number(process.env.AB_RUNS ?? 3);
const SAVE_KEY = 'goalClickerSiteSaveV3';
const ROUTES = [{ path: '/spiele', panel: '.app-shell.section-cup .cup-panel' }, { path: '/kader', panel: '.app-shell.section-squad .feature-panel' }, { path: '/packs', panel: '.app-shell.section-packs .feature-panel' }];
const NET = { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 };
test('A/B', { timeout: 3_600_000 }, async () => {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  // A returning save: a fresh save of build A, developed (owned squad, best XI, three seasons, a played match).
  const seed = await browser.newPage(); await seed.goto(SERVERS.A + '/', { waitUntil: 'networkidle' });
  await seed.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  const base = JSON.parse((await seed.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await seed.close();
  const f = normalizeGameFeatures(structuredClone(base.features));
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 95).slice(0, 60).map((p) => p.id) });
  f.cup = { ...f.cup, active: false, matchStartedAt: Date.now() - 600_000, homeScore: 2, awayScore: 1, opponent: 'FC Basel', lastResult: 'Sieg 2:1' } as never;
  const returning = JSON.stringify({ ...base, goals: 4e6, totalGoals: 9e6, seasons: 3, features: normalizeGameFeatures(f), lastSaved: Date.now() });
  const results: Record<string, number[]> = {}; const notes: string[] = [];
  for (let run = 0; run < RUNS; run++) for (const route of ROUTES) for (const save of ['fresh', 'returning'] as const) for (const build of (run % 2 ? ['B', 'A'] : ['A', 'B']) as ('A' | 'B')[]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block', locale: 'de-CH' });
    const page = await context.newPage(); const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', NET); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let bytes = 0, js = 0, requests = 0, docStart = 0, flagDone = -1; const types = new Map<string, string>(), urls = new Map<string, string>();
    cdp.on('Network.requestWillBeSent', (e) => { urls.set(e.requestId, e.request.url); if (!docStart && e.type === 'Document') docStart = e.timestamp; });
    cdp.on('Network.responseReceived', (e) => types.set(e.requestId, e.type));
    cdp.on('Network.loadingFinished', (e) => { if (process.env.FLAG_CHUNK && (urls.get(e.requestId) || '').includes(process.env.FLAG_CHUNK) && flagDone < 0) flagDone = Math.round((e.timestamp - docStart) * 1000); bytes += e.encodedDataLength; requests++; if (types.get(e.requestId) === 'Script') js += e.encodedDataLength; });
    const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && /hydrat/i.test(m.text())) errors.push(m.text()); });
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    await page.addInitScript(([news, saveKey, saveValue, panel]) => {
      localStorage.setItem('goalClickerLocaleV1', 'de');
      localStorage.setItem('goalClickerTutorialV1', JSON.stringify({ status: 'done', done: [], visited: [] }));
      localStorage.setItem('goalClickerWhatsNewSeenV1', news);
      if (saveValue && !sessionStorage.getItem('seeded')) { localStorage.setItem(saveKey, saveValue); sessionStorage.setItem('seeded', '1'); }
      (window as any).__ready = 0;
      const poll = () => { const el = document.querySelector(panel as string) as HTMLElement | null; if (el && el.offsetHeight > 0 && (el.innerText || '').trim().length > 20) { (window as any).__ready = performance.now(); return; } requestAnimationFrame(poll); };
      requestAnimationFrame(poll);
    }, [WHATS_NEW[0]!.id, SAVE_KEY, save === 'returning' ? returning : '', route.panel]);
    await page.goto(SERVERS[build] + route.path, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => (window as any).__ready > 0, undefined, { timeout: 120000, polling: 200 });
    const ready = await page.evaluate(() => Math.round((window as any).__ready)); const jsAtReady = js;
    const dialogs = await page.locator('[role="dialog"], [role="alertdialog"]').count();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.waitForTimeout(800);
    const key = `${route.path} ${save} ${build}`;
    (results[key] ??= []).push(ready);
    (results[`${key} jsKiB`] ??= []).push(Math.round(js / 1024));
    (results[`${key} req`] ??= []).push(requests);
    (results[`${key} jsReady`] ??= []).push(Math.round(jsAtReady / 1024));
    (results[`${key} flagGap`] ??= []).push(flagDone < 0 ? -1 : flagDone - ready);
    if (errors.length || dialogs) notes.push(`${key} run ${run + 1}: errors=${errors.length} dialogs=${dialogs} ${errors.slice(0, 2).join(' | ')}`);
    console.log(`run ${run + 1} ${key}: ready ${ready} ms, flagGap ${flagDone < 0 ? -1 : flagDone - ready}, jsAtReady ${Math.round(jsAtReady / 1024)} KiB, js ${Math.round(js / 1024)} KiB, all ${Math.round(bytes / 1024)} KiB, ${requests} req`);
    await context.close();
  }
  await browser.close();
  writeFileSync(process.env.AB_OUT ?? '/dev/null', JSON.stringify({ results, notes }, null, 1));
  const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor((v.length - 1) / 2)];
  for (const route of ROUTES) for (const save of ['fresh', 'returning']) { const a = results[`${route.path} ${save} A`], b = results[`${route.path} ${save} B`]; console.log(`SUMMARY ${route.path} ${save}: A ${a.join('/')} med ${median(a)} | B ${b.join('/')} med ${median(b)} | Δ ${median(b) - median(a)} ms | js A ${median(results[`${route.path} ${save} A jsKiB`])} B ${median(results[`${route.path} ${save} B jsKiB`])} KiB | jsReady A ${median(results[`${route.path} ${save} A jsReady`])} B ${median(results[`${route.path} ${save} B jsReady`])} | req A ${median(results[`${route.path} ${save} A req`])} B ${median(results[`${route.path} ${save} B req`])}`); }
  for (const n of notes) console.log('NOTE', n);
});
