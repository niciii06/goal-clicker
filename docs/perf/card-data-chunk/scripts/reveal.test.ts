// Walkout flag check on two running vinext builds (A main, B on-demand flags): normal reveal, reduced motion,
// cold throttled click right after the packs panel is ready, and offline mid-session (packs reached by client navigation).
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { normalizeGameFeatures } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/feature-data.ts';
import { WHATS_NEW } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/whats-new.ts';
const SERVERS = { A: 'http://127.0.0.1:8840', B: 'http://127.0.0.1:8841' } as const;
const SAVE_KEY = 'goalClickerSiteSaveV3';
const NET = { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 };
const FLAGS = `(() => { const d = document.querySelector('.star-reveal'); if (!d) return null;
 const svg = [...d.querySelectorAll('svg.walkout-country-flag')], frame = [...d.querySelectorAll('span.walkout-country-flag')], name = d.querySelector('.star-walkout-nameplate h2'), dismiss = d.querySelector('.star-walkout-dismiss');
 const box = (el) => { const r = el.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); };
 return { svg: svg.length, frame: frame.length, boxes: [...svg, ...frame].map(box).join(','), labels: [...svg, ...frame].map((el) => el.getAttribute('aria-label')).join('|'), name: Boolean(name), ready: Boolean(dismiss) && !dismiss.disabled }; })()`;
type State = { svg: number; frame: number; boxes: string; labels: string; name: boolean; ready: boolean };

async function seedSave(browser: Browser) {
  const page = await browser.newPage(); await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.goto(SERVERS.A + '/', { waitUntil: 'networkidle' });
  await page.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  const base = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await page.close();
  const features = normalizeGameFeatures(structuredClone(base.features)); features.seasonMode.highestDivision = 15; features.starXI.fragments = 120000;
  features.nextEventAt = Date.now() + 1e9; features.nextVarAt = Date.now() + 1e9; features.transferSaga.nextAt = Date.now() + 1e9;
  return JSON.stringify({ ...base, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, features, lastSaved: Date.now() });
}

async function openWalkout(page: Page) {
  const button = page.locator('article.star-pack-card', { hasText: 'Profi-Pack' }).first().locator('button.feature-buy-button');
  await button.waitFor({ state: 'visible', timeout: 120000 });
  await page.evaluate(() => { const real = Math.random; (window as any).__real = real; Math.random = () => 0.991; });
  await button.click();
  await page.locator('.star-reveal').waitFor({ state: 'attached', timeout: 20000 });
  await page.evaluate(() => { Math.random = (window as any).__real; });
  const t0 = Date.now(); let firstName: State | null = null, sawFrame = false, svgAt = -1, last: State | null = null;
  while (Date.now() - t0 < 16000) {
    const s = (await page.evaluate(FLAGS)) as State | null;
    if (s) { last = s; if (s.frame) sawFrame = true; if (s.svg === 2 && svgAt < 0) svgAt = Date.now() - t0; if (s.name && !firstName) firstName = s; if (s.ready && (s.svg === 2 || s.frame === 2)) break; }
    await page.waitForTimeout(50);
  }
  return { firstName, last, sawFrame, svgAt };
}

async function main() {
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const save = await seedSave(browser);
const out: Record<string, unknown>[] = [];
for (const scenario of (process.env.SCENARIOS ?? 'normal,reduced,cold,offline,offline-late').split(',') as ('normal' | 'reduced' | 'cold' | 'offline' | 'offline-late')[]) for (const build of ['A', 'B'] as const) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-CH', serviceWorkers: 'block', reducedMotion: scenario === 'reduced' ? 'reduce' : 'no-preference' });
  const page = await context.newPage(); const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  await page.addInitScript('globalThis.__name = (fn) => fn;');
  await page.addInitScript(([key, value, seen]) => { if (!sessionStorage.getItem('seeded')) { localStorage.clear(); localStorage.setItem(key, value); localStorage.setItem('goalClickerWhatsNewSeenV1', seen); localStorage.setItem('goalClickerLocaleV1', 'de'); localStorage.setItem('goalClickerTutorialV1', JSON.stringify({ status: 'done', done: [], visited: [] })); sessionStorage.setItem('seeded', '1'); } }, [SAVE_KEY, save, WHATS_NEW[0]!.id]);
  if (scenario === 'cold') {
    const cdp = await context.newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', NET); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.goto(SERVERS[build] + '/packs', { waitUntil: 'commit', timeout: 120000 });
  } else if (scenario === 'offline' || scenario === 'offline-late') {
    await page.goto(SERVERS[build] + '/kader', { waitUntil: 'networkidle' }); await page.waitForTimeout(scenario === 'offline-late' ? 10000 : 500);
    await context.setOffline(true);
    await page.locator('.section-navigation button').nth(5).click();
    await page.locator('.app-shell.section-packs').waitFor({ timeout: 10000 });
  } else {
    await page.goto(SERVERS[build] + '/packs', { waitUntil: 'networkidle' }); await page.waitForTimeout(500);
  }
  const result = await openWalkout(page);
  const row = { scenario, build, ...result, errors: errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource|net::ERR/.test(e)), netErrors: errors.filter((e) => /ERR_INTERNET_DISCONNECTED|Failed to load resource|net::ERR/.test(e)).length };
  out.push(row); console.log(JSON.stringify(row));
  await context.close();
}
await browser.close();
writeFileSync('/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/perf/reveal.json', JSON.stringify(out, null, 1));
}
main().catch((e) => { console.error(e); process.exit(1); });
