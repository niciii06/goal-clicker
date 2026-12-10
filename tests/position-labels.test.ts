// Positionskürzel nur für die Anzeige: Deutsch bleibt bei den kanonischen Codes, Englisch zeigt GK, CB, CAM und so
// weiter. Spielstand, Filterwerte und Suche nach den kanonischen Codes bleiben unverändert.
import assert from 'node:assert/strict';
import test from 'node:test';

const runtime = await import('../app/i18n/runtime.ts');
const { formatPosition, formatPositions, positionLabelSearchText } = await import('../app/position-labels.ts');
const { STAR_POSITIONS } = await import('../app/features/catalog.ts');
const { filterAndSortReserve } = await import('../app/game/reserve-filter.ts');
const { normalizeGameFeatures, getStarXIPositions, STAR_XI_PLAYERS } = await import('../app/feature-data.ts');
const gameDe: Record<string, unknown> = (await import('../app/i18n/messages/game.de.ts')).gameDe;
const gameEn: Record<string, unknown> = (await import('../app/i18n/messages/game.en.ts')).gameEn;

function english() {
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    window: { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } } },
    navigator: { languages: ['en-GB'], language: 'en-GB' },
    document: { documentElement: { lang: 'de' } },
  });
  runtime.resetLocaleForTests();
  runtime.initLocaleFromDevice();
}
function german() {
  for (const key of ['window', 'navigator', 'document']) delete (globalThis as Record<string, unknown>)[key];
  runtime.resetLocaleForTests();
}

