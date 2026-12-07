// Positionskürzel im echten Spiel (Produktionsbuild, next start), nur ein synthetischer Gastspielstand: Englisch zeigt
// GK, CB, CAM und so weiter in der Prestige Auswahl, im Kader (Plätze, Karten, Positionsfilter) und im Album, Deutsch
// bleibt bei TW, IV, ZOM. Die Filterwerte, die gespeicherten Filter und der Spielstand behalten die kanonischen Codes,
// ein Sprachwechsel mit aktivem Filter behält Filter und Treffer, und die englischen Kürzel passen auf Handy und Desktop.
// Run with: npm run test:browser (after npm test).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { STAR_XI_PLAYERS, getStarXIPositions, normalizeGameFeatures, setBestStarXI } from '../../app/feature-data.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import { STAR_POSITIONS } from '../../app/features/catalog.ts';
import { TUTORIAL_STORAGE_KEY, WHATS_NEW_STORAGE_KEY } from '../../app/game/constants.ts';
import { WHATS_NEW } from '../../app/whats-new.ts';
import { LOCALE_STORAGE_KEY } from '../../app/i18n/locales.ts';
import { PREF_KEYS } from '../../app/qol/prefs.ts';

const PORT = Number(process.env.POSITIONS_PORT ?? 8813);
const BASE = `http://127.0.0.1:${PORT}`;
const SAVE_KEY = 'goalClickerSiteSaveV3';
const PHONE = { name: 'phone', viewport: { width: 390, height: 844 }, touch: true };
const DESKTOP = { name: 'desktop', viewport: { width: 1280, height: 900 }, touch: false };
const ENGLISH = ['GK', 'LB', 'LWB', 'CB', 'RB', 'RWB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'CF', 'ST'];
const CANONICAL: readonly string[] = STAR_POSITIONS;
const LABELS = { de: CANONICAL, en: ENGLISH } as const;
// Kanonische Codes, die es auf Englisch nicht gibt (LM, RM und ST sind in beiden Sprachen gleich).
const GERMAN_ONLY = /\b(TW|LV|LAV|IV|RV|RAV|ZDM|ZM|ZOM|LF|RF|MS)\b/;
const UI = {
  de: { nav: 'Hauptnavigation', matches: 'Spiele', squad: 'Kader', packs: 'Packs & Album', club: 'Club & Mehr', prestige: 'Prestige starten', cancel: 'Abbrechen', keep: 'Normale Karte behalten', reserveFilter: 'Position im Reservekader filtern', albumSearch: 'Sammelalbum durchsuchen', language: 'Sprache', allPositions: 'Alle Positionen' },
  en: { nav: 'Main navigation', matches: 'Matches', squad: 'Squad', packs: 'Packs & Album', club: 'Club & More', prestige: 'Start prestige', cancel: 'Cancel', keep: 'Keep a normal card', reserveFilter: 'Filter reserves by position', albumSearch: 'Search the album', language: 'Language', allPositions: 'All positions' },
} as const;
type Locale = keyof typeof UI;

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

/** Synthetischer Gast in der Ruhmeshalle: volle Startelf, Reserve und Album mit allen Positionen, Prestige möglich. */
function fixture(now: number) {
  const f = normalizeGameFeatures(structuredClone(baseSave.features));
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: STAR_XI_PLAYERS.filter((p) => p.rating < 97).slice(0, 120).map((p) => p.id) });
  f.nextEventAt = now + 1e9; f.nextVarAt = now + 1e9; f.transferSaga.nextAt = now + 1e9;
  f.seasonMode = { ...f.seasonMode, division: 15, highestDivision: 15, hallOfFame: true, prestigeCount: 0 };
  const features = normalizeGameFeatures(f);
  return JSON.stringify({ ...baseSave, goals: 5e12, totalGoals: 9e12, seasonGoals: 5e12, clicks: 12345, seasons: 14, stars: 10, features, lastSaved: now });
}

