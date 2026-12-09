// Verdiente Packs im Verlauf bei geöffneter Liste: Ein Sprachwechsel im Kontodialog zeigt Label und «Fragments» sofort in
// der neuen Sprache, ohne Navigation, und zurück auf Deutsch wieder genau wie gespeichert. Name und Zahl bleiben, eine
// andere Fragmentzeile daneben bleibt wie bisher. Echte HistoryPanel Komponente in Chromium, ohne Produktionsbuild und
// ohne Server, mit dem echten LanguagePicker und einem Elternteil, das selbst nie neu rendert.
// Run with: node --import tsx --test tests/browser/earned-pack-history-locale.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';

const HISTORY = [
  { id: 'r', timestamp: 1, title: 'Rückerstattung', detail: '+500 Fragmente zurück.', tone: 'neutral' },
  { id: 'n', timestamp: 2, title: 'Kleines Prämienpack: Nim Dorjee Tamang', detail: 'IV / RV · Rating 58', tone: 'positive' },
  { id: 'd', timestamp: 3, title: 'Spezialkarten-Pack: Flurin Fabrice', detail: '+25000 Fragmente', tone: 'positive' },
];
const ENTRY = `import { memo } from "react"; import { createRoot } from "react-dom/client";
import { HistoryPanel } from "./app/qol/history-panel"; import { LanguagePicker } from "./app/i18n/language-picker";
const history = Object.freeze(${JSON.stringify(HISTORY)}.map((e) => Object.freeze(e))); window.__raw = JSON.stringify(history);
const Club = memo(function Club() { return <section id="club"><HistoryPanel history={history} /></section>; });
createRoot(document.getElementById("root")).render(<><div id="account"><LanguagePicker /></div><Club /></>);`;

let browser: Browser;
let script: string;
before(async () => {
  script = (await build({ stdin: { contents: ENTRY, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', minify: true, logLevel: 'silent', define: { 'process.env.NODE_ENV': '"production"' } })).outputFiles[0].text;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
after(async () => { await browser?.close(); });

test('verdiente Packs: sofortiger Wechsel ohne Navigation, zurück auf Deutsch, andere Fragmentzeile unverändert', async () => {
  const page = await browser.newPage({ locale: 'de-CH' });
  await page.setContent('<!doctype html><html lang="de"><body><div id="root"></div></body></html>');
  await page.addScriptTag({ content: script });
  const rows = () => page.$$eval('#club .history-row', (l) => l.map((r) => `${r.querySelector('strong')!.textContent} | ${r.querySelector('small')!.textContent}`));
  const german = ['Spezialkarten-Pack: Flurin Fabrice | +25000 Fragmente', 'Kleines Prämienpack: Nim Dorjee Tamang | IV / RV · Rating 58', 'Rückerstattung | +500 Fragmente zurück.'];
  assert.deepEqual(await rows(), german);
  await page.click('#account [role="radio"][lang="en"]');
  await page.waitForFunction(() => document.querySelector('#club strong')?.textContent === 'Special card pack: Flurin Fabrice', null, { timeout: 2000 });
  const english = await rows();
  assert.deepEqual(english.slice(0, 2), ['Special card pack: Flurin Fabrice | +25000 Fragments', 'Small reward pack: Nim Dorjee Tamang | CB / RB · rating 58']);
  await page.click('#account [role="radio"][lang="de"]');
  await page.waitForFunction(() => document.querySelector('#club strong')?.textContent === 'Spezialkarten-Pack: Flurin Fabrice', null, { timeout: 2000 });
  assert.deepEqual(await rows(), german);
  assert.equal(await page.evaluate(() => (window as unknown as { __raw: string }).__raw), JSON.stringify(HISTORY));
  await page.close();
});
