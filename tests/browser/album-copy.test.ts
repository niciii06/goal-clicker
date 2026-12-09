// Album auf Englisch im echten Spiel (Produktionsbuild, next start), nur ein synthetischer Gastspielstand: Seitenanzeige,
// Satz zur Sammelprämie mit Dauer und Ländernamen (Karten, Nationenfilter, Gruppentitel) in der gewählten Sprache,
// Deutsch genau wie bisher. Werte und Reihenfolge der Nationen, Sortierung nach Nation, Filterergebnis, gespeicherte
// Filter und Spielstand bleiben in beiden Sprachen gleich; nichts läuft über den Rand, auf Handy und Desktop.
// Run with: npm run test:browser (after npm test).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { STAR_XI_PLAYERS, normalizeGameFeatures, setBestStarXI } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';
import { PREF_KEYS } from '../../app/qol/prefs.ts';

const PORT = Number(process.env.ALBUM_COPY_PORT ?? 8815);
const BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3';
const PHONE = { name: 'phone 360', viewport: { width: 360, height: 780 }, touch: true };
const DESKTOP = { name: 'desktop 1280', viewport: { width: 1280, height: 900 }, touch: false };
const UI = {
  de: { nav: 'Hauptnavigation', album: 'Sammelalbum', nation: 'Album Nation', sort: 'Album sortieren', search: 'Sammelalbum durchsuchen', club: 'Club & Mehr', language: 'Sprache' },
  en: { nav: 'Main navigation', album: 'Album', nation: 'Album nation', sort: 'Sort album', search: 'Search the album', club: 'Club & More', language: 'Language' },
} as const;
type Locale = keyof typeof UI;
const PAGER = {
  de: /^[\d'’]+ Treffer · Seite \d+ \/ \d+$/,
  en: /^[\d,]+ results? · Page \d+ of \d+$/,
} as const;
const SUMMARY = {
  de: /^[\d'’]+ Fragmente( und [\d.]+ (Minuten|Sekunden?) Einkommen in Toren)? aus allen verfügbaren Sammlungen, unabhängig von den Filtern\.$/,
  en: /^[\d,]+ Fragments( and [\d.]+ (minutes?|seconds?) of income in goals)? from all available collections, regardless of the filters\.$/,
} as const;
// Deutsche Ländernamen, die auf Englisch nicht mehr erscheinen dürfen (Albanien, Argentinien ... sind im Spiel).
const GERMAN_NATIONS = /\b(Albanien|Argentinien|Brasilien|Frankreich|Deutschland|Spanien|Niederlande|Italien|Schweiz|Vereinigte Staaten|Österreich|Australien|Japan?ische|Kanada|Norwegen)\b/;

let server: ChildProcess | undefined;
let browser: Browser;
let baseSave: Record<string, unknown> & { features: GameFeatures };

before(async () => {
  assert.ok(existsSync('.next/BUILD_ID'), 'Run npm run build first (npm test builds .next).');
  server = spawn('node_modules/.bin/next', ['start', '-p', String(PORT), '-H', '127.0.0.1'], { stdio: 'ignore', detached: true, env: { ...process.env, PORT: String(PORT) } });
  const until = Date.now() + 120000;
  while (Date.now() < until) { try { if ((await fetch(BASE)).ok) break; } catch { /* starting */ } await new Promise((resolve) => setTimeout(resolve, 500)); }
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage({ locale: 'de-CH' });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction((key) => Boolean(localStorage.getItem(key)), SAVE_KEY, { timeout: 30000 });
  baseSave = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!);
  await page.close();
});

after(async () => {
  await browser?.close();
  if (server?.pid) { try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill('SIGTERM'); } }
});

/** Synthetischer Gast: jede Karte gesammelt, noch keine Albumprämie abgeholt, also Seiten, Prämiensatz und Ländergruppen. */
function fixture(now: number) {
  const f = normalizeGameFeatures(structuredClone(baseSave.features));
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 97).slice(0, 120).map((p) => p.id) });
  f.nextEventAt = now + 1e9; f.nextVarAt = now + 1e9; f.transferSaga.nextAt = now + 1e9;
  f.career = { ...f.career, collectedIds: STAR_XI_PLAYERS.map((p) => p.id), claimedAlbumRewards: [] };
  const features = normalizeGameFeatures(f);
  return JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, stars: 10, features, lastSaved: now });
}

