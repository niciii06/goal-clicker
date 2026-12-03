// One cold mobile load per route and save of a running vinext build: request waterfall, main-thread script time and readiness.
import { chromium } from 'playwright-core';
import { normalizeGameFeatures, setBestStarXI, STAR_XI_PLAYERS } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/feature-data.ts';
import { WHATS_NEW } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/whats-new.ts';
const BASE = process.env.BASE ?? 'http://127.0.0.1:8840', SAVE_KEY = 'goalClickerSiteSaveV3';
const NET = { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 };
const ROUTES = [{ path: '/spiele', panel: '.app-shell.section-cup .cup-panel' }, { path: '/kader', panel: '.app-shell.section-squad .feature-panel' }];
async function main() {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const seed = await browser.newPage(); await seed.goto(BASE + '/', { waitUntil: 'networkidle' });
  await seed.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  const base = JSON.parse((await seed.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await seed.close();
  const f = normalizeGameFeatures(structuredClone(base.features));
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 95).slice(0, 60).map((p) => p.id) });
  const returning = JSON.stringify({ ...base, goals: 4e6, totalGoals: 9e6, seasons: 3, features: normalizeGameFeatures(f), lastSaved: Date.now() });
  for (const route of ROUTES) for (const save of ['fresh', 'returning'] as const) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block', locale: 'de-CH' });
    const page = await context.newPage(); const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true }); await cdp.send('Performance.enable');
    await cdp.send('Network.emulateNetworkConditions', NET); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const req = new Map<string, { url: string; type?: string; start: number; end?: number; size?: number }>(); let t0 = 0;
    cdp.on('Network.requestWillBeSent', (e) => { if (!t0) t0 = e.timestamp; req.set(e.requestId, { url: e.request.url, start: e.timestamp }); });
    cdp.on('Network.responseReceived', (e) => { const r = req.get(e.requestId); if (r) r.type = e.type; });
    cdp.on('Network.loadingFinished', (e) => { const r = req.get(e.requestId); if (r) { r.end = e.timestamp; r.size = e.encodedDataLength; } });
    await page.addInitScript('globalThis.__name = (fn) => fn;');
    await page.addInitScript(([news, saveKey, saveValue, panel]) => {
      localStorage.setItem('goalClickerLocaleV1', 'de'); localStorage.setItem('goalClickerTutorialV1', JSON.stringify({ status: 'done', done: [], visited: [] })); localStorage.setItem('goalClickerWhatsNewSeenV1', news);
      if (saveValue) localStorage.setItem(saveKey, saveValue);
      (window as any).__ready = 0;
      const poll = () => { const el = document.querySelector(panel as string) as HTMLElement | null; if (el && el.offsetHeight > 0 && (el.innerText || '').trim().length > 20) { (window as any).__ready = performance.now(); return; } requestAnimationFrame(poll); };
      requestAnimationFrame(poll);
    }, [WHATS_NEW[0]!.id, SAVE_KEY, save === 'returning' ? returning : '', route.panel]);
    await page.goto(BASE + route.path, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => (window as any).__ready > 0, undefined, { timeout: 120000, polling: 200 });
    const ready = await page.evaluate(() => Math.round((window as any).__ready));
    const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    const longTasks = await page.evaluate(() => (performance.getEntriesByType('longtask') as any[]).length);
    console.log(`\n== ${route.path} ${save}: ready ${ready} ms, ScriptDuration ${Math.round(metrics.ScriptDuration * 1000)} ms, TaskDuration ${Math.round(metrics.TaskDuration * 1000)} ms (until ready, CPU x4)`);
    for (const r of [...req.values()].sort((a, b) => a.start - b.start)) {
      const name = r.url.replace(BASE, '').slice(0, 60); const ms = (x?: number) => (x ? Math.round((x - t0) * 1000) : -1);
      if ((r.size ?? 0) > 2000) console.log(`  ${String(ms(r.start)).padStart(5)} → ${String(ms(r.end)).padStart(5)} ms  ${String(Math.round((r.size ?? 0) / 1024)).padStart(4)} KiB  ${r.type ?? '?'}  ${name}${ms(r.end) > ready ? '   (nach Bereitschaft)' : ''}`);
    }
    await context.close();
  }
  await browser.close();
}
main();
