// Album texts on English (Seitenanzeige, Sammelprämie mit Dauer, Ländernamen): Deutsch bleibt Zeichen für Zeichen wie
// bisher, Englisch übersetzt nur die Anzeige. Sortierung, Länderwerte und Suche bleiben unverändert.
import assert from 'node:assert/strict';
import test from 'node:test';

const runtime = await import('../app/i18n/runtime.ts');
const { formatAlbumDuration, formatAlbumNumber, nationDisplayName } = await import('../app/album-copy.ts');
const { formatIncomeDuration } = await import('../app/feature-data.ts');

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

// Bisherige Texte aus app/career-panels.tsx (main 55ea024), hier nachgebaut, damit Deutsch exakt verglichen wird.
const legacyPager = (count: number, page: number, total: number) => `${count.toLocaleString('de-CH')} Treffer · Seite ${page} / ${total}`;
const legacyNation = (code: string) => { try { return new Intl.DisplayNames(['de-CH'], { type: 'region' }).of(code) || code; } catch { return code; } };
const SECONDS = [0, 0.4, 1, 1.4, 2, 59, 89, 89.9, 90, 104, 105, 120, 135, 13380, 86400, 1e6];
const COUNTRIES = ['AR', 'BR', 'CH', 'DE', 'GB', 'US', 'CI', 'KR', 'EN', 'XK'];

test('Deutsch: Seitenanzeige, Dauer, Zahlen und Ländernamen genau wie bisher', () => {
  german();
  assert.equal(runtime.currentLocale(), 'de');
  for (const [count, page, total] of [[0, 1, 1], [1, 1, 1], [48, 1, 1], [8182, 2, 171], [1234567, 10, 25721]]) {
    // Seite und Seitenzahl kommen als Text (wie bisher ohne Tausendertrennzeichen), nur die Trefferzahl wird formatiert.
    assert.equal(runtime.t('career.albumPager', { count, page: String(page), total: String(total) }), legacyPager(count, page, total));
  }
  for (const seconds of SECONDS) assert.equal(formatAlbumDuration(seconds), formatIncomeDuration(seconds), `${seconds} s`);
  for (const value of [0, 500, 58850, 1234567]) assert.equal(formatAlbumNumber(value), value.toLocaleString('de-CH'));
  for (const code of COUNTRIES) assert.equal(nationDisplayName(code), legacyNation(code), code);
  assert.equal(runtime.t('career.albumRewardScope'), ' aus allen verfügbaren Sammlungen, unabhängig von den Filtern.');
  // Ohne abholbare Sammlung (Prämie 0, keine Dauer) wie bisher in app/career-panels.tsx (main 55ea024).
  const noReward = `${formatAlbumNumber(0)} ${runtime.t('career.fragments')}${runtime.t('career.albumRewardScope')}`;
  assert.equal(noReward, `${(0).toLocaleString('de-CH')} Fragmente aus allen verfügbaren Sammlungen, unabhängig von den Filtern.`);
  assert.equal(noReward, '0 Fragmente aus allen verfügbaren Sammlungen, unabhängig von den Filtern.');
});