async function openGame(device: typeof PHONE, locale: Locale) {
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
  return { page, problems };
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const nav = (page: Page, locale: Locale, name: string) => page.getByRole('navigation', { name: UI[locale].nav }).getByRole('button', { name, exact: true }).first();
async function go(page: Page, locale: Locale, name: string) { await nav(page, locale, name).click(); await page.waitForTimeout(700); }
async function openAlbum(page: Page, locale: Locale) {
  await go(page, locale, UI[locale].packs);
  await page.getByRole('tab', { name: locale === 'en' ? 'Album' : 'Sammelalbum', exact: true }).first().click();
  await page.waitForTimeout(700);
}
async function chooseLanguage(page: Page, from: Locale, to: Locale) {
  await go(page, from, UI[from].club);
  const picker = page.getByRole('radiogroup', { name: UI[from].language });
  await picker.scrollIntoViewIfNeeded();
  await picker.getByRole('radio', { name: to === 'en' ? 'English' : 'Deutsch' }).click();
  await page.waitForFunction((wanted) => document.documentElement.lang === wanted, to, { timeout: 5000 });
  await page.waitForTimeout(300);
}
/** Kürzel aus einem Text wie "OVR 88 · CAM / ST" oder "CAM/ST · ENG". */
const codesIn = (text: string) => text.split(/[\s/·,:]+/).filter((part) => /^[A-Z]{2,3}$/.test(part));
const albumCards = (page: Page) => page.locator('.career-album-grid > *').evaluateAll((cards) => cards.map((card) => (card as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
/** Nur die Spielernamen der Albumkarten: Status und Länder sind sprachabhängig, die Treffer nicht. */
const albumNames = (page: Page) => page.locator('.career-album-grid > * strong').allInnerTexts();

for (const device of [PHONE, DESKTOP]) {
  for (const locale of ['de', 'en'] as const) {
    test(`${device.name} ${locale}: Positionskürzel in Prestige Auswahl, Kader und Album, Namen für Screenreader, kein Überlauf`, async () => {
      const { page, problems } = await openGame(device, locale);
      const labels = LABELS[locale];
      const ui = UI[locale];

      // Prestige: Liste der normalen Karten (sichtbarer Text und Name des Auswahlknopfs), nur Abbrechen.
      await go(page, locale, ui.matches);
      await page.getByRole('button', { name: ui.prestige, exact: true }).first().click();
      const dialog = page.getByRole('dialog').filter({ has: page.getByRole('group', { name: ui.keep }) });
      await dialog.waitFor();
      const choices = dialog.getByRole('group', { name: ui.keep }).locator('label');
      assert.ok(await choices.count() > 3, 'Prestige: Karten zur Auswahl');
      const keepTexts = await choices.locator('small').allInnerTexts();
      const keepCodes = keepTexts.flatMap(codesIn);
      assert.ok(keepCodes.length > 3, 'Prestige: Kürzel sichtbar');
      for (const code of keepCodes) assert.ok(labels.includes(code), `Prestige ${locale}: ${code}`);
      if (locale === 'en') {
        assert.doesNotMatch(keepTexts.join(' '), GERMAN_ONLY, 'Prestige: keine deutschen Kürzel auf Englisch');
        const radioName = await dialog.getByRole('radio').first().evaluate((input) => (input.closest('label') as HTMLElement).innerText);
        assert.doesNotMatch(radioName, GERMAN_ONLY, 'Prestige: Name des Auswahlknopfs');
      }
      assert.ok(await overflow(page) <= 0, 'Prestige: kein Überlauf');
      await dialog.getByRole('button', { name: ui.cancel, exact: true }).click();
      await dialog.waitFor({ state: 'detached' });

      // Kader: Plätze (sichtbar und Name), Karten und der Positionsfilter der Reserve.
      await go(page, locale, ui.squad);
      const slots = page.locator('.starxi-pitch-slot');
      assert.equal(await slots.count(), 11);
      const slotLabels = await page.locator('.starxi-slot-position').allInnerTexts();
      for (const label of slotLabels) assert.ok(labels.includes(label.trim()), `Platz ${locale}: ${label}`);
      for (let index = 0; index < 11; index++) {
        const name = (await slots.nth(index).getAttribute('aria-label'))!;
        assert.equal(name.split(':')[0], slotLabels[index].trim(), `Platz ${index + 1}: Name beginnt mit dem sichtbaren Kürzel`);
        if (locale === 'en') assert.doesNotMatch(name.split(':')[0], GERMAN_ONLY);
      }
      // Die Kürzel passen in ihre Plätze (keine abgeschnittenen Kürzel).
      const clipped = await page.locator('.starxi-slot-position').evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth + 1).map((item) => (item as HTMLElement).innerText));
      assert.deepEqual(clipped, [], `${device.name} ${locale}: Kürzel abgeschnitten`);
      const filter = page.getByRole('combobox', { name: ui.reserveFilter });
      const options = await filter.locator('option').evaluateAll((items) => items.map((item) => ({ value: (item as HTMLOptionElement).value, text: (item as HTMLOptionElement).text })));
      assert.deepEqual(options.map((option) => option.value), ['all', ...CANONICAL], 'Filterwerte bleiben kanonisch');
      assert.deepEqual(options.map((option) => option.text), [ui.allPositions, ...labels], 'Filtertexte in dieser Sprache');
      if (locale === 'en') assert.doesNotMatch((await page.locator('main').innerText()).split('\n').filter((line) => /OVR \d/.test(line)).join(' '), GERMAN_ONLY, 'Kader: Karten ohne deutsche Kürzel');
      assert.ok(await overflow(page) <= 0, 'Kader: kein Überlauf');

      // Album: Karten zeigen die Kürzel dieser Sprache.
      await openAlbum(page, locale);
      const cards = await albumCards(page);
      assert.ok(cards.length > 5, 'Album: Karten');
      if (locale === 'en') assert.doesNotMatch(cards.join(' '), /· (TW|LV|LAV|IV|RV|RAV|ZDM|ZM|ZOM|LF|RF|MS)( \/|\b)/, 'Album: keine deutschen Kürzel');
      else assert.match(cards.join(' '), /\b(TW|IV|ZM)\b/, 'Album: deutsche Kürzel wie bisher');
      assert.ok(await overflow(page) <= 0, 'Album: kein Überlauf');
      assert.deepEqual(problems, []);
      await page.close();
    });
  }
}

test('desktop: Albumsuche findet auf Englisch mit CAM und ZOM dieselben Karten, auf Deutsch ZOM wie bisher', async () => {
  const results: Record<string, string[]> = {};
  for (const locale of ['de', 'en'] as const) {
    const { page, problems } = await openGame(DESKTOP, locale);
    await openAlbum(page, locale);
    const search = page.getByRole('textbox', { name: UI[locale].albumSearch });
    for (const term of ['ZOM', 'CAM', 'TW', 'GK']) {
      await search.fill(term);
      await page.waitForTimeout(400);
      results[`${locale} ${term}`] = await albumNames(page);
    }
    assert.deepEqual(problems, []);
    await page.close();
  }
  assert.ok(results['de ZOM'].length > 0 && results['de TW'].length > 0);
  assert.deepEqual(results['en ZOM'], results['de ZOM'], 'EN ZOM wie DE ZOM');
  assert.deepEqual(results['en TW'], results['de TW'], 'EN TW wie DE TW');
  // Die Suche prüft wie bisher Teiltexte, also kann das englische Kürzel zusätzlich Namen treffen (GK in «Bergkamp»).
  // Jede Karte mit dieser Position (nicht bloss ein Namenstreffer wie TW in «Lattweim») findet auch das englische Kürzel.
  for (const [code, label] of [['ZOM', 'CAM'], ['TW', 'GK']]) {
    const hasPosition = (name: string) => STAR_XI_PLAYERS.some((player) => player.name === name && (getStarXIPositions(player) as readonly string[]).includes(code));
    assert.ok(results[`de ${code}`].filter(hasPosition).length > 0, code);
    const missing = results[`de ${code}`].filter(hasPosition).filter((name) => !results[`en ${label}`].includes(name));
    assert.deepEqual(missing, [], `EN ${label} findet alle Karten von ${code}`);
  }
});

test('phone: Sprachwechsel mit aktivem Positionsfilter und aktiver Albumsuche behält Filter, Treffer und kanonische Werte', async () => {
  const { page, problems } = await openGame(PHONE, 'en');
  await go(page, 'en', UI.en.squad);
  const filter = (locale: Locale) => page.getByRole('combobox', { name: UI[locale].reserveFilter });
  await filter('en').selectOption('ZOM');
  await page.waitForTimeout(400);
  // Namen der Reservekarten (ohne die sprachabhängige Seitenangabe).
  const reserveNames = async () => (await page.locator('.starxi-reserve-controls ~ * strong, .starxi-reserve-list strong').allInnerTexts()).filter((name) => !/^(Seite|Page) \d/.test(name));
  const englishReserve = await reserveNames();
  assert.equal(await filter('en').evaluate((select) => (select as HTMLSelectElement).selectedOptions[0].text), 'CAM');
  const savedFilter = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}').position, PREF_KEYS.reserveFilters);
  assert.equal(await savedFilter(), 'ZOM', 'gespeicherter Filter bleibt kanonisch');
  const saveBefore = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!) as { features: GameFeatures };

  await chooseLanguage(page, 'en', 'de');
  await go(page, 'de', UI.de.squad);
  assert.equal(await filter('de').inputValue(), 'ZOM', 'Filter bleibt aktiv');
  assert.equal(await filter('de').evaluate((select) => (select as HTMLSelectElement).selectedOptions[0].text), 'ZOM');
  assert.deepEqual(await reserveNames(), englishReserve, 'dieselben Reservekarten');
  assert.equal(await savedFilter(), 'ZOM');

  // Albumsuche auf Deutsch mit ZOM, dann Englisch: dieselben Karten, die Suche bleibt stehen.
  await openAlbum(page, 'de');
  await page.getByRole('textbox', { name: UI.de.albumSearch }).fill('ZOM');
  await page.waitForTimeout(400);
  const germanCards = await albumNames(page);
  assert.ok(germanCards.length > 0);
  await chooseLanguage(page, 'de', 'en');
  await openAlbum(page, 'en');
  const search = page.getByRole('textbox', { name: UI.en.albumSearch });
  if (await search.inputValue() !== 'ZOM') await search.fill('ZOM');
  await page.waitForTimeout(400);
  assert.deepEqual(await albumNames(page), germanCards, 'Albumsuche nach dem Wechsel');
  const englishCards = await albumCards(page);
  assert.doesNotMatch(englishCards.join(' '), /· (ZOM|ZM|IV|TW)\b/, 'Album zeigt nach dem Wechsel englische Kürzel');
  await go(page, 'en', UI.en.squad);
  assert.equal(await filter('en').evaluate((select) => (select as HTMLSelectElement).selectedOptions[0].text), 'CAM');

  // Der Spielstand kennt weder Sprache noch englische Kürzel.
  const saveAfter = JSON.parse((await page.evaluate((key) => localStorage.getItem(key), SAVE_KEY))!) as { features: GameFeatures };
  assert.deepEqual(saveAfter.features.starXI.formationPositions, saveBefore.features.starXI.formationPositions);
  for (const position of saveAfter.features.starXI.formationPositions) assert.ok(CANONICAL.includes(position), position);
  assert.doesNotMatch(JSON.stringify(saveAfter), /"(GK|CB|CAM|CDM|LWB|RWB)"|goalClickerLocale/);
  assert.ok(await overflow(page) <= 0);
  assert.deepEqual(problems, []);
  await page.close();
});

