// The Fabrizio ledger as its own component (modularisation step 2): same cards, symbols, texts and order as before.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TransferLedger } from '../app/transfer-ledger.tsx';
import * as runtime from '../app/i18n/runtime.ts';

const event = (id: number, outcome: string, fee = 0, playerName: string | undefined = `Spieler ${id}`) => ({ id: `e${id}`, outcome, club: 'FC Basel', fee, playerName, createdAt: 1_800_000_000_000 + id * 60_000 });

test('loans and the newest twelve transfer events, with the same symbols and texts', () => {
  runtime.resetLocaleForTests();
  runtime.chooseLocale('de');
  const archive = [event(1, 'sale', 5_000_000), event(2, 'return'), event(3, 'declined'), event(4, 'loan'), event(5, 'sale', 0), ...Array.from({ length: 10 }, (_, i) => event(10 + i, 'loan'))];
  const html = renderToStaticMarkup(createElement(TransferLedger, { loans: [{ loan: { playerId: 'p1', club: 'FC Zürich', status: 'active' }, player: { name: 'Lea Keller' } }] as never, archive: archive as never }));
  assert.match(html, /<span>1<\/span>/, 'one loan');
  assert.match(html, /<span>L<\/span><div><strong>Lea Keller<\/strong><small>FC Zürich · /);
  assert.match(html, /<span>15<\/span>/, 'all fifteen events counted');
  assert.equal((html.match(/<article key=|<article/g) ?? []).length, 1 + 12, 'one loan and the newest twelve events');
  assert.ok(html.indexOf('Spieler 19') < html.indexOf('Spieler 10'), 'newest first');
  assert.doesNotMatch(html, /Spieler 1<|Spieler 2<|Spieler 3</, 'older than twelve are not listed');
  runtime.resetLocaleForTests();
});

test('every outcome keeps its symbol, and empty cards show their hints', () => {
  runtime.resetLocaleForTests();
  runtime.chooseLocale('de');
  const html = renderToStaticMarkup(createElement(TransferLedger, { loans: [], archive: [event(1, 'sale', 5_000_000), event(2, 'return'), event(3, 'declined'), event(4, 'loan')] as never }));
  for (const symbol of ['↗', '↙', '✋', '⇄']) assert.ok(html.includes(`<span>${symbol}</span>`), symbol);
  const empty = renderToStaticMarkup(createElement(TransferLedger, { loans: [], archive: [] }));
  assert.equal((empty.match(/transfer-ledger-empty/g) ?? []).length, 2);
  runtime.resetLocaleForTests();
});

test('the game screen only places the ledger', async () => {
  const page = await readFile(new URL('../app/game-app.tsx', import.meta.url), 'utf8');
  assert.match(page, /<TransferLedger loans=\{currentTransferLoans\} archive=\{displayGame\.features\.transferSaga\.archive\} \/>/);
  assert.doesNotMatch(page, /transfer-ledger-card|transferArchive/);
});

// Several loan players back at once: the event stores the marker «Leihstationen» instead of a club. English shows its
// own text, German the same text as before; one returning player keeps the real club. The stored events stay as they are.
test('a return of several loan players shows its own text in English, saves old and new unchanged', async () => {
  const fd = await import('../app/feature-data.ts');
  const now = Date.UTC(2026, 11, 10, 9);
  let features = fd.initialGameFeatures(now);
  const ids = fd.STAR_XI_PLAYERS.slice(0, 11).map((player) => player.id);
  features.starXI.ownedIds = [...ids]; features.starXI.lineupIds = ids.slice(0, 9); features.starXI.benchIds = ids.slice(9, 11);
  features = fd.normalizeGameFeatures(features);
  for (const [i, roll] of [[1, 0.001], [2, 0.002]] as const) features = fd.resolveTransferInsiderEvent(features, () => roll, now + i * 1000).features;
  assert.equal(features.transferSaga.loans.length, 2, 'two loans between matches');
  features = fd.activatePendingTransferLoans(features, features.cup.tournamentId ?? 'stadium');
  features = fd.finishActiveTransferLoans(features, now + 10_000).features;
  const legacy = { id: 'old-return', outcome: 'return', playerId: null, playerName: 'Lea Keller, Mia Frei', club: 'Leihstationen', fee: 0, createdAt: now - 86_400_000 };
  const single = { id: 'one-return', outcome: 'return', playerId: null, playerName: 'Lea Keller', club: 'FC Thun', fee: 0, createdAt: now - 3_600_000 };
  const archive = [legacy, single, ...features.transferSaga.archive];
  const stored = JSON.stringify(archive);
  const lines = (locale: 'de' | 'en') => {
    runtime.resetLocaleForTests();
    runtime.chooseLocale(locale);
    const html = renderToStaticMarkup(createElement(TransferLedger, { loans: [], archive: archive as never }));
    return [...html.matchAll(/<small>([^<]*)<\/small>/g)].map((match) => match[1]);
  };
  const de = lines('de'), en = lines('en');
  assert.equal(de[0], 'Zurück von Leihstationen', 'the real return of two loans, German as before');
  assert.equal(en[0], 'Back from their loans');
  assert.equal(de.at(-1), 'Zurück von Leihstationen', 'an old saved event');
  assert.equal(en.at(-1), 'Back from their loans');
  assert.equal(en.at(-2), 'Back from FC Thun', 'one returning player keeps the real club');
  assert.ok(!en.some((line) => line.includes('Leihstationen')));
  assert.equal(JSON.stringify(archive), stored, 'the stored events are not changed');
  assert.equal(features.transferSaga.archive.at(-1)?.club, 'Leihstationen', 'the save keeps the marker');
  runtime.resetLocaleForTests();
});
