// Verlauf und Sprachwechsel bei geöffneter Liste (Folgekorrektur in #89): Die Verlaufsliste ist mit memo gebaut und
// bekommt dasselbe history Array, solange nichts Neues dazukommt. Wechselt ein angemeldeter Spieler die Sprache im
// Kontodialog, ohne /club/verlauf zu verlassen, muss sie trotzdem sofort in der neuen Sprache erscheinen. Geprüft wird
// die echte HistoryPanel Komponente in Chromium, ohne Produktionsbuild und ohne Server: Ein Elternteil, das selbst nie
// neu rendert, hält ein eingefrorenes Array; gewechselt wird mit dem echten LanguagePicker aus dem Kontodialog.
// Run with: node --import tsx --test tests/browser/history-locale.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';

const HISTORY = [
  { id: 'h1', timestamp: 1_700_000_000_000, title: 'Runde 2 gewonnen', detail: '3:1 gegen Basel', tone: 'positive' },
  { id: 'h2', timestamp: 1_700_000_100_000, title: 'Keeper in die Star XI gezogen', detail: 'TW · Rating 80', tone: 'positive' },
];

const ENTRY = `
import { memo } from "react";
import { createRoot } from "react-dom/client";
import { HistoryPanel } from "./app/qol/history-panel";
import { LanguagePicker } from "./app/i18n/language-picker";
import { chooseLocale } from "./app/i18n/runtime";
const history = Object.freeze(${JSON.stringify(HISTORY)}.map((entry) => Object.freeze(entry)));
window.__history = history;
window.__chooseLocale = chooseLocale;
window.__parentRenders = 0;
// Rendert nur einmal: Die Liste muss dem Sprachwechsel selbst folgen.
const Club = memo(function Club() { window.__parentRenders++; return <section id="club"><HistoryPanel history={history} /></section>; });
createRoot(document.getElementById("root")).render(<><div id="account"><LanguagePicker /></div><Club /></>);
`;

let browser: Browser;
let script: string;

before(async () => {
  const result = await build({
    stdin: { contents: ENTRY, resolveDir: process.cwd(), loader: 'tsx', sourcefile: 'history-locale-entry.tsx' },
    bundle: true, write: false, format: 'iife', jsx: 'automatic', minify: true, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  script = result.outputFiles[0].text;
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});

after(async () => { await browser?.close(); });

async function mount() {
  const page = await browser.newPage({ locale: 'de-CH' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.setContent('<!doctype html><html lang="de"><body><div id="root"></div></body></html>');
  await page.addScriptTag({ content: script });
  await page.waitForSelector('#club .history-row');
  return { page, errors };
}

const rows = (page: Page) => page.$$eval('#club .history-row', (list) => list.map((row) => `${row.querySelector('strong')?.textContent} | ${row.querySelector('small')?.textContent}`));
const pressed = (page: Page) => page.$$eval('#club [role="group"] button', (list) => list.map((button) => button.getAttribute('aria-pressed')));
const heading = (page: Page) => page.$eval('#club h3', (element) => element.textContent);
const rawHistory = (page: Page) => page.evaluate(() => JSON.stringify((window as unknown as { __history: unknown }).__history));

test('Sprachwechsel im Kontodialog bei geöffneter Liste: sofort Englisch, zurück sofort Deutsch, Filter und Daten bleiben', async () => {
  const { page, errors } = await mount();
  assert.deepEqual(await rows(page), ['Keeper in die Star XI gezogen | TW · Rating 80', 'Runde 2 gewonnen | 3:1 gegen Basel']);
  assert.equal(await heading(page), 'Was im Club passiert.');
  const raw = await rawHistory(page);

  // Filter «Packs» aktiv, dann im Kontodialog Englisch wählen.
  await page.click('#club [role="group"] button:nth-child(3)');
  assert.deepEqual(await rows(page), ['Keeper in die Star XI gezogen | TW · Rating 80']);
  const filter = await pressed(page);
  await page.click('#account [role="radio"][lang="en"]');
  await page.waitForFunction(() => document.querySelector('#club h3')?.textContent === 'What is happening at the club.', null, { timeout: 2000 });
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.deepEqual(await rows(page), ['Keeper drawn into the Star XI | GK · rating 80']);
  assert.deepEqual(await pressed(page), filter, 'der Filter bleibt gewählt');

  // Zurück auf Deutsch, während der Filterknopf den Fokus hat: kein Neuaufbau, der Fokus bleibt.
  await page.focus('#club [role="group"] button:nth-child(3)');
  await page.evaluate(() => { (window as unknown as { __focused: Element | null }).__focused = document.activeElement; (window as unknown as { __chooseLocale: (locale: string) => boolean }).__chooseLocale('de'); });
  await page.waitForFunction(() => document.querySelector('#club h3')?.textContent === 'Was im Club passiert.', null, { timeout: 2000 });
  assert.deepEqual(await rows(page), ['Keeper in die Star XI gezogen | TW · Rating 80']);
  assert.ok(await page.evaluate(() => document.activeElement === (window as unknown as { __focused: Element | null }).__focused && document.activeElement?.isConnected), 'der Fokus bleibt auf demselben Knopf');
  assert.deepEqual(await pressed(page), filter);

  // Gespeicherter Verlauf unverändert und das Elternteil hat nie neu gerendert.
  assert.equal(await rawHistory(page), raw);
  assert.equal(await page.evaluate(() => (window as unknown as { __parentRenders: number }).__parentRenders), 1);
  assert.deepEqual(errors, []);
  await page.close();
});
