// Failure paths of the launch, A (main) against S (card data chunk), with the service worker allowed:
//  interrupt-first   first launch, the connection drops while the big chunks download
//  interrupt-deploy  returning after a release with the service worker in control, the connection drops on the new chunks
//  stale             page and entry chunks of the old release, the release switches before the dynamic chunks are fetched
//                    (old files answer 404 on the new release)
//  offline-reload    service worker in control, then a reload without connection
//  offline-session   offline in the middle of a session: client navigation to packs and a walkout
// Each failure is followed by the existing retry path: connection back, current release, button "Nochmals laden".
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import type { BrowserContext, CDPSession, Page } from 'playwright-core';
import { normalizeGameFeatures } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/feature-data.ts';
import { WHATS_NEW } from '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/vx-main/app/whats-new.ts';
const V = {
  A: { front: 'http://127.0.0.1:8850', prev: 8832, cur: 8830, big: ['DjgBK-4p', 'DmfUtiG5'] },
  S: { front: 'http://127.0.0.1:8851', prev: 8833, cur: 8831, big: ['DivI0BeP', 'BmTxb3Y9', 'lkp8HpX-'] },
} as const;
const SAVE_KEY = 'goalClickerSiteSaveV3';
const NET = { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 };
const OFF = { ...NET, offline: true };
const target = (front: string, port: number) => fetch(`${front}/__target?port=${port}`).then((r) => r.text());
type Row = Record<string, unknown>;

async function state(page: Page) {
  return page.evaluate(() => ({
    recovery: Boolean(document.querySelector('.game-recovery')),
    recoveryCode: document.querySelector('.game-recovery-code')?.textContent?.slice(0, 120) ?? '',
    game: (() => { const el = document.querySelector('.app-shell'); return Boolean(el && Object.keys(el).some((k) => k.startsWith('__reactFiber'))); })(),
    ssrShell: Boolean(document.querySelector('.app-shell')),
    loading: Boolean(document.querySelector('main.account-screen[aria-busy="true"]')),
    offlinePage: /offline/i.test(document.title + ' ' + location.pathname) || Boolean(document.querySelector('[data-offline], .offline-page')),
    title: document.title,
    controlled: Boolean(navigator.serviceWorker?.controller),
  }));
}

async function settle(page: Page, ms: number) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const s = await state(page).catch(() => null); if (s && (s.recovery || s.game)) return s; await page.waitForTimeout(250); }
  return state(page).catch(() => null);
}

async function retry(page: Page, cdp: CDPSession, front: string, cur: number) {
  await cdp.send('Network.emulateNetworkConditions', NET); await target(front, cur);
  const button = page.getByRole('button', { name: 'Nochmals laden' });
  if (!(await button.count())) return { retried: false, after: await state(page).catch(() => null) };
  await button.click();
  await page.waitForLoadState('load').catch(() => undefined);
  return { retried: true, after: await settle(page, 60000) };
}

async function newContext(browser: import('playwright-core').Browser, save: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-CH', serviceWorkers: 'allow' });
  await context.addInitScript('globalThis.__name = (fn) => fn;');
  await context.addInitScript(([news, key, value]) => {
    if (localStorage.getItem('goalClickerSeeded')) return; localStorage.setItem('goalClickerSeeded', '1');
    localStorage.setItem('goalClickerLocaleV1', 'de'); localStorage.setItem('goalClickerTutorialV1', JSON.stringify({ status: 'done', done: [], visited: [] }));
    localStorage.setItem('goalClickerWhatsNewSeenV1', news); localStorage.setItem(key, value);
  }, [WHATS_NEW[0]!.id, SAVE_KEY, save]);
  return context;
}

function watch(page: Page) {
  const log = { pageErrors: [] as string[], consoleErrors: 0, unhandled: 0 };
  page.on('pageerror', (e) => { log.pageErrors.push(e.message.slice(0, 140)); });
  page.on('console', (m) => { if (m.type() === 'error') log.consoleErrors++; });
  return log;
}

