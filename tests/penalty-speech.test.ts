// Penalty shoot-out announcements (Notion 42faff63-6658-813e-a2b8-d59a2f5fed97, WCAG 4.1.3): the sentence is derived from the structured events in the player's
// language (never from the German penaltyMessage), the kick that decides the shoot-out ends with the final result and names no next role, and the decision which
// kick to announce is silent for reloads, replacements and the start of the next shoot-out. Pure logic, no browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { CupPenaltyEvent } from '../app/features/types.ts';

const runtime = await import('../app/i18n/runtime.ts');
const { describePenalty, nextPenaltySpeech } = await import('../app/penalty-speech.ts');

function setLocale(locale: 'de' | 'en') {
  const store = new Map<string, string>();
  Object.assign(globalThis, { window: { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } } } });
  if (locale === 'en') assert.ok(runtime.chooseLocale('en')); else runtime.resetLocaleForTests();
}

let n = 0;
/** One kick; the running score and counters are those after the kick, like the game stores them. */
function kick(side: 'home' | 'away', outcome: CupPenaltyEvent['outcome'], score: [number, number], taken: [number, number], extra: Partial<CupPenaltyEvent> = {}): CupPenaltyEvent {
  return { id: `k${++n}`, side, playerId: null, player: side === 'home' ? 'Mara Keller' : 'Jon Weber', direction: 'left', keeperDirection: 'right', outcome, createdAt: n, homeScore: score[0], awayScore: score[1], homeTaken: taken[0], awayTaken: taken[1], ...extra };
}
const GERMAN = /\b(Tor|nach|trifft|verwandelt|scheitert|Torwart|Keeper ist|gewonnen|verloren|Elfmeterschiessen|Als Nächstes|verschiesst|hält)\b/;

for (const locale of ['de', 'en'] as const) {
  test(`every outcome reads in ${locale}, names the next role when open and the result when decided`, () => {
    setLocale(locale);
    const open: [CupPenaltyEvent, RegExp][] = [
      [kick('home', 'goal', [2, 1], [2, 1]), locale === 'de' ? /Tor! Mara Keller verwandelt nach links\. Als Nächstes bist du im Tor\./ : /Goal! Mara Keller scores to the left\. You are in goal next\./],
      [kick('home', 'save', [1, 1], [2, 2]), locale === 'de' ? /Mara Keller scheitert\. .* Als Nächstes bist du im Tor\./ : /Mara Keller is saved\. .* You are in goal next\./],
      [kick('home', 'miss', [1, 1], [2, 2]), locale === 'de' ? /neben das Tor\. Als Nächstes bist du im Tor\./ : /Mara Keller shoots wide\. You are in goal next\./],
      [kick('away', 'goal', [1, 2], [2, 2]), locale === 'de' ? /Jon Weber trifft nach links\. Dein Torwart war nach rechts\. Als Nächstes schiesst du\./ : /Jon Weber scores to the left\. Your keeper went to the right\. You shoot next\./],
      [kick('away', 'save', [1, 1], [2, 2]), locale === 'de' ? /Dein Torwart hält! .* Als Nächstes schiesst du\./ : /Your keeper saves! .* You shoot next\./],
      [kick('away', 'miss', [1, 1], [2, 2]), locale === 'de' ? /Jon Weber verschiesst\. Als Nächstes schiesst du\./ : /Jon Weber misses\. You shoot next\./],
    ];
    for (const [event, expected] of open) {
      const { text, decided } = describePenalty(event);
      assert.equal(decided, false, text); assert.match(text, expected);
      if (locale === 'en') assert.doesNotMatch(text, GERMAN, `no German in the English announcement: ${text}`);
    }
    // Decided: the club clinches with a goal, and the opponent clinches with a save.
    const won = describePenalty(kick('home', 'goal', [4, 1], [4, 3]));
    const lost = describePenalty(kick('away', 'save', [1, 4], [3, 4]));
    assert.equal(won.decided, true); assert.equal(lost.decided, true);
    assert.match(won.text, locale === 'de' ? /Elfmeterschiessen gewonnen, 4:1\.$/ : /Penalty shoot-out won, 4:1\.$/);
    assert.match(lost.text, locale === 'de' ? /Elfmeterschiessen verloren, 1:4\.$/ : /Penalty shoot-out lost, 1:4\.$/);
    for (const { text } of [won, lost]) assert.doesNotMatch(text, locale === 'de' ? /Als Nächstes/ : /next\b/i, `no invented next role: ${text}`);
    assert.ok(![...open.map(([e]) => describePenalty(e).text), won.text, lost.text].some((x) => x.length > 150), 'concise');
  });
}

