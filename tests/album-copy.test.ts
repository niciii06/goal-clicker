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
