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