test('the final sentence follows the game rule, not the kick type: sudden death and an early clinch', () => {
  setLocale('en');
  assert.equal(describePenalty(kick('away', 'miss', [3, 3], [5, 5])).decided, false, 'level after five each continues');
  assert.equal(describePenalty(kick('away', 'miss', [4, 3], [6, 6])).decided, true, 'sudden death ends when equal kicks leave a lead');
  assert.equal(describePenalty(kick('away', 'miss', [3, 0], [3, 3])).decided, true, 'a lead that cannot be caught ends it early');
});

test('which kick to announce: silent on mount data, one sentence per appended kick, none for unrelated renders, replacements and the next shoot-out', () => {
  setLocale('en');
  const a = kick('home', 'goal', [1, 0], [1, 0]), b = kick('away', 'miss', [1, 0], [1, 1]), c = kick('home', 'save', [1, 0], [2, 1]);
  // Equal content in a new array (any unrelated render) is nothing new.
  assert.equal(nextPenaltySpeech(c.id, [a, b, c].map((e) => ({ ...e }))), null);
  assert.equal(nextPenaltySpeech('', []), null);
  // One appended kick: exactly that kick.
  const one = nextPenaltySpeech(b.id, [a, b, c]); assert.equal(one?.id, c.id); assert.match(one?.speech?.text ?? '', /Mara Keller is saved/);
  const first = nextPenaltySpeech('', [a]); assert.match(first?.speech?.text ?? '', /Goal! Mara Keller/);
  // Wholesale replacement (state loaded after mount, cloud or co-op replacement): the id moves on, nothing is spoken.
  assert.deepEqual(nextPenaltySpeech('', [a, b, c]), { id: c.id, speech: null });
  assert.deepEqual(nextPenaltySpeech('old', [a, b]), { id: b.id, speech: null });
  // The next shoot-out starts with an empty list: silent and the handled id resets, so its first kick is announced again.
  assert.deepEqual(nextPenaltySpeech(c.id, []), { id: '', speech: null });
  const d = kick('away', 'goal', [0, 1], [0, 1]);
  assert.match(nextPenaltySpeech('', [d])?.speech?.text ?? '', /Jon Weber scores/);
  // The list is capped at 40 in saves: the window slides, the appended kick is still recognised.
  const window40 = Array.from({ length: 40 }, (_, i) => kick(i % 2 ? 'away' : 'home', 'miss', [0, 0], [i, i]));
  const slid = [...window40.slice(1), kick('home', 'goal', [1, 0], [41, 40])];
  assert.ok(nextPenaltySpeech(window40[39].id, slid)?.speech, 'sliding window still announces the new kick');
});

// The game's own placeholder for a club without an eligible taker ("Dein Schütze", playerId null) is shown in the player's language; real names stay untouched.
// The events here come from the real resolveCupPenalty on an active shoot-out, so the stored event format is what the game really writes.
const features = await import('../app/feature-data.ts');
const { emptyPlayerStats, prepareCareerMatch } = await import('../app/career-data.ts');

function activeShootout() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- synthetic save built field by field
  const f: any = features.initialGameFeatures(1000011);
  for (const p of features.STAR_XI_PLAYERS.filter((x) => x.potential)) f.career.players[p.id] = { ...emptyPlayerStats(), points: 200 };
  f.starXI = features.setBestStarXI({ ...f.starXI, formationId: '433', ownedIds: features.STAR_XI_PLAYERS.map((p) => p.id) }, [], { career: f.career });
  const start = 1_000_000;
  f.cup = features.beginSeasonCupMatch(f.cup, f.seasonMode, start, features.getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds); prepareCareerMatch(f);
  return { f, cup: { ...f.cup, active: true, phase: 'penalties', homeScore: 2, awayScore: 2, penaltyHomeScore: 0, penaltyAwayScore: 0, penaltyHomeTaken: 0, penaltyAwayTaken: 0, penaltyTurn: 'home', penaltyEvents: [], matchPaused: false } };
}

