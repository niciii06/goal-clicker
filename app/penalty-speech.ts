import { getPenaltyWinner } from './feature-data';
import type { CupPenaltyEvent, CupState } from './features/types';
import { SOURCE_LOCALE } from './i18n/locales';
import { currentLocale, t } from './i18n/runtime';

export type PenaltySpeech = { text: string; decided: boolean };

/** Stored by resolveCupPenalty when the club has no eligible penalty taker (saved event format, so it stays German in the data). */
const HOME_TAKER_FALLBACK = 'Dein Schütze';
const DIRECTION = { left: 'shootout.say.dir.left', center: 'shootout.say.dir.center', right: 'shootout.say.dir.right' } as const;

/**
 * The sentence for one taken penalty, written in the current language from the structured event (side, outcome, directions, running score), never by
 * reading the German `penaltyMessage`. `decided` is true when this very kick ends the shoot-out (same rule as the game): then the sentence closes with the
 * final result and names no next role, because there is none.
 */
export function describePenalty(source: CupPenaltyEvent): PenaltySpeech {
  const kick = kickSentence(source);
  const winner = getPenaltyWinner(source.homeScore, source.awayScore, source.homeTaken, source.awayTaken);
  if (winner === null) return { text: `${kick} ${t(source.side === 'home' ? 'shootout.say.nextKeep' : 'shootout.say.nextShoot')}`, decided: false };
  return { text: `${kick} ${t(winner ? 'shootout.say.won' : 'shootout.say.lost', { home: source.homeScore, away: source.awayScore })}`, decided: true };
}

/** What happened at this kick, in the current language, without the next role or the result. */
function kickSentence(source: CupPenaltyEvent) {
  const home = source.side === 'home';
  // The game writes this German placeholder when no eligible taker exists (no player id); it is shown in the player's language, genuine names are kept as they are.
  const event = home && source.playerId === null && source.player === HOME_TAKER_FALLBACK ? { ...source, player: t('shootout.say.fallbackTaker') } : source;
  return home
    ? event.outcome === 'goal' ? t('shootout.say.goalHome', { player: event.player, direction: t(DIRECTION[event.direction]) })
      : event.outcome === 'save' ? t('shootout.say.saveHome', { player: event.player }) : t('shootout.say.missHome', { player: event.player })
    : event.outcome === 'goal' ? t('shootout.say.goalAway', { player: event.player, direction: t(DIRECTION[event.direction]), keeper: t(DIRECTION[event.keeperDirection]) })
      : event.outcome === 'save' ? t('shootout.say.saveAway') : t('shootout.say.missAway', { player: event.player });
}

/**
 * The visible sentence under the shoot-out prompt. German shows the saved `penaltyMessage` exactly as before. Other languages write it from the
 * structured events with the same sentences as the announcement: the start before the first kick, then the last kick, and the final result when
 * that kick decided the shoot-out; without events after the start a neutral sentence. The next role is not repeated here, the prompt above already names it. Nothing saved is changed.
 */
export function penaltyPromptText(cup: { readonly penaltyEvents: readonly CupPenaltyEvent[] } & Pick<CupState, 'penaltyMessage' | 'penaltyHomeTaken' | 'penaltyAwayTaken' | 'penaltyTurn'>): string {
  if (currentLocale() === SOURCE_LOCALE) return cup.penaltyMessage;
  const last = cup.penaltyEvents[cup.penaltyEvents.length - 1];
  // Without a kick to describe: the kickoff sentence only before the very first kick (nothing taken, the club to shoot). A save that kept its counters
  // but lost its events (older saves) gets a neutral sentence; no kick is guessed and nothing saved is touched.
  if (!last) return cup.penaltyHomeTaken === 0 && cup.penaltyAwayTaken === 0 && cup.penaltyTurn === 'home' ? t('shootout.startMessage') : t('shootout.inProgress');
  const kick = kickSentence(last);
  const winner = getPenaltyWinner(last.homeScore, last.awayScore, last.homeTaken, last.awayTaken);
  return winner === null ? kick : `${kick} ${t(winner ? 'shootout.say.won' : 'shootout.say.lost', { home: last.homeScore, away: last.awayScore })}`;
}

/**
 * What to announce when the list of shoot-out events changes. `seenId` is the id of the last event already handled. Returns null while nothing changed
 * (unrelated renders, equal content in a new array). Otherwise `speech` is set only when exactly one new kick was appended after the handled one:
 * a save loaded after mount, a cloud or co-op replacement and the reset at the start of the next shoot-out change the list wholesale and stay silent.
 */
export function nextPenaltySpeech(seenId: string, events: readonly CupPenaltyEvent[]): { id: string; speech: PenaltySpeech | null } | null {
  const last = events[events.length - 1];
  const id = last?.id ?? '';
  if (id === seenId) return null;
  const appended = Boolean(last) && (events[events.length - 2]?.id ?? '') === seenId;
  return { id, speech: appended ? describePenalty(last) : null };
}