test('Englisch: Seitenanzeige, Sammelprämie mit Dauer und Ländernamen ohne deutsche Wörter', () => {
  english();
  try {
    assert.equal(runtime.currentLocale(), 'en');
    assert.equal(runtime.t('career.albumPager', { count: 8182, page: '1', total: '171' }), '8,182 results · Page 1 of 171');
    assert.equal(runtime.t('career.albumPager', { count: 1, page: '1', total: '1' }), '1 result · Page 1 of 1');
    assert.equal(formatAlbumDuration(1), '1 second');
    assert.equal(formatAlbumDuration(45), '45 seconds');
    assert.equal(formatAlbumDuration(13380), '223 minutes');
    assert.equal(formatAlbumDuration(105), '2 minutes');
    assert.equal(formatAlbumDuration(135), '2.5 minutes');
    assert.equal(formatAlbumNumber(58850), '58,850');
    const summary = `${formatAlbumNumber(58850)} ${runtime.t('career.fragments')}${runtime.t('career.incomeInGoals', { duration: formatAlbumDuration(13380) })}${runtime.t('career.albumRewardScope')}`;
    assert.equal(summary, '58,850 Fragments and 223 minutes of income in goals from all available collections, regardless of the filters.');
    assert.doesNotMatch(summary, /Minuten|Sekunde|aus allen|Filtern|'/);
    assert.equal(`${formatAlbumNumber(0)} ${runtime.t('career.fragments')}${runtime.t('career.albumRewardScope')}`, '0 Fragments from all available collections, regardless of the filters.');
    assert.equal(nationDisplayName('AR'), 'Argentina');
    assert.equal(nationDisplayName('CH'), 'Switzerland');
    assert.equal(nationDisplayName('DE'), 'Germany');
    // Kein Name bekannt: der Code bleibt sichtbar wie bisher.
    assert.equal(nationDisplayName('EN'), legacyNation('EN'));
  } finally { german(); }
});

test('Sprachwechsel: der Zwischenspeicher der Namen gehört zur Sprache, Deutsch danach wieder wie bisher', () => {
  english();
  assert.equal(nationDisplayName('DE'), 'Germany');
  german();
  assert.equal(nationDisplayName('DE'), legacyNation('DE'));
  assert.equal(nationDisplayName('DE'), 'Deutschland');
});

// Sammlungskarten (Titel, Länderzusatz, Fortschrittszeile): nur Anzeige. Gruppen-IDs, das deutsche `label` im Verlauf,
// Berechtigung, Reihenfolge, Prämien und Spielstände bleiben gleich.
const careerData = await import('../app/career-data.ts');
const featureData = await import('../app/feature-data.ts');
const { albumGroupMeta, albumGroupTitle, albumNationScope } = await import('../app/album-copy.ts');

// Bisherige Anzeige aus app/career-panels.tsx und nationGroupScope (main 1d14f74), hier nachgebaut.
function legacyScope(code: string) {
  const cards = featureData.STAR_XI_ACTIVE_PLAYERS.filter((p: { countryCode?: string; rating: number }) => p.countryCode === code && p.rating >= featureData.MIN_DRAWABLE_RATING);
  const men = cards.some((p: { isWomen?: boolean; cardType?: string; isCustom?: boolean }) => !p.isWomen && p.cardType !== 'icon' && p.cardType !== 'legendary' && !p.isCustom);
  const parts = [cards.some((p: { isWomen?: boolean }) => p.isWomen) ? 'Frauen' : '', cards.some((p: { cardType?: string }) => p.cardType === 'icon') ? 'Icons' : '', cards.some((p: { isCustom?: boolean; cardType?: string }) => p.isCustom || p.cardType === 'legendary') ? 'Spezialkarten' : ''].filter(Boolean);
  return men || !parts.length ? '' : parts.length === 1 ? `nur ${parts[0]}` : `${parts.slice(0, -1).join(', ')} und ${parts.at(-1)}`;
}
type Group = { id: string; label: string; total: number; collected: number; reward: number; rewardSeconds: number };
const legacyTitle = (g: Group) => (g.id.startsWith('nation-') ? legacyNation(g.id.slice(7)) : g.label) + (g.id.startsWith('nation-') && legacyScope(g.id.slice(7)) ? `: ${legacyScope(g.id.slice(7))}` : '');
const legacyMeta = (g: Group) => `${g.collected} / ${g.total} Karten · ${g.reward.toLocaleString('de-CH')} Fragmente · ${formatIncomeDuration(g.rewardSeconds)}`;
const shownTitle = (g: Group) => (g.id.startsWith('nation-') ? nationDisplayName(g.id.slice(7)) : albumGroupTitle(g)) + (g.id.startsWith('nation-') && albumNationScope(careerData.nationGroupScopeParts(g.id.slice(7))) ? `: ${albumNationScope(careerData.nationGroupScopeParts(g.id.slice(7)))}` : '');

/** Every group variant: milestones (offen und erreicht), Basis, Schrott, Icons, legendär und jede Nation. */
function allGroups(): Group[] {
  const owned = featureData.STAR_XI_ACTIVE_PLAYERS.filter((_: unknown, i: number) => i % 7 === 0).map((p: { id: string }) => p.id);
  return careerData.getAlbumGroups({ collectedIds: owned, claimedAlbumRewards: [] });
}
const GERMAN_WORDS = /\b(Alle|Basiskarten|Schrottkarten|legendären|verschiedene|Karten|Fragmente|Sekunden?|Minuten|nur|Frauen|und|Spezialkarten)\b/;

test('Sammlungskarten Deutsch: Titel, Länderzusatz und Fortschritt Zeichen für Zeichen wie bisher', () => {
  german();
  const groups = allGroups();
  assert.ok(groups.some((g) => g.id.startsWith('collect-')) && groups.some((g) => g.id === 'base') && groups.some((g) => g.id === 'scrap') && groups.some((g) => g.id === 'icons') && groups.some((g) => g.id === 'legendary'), 'alle Gruppenarten');
  assert.ok(groups.some((g) => g.id.startsWith('nation-') && legacyScope(g.id.slice(7))), 'mindestens eine Nation mit Zusatz');
  for (const g of groups) {
    assert.equal(shownTitle(g), legacyTitle(g), g.id);
    assert.equal(albumGroupMeta(g), legacyMeta(g), g.id);
  }
  for (const g of groups.filter((item) => item.id.startsWith('nation-'))) assert.equal(careerData.nationGroupScope(g.id.slice(7)), legacyScope(g.id.slice(7)), `nationGroupScope ${g.id}`);
  for (const seconds of SECONDS) assert.equal(albumGroupMeta({ collected: 1, total: 2, reward: 58850, rewardSeconds: seconds }), legacyMeta({ id: 'x', label: 'x', collected: 1, total: 2, reward: 58850, rewardSeconds: seconds }), `${seconds} s`);
});

test('Sammlungskarten Englisch: alle Gruppen ohne deutsche Wörter, IDs und Labels unverändert', () => {
  english();
  try {
    const groups = allGroups();
    const before = JSON.stringify(groups);
    for (const g of groups) {
      assert.doesNotMatch(shownTitle(g), GERMAN_WORDS, g.id);
      assert.doesNotMatch(albumGroupMeta(g), GERMAN_WORDS, g.id);
    }
    assert.equal(JSON.stringify(allGroups()), before, 'Gruppen, IDs, Labels und Reihenfolge unabhängig von der Sprache');
    const byId = new Map(groups.map((g) => [g.id, g]));
    assert.equal(albumGroupTitle(byId.get('base')!), 'All base cards');
    assert.equal(albumGroupTitle(byId.get('legendary')!), 'All legendary cards');
    assert.equal(albumGroupTitle(byId.get('collect-25')!), '25 different cards');
    assert.equal(byId.get('base')!.label, 'Alle Basiskarten', 'das gespeicherte Label bleibt deutsch');
    assert.equal(albumNationScope(['women', 'icons']), 'women and icons');
    assert.equal(albumNationScope(['women', 'icons', 'special']), 'women, icons and special cards');
    assert.equal(albumNationScope(['icons']), 'icons only');
    assert.equal(albumNationScope([]), '');
    assert.equal(albumGroupMeta({ collected: 59, total: 6497, reward: 10000, rewardSeconds: 1800 }), '59 / 6497 cards · 10,000 Fragments · 30 minutes');
    assert.equal(albumGroupMeta({ collected: 1, total: 3, reward: 500, rewardSeconds: 1 }), '1 / 3 cards · 500 Fragments · 1 second');
  } finally { german(); }
});

test('Sammlungsprämie auf Englisch: Verlauf bleibt deutsch wie bisher, alte Einträge unverändert', () => {
  const run = () => {
    const f = featureData.normalizeGameFeatures(featureData.initialGameFeatures(1_800_000_000_000));
    f.history = [{ id: 'alt', title: 'Sammelalbum: 10 verschiedene Karten', detail: '+100 Fragmente. Alt.', tone: 'positive', timestamp: 1 }, ...f.history];
    const old = structuredClone(f.history);
    const ids = featureData.STAR_XI_ACTIVE_PLAYERS.slice(0, 30).map((p: { id: string }) => p.id);
    f.starXI.ownedIds = ids; f.career.collectedIds = ids;
    const claim = careerData.claimAlbumRewards(f, 'collect-25', 0);
    return { f, old, claim };
  };
  german(); const de = run();
  english(); let en: ReturnType<typeof run>;
  try { en = run(); } finally { german(); }
  assert.equal(en.claim.claimed, 1); assert.deepEqual(en.claim, de.claim);
  type Entry = { id: string; title: string; detail: string };
  const added = (r: ReturnType<typeof run>) => r.f.history.filter((e: Entry) => !r.old.some((o: Entry) => o.id === e.id));
  assert.equal(added(en).length, 1); assert.equal(added(en)[0].title, 'Sammelalbum: 25 verschiedene Karten');
  assert.equal(added(en)[0].title, added(de)[0].title); assert.equal(added(en)[0].detail, added(de)[0].detail);
  const kept = en.f.history.filter((e: Entry) => en.old.some((o: Entry) => o.id === e.id)).map((e: Entry) => [e.id, e.title, e.detail]);
  assert.deepEqual(kept, en.old.map((e: Entry) => [e.id, e.title, e.detail]), 'bestehender Verlauf unverändert');
  assert.deepEqual(en.f.career.claimedAlbumRewards, ['collect-25']);
});
