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
