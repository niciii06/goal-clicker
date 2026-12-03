import { chromium } from '/home/user/goal-clicker/node_modules/playwright-core/index.mjs';
const base = process.argv[2]; const paths = process.argv.slice(3);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
for (const path of paths) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'de-CH' });
  const page = await context.newPage();
  const rows = []; const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('requestfinished', async (req) => { if (req.resourceType() !== 'script' && !/\.json/.test(req.url())) return; const s = await req.sizes().catch(() => null); const body = await (await req.response())?.body().catch(() => null); const gz = body ? (await import("node:zlib")).gzipSync(body).length : 0; const t = req.timing(); rows.push({ url: req.url().replace(base, ''), enc: s?.responseBodySize ?? 0, gz, end: Math.round(t.responseEnd) }); });
  const t0 = Date.now();
  await page.goto(base + path, { waitUntil: 'networkidle', timeout: 90000 });
  await page.waitForTimeout(3000);
  rows.sort((a, b) => b.enc - a.enc);
  console.log(`== ${path} total JS/JSON ${(rows.reduce((s, r) => s + r.enc, 0) / 1024).toFixed(1)} KiB transferred, gzip ${(rows.reduce((s, r) => s + r.gz, 0) / 1024).toFixed(1)} KiB, ${rows.length} files, pageErrors=${errors.length}`);
  for (const r of rows) console.log(`  ${(r.enc / 1024).toFixed(1).padStart(7)} KiB  ${r.url.slice(0, 90)}`);
  await context.close();
}
await browser.close();