async function openAlbum(device: typeof PHONE, locale: Locale) {
  const page = await browser.newPage({ viewport: device.viewport, locale: 'de-CH', ...(device.touch ? { hasTouch: true, isMobile: true } : {}) });
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const now = Date.now();
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.evaluate(([saveKey, save, tutorial, whatsNew, seen, localeKey, chosen]) => {
    localStorage.clear(); localStorage.setItem(saveKey, save); localStorage.setItem(tutorial, JSON.stringify({ status: 'done' })); localStorage.setItem(whatsNew, seen); localStorage.setItem(localeKey, chosen);
  }, [SAVE_KEY, fixture(now), TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY, WHATS_NEW[0]?.id ?? '', LOCALE_STORAGE_KEY, locale] as string[]);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction((wanted) => document.documentElement.lang === wanted, locale, { timeout: 15000 });
  await page.waitForTimeout(800);
  await goToAlbum(page, locale);
  return { page, problems };
}

async function goToAlbum(page: Page, locale: Locale) {
  await page.getByRole('navigation', { name: UI[locale].nav }).getByRole('button', { name: 'Packs & Album', exact: true }).first().click();
  await page.waitForTimeout(600);
  await page.getByRole('tab', { name: UI[locale].album, exact: true }).first().click();
  await page.waitForTimeout(800);
}

const pagerText = (page: Page) => page.locator('.career-pagination span').innerText();
const summaryText = async (page: Page) => (await page.locator('.career-note').filter({ hasText: /Fragment/ }).first().innerText()).replace(/\s+/g, ' ').trim();
const cardNames = (page: Page) => page.locator('.career-album-grid > * strong').allInnerTexts();
// Land aus genau einer Zeile pro Karte: dem ersten <small> direkt in der Karte, «Positionen · Land». Statuszeile und
// Meilensteine sind spätere <small> und zählen nicht. Jede angezeigte Karte muss ein Land liefern, keine fällt weg.
const cardCountries = async (page: Page) => {
  const countries = await page.locator('.career-album-grid > *').evaluateAll((cards) => cards.map((card) => {
    const line = card.querySelector(':scope > small');
    const text = line ? (line as HTMLElement).innerText.trim() : '';
    const at = text.indexOf(' · ');
    return at < 0 ? '' : text.slice(at + 3).trim();
  }));
  assert.ok(countries.length > 0, 'Album zeigt Karten');
  const missing = countries.flatMap((country, index) => (country ? [] : [index]));
  assert.deepEqual(missing, [], `jede Karte hat eine Landzeile, fehlt bei Karte ${missing.join(', ')}`);
  return countries;
};
const nationOptions = (page: Page, locale: Locale) => page.getByRole('combobox', { name: UI[locale].nation, exact: true }).locator('option').evaluateAll((items) => items.map((item) => ({ value: (item as HTMLOptionElement).value, text: (item as HTMLOptionElement).text })));
const digits = (text: string) => Number(text.split(' ')[0].replace(/\D/g, ''));
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const pagerFits = (page: Page) => page.locator('.career-pagination').evaluate((pager) => [...pager.children].every((child) => child.scrollWidth <= (child as HTMLElement).clientWidth + 1) && pager.getBoundingClientRect().right <= window.innerWidth + 0.5);
const albumFilterPrefs = (page: Page) => page.evaluate((key) => localStorage.getItem(key), PREF_KEYS.albumFilters);

