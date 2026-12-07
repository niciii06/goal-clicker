// useScrollable as a real React hook in Chromium (#82, scroll regions as keyboard stops). WebKit lays the children out after the first observer callback and does not
// report a change for a fixed box, so the stop stayed missing. This bundles app/use-scrollable.ts and checks the cases that no ResizeObserver of a fixed box sees:
// a stylesheet change right after mount (only the post layout measurement can catch it), a font load, inline children whose class changes, a child only font change,
// and the negative controls (no stop without overflow, no focus move, no stop after unmount). Chromium only; a Linux WebKit run belongs to the independent QA.
//   node --import tsx --test tests/browser/use-scrollable-component.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';

const ENTRY = `
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useScrollable } from './app/use-scrollable';
function Region({ kind, lines }) {
  const { attach, tabIndex } = useScrollable();
  const items = Array.from({ length: lines }, (_, i) => <span key={i} className="item">Tor {i + 1}</span>);
  return <div ref={attach} id="region" tabIndex={tabIndex} className={kind}>{items}</div>;
}
const root = createRoot(document.getElementById('root'));
window.region = { render: (kind, lines) => flushSync(() => root.render(<><button id="before">davor</button><Region kind={kind} lines={lines} /></>)), unmount: () => flushSync(() => root.render(null)) };`;
const CSS = `#region{height:34px;overflow-y:auto;width:200px;font:14px/1.4 sans-serif}
#region.grid{display:grid;gap:3px;align-content:start}
#region.inline .item{display:inline}
.big{font-size:30px}`;

let browser: Browser, bundle: string;
before(async () => {
  const out = await build({ stdin: { contents: ENTRY, resolveDir: process.cwd(), loader: 'tsx', sourcefile: 'entry.tsx' }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' });
  bundle = out.outputFiles[0].text;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); });

async function harness() {
  const context = await browser.newContext({ viewport: { width: 390, height: 600 } }); const page = await context.newPage();
  await page.setContent(`<style id="sheet">${CSS}</style><main id="root"></main>`); await page.addScriptTag({ content: bundle });
  return { context, page };
}
const render = (page: Page, kind: string, lines: number) => page.evaluate(([k, n]) => (window as unknown as { region: { render: (a: unknown, b: unknown) => void } }).region.render(k, n), [kind, lines] as const);
const tab = (page: Page) => page.evaluate(() => document.getElementById('region')?.getAttribute('tabindex') ?? null);
const settled = (page: Page, want: string | null) => page.waitForFunction((w) => (document.getElementById('region')?.getAttribute('tabindex') ?? null) === w, want, { timeout: 3000 });
const measuredOverflow = (page: Page) => page.evaluate(() => { const r = document.getElementById('region')!; return r.scrollHeight - r.clientHeight; });

test('four lines in a grid overflow the fixed box and become a stop after the first layout', async () => {
  const { context, page } = await harness();
  await render(page, 'grid', 4); await settled(page, '0'); assert.ok((await measuredOverflow(page)) > 1); await context.close();
});
test('one line does not make a stop and the focus does not move', async () => {
  const { context, page } = await harness();
  await render(page, 'grid', 1); await page.focus('#before'); await render(page, 'grid', 1);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50)))));
  assert.equal(await tab(page), null); assert.equal(await page.evaluate(() => document.activeElement?.id), 'before'); await context.close();
});
test('a stylesheet change right after mount, which no observer of the fixed box reports, is caught by the measurement after the first layout', async () => {
  const { context, page } = await harness();
  // Same task as the render: the rule is added before any observer callback or frame, as when the layout is still settling.
  await page.evaluate(() => { (window as unknown as { region: { render: (a: string, b: number) => void } }).region.render('inline', 2); (document.getElementById('sheet') as HTMLStyleElement).sheet!.insertRule('#region .item{font-size:30px}', 0); });
  await settled(page, '0'); await context.close();
});
test('inline children: a class change of a child only makes the region a stop', async () => {
  const { context, page } = await harness();
  await render(page, 'inline', 2); await page.evaluate(() => new Promise((r) => setTimeout(r, 120)));
  assert.equal(await tab(page), null, 'two small inline words fit');
  await page.evaluate(() => document.querySelectorAll('#region .item').forEach((e) => e.classList.add('big')));
  await settled(page, '0'); await context.close();
});
test('a font load that rewraps a fixed box is measured on the font event', async () => {
  const { context, page } = await harness();
  await render(page, 'inline', 2); await page.evaluate(() => new Promise((r) => setTimeout(r, 120))); assert.equal(await tab(page), null);
  await page.evaluate(() => { (document.getElementById('sheet') as HTMLStyleElement).sheet!.insertRule('#region .item{font-size:30px}', 0); });
  await page.evaluate(() => new Promise((r) => setTimeout(r, 120))); assert.equal(await tab(page), null, 'a rule change alone is not observable (no polling)');
  await page.evaluate(() => document.fonts.dispatchEvent(new Event('loadingdone')));
  await settled(page, '0'); await context.close();
});
test('the stop goes away again when the overflow does, and a window resize is measured', async () => {
  const { context, page } = await harness();
  await render(page, 'grid', 4); await settled(page, '0');
  await render(page, 'grid', 1); await settled(page, null);
  await page.evaluate(() => { (document.getElementById('sheet') as HTMLStyleElement).sheet!.insertRule('#region{height:400px !important}', 0); });
  await render(page, 'grid', 4); await page.evaluate(() => window.dispatchEvent(new Event('resize'))); await settled(page, null); await context.close();
});
test('an external stylesheet that resizes inline children of a fixed box makes the stop, and removing it takes the stop away again', async () => {
  const { context, page } = await harness();
  // The stylesheet comes from a URL after the page rendered: no attribute, text or box of the region changes, only the head gets a link.
  await page.route('**/external-scorers.css', async (route) => { await new Promise((r) => setTimeout(r, 150)); await route.fulfill({ contentType: 'text/css', body: '#region .item { font-size: 42px; }' }); });
  await render(page, 'inline', 2); await page.evaluate(() => new Promise((r) => setTimeout(r, 120))); assert.equal(await tab(page), null, 'two small inline words fit');
  await page.addStyleTag({ url: 'http://example.test/external-scorers.css' }).catch(() => undefined);
  await settled(page, '0'); assert.ok((await measuredOverflow(page)) > 1, 'the region really overflows now');
  await page.evaluate(() => document.querySelectorAll('link[href*="external-scorers"]').forEach((l) => l.remove()));
  await settled(page, null); await context.close();
});
test('a style element added late, then removed, is measured both ways', async () => {
  const { context, page } = await harness();
  await render(page, 'inline', 2); await page.evaluate(() => new Promise((r) => setTimeout(r, 120))); assert.equal(await tab(page), null);
  await page.addStyleTag({ content: '#region .item { font-size: 42px; }' }); await settled(page, '0');
  await page.evaluate(() => document.querySelectorAll('style:not(#sheet)').forEach((s) => s.remove())); await settled(page, null); await context.close();
});
test('after unmount nothing throws or measures', async () => {
  const { context, page } = await harness(); const errors: string[] = []; page.on('pageerror', (e) => errors.push(String(e)));
  await render(page, 'grid', 4); await settled(page, '0');
  await page.evaluate(() => (window as unknown as { region: { unmount: () => void } }).region.unmount());
  await page.evaluate(() => { document.fonts.dispatchEvent(new Event('loadingdone')); window.dispatchEvent(new Event('resize')); return new Promise((r) => setTimeout(r, 100)); });
  assert.deepEqual(errors, []); await context.close();
});
