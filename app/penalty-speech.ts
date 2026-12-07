import { getPenaltyWinner } from './feature-data';
import type { CupPenaltyEvent } from './features/types';
import { t } from './i18n/runtime';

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
  const home = source.side === 'home';
  // The game writes this German placeholder when no eligible taker exists (no player id); it is shown in the player's language, genuine names are kept as they are.
  const event = home && source.playerId === null && source.player === HOME_TAKER_FALLBACK ? { ...source, player: t('shootout.say.fallbackTaker') } : source;
  const kick = home
    ? event.outcome === 'goal' ? t('shootout.say.goalHome', { player: event.player, direction: t(DIRECTION[event.direction]) })
      : event.outcome === 'save' ? t('shootout.say.saveHome', { player: event.player }) : t('shootout.say.missHome', { player: event.player })
    : event.outcome === 'goal' ? t('shootout.say.goalAway', { player: event.player, direction: t(DIRECTION[event.direction]), keeper: t(DIRECTION[event.keeperDirection]) })
      : event.outcome === 'save' ? t('shootout.say.saveAway') : t('shootout.say.missAway', { player: event.player });
  const winner = getPenaltyWinner(event.homeScore, event.awayScore, event.homeTaken, event.awayTaken);
  if (winner === null) return { text: `${kick} ${t(home ? 'shootout.say.nextKeep' : 'shootout.say.nextShoot')}`, decided: false };
  return { text: `${kick} ${t(winner ? 'shootout.say.won' : 'shootout.say.lost', { home: event.homeScore, away: event.awayScore })}`, decided: true };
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