for (const locale of ['de', 'en'] as const) {
  test(`fallback taker from the real resolver is localized, a real name is kept (${locale})`, () => {
    setLocale(locale);
    const { cup } = activeShootout();
    // No eligible players: the game writes its German placeholder into the saved event.
    const bare = features.resolveCupPenalty(cup, 80, 'left', 5, () => 0, [], features.STAR_XI_FORMATION_POSITIONS).cup.penaltyEvents[0];
    assert.equal(bare.side, 'home'); assert.equal(bare.playerId, null); assert.equal(bare.player, 'Dein Schütze', 'saved event format unchanged');
    assert.equal(bare.outcome, 'goal');
    const said = describePenalty(bare).text;
    assert.equal(said, locale === 'de' ? 'Tor! Dein Schütze verwandelt nach links. Als Nächstes bist du im Tor.' : 'Goal! Your taker scores to the left. You are in goal next.');
    if (locale === 'en') assert.doesNotMatch(said, /Dein|Schütze/);
    // Control: a genuine player keeps the name exactly, in both languages.
    const named = features.STAR_XI_PLAYERS.find((p) => !p.benchOnly)!;
    const real = features.resolveCupPenalty(cup, 80, 'left', 5, () => 0, [named], features.STAR_XI_FORMATION_POSITIONS).cup.penaltyEvents[0];
    assert.equal(real.playerId, named.id); assert.equal(real.player, named.name);
    assert.match(describePenalty(real).text, new RegExp(`^${locale === 'de' ? 'Tor! ' : 'Goal! '}${named.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `));
    // A club player who happens to be called like the placeholder but has an id is a real name too.
    assert.match(describePenalty({ ...real, player: 'Dein Schütze' }).text, /Dein Schütze/);
  });
}

// Sichtbarer Satz unter der Aufforderung im Elfmeterschiessen: Deutsch zeigt penaltyMessage Zeichen für Zeichen wie bisher, Englisch denselben Satz wie die
// Ansage aus den strukturierten Ereignissen, ohne die nächste Rolle (die steht schon darüber), beim entscheidenden Schuss mit dem Endstand. Echte Schüsse mit
// resolveCupPenalty, Neuladen über JSON und Sprachwechsel; der gespeicherte Zustand bleibt unverändert.
const { penaltyPromptText } = await import('../app/penalty-speech.ts');
const F = await import('../app/feature-data.ts');
const { readFileSync } = await import('node:fs');
const START_DE = 'Nach 120′ steht es unentschieden. Du beginnst am Punkt.';
const GERMAN_WORDS = /\b(TOR|Tor|nach|trifft|verwandelt|scheitert|Torwart|Keeper ist|gewonnen|verloren|Elfmeterschiessen|verschiesst|hält|unentschieden|Punkt|Dein|VERSUCH)\b/;
const STARTERS = F.STAR_XI_PLAYERS.filter((player) => !player.benchOnly).slice(0, 11);

