// The «Verlauf» tab as its own component (modularisation step 1): its filters live in the panel, labels follow the
// language, and a co-op member's name appears once even when the stored text already starts with it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { historyLine } from '../app/qol/history-filter.ts';
import { HistoryPanel } from '../app/qol/history-panel.tsx';
import * as runtime from '../app/i18n/runtime.ts';

const entries = [
  { id: 'a', title: 'Tägliche Prämie · Tag 7', detail: 'Lea holt ein Spezialkarten-Pack. Serie: 7 Tage.', tone: 'positive', timestamp: 1_800_000_000_000, actor: 'Lea' },
  { id: 'b', title: 'Pack geöffnet', detail: 'Neue Karte im Kader.', tone: 'positive', timestamp: 1_800_000_060_000, actor: 'Max' },
] as never[];

test('historyLine names the member once', () => {
  assert.equal(historyLine('Lea', 'Lea holt ein Spezialkarten-Pack.'), 'Lea holt ein Spezialkarten-Pack.');
  assert.equal(historyLine('Max', 'Neue Karte im Kader.'), 'Max · Neue Karte im Kader.');
  assert.equal(historyLine(undefined, 'Ohne Mitglied.'), 'Ohne Mitglied.');
  const long = 'Sehr Langer Anzeigename Fü';
  assert.equal(historyLine(long.slice(0, 24), `${long} holt 5 Tore.`), `${long} holt 5 Tore.`);
});

test('the panel lists the newest first, names each member once and translates its filters', () => {
  runtime.resetLocaleForTests();
  runtime.chooseLocale('de');
  const de = renderToStaticMarkup(createElement(HistoryPanel, { history: entries }));
  assert.ok(de.indexOf('Pack geöffnet') < de.indexOf('Tägliche Prämie'), 'newest first');
  assert.match(de, /<small>Lea holt ein Spezialkarten-Pack\. Serie: 7 Tage\.<\/small>/, 'Lea once in her line');
  assert.doesNotMatch(de, /Lea · Lea/);
  assert.match(de, /Max · Neue Karte im Kader\./);
  assert.match(de, />Alle</);
  runtime.chooseLocale('en');
  const en = renderToStaticMarkup(createElement(HistoryPanel, { history: entries }));
  for (const label of ['All', 'Games', 'Squad']) assert.match(en, new RegExp(`aria-pressed="(true|false)">${label}<`), `${label} on an English filter button`);
  assert.doesNotMatch(en, /aria-pressed="(true|false)">(Alle|Spiele|Kader)</);
  runtime.resetLocaleForTests();
});

test('the filters live in the panel, not in the game screen', async () => {
  const page = await readFile(new URL('../app/game-app.tsx', import.meta.url), 'utf8');
  assert.match(page, /<HistoryPanel history=\{displayGame\.features\.history\} \/>/);
  assert.doesNotMatch(page, /setHistoryTopic|setHistoryActor|filterHistory\(/);
});

// Club history, Fabrizio titles: a whole title "Fabrizio Romario · {headline}" with one of the fixed headlines the
// transfer code writes shows the headline in English; German stays byte for byte. HERE WE GOAL, unknown headlines,
// the bare words elsewhere and every description stay exactly as saved.
const FABRIZIO_TITLES: [string, string][] = [
  ['Leihe bestätigt', 'Loan confirmed'], ['Rückkehr', 'Back from loan'], ['Angebot auf dem Tisch', 'Offer on the table'],
  ['Vertragsende', 'Contract ended'], ['Angebot abgelehnt', 'Offer declined'], ['Angebot verfallen', 'Offer expired'], ['Deal geplatzt', 'Deal collapsed'],
];

test('Fabrizio titles: each known headline in English, German unchanged, controls and descriptions as saved', async () => {
  const { localizeHistoryTitle, localizeHistoryDetail } = await import('../app/position-labels.ts');
  const source = await readFile(new URL('../app/feature-data.ts', import.meta.url), 'utf8');
  const detail = 'Fabrizio Romario meldet: Mätthu wechselt auf Leihbasis zu FC Thun und fehlt deinem Club in der nächsten kompletten Saisonpartie. Danach kehrt er zurück.';
  const controls = ['Fabrizio Romario · HERE WE GOAL', 'Fabrizio Romario · Gerüchteküche', 'Fabrizio Romario · Rückkehr!', 'Fabrizio Romario · rückkehr', 'Fabrizio Romario ·  Rückkehr', 'Rückkehr', 'Leihe bestätigt', 'Angebot abgelehnt', 'Mein Titel: Fabrizio Romario · Rückkehr'];
  for (const [headline] of FABRIZIO_TITLES) assert.ok(source.includes(`"${headline}"`) || source.includes(`· ${headline}"`), `the transfer code writes «${headline}»`);
  runtime.resetLocaleForTests();
  runtime.chooseLocale('de');
  for (const [headline] of FABRIZIO_TITLES) assert.equal(localizeHistoryTitle(`Fabrizio Romario · ${headline}`), `Fabrizio Romario · ${headline}`);
  for (const title of controls) assert.equal(localizeHistoryTitle(title), title);
  runtime.chooseLocale('en');
  for (const [headline, english] of FABRIZIO_TITLES) assert.equal(localizeHistoryTitle(`Fabrizio Romario · ${headline}`), `Fabrizio Romario · ${english}`, headline);
  for (const title of controls) assert.equal(localizeHistoryTitle(title), title, `${title} stays as saved`);
  assert.equal(runtime.localizeText('Rückkehr'), 'Rückkehr', 'no general translation of the bare word');
  assert.equal(localizeHistoryDetail(detail), detail, 'the description stays as saved');
  assert.equal(localizeHistoryTitle('Mätthu ist wieder zufrieden'), 'Mätthu is happy again', 'other history titles as before');
  const panel = renderToStaticMarkup(createElement(HistoryPanel, { history: [{ id: 'f', title: 'Fabrizio Romario · Vertragsende', detail, tone: 'negative', timestamp: 1_800_000_000_000, actor: 'Lea' }] as never[] }));
  assert.match(panel, /<strong>Fabrizio Romario · Contract ended<\/strong>/);
  assert.ok(panel.includes(`Lea · ${detail}`), 'actor and description as saved');
  runtime.resetLocaleForTests();
});