// Schalter «Nur Spieler für …» beim gewählten Platz: Text und Name des Kästchens in dieser Sprache, das Kürzel dieser
// Sprache, kein Überlauf. Der Schalter lässt sich setzen, der Positionsfilter der Reserve bleibt dabei unverändert.
const ONLY_FOR = { de: (code: string) => `Nur Spieler für ${code}`, en: (code: string) => `Only players for ${code}` } as const;
for (const device of [PHONE, DESKTOP]) {
  for (const locale of ['de', 'en'] as const) {
    test(`${device.name} ${locale}: Schalter für passende Spieler beim gewählten Platz`, async () => {
      const { page, problems } = await openGame(device, locale);
      await go(page, locale, UI[locale].squad);
      const toggle = page.locator('label.starxi-only-compatible');
      assert.equal(await toggle.count(), 0, 'ohne gewählten Platz kein Schalter');
      // Torhüter (TW / GK) und, falls vorhanden, ein Platz mit einem nur deutschen Kürzel.
      const slots = page.locator('.starxi-pitch-slot');
      const slotLabels = (await page.locator('.starxi-slot-position').allInnerTexts()).map((label) => label.trim());
      const picks = [0, slotLabels.findIndex((label, index) => index > 0 && (locale === 'de' ? GERMAN_ONLY.test(label) : ['CB', 'CM', 'CAM', 'CDM', 'LW', 'RW'].includes(label)))].filter((index) => index >= 0);
      for (const index of picks) {
        await slots.nth(index).click();
        await page.waitForTimeout(400);
        const shown = slotLabels[index];
        assert.ok(LABELS[locale].includes(shown), shown);
        assert.equal((await toggle.innerText()).trim(), ONLY_FOR[locale](shown), `${device.name} ${locale}: sichtbarer Text`);
        const checkbox = page.getByRole('checkbox', { name: ONLY_FOR[locale](shown), exact: true });
        assert.equal(await checkbox.count(), 1, `${device.name} ${locale}: Name des Kästchens «${ONLY_FOR[locale](shown)}»`);
        if (locale === 'en') assert.doesNotMatch(await toggle.innerText(), /Nur|für|\b(TW|LV|LAV|IV|RV|RAV|ZDM|ZM|ZOM|LF|RF|MS)\b/);
        assert.ok(await toggle.evaluate((label) => label.scrollWidth <= label.clientWidth + 1 && label.getBoundingClientRect().right <= window.innerWidth), 'Schalter ohne Überlauf');
        assert.ok(await overflow(page) <= 0, 'Seite ohne Überlauf');
        // Der Haken ändert den Positionsfilter nicht (der bleibt beim kanonischen Wert).
        await checkbox.check();
        await page.waitForTimeout(300);
        assert.ok(await checkbox.isChecked());
        assert.equal(await page.getByRole('combobox', { name: UI[locale].reserveFilter }).inputValue(), 'all', 'Positionsfilter unverändert');
        await checkbox.uncheck();
        await slots.nth(index).click();
        await page.waitForTimeout(300);
      }
      assert.deepEqual(problems, []);
      await page.close();
    });
  }
}