function startCup() {
  return { ...F.initialGameFeatures(1_700_000_000_000).cup, active: true, phase: 'penalties', penaltyTurn: 'home', penaltyEvents: [], penaltyHomeScore: 0, penaltyAwayScore: 0, penaltyHomeTaken: 0, penaltyAwayTaken: 0, penaltyMessage: START_DE, opponent: 'FC Basel', opponentRating: 75 } as unknown as Parameters<typeof F.resolveCupPenalty>[0];
}
/** A whole shoot-out with real kicks; every step keeps the cup as the game stores it after the kick. */
function shootOut(seed: number) {
  let state = seed;
  const random = () => (state = (state * 9301 + 49297) % 233280) / 233280;
  const steps: Parameters<typeof F.resolveCupPenalty>[0][] = [];
  let cup = startCup();
  for (let kickIndex = 0; kickIndex < 30 && cup.phase === 'penalties'; kickIndex++) {
    const direction = (['left', 'center', 'right'] as const)[Math.floor(random() * 3)];
    const next = F.resolveCupPenalty(cup, 80, direction, 1_700_000_000_000 + kickIndex, random, STARTERS).cup;
    steps.push(next);
    cup = next;
  }
  return steps;
}
const SHOOTOUTS = Array.from({ length: 40 }, (_, index) => shootOut(index * 7919 + 13));
const promptOf = (cup: Parameters<typeof penaltyPromptText>[0]) => penaltyPromptText(cup);

test('sichtbarer Satz auf Deutsch: genau penaltyMessage, beim Start, nach jedem Schuss und am Ende; Versuch wie bisher', () => {
  setLocale('de');
  assert.equal(promptOf(startCup()), START_DE);
  for (const steps of SHOOTOUTS) for (const cup of steps) assert.equal(promptOf(cup), cup.penaltyMessage);
  for (const n of [1, 2, 11]) assert.equal(runtime.t('shootout.attempt', { n }), `${n}. VERSUCH`);
  assert.equal(runtime.t('shootout.startMessage'), START_DE);
});

test('sichtbarer Satz auf Englisch: Start, Tor, gehalten und verschossen auf beiden Seiten, Entscheidung, Rollen und Versuch', () => {
  setLocale('en');
  assert.equal(promptOf(startCup()), 'Level after 120′. You take the first penalty.');
  const seen = new Set<string>();
  let decided = 0;
  for (const steps of SHOOTOUTS) for (const cup of steps) {
    const last = cup.penaltyEvents[cup.penaltyEvents.length - 1];
    if (!last) continue;
    seen.add(`${last.side}-${last.outcome}`);
    const text = promptOf(cup);
    const speech = describePenalty(last);
    assert.doesNotMatch(text, GERMAN_WORDS, text);
    if (speech.decided) { decided++; assert.equal(text, speech.text); assert.match(text, /Penalty shoot-out (won|lost), \d+:\d+\.$/); }
    else { assert.ok(speech.text.startsWith(`${text} `), `${text} | ${speech.text}`); assert.doesNotMatch(text, /next\.$/); }
    if (last.playerId !== null) assert.ok(text.includes(last.player), `echter Name bleibt: ${text}`);
    if (last.side === 'away' && last.outcome === 'save') assert.ok(text.startsWith('Your keeper saves! You picked the right corner.'), text);
  }
  assert.deepEqual([...seen].sort(), ['away-goal', 'away-miss', 'away-save', 'home-goal', 'home-miss', 'home-save']);
  assert.ok(decided > 0, 'mindestens ein entscheidender Schuss');
  assert.equal(runtime.t('shootout.attempt', { n: 3 }), 'ATTEMPT 3');
  assert.equal(runtime.t('shootout.youShoot'), 'YOU ARE SHOOTING');
  assert.equal(runtime.t('shootout.youKeep'), 'YOU ARE IN GOAL');
  setLocale('de');
});

test('sichtbarer Satz: Ersatzname ohne Spieler übersetzt, echter Name mit ID bleibt', () => {
  setLocale('en');
  const fallback = kick('home', 'goal', [1, 0], [1, 0], { playerId: null, player: 'Dein Schütze' });
  assert.equal(promptOf({ penaltyEvents: [fallback], penaltyMessage: 'TOR! Dein Schütze verwandelt nach links.', penaltyHomeTaken: 1, penaltyAwayTaken: 0, penaltyTurn: 'away' }), 'Goal! Your taker scores to the left.');
  const genuine = kick('home', 'miss', [0, 0], [1, 0], { playerId: 'star-x', player: 'Dein Schütze' });
  assert.equal(promptOf({ penaltyEvents: [genuine], penaltyMessage: 'x', penaltyHomeTaken: 1, penaltyAwayTaken: 0, penaltyTurn: 'away' }), 'Dein Schütze shoots wide.');
  setLocale('de');
});

