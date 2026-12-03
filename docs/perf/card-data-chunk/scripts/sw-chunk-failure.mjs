// Failed game chunk with an active service worker: baseline (main e968f29, product of #51 head 18f70fc) against the
// candidate #52 (8cbff18). Each build runs behind scripts/deploy-proxy.mjs, whose /__fail?name=X cuts the next matching
// download mid-transfer (headers and 8 KB, then the connection drops). Playwright page.route cannot see requests the
// service worker makes, hence the proxy. No save is seeded, nothing leaves 127.0.0.1 (host resolver rule).
//
// Scenarios, each in a fresh browser context with the service worker allowed and in control, the game chunk dropped
// from its caches (as after a new release):
//  single     - one download of the game chunk is cut.
//  persistent - every download of the game chunk is cut until disarmed; then "Nochmals laden" with a working network.
//  twice      - as persistent, but the first "Nochmals laden" still fails; the second one works.
import { chromium } from '/home/user/goal-clicker/node_modules/playwright-core/index.mjs';

const BUILDS = { A: Number(process.env.PROXY_A ?? 8871), S: Number(process.env.PROXY_S ?? 8872) };
const CHUNKS = { A: process.env.CHUNK_A ?? process.env.CHUNK ?? '3pam8tzzlc467.js', S: process.env.CHUNK_S ?? process.env.CHUNK ?? '3pam8tzzlc467.js' };
const ONLY = (process.env.ONLY ?? 'A,S').split(',');
const SCENARIOS = (process.env.SCENARIOS ?? 'single,persistent,twice').split(',');
const RUNS = Number(process.env.RUNS ?? 3);
const RECOVERY = 'Das Spiel konnte nicht gestartet werden.';

const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
const rows = [];

async function arm(port, name, count = 1) { await fetch(`http://127.0.0.1:${port}/__fail?name=${encodeURIComponent(name)}&count=${count}`); }

async function state(page) {
  return page.evaluate((recovery) => ({
    recovery: [...document.querySelectorAll('h1')].some((h) => h.textContent === recovery),
    hydrated: Boolean([...document.querySelectorAll('.app-shell')].some((el) => Object.keys(el).some((k) => k.startsWith('__reactFiber')))),
    controlled: Boolean(navigator.serviceWorker.controller),
  }), RECOVERY);
}

async function waitFor(page, keys, ms = 60000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { const s = await state(page).catch(() => null); if (s && keys.some((key) => s[key])) return s; await page.waitForTimeout(200); }
  return state(page);
}

async function run(build, scenario, round) {
  const port = BUILDS[build], base = `http://127.0.0.1:${port}`, CHUNK = CHUNKS[build];
  await arm(port, '');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-CH', serviceWorkers: 'allow' });
  const external = [];
  context.on('request', (request) => { const url = new URL(request.url()); if (url.hostname !== '127.0.0.1') external.push(request.url()); });
  const page = await context.newPage();
  const pageErrors = [], consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 140)); });
  // Install the service worker and let it take control (clients.claim), then drop the game chunk from its caches.
  await page.goto(base + '/', { waitUntil: 'load' });
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload({ waitUntil: 'load' });
  const setup = await waitFor(page, ['hydrated']);
  const evicted = await page.evaluate(async (chunk) => {
    let n = 0;
    for (const key of await caches.keys()) { const cache = await caches.open(key); for (const request of await cache.keys()) if (request.url.includes(chunk)) { await cache.delete(request); n++; } }
    return n;
  }, CHUNK);
  let chunkRequests = 0;
  context.on('request', (request) => { if (request.url().includes(CHUNK)) chunkRequests++; });
  const before = pageErrors.length;
  await arm(port, CHUNK, scenario === 'single' ? 1 : 1000);
  await page.reload({ waitUntil: 'load' });
  const failed = await waitFor(page, ['recovery', 'hydrated']);
  await page.waitForTimeout(1500);
  const errorsAtFailure = pageErrors.slice(before);
  const requestsAtFailure = chunkRequests;
  const retries = [];
  const attempts = !failed.recovery ? 0 : scenario === 'twice' ? 2 : 1;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const mark = pageErrors.length;
    const stillFailing = scenario === 'twice' && attempt === 1;
    if (!stillFailing) await arm(port, '');
    await page.getByRole('button', { name: 'Nochmals laden' }).click();
    await page.waitForLoadState('load');
    const s = await waitFor(page, stillFailing ? ['recovery'] : ['hydrated']);
    await page.waitForTimeout(1500);
    retries.push({ attempt, stillFailing, recovery: s.recovery, hydrated: s.hydrated, controlled: s.controlled, pageErrors: pageErrors.slice(mark) });
  }
  await arm(port, '');
  const row = { build, scenario, round, setupHydrated: setup.hydrated, controlled: setup.controlled, evicted, failure: { recovery: failed.recovery, hydrated: failed.hydrated, controlled: failed.controlled, chunkRequests: requestsAtFailure, pageErrors: errorsAtFailure }, retries, external: external.length, consoleErrors: consoleErrors.filter((t) => !/Failed to load resource|net::ERR/.test(t)).length };
  rows.push(row); console.log(JSON.stringify(row));
  await context.close();
}

for (let round = 1; round <= RUNS; round++) for (const scenario of SCENARIOS) for (const build of (round % 2 ? ['A', 'S'] : ['S', 'A']).filter((b) => ONLY.includes(b))) await run(build, scenario, round);
await browser.close();

const summary = {};
for (const r of rows) {
  const key = `${r.build} ${r.scenario}`;
  const s = (summary[key] ??= { runs: 0, controlled: 0, recoveryShown: 0, startedWithoutRecovery: 0, unhandledAtFailure: 0, retryRecovered: 0, unhandledOnRetry: 0, external: 0, consoleErrors: 0 });
  s.runs++; if (r.controlled && r.failure.controlled) s.controlled++; if (r.failure.recovery) s.recoveryShown++; else if (r.failure.hydrated) s.startedWithoutRecovery++;
  s.unhandledAtFailure += r.failure.pageErrors.length; s.consoleErrors += r.consoleErrors;
  const last = r.retries.at(-1); if (last && last.hydrated && !last.recovery) s.retryRecovered++;
  s.unhandledOnRetry += r.retries.reduce((n, x) => n + x.pageErrors.length, 0);
  s.external += r.external;
}
console.log('SUMMARY ' + JSON.stringify(summary, null, 1));