async function countUnhandled(page: Page) { return page.evaluate(() => (window as any).__unhandled ?? []).catch(() => ['(page gone)']); }
const UNHANDLED = `window.__unhandled = []; addEventListener('unhandledrejection', (e) => window.__unhandled.push(String(e.reason && e.reason.message || e.reason).slice(0, 140)));`;

async function warmWithSW(context: BrowserContext, front: string, path: string) {
  const page = await context.newPage(); await page.goto(front + path, { waitUntil: 'networkidle', timeout: 120000 });
  await page.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready.then(() => true), undefined, { timeout: 30000 }).catch(() => undefined);
  await page.reload({ waitUntil: 'networkidle' }); // the controlled reload fills the static cache
  const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker?.controller));
  await page.close(); return controlled;
}

async function main() {
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  await target(V.A.front, V.A.cur);
  const seed = await browser.newPage(); await seed.goto(V.A.front + '/', { waitUntil: 'networkidle' });
  await seed.waitForFunction((k) => Boolean(localStorage.getItem(k)), SAVE_KEY, { timeout: 30000 });
  const base = JSON.parse((await seed.evaluate((k) => localStorage.getItem(k), SAVE_KEY))!); await seed.close();
  const features = normalizeGameFeatures(structuredClone(base.features)); features.seasonMode.highestDivision = 15; features.starXI.fragments = 120000;
  features.nextEventAt = Date.now() + 1e9; features.nextVarAt = Date.now() + 1e9; features.transferSaga.nextAt = Date.now() + 1e9;
  const save = JSON.stringify({ ...base, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, features, lastSaved: Date.now() });
  const rows: Row[] = [];
  const scenarios = (process.env.SCENARIOS ?? 'interrupt-first,interrupt-deploy,stale,offline-reload,offline-session').split(',');
  for (const scenario of scenarios) for (const build of ['A', 'S'] as const) {
    const v = V[build]; const context = await newContext(browser, save); await context.addInitScript(UNHANDLED);
    const row: Row = { scenario, build };
    try {
      if (scenario === 'interrupt-first' || scenario === 'interrupt-deploy') {
        if (scenario === 'interrupt-deploy') { await target(v.front, v.prev); row.swBefore = await warmWithSW(context, v.front, '/spiele'); }
        await target(v.front, v.cur);
        const page = await context.newPage(); const log = watch(page); const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', NET); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        let cut = false;
        page.on('request', (r) => { if (!cut && v.big.some((name) => r.url().includes(name))) { cut = true; setTimeout(() => { cdp.send('Network.emulateNetworkConditions', OFF).catch(() => undefined); }, 400); } });
        await page.goto(v.front + '/spiele', { waitUntil: 'commit', timeout: 120000 });
        row.afterFailure = await settle(page, 45000); row.cut = cut;
        row.unhandled = await countUnhandled(page); row.pageErrors = [...log.pageErrors];
        const r = await retry(page, cdp, v.front, v.cur); row.retry = r;
      } else if (scenario.startsWith('reset-')) {
        // reset-<first|deploy>-<game|data>: the first request for that chunk dies with a connection reset
        const [, when, which] = scenario.split('-');
        if (which === 'data' && build === 'A') { row.skipped = 'A has no data chunk'; console.log(JSON.stringify(row)); rows.push(row); await context.close(); continue; }
        if (when === 'deploy') { await target(v.front, v.prev); row.swBefore = await warmWithSW(context, v.front, '/spiele'); }
        await target(v.front, v.cur);
        const name = which === 'data' ? 'lkp8HpX-' : (build === 'A' ? 'DmfUtiG5' : 'BmTxb3Y9');
        if (when === 'deploy' && which === 'data') row.note = 'data chunk already cached by the service worker from the release before';
        const page = await context.newPage(); const log = watch(page);
        let resets = 0;
        if (process.env.PROXY_FAIL) { await fetch(`${v.front}/__fail?name=${name}`); resets = -1; }
        else await page.route('**/_next/static/chunks/*.js', async (route) => { if (resets === 0 && route.request().url().includes(name)) { resets++; await route.abort('connectionreset'); return; } await route.continue(); });
        await page.goto(v.front + '/spiele', { waitUntil: 'commit', timeout: 120000 });
        row.afterFailure = await settle(page, 45000); row.resets = resets;
        row.unhandled = await countUnhandled(page); row.pageErrors = [...log.pageErrors];
        if (process.env.PROXY_FAIL) { row.failArmedAfter = await fetch(`${v.front}/__fail?name=`).then(() => 'cleared'); } else await page.unroute('**/_next/static/chunks/*.js');
        const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
        row.retry = await retry(page, cdp, v.front, v.cur);
      } else if (scenario === 'stale') {
        await target(v.front, v.prev);
        const page = await context.newPage(); const log = watch(page);
        let switched = false;
        await page.route('**/_next/static/chunks/*.js', async (route) => {
          if (!switched && v.big.some((name) => route.request().url().includes(name))) { switched = true; await target(v.front, v.cur); }
          await route.continue();
        });
        const statuses: string[] = []; page.on('response', (r) => { if (v.big.some((n) => r.url().includes(n))) statuses.push(`${r.url().split('/').pop()} ${r.status()}`); });
        await page.goto(v.front + '/spiele', { waitUntil: 'commit', timeout: 120000 });
        row.afterFailure = await settle(page, 30000); row.bigChunkResponses = statuses;
        row.unhandled = await countUnhandled(page); row.pageErrors = [...log.pageErrors];
        await page.unroute('**/_next/static/chunks/*.js');
        const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
        row.retry = await retry(page, cdp, v.front, v.cur);
      } else if (scenario === 'offline-reload') {
        await target(v.front, v.cur); row.swBefore = await warmWithSW(context, v.front, '/spiele');
        const page = await context.newPage(); const log = watch(page);
        await page.goto(v.front + '/spiele', { waitUntil: 'networkidle' }); await page.waitForTimeout(500);
        await context.setOffline(true);
        await page.reload({ waitUntil: 'load' }).catch((e) => { row.reloadError = String(e).slice(0, 100); });
        await page.waitForTimeout(1500);
        row.afterFailure = { ...(await state(page).catch(() => ({}))), url: page.url(), body: (await page.locator('body').innerText().catch(() => '')).slice(0, 80) };
        row.unhandled = await countUnhandled(page); row.pageErrors = [...log.pageErrors];
        await context.setOffline(false); await page.reload({ waitUntil: 'load' }); row.retry = { retried: true, after: await settle(page, 60000) };
      } else if (scenario === 'offline-session') {
        await target(v.front, v.cur); row.swBefore = await warmWithSW(context, v.front, '/kader');
        const page = await context.newPage(); const log = watch(page);
        await page.goto(v.front + '/kader', { waitUntil: 'networkidle' }); await page.waitForTimeout(500);
        await context.setOffline(true);
        await page.locator('.section-navigation button').nth(5).click();
        await page.locator('.app-shell.section-packs').waitFor({ timeout: 10000 });
        const button = page.locator('article.star-pack-card', { hasText: 'Profi-Pack' }).first().locator('button.feature-buy-button');
        await page.evaluate(() => { (window as any).__real = Math.random; Math.random = () => 0.991; });
        await button.click(); await page.locator('.star-reveal').waitFor({ state: 'attached', timeout: 20000 });
        await page.evaluate(() => { Math.random = (window as any).__real; });
        await page.waitForTimeout(1500);
        row.afterFailure = { ...(await state(page)), flags: await page.locator('.star-reveal svg.walkout-country-flag').count() };
        row.unhandled = await countUnhandled(page); row.pageErrors = [...log.pageErrors];
      }
    } catch (error) { row.harnessError = String(error).slice(0, 200); }
    console.log(JSON.stringify(row)); rows.push(row);
    await context.close();
  }
  await browser.close();
  writeFileSync('/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/perf/failure.json', JSON.stringify(rows, null, 1));
}
main().catch((e) => { console.error(e); process.exit(1); });