test('sichtbarer Satz: Neuladen und Sprachwechsel, gespeicherter Zustand unverändert', () => {
  const steps = SHOOTOUTS[0];
  const cup = steps[2];
  const raw = JSON.stringify(cup);
  const reloaded = F.normalizeGameFeatures(JSON.parse(JSON.stringify({ cup }))).cup;
  assert.deepEqual(reloaded.penaltyEvents, cup.penaltyEvents);
  assert.equal(reloaded.penaltyMessage, cup.penaltyMessage);
  setLocale('de');
  const de = promptOf(reloaded);
  setLocale('en');
  const en = promptOf(reloaded);
  setLocale('de');
  assert.equal(promptOf(reloaded), de);
  assert.equal(de, cup.penaltyMessage);
  assert.notEqual(en, de);
  assert.doesNotMatch(en, GERMAN_WORDS);
  assert.equal(JSON.stringify(cup), raw);
});

test('Spielcode: der Dialog zeigt penaltyPromptText und den übersetzten Versuch', () => {
  const page = readFileSync('app/game-app.tsx', 'utf8');
  assert.match(page, /<p>\{penaltyPromptText\(displayGame\.features\.cup\)\}<\/p>/);
  assert.match(page, /t\("shootout\.attempt", \{ n: displayGame\.features\.cup\.penaltyHomeTaken \+ displayGame\.features\.cup\.penaltyAwayTaken \+ 1 \}\)/);
  assert.doesNotMatch(page, /\. VERSUCH</);
  assert.doesNotMatch(page, /<p>\{displayGame\.features\.cup\.penaltyMessage\}<\/p>/);
});

test('älterer Spielstand ohne Ereignisse, aber mit begonnenen Versuchen: neutraler Satz statt Anstoss, nichts geraten, nichts verändert', () => {
  const legacy = { cup: { ...startCup(), penaltyEvents: undefined, penaltyHomeTaken: 3, penaltyAwayTaken: 2, penaltyHomeScore: 2, penaltyAwayScore: 2, penaltyTurn: 'away', penaltyMessage: 'Jon Weber trifft nach rechts. Dein Torwart war nach links.' } };
  const cup = F.normalizeGameFeatures(JSON.parse(JSON.stringify(legacy))).cup;
  assert.deepEqual(cup.penaltyEvents, []);
  assert.deepEqual([cup.penaltyHomeTaken, cup.penaltyAwayTaken, cup.penaltyTurn], [3, 2, 'away']);
  const raw = JSON.stringify(cup);
  setLocale('en');
  assert.equal(promptOf(cup), 'The penalty shoot-out is under way.');
  assert.equal(runtime.t('shootout.attempt', { n: cup.penaltyHomeTaken + cup.penaltyAwayTaken + 1 }), 'ATTEMPT 6');
  assert.equal(runtime.t(cup.penaltyTurn === 'home' ? 'shootout.youShoot' : 'shootout.youKeep'), 'YOU ARE IN GOAL');
  // Jede Abweichung vom echten Anfang ist neutral: Versuche begonnen bei Heim am Zug, oder Auswärts am Zug ohne Versuche.
  const base = { penaltyEvents: [] as CupPenaltyEvent[], penaltyMessage: START_DE };
  assert.equal(promptOf({ ...base, penaltyHomeTaken: 1, penaltyAwayTaken: 1, penaltyTurn: 'home' }), 'The penalty shoot-out is under way.');
  assert.equal(promptOf({ ...base, penaltyHomeTaken: 0, penaltyAwayTaken: 0, penaltyTurn: 'away' }), 'The penalty shoot-out is under way.');
  assert.equal(promptOf({ ...base, penaltyHomeTaken: 0, penaltyAwayTaken: 0, penaltyTurn: 'home' }), 'Level after 120′. You take the first penalty.');
  setLocale('de');
  assert.equal(promptOf(cup), 'Jon Weber trifft nach rechts. Dein Torwart war nach links.');
  assert.equal(JSON.stringify(cup), raw);
});
