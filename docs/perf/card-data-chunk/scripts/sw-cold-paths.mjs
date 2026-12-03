// One cold /spiele load per build with the per-path byte counts at readiness and after it (diagnosis for sw-release.mjs).
import { chromium } from '/home/user/goal-clicker/node_modules/playwright-core/index.mjs';
const get = (u) => fetch(u).then((r) => r.text());
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] });
for (const [b, front] of [['A', 'http://127.0.0.1:8850'], ['S', 'http://127.0.0.1:8851']]) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: process.env.SW ?? 'allow', locale: 'de-CH' });
  await context.addInitScript(() => { if (sessionStorage.getItem('s')) return; sessionStorage.setItem('s', '1'); localStorage.setItem('goalClickerLocaleV1', 'de'); localStorage.setItem('goalClickerTutorialV1', JSON.stringify({ status: 'done', done: [], visited: [] })); localStorage.setItem('goalClickerWhatsNewSeenV1', '2026-10-29-100er'); });
  await get(front + '/__stats'); await get(front + '/__throttle?on=1');
  const page = await context.newPage();
  await page.addInitScript(() => { window.__ready = 0; const poll = () => { const el = document.querySelector('.app-shell.section-cup .cup-panel'); if (el && el.offsetHeight > 0 && (el.innerText || '').trim().length > 20) { window.__ready = performance.now(); return; } requestAnimationFrame(poll); }; requestAnimationFrame(poll); });
  await page.goto(front + '/spiele', { waitUntil: 'load', timeout: 180000 });
  await page.waitForFunction(() => window.__ready > 0, undefined, { timeout: 180000, polling: 200 });
  const at = JSON.parse(await get(front + '/__stats'));
  await page.waitForLoadState('networkidle'); await page.waitForTimeout(2000);
  const after = JSON.parse(await get(front + '/__stats'));
  await get(front + '/__throttle?on=0');
  const top = (p) => Object.entries(p).filter(([, n]) => n > 2048).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k.replace('/_next/static/chunks/', '')} ${Math.round(n / 1024)}`);
  console.log(b, 'atReady', top(at.paths).join(', ')); console.log(b, 'after', top(after.paths).join(', ') || '-');
  await context.close();
}
await browser.close();