const ENGLISH = ['GK', 'LB', 'LWB', 'CB', 'RB', 'RWB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'CF', 'ST'];

test('Katalog: jede kanonische Position hat einen deutschen und einen englischen Eintrag', () => {
  assert.equal(STAR_POSITIONS.length, 15);
  for (const position of STAR_POSITIONS) {
    assert.equal(gameDe[`pos.${position}`], position, `DE pos.${position}`);
    assert.ok(gameEn[`pos.${position}`], `EN pos.${position}`);
  }
});

test('Deutsch: Anzeige, Suche und Trennzeichen bleiben genau wie bisher', () => {
  german();
  assert.equal(runtime.currentLocale(), 'de');
  assert.deepEqual(STAR_POSITIONS.map((position) => formatPosition(position)), [...STAR_POSITIONS]);
  assert.equal(formatPositions(['ZOM', 'ST']), 'ZOM / ST');
  assert.equal(formatPositions(['ZOM', 'ST'], '/'), 'ZOM/ST');
  assert.equal(positionLabelSearchText(['ZOM', 'ST']), '', 'Deutsch hängt nichts an');
});

test('Englisch: die üblichen Kürzel in der kanonischen Reihenfolge', () => {
  english();
  try {
    assert.equal(runtime.currentLocale(), 'en');
    assert.deepEqual(STAR_POSITIONS.map((position) => formatPosition(position)), ENGLISH);
    assert.equal(new Set(ENGLISH).size, ENGLISH.length);
    assert.equal(formatPositions(['ZOM', 'ST']), 'CAM / ST');
    assert.equal(formatPositions(['TW']), 'GK');
    // Unbekanntes bleibt, wie es ist (z.B. ein künftiger Code oder ein Text).
    assert.equal(formatPosition('XY'), 'XY');
    assert.equal(formatPosition('constructor'), 'constructor');
    assert.equal(formatPosition(null), null);
  } finally { german(); }
});

test('Suche: Englisch findet mit dem angezeigten und dem kanonischen Kürzel dieselben Karten, Deutsch wie bisher', () => {
  const entries = STAR_XI_PLAYERS.filter((player) => !player.benchOnly).slice(0, 400).map((player, index) => ({ id: player.id, name: player.name, positions: getStarXIPositions(player), rating: 60 + (index % 40) }));
  const hits = (search: string) => filterAndSortReserve(entries, { search, ratingFilter: 'all', positionFilter: 'all' }).map((entry) => entry.id).sort();
  const pairs: Array<[string, string]> = [['ZOM', 'CAM'], ['TW', 'GK'], ['IV', 'CB'], ['ZDM', 'CDM'], ['LF', 'LW']];
  german();
  const germanHits = Object.fromEntries(pairs.map(([code]) => [code, hits(code)]));
  for (const [code, label] of pairs) {
    assert.ok(germanHits[code].length > 0, `DE ${code}`);
    // Deutsch kennt die englischen Kürzel weiterhin nicht (ausser sie stehen zufällig im Namen).
    const before = entries.filter((entry) => `${entry.name} ${entry.positions.join(' ')} ${entry.rating}`.toLocaleLowerCase('de-CH').includes(label.toLocaleLowerCase('de-CH'))).map((entry) => entry.id).sort();
    assert.deepEqual(hits(label), before, `DE ${label} wie vorher`);
  }
  english();
  try {
    for (const [code, label] of pairs) {
      assert.deepEqual(hits(code), germanHits[code], `EN ${code} wie DE`);
      const labelHits = hits(label);
      // Jede Karte mit dieser Position (nicht bloss ein Treffer im Namen wie «olIVer») ist auch unter dem englischen Kürzel zu finden.
      const withPosition = entries.filter((entry) => (entry.positions as readonly string[]).includes(code)).map((entry) => entry.id);
      assert.ok(withPosition.length > 0, code);
      for (const id of withPosition) assert.ok(labelHits.includes(id), `EN ${label} findet ${id}`);
    }
    assert.equal(positionLabelSearchText(['ZOM', 'ST']), '\nCAM ST');
    assert.equal(positionLabelSearchText(['LM', 'ST']), '', 'gleiche Kürzel: nichts anzuhängen');
  } finally { german(); }
});

test('Suche: Teiltreffer in Name, Kürzel, Bewertung und über die Grenzen hinweg bleiben in beiden Sprachen wie bisher', () => {
  const entries = STAR_XI_PLAYERS.filter((player) => !player.benchOnly).slice(0, 300).map((player, index) => ({ id: player.id, name: player.name, positions: getStarXIPositions(player), rating: 60 + (index % 40) }));
  const legacy = (entry: (typeof entries)[number]) => `${entry.name} ${entry.positions.join(' ')} ${entry.rating}`.toLocaleLowerCase('de-CH');
  const legacyHits = (search: string) => { const term = search.trim().toLocaleLowerCase('de-CH'); return entries.filter((entry) => !term || legacy(entry).includes(term)).map((entry) => entry.id).sort(); };
  const hits = (search: string) => filterAndSortReserve(entries, { search, ratingFilter: 'all', positionFilter: 'all' }).map((entry) => entry.id).sort();
  // Teiltexte aus dem bisherigen Suchtext: Namensteile, Kürzel mit Bewertung ("ST 8"), Name mit Kürzel, Bewertungen.
  const queries = new Set<string>(['st 8', 'zom st', 'm st', ' 9', '88', 'ka', 'ronal', 'é', 'ö']);
  for (const entry of entries.slice(0, 60)) {
    const text = legacy(entry);
    for (const [start, length] of [[0, 3], [Math.max(0, entry.name.length - 2), 5], [entry.name.length, 4], [Math.max(0, text.length - 5), 5]]) queries.add(text.slice(start, start + length));
  }
  german();
  for (const query of queries) assert.deepEqual(hits(query), legacyHits(query), `DE «${query}» genau wie bisher`);
  english();
  try {
    for (const query of queries) {
      const now = hits(query);
      // Englisch verliert keinen bisherigen Treffer; neue kommen nur über die angezeigten Kürzel dazu.
      for (const id of legacyHits(query)) assert.ok(now.includes(id), `EN «${query}» findet weiter ${id}`);
    }
    // Rein numerische Suche (Bewertung) bekommt durch die Kürzel keine neuen Treffer.
    for (const query of ['8', '88', ' 9', '75']) assert.deepEqual(hits(query), legacyHits(query), `EN «${query}»`);
  } finally { german(); }
});

test('Spielstand: Hin und zurück auf Englisch bleibt bei den kanonischen Codes', () => {
  const synthetic = { starXI: { ownedIds: [], lineupIds: [], formationPositions: ['TW', 'LV', 'IV', 'IV', 'RV', 'ZDM', 'ZM', 'ZOM', 'LF', 'RF', 'ST'] } };
  german();
  const germanSave = JSON.stringify(normalizeGameFeatures(JSON.parse(JSON.stringify(synthetic))).starXI);
  english();
  try {
    const features = normalizeGameFeatures(JSON.parse(JSON.stringify(synthetic)));
    // Anzeige auf Englisch darf den Zustand nicht verändern.
    formatPositions(features.starXI.formationPositions);
    const englishSave = JSON.stringify(features.starXI);
    assert.equal(englishSave, germanSave);
    const again = normalizeGameFeatures({ starXI: JSON.parse(englishSave) });
    assert.deepEqual(again.starXI.formationPositions, features.starXI.formationPositions);
    for (const position of again.starXI.formationPositions) assert.ok((STAR_POSITIONS as readonly string[]).includes(position), position);
    for (const label of ['"GK"', '"CB"', '"CAM"', '"CDM"', '"LWB"']) assert.ok(!englishSave.includes(label), label);
  } finally { german(); }
});

// Verlauf beim Packkauf (Folgekorrektur zu #74): gespeichert wird immer der deutsche Quelltext mit den kanonischen
// Codes, übersetzt wird erst in der Verlaufsliste. Alte Einträge bleiben unverändert und werden nicht erraten.
const { addHistory } = await import('../app/feature-data.ts');
const { starPackHistoryEntry, starXIPositionsSourceText } = await import('../app/game/pack-history.ts');
const { localizeHistoryDetail } = await import('../app/position-labels.ts');
const { localizeText } = runtime;
const { HistoryPanel } = await import('../app/qol/history-panel.tsx');
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const { readFileSync } = await import('node:fs');
const { formatNumber } = await import('../app/game/format.ts');

const keeper = STAR_XI_PLAYERS.find((p) => !p.benchOnly && p.id !== 'star-goat-nicu' && getStarXIPositions(p).join() === 'TW')!;
const multi = STAR_XI_PLAYERS.find((p) => !p.benchOnly && p.id !== 'star-goat-nicu' && getStarXIPositions(p).length >= 2 && getStarXIPositions(p).some((code) => gameEn[`pos.${code}`] !== code))!;
const bench = STAR_XI_PLAYERS.find((p) => p.benchOnly)!;
const nicu = STAR_XI_PLAYERS.find((p) => p.id === 'star-goat-nicu')!;
/** Die Ausgabe vor #74 auf Deutsch, also das, was bisher gespeichert wurde. */
const legacyGerman = (p: typeof keeper) => p.benchOnly ? `${p.symbol} Nur Bank` : p.id === 'star-goat-nicu' ? 'Alle Positionen' : getStarXIPositions(p).join(' / ');
const panelText = (history: unknown[]) => renderToStaticMarkup(React.createElement(HistoryPanel, { history } as never)).replace(/<[^>]+>/g, '\n').split('\n').map((s) => s.trim()).filter(Boolean);
/** Kauf eines neuen Stars genau wie im Spiel (addHistory mit starPackHistoryEntry), dann Speichern und Laden über JSON. */
function buyAndReload(player: typeof keeper, duplicate = false) {
  const features = normalizeGameFeatures({});
  const before = features.history.length;
  addHistory(features, starPackHistoryEntry({ player, duplicate, fragmentCompensation: duplicate ? 1500 : 0 }), 1_700_000_000_000);
  const reloaded = normalizeGameFeatures(JSON.parse(JSON.stringify(features)));
  assert.equal(reloaded.history.length, before + 1);
  return reloaded.history.at(-1)!;
}

test('Packkauf auf Englisch: gespeichert TW, angezeigt GK; nach Neuladen und Wechsel auf Deutsch wieder TW', () => {
  assert.ok(keeper && multi && bench && nicu, 'Testspieler gefunden');
  english();
  const entry = buyAndReload(keeper);
  assert.equal(entry.title, `${keeper.name} in die Star XI gezogen`);
  assert.equal(entry.detail, `TW · Rating ${keeper.rating}`);
  assert.equal(localizeText(entry.title), `${keeper.name} drawn into the Star XI`);
  assert.equal(localizeHistoryDetail(entry.detail), `GK · rating ${keeper.rating}`);
  const en = panelText([entry]);
  assert.ok(en.includes(`GK · rating ${keeper.rating}`), en.join(' | '));
  german();
  const again = normalizeGameFeatures(JSON.parse(JSON.stringify({ history: [entry] }))).history.at(-1)!;
  assert.deepEqual(again, entry);
  assert.equal(localizeHistoryDetail(again.detail), `TW · Rating ${keeper.rating}`);
  const de = panelText([again]);
  assert.ok(de.includes(`${keeper.name} in die Star XI gezogen`) && de.includes(`TW · Rating ${keeper.rating}`), de.join(' | '));
  assert.ok(!de.some((line) => /\bGK\b/.test(line)));
});

test('Packkauf auf Deutsch: Eintrag genau wie vor #74, gleich wie auf Englisch gespeichert', () => {
  for (const player of [keeper, multi, bench, nicu]) {
    german();
    const de = buyAndReload(player);
    assert.equal(de.detail, `${legacyGerman(player)} · Rating ${player.rating}`, player.id);
    assert.equal(starXIPositionsSourceText(player), legacyGerman(player));
    assert.equal(localizeHistoryDetail(de.detail), de.detail, `DE Anzeige ${player.id}`);
    assert.equal(localizeHistoryDetail(de.detail), localizeText(de.detail), `DE wie bisher ${player.id}`);
    english();
    const en = buyAndReload(player);
    assert.deepEqual({ ...en, id: '' }, { ...de, id: '' }, `gleich gespeichert ${player.id}`);
  }
  german();
});

test('Anzeige auf Englisch: mehrere Positionen, nur Bank und alle Positionen ohne deutsche Wörter', () => {
  english();
  const shown = (player: typeof keeper) => localizeHistoryDetail(buyAndReload(player).detail);
  assert.equal(shown(multi), `${formatPositions(getStarXIPositions(multi))} · rating ${multi.rating}`);
  assert.doesNotMatch(shown(multi), new RegExp(`\\b(${getStarXIPositions(multi).filter((code) => gameEn[`pos.${code}`] !== code).join('|')})\\b`));
  assert.equal(shown(bench), `${bench.symbol} Bench only · rating ${bench.rating}`);
  assert.equal(shown(nicu), `All positions · rating ${nicu.rating}`);
  german();
});

test('Doppelter Star: Eintrag unverändert und sprachunabhängig', () => {
  german();
  const de = buyAndReload(keeper, true);
  assert.equal(de.title, `Doppelter Star: ${keeper.name}`);
  assert.equal(de.detail, `+${formatNumber(1500)} Fragmente · nur für Custom-Karten.`);
  assert.equal(de.tone, 'neutral');
  english();
  const en = buyAndReload(keeper, true);
  assert.deepEqual({ ...en, id: '' }, { ...de, id: '' });
  assert.equal(localizeHistoryDetail(en.detail), localizeText(en.detail));
  german();
});

test('Alte Einträge: bleiben gespeichert wie sie sind, englische Codes werden nicht zurückgeraten', () => {
  const old = [
    { id: 'a', timestamp: 1, title: 'X in die Star XI gezogen', detail: 'GK / CB · Rating 80', tone: 'positive' },
    { id: 'b', timestamp: 2, title: 'Y in die Star XI gezogen', detail: 'All positions · Rating 99', tone: 'positive' },
    { id: 'c', timestamp: 3, title: 'Z aus dem Spezialkarten-Pack', detail: 'Nur Bank · Rating 70', tone: 'positive' },
    { id: 'd', timestamp: 4, title: 'W in die Star XI gezogen', detail: 'ZOM / ST · Rating 88', tone: 'positive' },
    { id: 'e', timestamp: 5, title: 'Willkommenspack: V', detail: 'Willkommen im Club! TW · Rating 75', tone: 'positive' },
    { id: 'f', timestamp: 6, title: 'Runde 2 gewonnen', detail: '3:1 gegen Basel', tone: 'positive' },
  ];
  const stored = normalizeGameFeatures(JSON.parse(JSON.stringify({ history: old }))).history;
  assert.deepEqual(stored.map((e) => [e.id, e.title, e.detail]), old.map((e) => [e.id, e.title, e.detail]));
  german();
  for (const entry of stored) assert.equal(localizeHistoryDetail(entry.detail), localizeText(entry.detail), `DE ${entry.id}`);
  for (const entry of stored) assert.equal(localizeHistoryDetail(entry.detail), entry.detail, `DE roh ${entry.id}`);
  english();
  const shown = Object.fromEntries(stored.map((entry) => [entry.id, localizeHistoryDetail(entry.detail)]));
  // Wie auf main: localizeText übersetzt nur «Rating», die alten Codes und Texte bleiben so, wie sie gespeichert wurden.
  assert.equal(shown.a, localizeText(old[0].detail));
  assert.equal(shown.a, 'GK / CB · rating 80');
  assert.equal(shown.b, localizeText(old[1].detail));
  assert.equal(shown.b, 'All positions · rating 99');
  assert.equal(shown.c, 'Bench only · rating 70');
  assert.equal(shown.d, 'CAM / ST · rating 88');
  assert.equal(shown.e, 'Welcome to the club! GK · rating 75');
  assert.equal(shown.f, localizeText(old[5].detail));
  german();
});

test('Spielcode: Packkauf schreibt über starPackHistoryEntry, die Verlaufsliste zeigt über localizeHistoryDetail', () => {
  const page = readFileSync('app/game-app.tsx', 'utf8');
  assert.match(page, /addHistory\(features, starPackHistoryEntry\(opening\)\);/);
  assert.doesNotMatch(page, /addHistory\([^\n]*formatStarXIPositions/);
  const panel = readFileSync('app/qol/history-panel.tsx', 'utf8');
  assert.match(panel, /historyLine\(entry\.actor, localizeHistoryDetail\(entry\.detail\)\)/);
  // memo mit unverändertem history Array: Die Liste folgt dem Sprachwechsel selbst (gemountet geprüft in tests/browser/history-locale.test.ts).
  assert.match(panel, /export const HistoryPanel = memo\(function HistoryPanel\([^\n]*\n  useLocale\(\);/);
});

// Willkommenspack im Verlauf: gespeichert bleibt der deutsche Quelltext mit kanonischen Codes, echten Namen und Ratings.
// Englisch zeigt «Welcome pack: …» und «Welcome to the club! … · rating …» mit englischen Positionen, Deutsch bleibt
// Zeichen für Zeichen wie bisher. Alte Einträge werden nicht umgeschrieben, unbekannte Codes nicht erraten.
const { grantWelcomePack, initialGameFeatures } = await import('../app/feature-data.ts');
type HistoryRow = { id: string; timestamp: number; title: string; detail: string; tone: string };
const historyRows = (history: HistoryRow[]) => (renderToStaticMarkup(React.createElement(HistoryPanel, { history } as never)).match(/<strong>[^<]*<\/strong><small>[^<]*<\/small>/g) ?? [])
  .map((row) => row.replace(/<\/strong><small>/, ' | ').replace(/<[^>]+>/g, ''));
/** Neuer Club wie im Spiel: grantWelcomePack mit fester Ziehung, dann Speichern und Laden über JSON. */
function grantAndReload(draw: number) {
  const features = initialGameFeatures(1_700_000_000_000);
  const reveal = grantWelcomePack(features, 1_700_000_000_000, () => draw);
  return { player: reveal.player, entry: normalizeGameFeatures(JSON.parse(JSON.stringify(features))).history.at(-1) as HistoryRow };
}
const WELCOME_DRAWS = Array.from({ length: 40 }, (_, index) => (index + 0.5) / 40);

test('Willkommenspack neu: gespeichert wie bisher und in beiden Sprachen gleich', () => {
  for (const draw of WELCOME_DRAWS) {
    german();
    const de = grantAndReload(draw);
    english();
    const en = grantAndReload(draw);
    assert.equal(de.entry.title, `Willkommenspack: ${de.player.name}`);
    assert.equal(de.entry.detail, `Willkommen im Club! ${de.player.positions.join(' / ')} · Rating ${de.player.rating}`);
    assert.deepEqual({ ...en.entry, id: '' }, { ...de.entry, id: '' });
  }
  german();
});

test('Willkommenspack neu auf Englisch: Titel, Gruss und Positionen englisch, Name und Rating echt', () => {
  english();
  let multi = 0;
  for (const draw of WELCOME_DRAWS) {
    const { player, entry } = grantAndReload(draw);
    if (player.positions.length > 1) multi++;
    const [row] = historyRows([entry]);
    assert.equal(row, `Welcome pack: ${player.name} | Welcome to the club! ${formatPositions(player.positions)} · rating ${player.rating}`);
    assert.doesNotMatch(row, /Willkommen|Rating \d/);
  }
  assert.ok(multi > 0, 'mindestens eine Karte mit mehreren Positionen');
  german();
});

test('Willkommenspack auf Deutsch: Anzeige Zeichen für Zeichen wie gespeichert', () => {
  german();
  for (const draw of WELCOME_DRAWS) {
    const { entry } = grantAndReload(draw);
    assert.deepEqual(historyRows([entry]), [`${entry.title} | ${entry.detail}`]);
  }
});

test('Willkommenspack alt: mehrere Positionen übersetzt, unbekannte oder englische Codes bleiben wie gespeichert', () => {
  const old: HistoryRow[] = [
    { id: 'w1', timestamp: 1, title: 'Willkommenspack: Ada Muster', detail: 'Willkommen im Club! ZOM / ST · Rating 88', tone: 'positive' },
    { id: 'w2', timestamp: 2, title: 'Willkommenspack: Bo', detail: 'Willkommen im Club! XY / ST · Rating 87', tone: 'positive' },
    { id: 'w3', timestamp: 3, title: 'Willkommenspack: Cy', detail: 'Willkommen im Club! GK / CB · Rating 86', tone: 'positive' },
    { id: 'w4', timestamp: 4, title: 'Willkommenspack: Di', detail: 'Willkommen im Club! TW · Rating 89', tone: 'positive' },
  ];
  const stored = normalizeGameFeatures(JSON.parse(JSON.stringify({ history: old }))).history as HistoryRow[];
  assert.deepEqual(stored.map((e) => [e.title, e.detail]), old.map((e) => [e.title, e.detail]));
  english();
  assert.deepEqual(stored.map((e) => localizeHistoryDetail(e.detail)), [
    'Welcome to the club! CAM / ST · rating 88',
    'Welcome to the club! XY / ST · rating 87',
    'Welcome to the club! GK / CB · rating 86',
    'Welcome to the club! GK · rating 89',
  ]);
  assert.deepEqual(stored.map((e) => localizeText(e.title)), ['Welcome pack: Ada Muster', 'Welcome pack: Bo', 'Welcome pack: Cy', 'Welcome pack: Di']);
  german();
  assert.deepEqual(historyRows(stored), [...old].reverse().map((e) => `${e.title} | ${e.detail}`));
});

test('Willkommenspack: kein echter Spielername wird als Katalogtext übersetzt', () => {
  english();
  for (const player of STAR_XI_PLAYERS) assert.equal(localizeText(`Willkommenspack: ${player.name}`), `Welcome pack: ${player.name}`, player.id);
  german();
});

test('Willkommenspack: andere Verlaufszeilen bleiben wie bisher', () => {
  const rows: HistoryRow[] = [
    { id: 'o1', timestamp: 1, title: 'Runde 2 gewonnen', detail: '3:1 gegen Basel', tone: 'positive' },
    { id: 'o2', timestamp: 2, title: 'Keeper in die Star XI gezogen', detail: 'TW · Rating 80', tone: 'positive' },
    { id: 'o3', timestamp: 3, title: 'Doppelter Star: Keeper', detail: '+1.5K Fragmente · nur für Custom-Karten.', tone: 'neutral' },
    { id: 'o4', timestamp: 4, title: 'Sammelalbum: 25 verschiedene Karten', detail: 'Willkommen zurück', tone: 'positive' },
  ];
  english();
  assert.equal(localizeHistoryDetail(rows[1].detail), 'GK · rating 80');
  for (const row of [rows[0], rows[2], rows[3]]) assert.equal(localizeHistoryDetail(row.detail), localizeText(row.detail), row.id);
  german();
  assert.deepEqual(historyRows(rows), [...rows].reverse().map((e) => `${e.title} | ${e.detail}`));
});

// Verdiente Packs im Verlauf (Turnierprämien Stufe 1 bis 6 und das verdiente Spezialkarten-Pack): gespeichert bleibt
// «{deutsches Label}: {Name}» und bei einer doppelten Karte «+{Zahl} Fragmente». Englisch zeigt das Label aus dem Katalog
// und «Fragments», Name und Zahl genau wie gespeichert. Deutsch bleibt Zeichen für Zeichen wie bisher.
const { openEarnedPack, getStarPack, SPECIAL_CARD_PACK } = await import('../app/feature-data.ts');
const { localizeHistoryTitle } = await import('../app/position-labels.ts');
const { de: catalogueDe } = await import('../app/i18n/messages/de.ts');
const germanText = (key: string) => (catalogueDe as unknown as Record<string, string>)[key];
const EARNED = [1, 2, 3, 4, 5, 6].map((n) => ({ packId: `reward-${n}`, key: `data.pack.reward${n}` })).concat([{ packId: 'special', key: 'data.pack.special' }]);
const EARNED_EN = ['Small reward pack', 'Basic reward pack', 'Solid reward pack', 'High quality reward pack', 'Premium reward pack', 'Top reward pack', 'Special card pack'];
/** Ein verdientes Pack wie im Spiel öffnen (openEarnedPack), zweimal mit derselben Ziehung, also einmal neu und einmal doppelt. */
function openEarnedTwice(packId: string) {
  const features = initialGameFeatures(1_700_000_000_000);
  const rows: HistoryRow[] = [];
  let player;
  for (const run of ['neu', 'doppelt']) {
    features.earnedPacks.push({ id: `${packId}-${run}`, packId: packId as never, earnedAt: 1_700_000_000_000 });
    const reveal = openEarnedPack(features, `${packId}-${run}`, 1_700_000_000_000, () => 0.37);
    assert.ok(reveal, `${packId} ${run} geöffnet`);
    assert.equal(reveal.duplicate, run === 'doppelt');
    player = reveal.player;
    rows.push(normalizeGameFeatures(JSON.parse(JSON.stringify(features))).history.at(-1) as HistoryRow);
  }
  return { player: player!, fresh: rows[0], duplicate: rows[1], compensation: Number(rows[1].detail.slice(1, rows[1].detail.indexOf(' '))) };
}

test('Verdiente Packs: die Labels im Spiel sind genau die sieben Katalogtexte', () => {
  for (const { packId, key } of EARNED) {
    const label = packId === 'special' ? SPECIAL_CARD_PACK.label : getStarPack(packId)?.label;
    assert.equal(label, germanText(key), packId);
  }
});

test('Verdiente Packs neu und doppelt: gespeichert wie bisher, gleich in beiden Sprachen, Englisch übersetzt, Deutsch unverändert', () => {
  EARNED.forEach(({ packId, key }, index) => {
    german();
    const de = openEarnedTwice(packId);
    english();
    const en = openEarnedTwice(packId);
    const label = germanText(key);
    assert.equal(de.fresh.title, `${label}: ${de.player.name}`);
    assert.equal(de.fresh.detail, `${de.player.positions.join(' / ')} · Rating ${de.player.rating}`);
    assert.equal(de.duplicate.title, `${label}: ${de.player.name}`);
    assert.match(de.duplicate.detail, /^\+\d+ Fragmente$/);
    assert.deepEqual([en.fresh, en.duplicate].map((e) => ({ ...e, id: '' })), [de.fresh, de.duplicate].map((e) => ({ ...e, id: '' })), `${packId} gleich gespeichert`);
    const rows = [de.fresh, { ...de.duplicate, timestamp: de.duplicate.timestamp + 1 }];
    const shownEn = historyRows(rows);
    assert.deepEqual(shownEn, [
      `${EARNED_EN[index]}: ${de.player.name} | +${de.compensation} Fragments`,
      `${EARNED_EN[index]}: ${de.player.name} | ${formatPositions(de.player.positions)} · rating ${de.player.rating}`,
    ], packId);
    german();
    assert.deepEqual(historyRows(rows), [...rows].reverse().map((e) => `${e.title} | ${e.detail}`), `${packId} Deutsch`);
  });
});

test('Verdiente Packs alt gespeichert: Zahlen ohne Gruppierung, Namen unverändert, auch wenn sie wie Katalogtexte lauten', () => {
  const old: HistoryRow[] = [
    { id: 'e1', timestamp: 1, title: 'Spezialkarten-Pack: Flurin Fabrice', detail: '+25000 Fragmente', tone: 'positive' },
    { id: 'e2', timestamp: 2, title: 'Kleines Prämienpack: Spezialkarten-Pack', detail: 'IV / RV · Rating 58', tone: 'positive' },
    { id: 'e3', timestamp: 3, title: 'Top-Prämienpack: Alle', detail: '+1500 Fragmente', tone: 'positive' },
  ];
  const stored = normalizeGameFeatures(JSON.parse(JSON.stringify({ history: old }))).history as HistoryRow[];
  assert.deepEqual(stored.map((e) => [e.title, e.detail]), old.map((e) => [e.title, e.detail]));
  english();
  assert.deepEqual(stored.map((e) => [localizeHistoryTitle(e.title), localizeHistoryDetail(e.detail)]), [
    ['Special card pack: Flurin Fabrice', '+25000 Fragments'],
    ['Small reward pack: Spezialkarten-Pack', 'CB / RB · rating 58'],
    ['Top reward pack: Alle', '+1500 Fragments'],
  ]);
  for (const player of STAR_XI_PLAYERS) assert.equal(localizeHistoryTitle(`Basis-Prämienpack: ${player.name}`), `Basic reward pack: ${player.name}`, player.id);
  german();
  assert.deepEqual(historyRows(stored), [...old].reverse().map((e) => `${e.title} | ${e.detail}`));
});

test('Verdiente Packs: andere Titel und Fragmenttexte bleiben genau wie bisher', () => {
  const titles = ['Willkommenspack: Ada Muster', 'Doppelter Star: Keeper', 'Sammelalbum: 25 verschiedene Karten', 'Spieler: Kleines Prämienpack', 'Kleines Prämienpack', 'Kleines Prämienpack:', 'Runde 2 gewonnen', 'Keeper aus dem Spezialkarten-Pack'];
  const details = ['+1.5K Fragmente · nur für Custom-Karten.', '+500 Fragmente zurück.', '+1.5K Fragmente', '1500 Fragmente', '+15 Fragmente heute', 'Willkommen im Club! ZOM / ST · Rating 88', '3:1 gegen Basel'];
  for (const set of [english, german]) {
    set();
    for (const title of titles) assert.equal(localizeHistoryTitle(title), localizeText(title), title);
    for (const detail of details.slice(0, 5)) assert.equal(localizeHistoryDetail(detail), localizeText(detail), detail);
  }
  english();
  assert.equal(localizeHistoryTitle('Willkommenspack: Ada Muster'), 'Welcome pack: Ada Muster');
  assert.equal(localizeHistoryDetail('Willkommen im Club! ZOM / ST · Rating 88'), 'Welcome to the club! CAM / ST · rating 88');
  german();
  for (const title of titles) assert.equal(localizeHistoryTitle(title), title);
  for (const detail of details) assert.equal(localizeHistoryDetail(detail), detail);
});