for (const device of [PHONE, DESKTOP]) {
  test(`${device.name}: Album auf Deutsch wie bisher und auf Englisch übersetzt, gleiche Werte und Reihenfolge, kein Überlauf`, async () => {
    const seen: Record<Locale, { pager: string; summary: string; options: { value: string; text: string }[]; names: string[]; countries: string[]; groups: string[]; byNation: string[]; filteredPager: string; save: string }> = {} as never;
    for (const locale of ['de', 'en'] as const) {
      const { page, problems } = await openAlbum(device, locale);
      const pager = await pagerText(page);
      assert.match(pager, PAGER[locale], `${device.name} ${locale}: Seitenanzeige «${pager}»`);
      const summary = await summaryText(page);
      assert.match(summary, SUMMARY[locale], `${device.name} ${locale}: Prämiensatz «${summary}»`);
      const options = await nationOptions(page, locale);
      const countries = await cardCountries(page);
      const groups = await page.locator('.career-album-rewards article strong').allInnerTexts();
      assert.ok(await pagerFits(page), `${device.name} ${locale}: Seitenanzeige passt`);
      assert.ok(await overflow(page) <= 0, `${device.name} ${locale}: kein horizontaler Überlauf`);
      // Nach Nation sortieren und nach einer Nation filtern (Wert = Ländercode).
      const sort = page.getByRole('combobox', { name: UI[locale].sort, exact: true });
      await sort.selectOption('nation');
      await page.waitForTimeout(400);
      const byNation = (await cardNames(page)).slice(0, 12);
      await page.getByRole('combobox', { name: UI[locale].nation, exact: true }).selectOption('AR');
      await page.waitForTimeout(400);
      const filteredPager = await pagerText(page);
      const filteredCountries = await cardCountries(page);
      assert.ok(filteredCountries.length > 0);
      assert.deepEqual([...new Set(filteredCountries)], [locale === 'en' ? 'Argentina' : 'Argentinien'], `${device.name} ${locale}: Filter AR zeigt nur Argentinien`);
      assert.equal(JSON.parse((await albumFilterPrefs(page))!).nation, 'AR', 'gespeicherter Filter bleibt der Ländercode');
      assert.ok(await overflow(page) <= 0);
      const save = (await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!;
      seen[locale] = { pager, summary, options, names: await cardNames(page), countries, groups, byNation, filteredPager, save };
      assert.deepEqual(problems, []);
      await page.close();
    }
    const { de, en } = seen;
    // Deutsch: bisherige Ländernamen in Optionen, Karten und Gruppen.
    assert.ok(de.options.some((option) => option.value === 'AR' && option.text === 'Argentinien'));
    assert.ok(de.countries.includes('Argentinien'));
    assert.ok(de.groups.some((title) => title.startsWith('Argentinien')));
    // Englisch: englische Ländernamen, keine deutschen mehr in Optionen, Karten und Gruppentiteln.
    assert.ok(en.options.some((option) => option.value === 'AR' && option.text === 'Argentina'));
    assert.ok(en.options.some((option) => option.value === 'CH' && option.text === 'Switzerland') || !de.options.some((option) => option.value === 'CH'));
    assert.doesNotMatch(en.options.map((option) => option.text).join(' | '), GERMAN_NATIONS);
    assert.doesNotMatch(en.countries.join(' | '), GERMAN_NATIONS);
    assert.ok(en.groups.some((title) => title.startsWith('Argentina')), 'Gruppentitel mit englischem Ländernamen');
    // Gleiche Werte in gleicher Reihenfolge (sortiert nach den deutschen Namen), gleiche Treffer und Sortierung.
    assert.deepEqual(en.options.map((option) => option.value), de.options.map((option) => option.value), 'Nationenwerte und Reihenfolge');
    assert.equal(digits(en.pager), digits(de.pager), 'gleiche Trefferzahl');
    assert.equal(digits(en.filteredPager), digits(de.filteredPager), 'gleiche Trefferzahl mit Filter AR');
    assert.deepEqual(en.byNation, de.byNation, 'Sortierung nach Nation wie auf Deutsch');
    // Der Spielstand bekommt keine englischen Ländernamen und keine Sprache.
    for (const save of [de.save, en.save]) assert.doesNotMatch(save, /Argentina\b|Switzerland|Germany|Brazil|goalClickerLocale/);
  });
}

test(`${PHONE.name}: Sprachwechsel mit aktivem Nationenfilter behält Wert und Treffer, Texte folgen der Sprache`, async () => {
  const { page, problems } = await openAlbum(PHONE, 'en');
  await page.getByRole('combobox', { name: UI.en.nation, exact: true }).selectOption('AR');
  await page.waitForTimeout(400);
  const englishNames = await cardNames(page);
  const englishPager = await pagerText(page);
  assert.match(englishPager, PAGER.en);
  for (const [from, to] of [['en', 'de'], ['de', 'en']] as const) {
    await page.getByRole('navigation', { name: UI[from].nav }).getByRole('button', { name: UI[from].club, exact: true }).first().click();
    await page.waitForTimeout(600);
    const picker = page.getByRole('radiogroup', { name: UI[from].language });
    await picker.scrollIntoViewIfNeeded();
    await picker.getByRole('radio', { name: to === 'en' ? 'English' : 'Deutsch' }).click();
    await page.waitForFunction((wanted) => document.documentElement.lang === wanted, to, { timeout: 5000 });
    await goToAlbum(page, to);
    const select = page.getByRole('combobox', { name: UI[to].nation, exact: true });
    assert.equal(await select.inputValue(), 'AR', `${to}: Filter bleibt aktiv`);
    assert.equal(await select.evaluate((element) => (element as HTMLSelectElement).selectedOptions[0].text), to === 'en' ? 'Argentina' : 'Argentinien');
    assert.match(await pagerText(page), PAGER[to]);
    assert.equal(digits(await pagerText(page)), digits(englishPager), `${to}: gleiche Trefferzahl`);
    assert.deepEqual(await cardNames(page), englishNames, `${to}: gleiche Karten`);
    assert.match(await summaryText(page), SUMMARY[to]);
    assert.ok(await overflow(page) <= 0);
  }
  assert.deepEqual(problems, []);
  await page.close();
});
