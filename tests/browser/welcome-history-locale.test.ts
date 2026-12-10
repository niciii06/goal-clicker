// Willkommenspack im Verlauf bei geöffneter Liste: Ein Sprachwechsel im Kontodialog zeigt die Zeile sofort in der neuen
// Sprache, ohne Navigation, und zurück auf Deutsch wieder genau wie gespeichert. Geprüft wird die echte HistoryPanel
// Komponente in Chromium, ohne Produktionsbuild und ohne Server, mit dem echten LanguagePicker und einem Elternteil, das
// selbst nie neu rendert. Eine andere Verlaufszeile daneben bleibt wie bisher.
// Run with: node --import tsx --test tests/browser/welcome-history-locale.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';
const HISTORY = [
  { id: 'r', timestamp: 1, title: 'Runde 2 gewonnen', detail: '3:1 gegen Basel', tone: 'positive' },
  { id: 'w', timestamp: 2, title: 'Willkommenspack: Ada Muster', detail: 'Willkommen im Club! ZOM / ST · Rating 88', tone: 'positive' },
];
const ENTRY = `import { memo } from "react"; import { createRoot } from "react-dom/client";
import { HistoryPanel } from "./app/qol/history-panel"; import { LanguagePicker } from "./app/i18n/language-picker";
const history = Object.freeze(${JSON.stringify(HISTORY)}.map((e) => Object.freeze(e))); window.__raw = JSON.stringify(history);
const Club = memo(function Club() { return <section id="club"><HistoryPanel history={history} /></section>; });
createRoot(document.getElementById("root")).render(<><div id="account"><LanguagePicker /></div><Club /></>);`;
let browser: Browser; let script: string;
before(async () => {
  script = (await build({ stdin: { contents: ENTRY, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', minify: true, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } })).outputFiles[0].text;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); });
test('Willkommenspack: sofortiger Wechsel ohne Navigation, zurück auf Deutsch, andere Zeile unverändert', async () => {
  const page = await browser.newPage({ locale: 'de-CH' });
  await page.setContent('<!doctype html><html lang="de"><body><div id="root"></div></body></html>');
  await page.addScriptTag({ content: script });
  const rows = () => page.$$eval('#club .history-row', (l) => l.map((r) => `${r.querySelector('strong')!.textContent} | ${r.querySelector('small')!.textContent}`));
  assert.deepEqual(await rows(), ['Willkommenspack: Ada Muster | Willkommen im Club! ZOM / ST · Rating 88', 'Runde 2 gewonnen | 3:1 gegen Basel']);
  await page.click('#account [role="radio"][lang="en"]');
  await page.waitForFunction(() => document.querySelector('#club small')?.textContent?.startsWith('Welcome to the club!'), null, { timeout: 2000 });
  assert.deepEqual(await rows(), ['Welcome pack: Ada Muster | Welcome to the club! CAM / ST · rating 88', 'Round 2 won | 3:1 gegen Basel']);
  await page.click('#account [role="radio"][lang="de"]');
  await page.waitForFunction(() => document.querySelector('#club small')?.textContent?.startsWith('Willkommen im Club!'), null, { timeout: 2000 });
  assert.deepEqual(await rows(), ['Willkommenspack: Ada Muster | Willkommen im Club! ZOM / ST · Rating 88', 'Runde 2 gewonnen | 3:1 gegen Basel']);
  assert.equal(await page.evaluate(() => JSON.stringify(JSON.parse((window as unknown as { __raw: string }).__raw))), JSON.stringify(HISTORY));
  await page.close();
});
