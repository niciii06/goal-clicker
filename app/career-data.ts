import { createInteractiveMatch } from './interactive-match';
import { goalLabel } from './match-goals';
import { recordedActionRating } from './match-broadcast';
import { addHistory, getMatchScoreImpact, TRANSFER_UNHAPPY_PENALTY, transferUnhappyMatches, getCupPlayerMatchRating, getStarXIPlayerMatchRating, getStarXIPlayer, getTournament, removeStarXIPlayersFromSquad, MIN_DRAWABLE_RATING, STAR_XI_ACTIVE_PLAYERS, SCRAP_PACK_PLAYERS } from './feature-data';
import { getBannedPlayerIds, nextCompetition, processMatchDiscipline, suspensionLabel } from './discipline';
import { applyMatchResultToFanMood } from './press-conference';
import { recordChronicleMatch, recordChronicleSeason } from './club-chronicle';
import { ensureWeeklyGoals } from './weekly-goals';
import { leagueForTier } from './season-progression';
import type { CupState, GameFeatures, SeasonMatchHistoryEntry, StarPosition, StarXIPlayer } from './feature-data';

/** `points`: match points of the club while this card played, by the result after 90 minutes (win 3, draw 1, loss 0). */
export type PlayerCareerStats = { appearances: number; minutes: number; goals: number; assists: number; ratingTotal: number; ratedMatches: number; motm: number; subAppearances: number; subRatingTotal: number; subMinutes: number; points: number; recent: number[] };
export type RatingReason = { label: string; value: number };
export type PlayerMatchReport = { playerId: string; rating: number; minutes: number; goals: number; assists: number; substitute: boolean; reasons: RatingReason[] };
export type ArchivedMatchEvent = { id: string; minute: number; label: string };
export type CareerMatchReport = { away?: boolean; opponentMotm?: { name: string; rating: number; goals: number }; tickets?: { attendance: number; capacity: number; income: number }; competition?: string; events?: ArchivedMatchEvent[]; penaltyScore?: string; startingIds?: string[]; benchIds?: string[]; id: string; opponent: string; homeScore: number; awayScore: number; mode: 'season' | 'tournament'; createdAt: number; motmId: string | null; derby: boolean; derbyReward: number; players: PlayerMatchReport[] };
export type AwardWinner = { playerId: string; value: string } | null;
export type SeasonAwards = { id: string; division: number; seasonNumber: number; matchesTracked: number; createdAt: number; best: AwardWinner; scorer: AwardWinner; joker: AwardWinner; disappointment: AwardWinner };
export type Rivalry = { opponent: string; played: number; wins: number; draws: number; losses: number; goalsFor: number; goalsAgainst: number; closeGames: number; active: boolean; lastResults: string[]; lastPlayedAt: number };
export type CareerState = {
  version: number;
  players: Record<string, PlayerCareerStats>;
  seasonPlayers: Record<string, PlayerCareerStats>;
  seasonNumber: number;
  seasonMatches: number;
  awards: SeasonAwards[];
  reports: CareerMatchReport[];
  processedMatchIds: string[];
  rivals: Record<string, Rivalry>;
  collectedIds: string[];
  claimedAlbumRewards: string[];
  milestoneCards: Record<string, string[]>;
  milestoneCategories: Record<string, MilestoneCategory>;
  /** Special cards: their statistics when growth started (the update of 2 November 2026); only what comes after counts. */
  growthBase: Record<string, GrowthStats>;
  /**
   * Prestige: the lifetime statistics a card had when it left the squad in a Prestige. Milestones count only what
   * comes after, so a card obtained again starts at its base rating; `players` keeps the full history. Cards without
   * an entry (every save before the prestige update of 5 November 2026) count from 0 as before.
   */
  milestoneBase: Record<string, MilestoneStats>;
};
export type GrowthStats = { points: number };
export const MILESTONE_METRICS = ['appearances', 'minutes', 'goals', 'assists', 'motm'] as const;
export type MilestoneStats = Record<(typeof MILESTONE_METRICS)[number], number>;

/** Growth of special cards from 80 to their potential: the match points of the club while the card played, by the
 * result after 90 minutes (win 3, draw 1, loss 0; extra time and shoot-outs count as a draw for both sides), +1 rating
 * every GROWTH_POINTS_PER_LEVEL points, so 100 points from 80 to 100 (owner's decision of 2 November 2026). */
export const GROWTH_POINTS_PER_LEVEL = 5;
export const MATCH_RESULT_POINTS = { win: 3, draw: 1, loss: 0 } as const;

/** Cards with a potential grow through their own matches instead of milestones. */
export function hasPotential(player: StarXIPlayer) {
  return typeof player.potential === 'number' && player.potential > player.rating;
}

/** Points, levels gained and progress to the next level of a card with potential. */
export function getSpecialGrowth(career: CareerState, player: StarXIPlayer) {
  const stats = career.players[player.id] ?? emptyPlayerStats();
  const base = career.growthBase[player.id];
  const points = Math.max(0, stats.points - (base?.points ?? 0));
  const maxLevels = Math.max(0, (player.potential ?? player.rating) - player.rating);
  const levels = Math.min(maxLevels, Math.floor(points / GROWTH_POINTS_PER_LEVEL));
  const done = levels >= maxLevels;
  return { points, levels, maxLevels, potential: player.potential ?? player.rating, rating: player.rating + levels, nextLevelPoints: done ? null : (levels + 1) * GROWTH_POINTS_PER_LEVEL, pointsToNext: done ? 0 : (levels + 1) * GROWTH_POINTS_PER_LEVEL - points };
}
export const LEGACY_CAREER_MILESTONES = [
  { id: 'loyal', label: 'Vereinstreue', metric: 'appearances', target: 25, bonus: 1, accent: '#a3b9d6' },
  { id: 'scorer', label: 'Torjäger', metric: 'goals', target: 50, bonus: 2, accent: '#f2b44e' },
  { id: 'creator', label: 'Spielmacher', metric: 'assists', target: 30, bonus: 2, accent: '#80d1bf' },
  { id: 'hero', label: 'Clubheld', metric: 'motm', target: 10, bonus: 3, accent: '#c8a1fb' },
] as const;
export type MilestoneCategory = 'goalkeeper' | 'defender' | 'midfielder' | 'winger' | 'striker';
export type CareerMilestone = { id: string; label: string; metric: 'appearances' | 'minutes' | 'goals' | 'assists' | 'motm'; target: number; bonus: number; accent: string };
const CATEGORY_TARGETS: Record<MilestoneCategory, Partial<Record<CareerMilestone['metric'], readonly number[]>>> = {
  goalkeeper: { appearances: [10, 25, 100], minutes: [450, 1800, 9000] },
  defender: { appearances: [10, 25, 100], goals: [1, 5, 15], assists: [2, 10, 30] },
  midfielder: { appearances: [10, 25, 100], goals: [5, 20, 60], assists: [5, 20, 60] },
  winger: { appearances: [10, 25, 100], goals: [5, 25, 75], assists: [5, 15, 50] },
  striker: { appearances: [10, 25, 100], goals: [10, 30, 100], assists: [3, 10, 30] },
};
export const MILESTONE_METRIC_LABELS = { appearances: 'Einsätze', minutes: 'Spielminuten', goals: 'Tore', assists: 'Vorlagen', motm: 'Spieler-des-Spiels-Titel' };
const metricNames = { appearances: 'Vereinstreue', minutes: 'Dauerbrenner', goals: 'Torjäger', assists: 'Vorlagengeber', motm: 'Clubheld' };
const POSITION_MILESTONES = Object.fromEntries(Object.entries(CATEGORY_TARGETS).map(([category, metrics]) => [category, Object.entries(metrics).flatMap(([metric, targets]) => targets.map((target, tier) => ({ id: `position-${category}-${metric}-${tier+1}`, label: `${metricNames[metric as CareerMilestone['metric']]} ${tier+1}`, metric: metric as CareerMilestone['metric'], target, bonus: tier+1, accent: ['#a3b9d6','#80d1bf','#c8a1fb'][tier] })))])) as Record<MilestoneCategory, CareerMilestone[]>;
export const CAREER_MILESTONES: readonly CareerMilestone[] = [...LEGACY_CAREER_MILESTONES, ...Object.values(POSITION_MILESTONES).flat()];
export function getMilestoneCategory(player: StarXIPlayer): MilestoneCategory {
  if (player.position === 'TW') return 'goalkeeper';
  if (['IV','LV','RV','LAV','RAV'].includes(player.position ?? '')) return 'defender';
  if (['ZDM','ZM','ZOM'].includes(player.position ?? '')) return 'midfielder';
  if (['LM','RM','LF','RF','LW','RW'].includes(player.position ?? '')) return 'winger';
  return 'striker';
}
/** The statistics milestones count: the lifetime statistics minus what a card had when a Prestige discarded it. */
export function getMilestoneStats(career: CareerState, playerId: string): MilestoneStats {
  const stats = career.players[playerId] ?? emptyPlayerStats(), base = career.milestoneBase?.[playerId];
  return Object.fromEntries(MILESTONE_METRICS.map((metric) => [metric, Math.max(0, stats[metric] - (base?.[metric] ?? 0))])) as MilestoneStats;
}
export function getPlayerMilestones(career: CareerState, player: StarXIPlayer): readonly CareerMilestone[] {
  return POSITION_MILESTONES[career.milestoneCategories[player.id] ?? getMilestoneCategory(player)];
}
function unlockPlayerMilestones(career: CareerState, player: StarXIPlayer) {
  career.milestoneCategories[player.id] ??= getMilestoneCategory(player);
  // Special cards grow through their potential only, they collect no milestones.
  if (hasPotential(player)) { delete career.milestoneCards[player.id]; return; }
  const stats = getMilestoneStats(career, player.id);
  const ids = new Set(career.milestoneCards[player.id] ?? []);
  for (const milestone of getPlayerMilestones(career, player)) if (stats[milestone.metric] >= milestone.target) ids.add(milestone.id);
  if (ids.size) career.milestoneCards[player.id] = [...ids];
}
export function emptyPlayerStats(): PlayerCareerStats { return { appearances: 0, minutes: 0, goals: 0, assists: 0, ratingTotal: 0, ratedMatches: 0, motm: 0, subAppearances: 0, subRatingTotal: 0, subMinutes: 0, points: 0, recent: [] }; }
export function initialCareerState(): CareerState { return { version: 3, players: {}, seasonPlayers: {}, seasonNumber: 1, seasonMatches: 0, awards: [], reports: [], processedMatchIds: [], rivals: {}, collectedIds: [], claimedAlbumRewards: [], milestoneCards: {}, milestoneCategories: {}, growthBase: {}, milestoneBase: {} }; }
function object(value: unknown): Record<string, unknown> { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function number(value: unknown, max = 1e9) { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : 0; }
function integer(value: unknown, max = 1e9) { return Math.floor(number(value, max)); }
function text(value: unknown, max = 120) { return typeof value === 'string' ? value.slice(0, max) : ''; }
function validIds(value: unknown) { return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && Boolean(getStarXIPlayer(id))))] : []; }
function normalizeStats(value: unknown): Record<string, PlayerCareerStats> {
  return Object.fromEntries(Object.entries(object(value)).filter(([id]) => getStarXIPlayer(id)).map(([id, raw]) => {
    const source = object(raw), next = emptyPlayerStats();
    for (const key of Object.keys(next).filter(key => key !== 'recent') as (Exclude<keyof PlayerCareerStats, 'recent'>)[]) next[key] = number(source[key]);
    next.recent = Array.isArray(source.recent) ? source.recent.filter(x => Number.isFinite(Number(x))).slice(-5).map(x => Math.max(4.5, Math.min(10, Number(x)))) : [];
    return [id, next];
  }));
}
export function rivalryKey(opponent: string) { return `rival:${opponent.trim().toLocaleLowerCase('de-CH').replace(/\s+/g, ' ')}`; }
export function normalizeCareerState(value: unknown, knownIds: readonly string[] = [], cup?: CupState): CareerState {
  const source = object(value), next = initialCareerState();
  next.players = normalizeStats(source.players);
  next.seasonPlayers = normalizeStats(source.seasonPlayers);
  next.seasonNumber = Math.max(1, integer(source.seasonNumber));
  next.seasonMatches = integer(source.seasonMatches, 10);
  next.collectedIds = [...new Set([...validIds(source.collectedIds), ...validIds(knownIds)])];
  next.processedMatchIds = Array.isArray(source.processedMatchIds) ? source.processedMatchIds.filter((id): id is string => typeof id === 'string').slice(-100).map(id => id.slice(0, 200)) : [];
  next.claimedAlbumRewards = Array.isArray(source.claimedAlbumRewards) ? [...new Set(source.claimedAlbumRewards.filter((id): id is string => typeof id === 'string').map(id => id.slice(0, 100)))] : [];
  if (!source.version && cup) {
    for (const id of new Set([...Object.keys(cup.allTimeScorers || {}), ...Object.keys(cup.allTimeAppearances || {})])) {
      if (!getStarXIPlayer(id)) continue;
      const stats = emptyPlayerStats();
      stats.goals = Math.max(0, integer(cup.allTimeScorers[id]) - (cup.active ? cup.matchEvents.filter(e => e.side === 'home' && e.scorerId === id).length : 0));
      stats.appearances = Math.max(0, integer(cup.allTimeAppearances[id]) - (cup.active && cup.playerEnteredAt[id] ? 1 : 0));
      next.players[id] = stats;
      if (!next.collectedIds.includes(id)) next.collectedIds.push(id);
    }
  }
  // Read before the milestones: a card discarded by a Prestige must not unlock them again from its old statistics.
  next.milestoneBase = Object.fromEntries(Object.entries(object(source.milestoneBase)).filter(([id]) => getStarXIPlayer(id)).map(([id, raw]) => {
    const base = object(raw);
    return [id, Object.fromEntries(MILESTONE_METRICS.map((metric) => [metric, integer(base[metric])])) as MilestoneStats];
  }));
  next.milestoneCards = Object.fromEntries(Object.entries(object(source.milestoneCards)).filter(([id]) => getStarXIPlayer(id)).map(([id, ids]) => [id, Array.isArray(ids) ? [...new Set(ids.filter((m): m is string => CAREER_MILESTONES.some(def => def.id === m)))] : []]));
  for (const id of new Set([...next.collectedIds, ...Object.keys(next.players), ...Object.keys(next.milestoneCards)])) {
    const player = getStarXIPlayer(id)!;
    const savedCategory = object(source.milestoneCategories)[id];
    next.milestoneCategories[id] = typeof savedCategory === 'string' && Object.hasOwn(CATEGORY_TARGETS, savedCategory) ? savedCategory as MilestoneCategory : getMilestoneCategory(player);
    // Grandfather all old entitlements exactly once; new progress uses only positional goals.
    if (integer(source.version) < 2) for (const m of LEGACY_CAREER_MILESTONES) {
      if ((next.players[id] ?? emptyPlayerStats())[m.metric] >= m.target) next.milestoneCards[id] = [...new Set([...(next.milestoneCards[id] ?? []), m.id])];
    }
    unlockPlayerMilestones(next, player);
  }
  // Version 3 (2 November 2026): special cards start growing from 80. The points counter is new, so every card starts
  // at 0; the starting point is still recorded, should points ever have been counted before.
  const savedBase = object(source.growthBase);
  for (const [id, stats] of Object.entries(next.players)) {
    const player = getStarXIPlayer(id);
    if (!player || !hasPotential(player)) continue;
    const saved = object(savedBase[id]);
    next.growthBase[id] = { points: integer(source.version) < 3 ? stats.points : integer(saved.points) };
  }
  for (const raw of Object.values(object(source.rivals)).slice(0, 300)) {
    const r = object(raw), opponent = text(r.opponent, 80); if (!opponent) continue;
    const wins = integer(r.wins), draws = integer(r.draws), losses = integer(r.losses), played = wins + draws + losses, closeGames = Math.min(played, integer(r.closeGames));
    next.rivals[rivalryKey(opponent)] = { opponent, played, wins, draws, losses, goalsFor: integer(r.goalsFor), goalsAgainst: integer(r.goalsAgainst), closeGames, active: r.active === true || (played >= 3 && closeGames >= 2) || played >= 5, lastResults: Array.isArray(r.lastResults) ? r.lastResults.filter((x): x is string => typeof x === 'string').slice(-5).map(x => x.slice(0, 30)) : [], lastPlayedAt: number(r.lastPlayedAt, 1e15) };
  }
  function winner(raw: unknown): AwardWinner { const w = object(raw); return typeof w.playerId === 'string' && getStarXIPlayer(w.playerId) ? { playerId: w.playerId, value: text(w.value, 100) } : null; }
  next.awards = (Array.isArray(source.awards) ? source.awards : []).slice(-20).map(raw => { const a = object(raw); return { id: text(a.id, 200), division: Math.max(1, integer(a.division, 20)), seasonNumber: Math.max(1, integer(a.seasonNumber)), matchesTracked: integer(a.matchesTracked, 10), createdAt: number(a.createdAt, 1e15), best: winner(a.best), scorer: winner(a.scorer), joker: winner(a.joker), disappointment: winner(a.disappointment) }; }).filter(a => a.id);
  next.reports = (Array.isArray(source.reports) ? source.reports : []).slice(-10).map(raw => {
    const r = object(raw);
    const players: PlayerMatchReport[] = (Array.isArray(r.players) ? r.players : []).slice(0, 16).map(rawPlayer => {
      const p = object(rawPlayer), playerId = text(p.playerId);
      return { playerId, rating: Math.max(4.5, number(p.rating, 10)), minutes: integer(p.minutes, 120), goals: integer(p.goals, 40), assists: integer(p.assists, 40), substitute: p.substitute === true, reasons: (Array.isArray(p.reasons) ? p.reasons : []).slice(0, 12).map(rawReason => { const reason = object(rawReason), n = Number(reason.value); return { label: text(reason.label, 100), value: Number.isFinite(n) ? Math.max(-10, Math.min(10, n)) : 0 }; }) };
    }).filter(p => getStarXIPlayer(p.playerId));
    const tickets = object(r.tickets), opponentMotm = object(r.opponentMotm);
    return { away: typeof r.away === 'boolean' ? r.away : undefined, ...(typeof opponentMotm.name === 'string' && opponentMotm.name ? { opponentMotm: { name: text(opponentMotm.name, 60), rating: Math.max(4.5, number(opponentMotm.rating, 10)), goals: integer(opponentMotm.goals, 20) } } : {}), ...(r.tickets ? { tickets: { attendance: integer(tickets.attendance, 200000), capacity: integer(tickets.capacity, 200000), income: number(tickets.income, 1e18) } } : {}), competition: text(r.competition, 120) || undefined, penaltyScore: text(r.penaltyScore, 30) || undefined, startingIds: Array.isArray(r.startingIds) ? validIds(r.startingIds) : undefined, benchIds: Array.isArray(r.benchIds) ? validIds(r.benchIds) : undefined, events: Array.isArray(r.events) ? r.events.slice(-200).map(raw => { const e = object(raw); return { id: text(e.id,200), minute: integer(e.minute,120), label: text(e.label,240) }; }).filter(e => e.id) : undefined, id: text(r.id, 200), opponent: text(r.opponent, 80), homeScore: integer(r.homeScore, 40), awayScore: integer(r.awayScore, 40), mode: r.mode === 'season' ? 'season' as const : 'tournament' as const, createdAt: number(r.createdAt, 1e15), motmId: typeof r.motmId === 'string' && players.some(p => p.playerId === r.motmId) ? r.motmId : null, derby: r.derby === true, derbyReward: integer(r.derbyReward, 400), players };
  }).filter(r => r.id);
  return next;
}
export function getPlayerForm(career: CareerState, playerId: string) {
  const recent = career.players[playerId]?.recent ?? [];
  const average = recent.length ? recent.reduce((sum, n) => sum + n, 0) / recent.length : 6.5;
  const bonus = recent.length ? Math.round(Math.max(-2, Math.min(2, (average - 6.5) * 1.5)) * 10) / 10 : 0;
  return { average, bonus, matches: recent.length, label: bonus >= 0.5 ? 'In Form' : bonus <= -0.5 ? 'Formtief' : 'Stabil' };
}
export function getCareerCard(career: CareerState, player: StarXIPlayer) {
  if (hasPotential(player)) {
    const growth = getSpecialGrowth(career, player);
    return { milestone: undefined, bonus: growth.levels, rating: growth.rating, growth };
  }
  const unlocked = career.milestoneCards[player.id] ?? [];
  const milestone = [...CAREER_MILESTONES].filter(m => unlocked.includes(m.id)).sort((a,b) => b.bonus - a.bonus)[0];
  return { milestone, bonus: milestone ? Math.min(milestone.bonus, 100 - player.rating) : 0, rating: Math.min(100, player.rating + (milestone?.bonus ?? 0)) };
}
/** Album cards show their milestone bonus unless the account switched it off; guests start with the original ratings. */
export function albumMilestonesFromStorage(raw: string | null, guest: boolean) {
  return !guest && raw !== 'off';
}
export function prepareCareerMatch(features: GameFeatures) {
  const bonuses: Record<string, number> = {}, growth: Record<string, number> = {};
  // A player kept against his wish after a sale offer plays weaker for a few matches.
  // The growth of a special card is kept apart: it raises the rating once, it is not a form bonus.
  for (const id of features.starXI.ownedIds) {
    const p = getStarXIPlayer(id);
    if (!p) continue;
    const card = getCareerCard(features.career, p);
    if (hasPotential(p)) growth[id] = card.bonus;
    const bonus = getPlayerForm(features.career, id).bonus + (hasPotential(p) ? 0 : card.bonus) - (transferUnhappyMatches(features, id) ? TRANSFER_UNHAPPY_PENALTY : 0);
    // Most cards have no bonus; every reader treats a missing entry as 0, so only the others are saved.
    if (bonus !== 0) bonuses[id] = bonus;
  }
  features.cup.careerBonuses = bonuses;
  features.cup.careerGrowth = growth;
  features.cup.careerRatingSeed = features.cup.matchStartedAt;
  features.cup.careerMatchId = `career-${features.cup.matchStartedAt}-${features.cup.mode}-${features.cup.opponent}`;
  if (!features.cup.simulation && features.cup.lastTickAt === features.cup.matchStartedAt) features.cup.simulation = createInteractiveMatch(features.cup, features.starXI.lineupIds, features.starXI.formationId);
  const rival = features.career.rivals[rivalryKey(features.cup.opponent)];
  if (rival?.active) addHistory(features, { title: `Derby gegen ${rival.opponent}`, detail: `${rival.wins} Siege · ${rival.draws} Remis · ${rival.losses} Niederlagen. Die Kurve fordert Revanche!`, tone: 'neutral' });
  return features;
}
export function getMatchRatingBreakdown(cup: CupState, playerId: string, minute: number): PlayerMatchReport | null {
  const entered = cup.playerEnteredAt[playerId], player = getStarXIPlayer(playerId);
  if (!entered || !player || entered > minute) return null;
  const end = Math.min(minute, cup.playerExitedAt[playerId] ?? minute);
  const events = cup.matchEvents.filter(e => e.minute >= entered && e.minute <= end);
  const goals = events.filter(e => e.side === 'home' && e.scorerId === playerId).length;
  // Assists are precisely the non-scorer positive contributions generated by the match engine.
  const assists = events.filter(e => e.side === 'home' && e.scorerId !== playerId && (e.ratingImpacts[playerId] ?? 0) > 0).length;
  const goalValue = events.filter(e => e.side === 'home' && e.scorerId === playerId).reduce((sum,e) => sum + (e.ratingImpacts[playerId] ?? 0),0);
  const assistValue = events.filter(e => e.side === 'home' && e.scorerId !== playerId).reduce((sum,e) => sum + Math.max(0,e.ratingImpacts[playerId] ?? 0),0);
  const faultValue = events.filter(e => e.side === 'away').reduce((sum,e) => sum + Math.min(0,e.ratingImpacts[playerId] ?? 0),0);
  const position = cup.playerMatchPositions[playerId] ?? player.position;
  const clean = !events.some(e => e.side === 'away');
  const cleanValue = clean ? Math.min(1,(end-entered+1)/90) * (position === 'TW' ? .42 : ['IV','LV','LAV','RV','RAV'].includes(position) ? .3 : position === 'ZDM' ? .14 : 0) : 0;
  const rating = getCupPlayerMatchRating(cup, playerId, minute) ?? 6.4;
  const base = getStarXIPlayerMatchRating(playerId, cup.careerRatingSeed ?? cup.matchStartedAt, end, 0, entered, 0, position);
  const reasons: RatingReason[] = [{ label: 'Grundleistung und Tagesform', value: base }];
  if (goals) reasons.push({ label: `${goals} ${goals === 1 ? 'Tor' : 'Tore'}`, value: goalValue });
  if (assists) reasons.push({ label: `${assists} ${assists === 1 ? 'Vorlage' : 'Vorlagen'}`, value: assistValue });
  if (faultValue) reasons.push({ label: 'Beteiligung an Gegentoren', value: faultValue });
  if (cleanValue) reasons.push({ label: 'Ohne Gegentor auf dem Platz', value: cleanValue });
  const score = getMatchScoreImpact(cup, entered, end, position);
  if (score.team) reasons.push({ label: 'Spielstand: Tore und Gegentore auf dem Platz', value: score.team });
  if (score.conceded) reasons.push({ label: 'Gegentore als Torhüter oder Verteidiger', value: score.conceded });
  const actions=recordedActionRating(cup,playerId,end);
  if(actions)reasons.push({label:'Erfasste Aktionen: Zuspiele, Schüsse, Paraden und Karten',value:actions});
  const rounding = rating - base - goalValue - assistValue - faultValue - cleanValue - score.team - score.conceded - actions;
  if (Math.abs(rounding) > .00001) reasons.push({ label: 'Rundung und Notengrenzen (4.5 bis 10)', value: rounding });
  if (cup.cardEvents.some(e => e.playerId === playerId)) reasons.push({ label: 'Rote Karte: Team geschwächt, Einsatz beendet', value: 0 });
  if (cup.injuryEvents.some(e => e.playerId === playerId)) reasons.push({ label: 'Verletzungsbedingtes Einsatzende', value: 0 });
  return { playerId, rating, minutes: end - entered + 1, goals, assists, substitute: entered > 1, reasons };
}
function addStats(current: PlayerCareerStats | undefined, report: PlayerMatchReport, motm: boolean, resultPoints = 0): PlayerCareerStats {
  const s = current ?? emptyPlayerStats();
  return { appearances: s.appearances+1, minutes: s.minutes+report.minutes, goals: s.goals+report.goals, assists: s.assists+report.assists, ratingTotal: s.ratingTotal+report.rating, ratedMatches: s.ratedMatches+1, motm: s.motm+Number(motm), subAppearances: s.subAppearances+Number(report.substitute), subRatingTotal: s.subRatingTotal+(report.substitute ? report.rating : 0), subMinutes: s.subMinutes+(report.substitute ? report.minutes : 0), points: s.points+resultPoints, recent: report.minutes >= 15 ? [...s.recent,report.rating].slice(-5) : s.recent };
}
/**
 * Ratings of the opponent's players by the same rules as the club's (day form, goals, assists, the score while on
 * the pitch, conceded goals by role, clean sheet, saves and recorded actions), so the award can go to either side.
 */
export function getOpponentMatchRatings(cup: CupState, minute: number): { id: string; name: string; rating: number; goals: number; assists: number }[] {
  const roster = cup.broadcast?.opponentXI ?? [];
  if (!roster.length) return [];
  // Seen from the opponent, our goals are the ones they conceded.
  const mirrored = { matchEvents: cup.matchEvents.map(e => ({ ...e, side: e.side === 'home' ? 'away' as const : 'home' as const, ratingImpacts: {} })) };
  const players = new Map<string, { name: string; position?: StarPosition; entered: number }>(roster.map(p => [p.id, { name: p.name, position: p.position, entered: 1 }]));
  // Substitutes only appear through their goals and assists; they are rated from their first involvement.
  for (const e of cup.matchEvents) if (e.side === 'away') {
    if (e.scorerId && !players.has(e.scorerId)) players.set(e.scorerId, { name: e.scorer, entered: e.minute });
    if (e.assistId && e.assistName && !players.has(e.assistId)) players.set(e.assistId, { name: e.assistName, entered: e.minute });
  }
  const seed = cup.careerRatingSeed ?? cup.matchStartedAt;
  return [...players.entries()].map(([id, p]) => {
    const own = cup.matchEvents.filter(e => e.side === 'away' && e.minute >= p.entered && e.minute <= minute);
    const goals = own.filter(e => e.scorerId === id).length, assists = own.filter(e => e.assistId === id && e.scorerId !== id).length;
    const score = getMatchScoreImpact(mirrored, p.entered, minute, p.position);
    const clean = !cup.matchEvents.some(e => e.side === 'home' && e.minute >= p.entered && e.minute <= minute);
    const cleanValue = clean ? Math.min(1, (minute - p.entered + 1) / 90) * (p.position === 'TW' ? .42 : ['IV','LV','LAV','RV','RAV'].includes(p.position ?? '') ? .3 : p.position === 'ZDM' ? .14 : 0) : 0;
    const impact = goals * .7 + assists * .25 + score.team + score.conceded + cleanValue + recordedActionRating(cup, id, minute);
    return { id, name: p.name, rating: getStarXIPlayerMatchRating(id, seed, minute, 0, p.entered, impact, p.position), goals, assists };
  });
}
export function recordCareerMatch(features: GameFeatures, now = Date.now(), seasonEntry?: SeasonMatchHistoryEntry | null) {
  const c = features.cup, career = features.career;
  if (c.active || !c.matchStartedAt) return features;
  const id = c.careerMatchId || `career-${c.matchStartedAt}-${c.mode}-${c.opponent}`;
  // Discipline keeps its own receipt list, so it is applied exactly once per match as well.
  const bans = processMatchDiscipline(features, id, now, { seasonCompleted: Boolean(seasonEntry?.completedSeason) });
  for (const ban of bans) addHistory(features, { title: `${ban.reason === 'red' ? 'Rotsperre' : 'Gelbsperre'}: ${getStarXIPlayer(ban.playerId)?.name ?? 'Spieler'}`, detail: suspensionLabel(ban), tone: 'negative' });
  // Like after a red card, a player banned for the next match leaves the matchday squad.
  const bannedNext = getBannedPlayerIds(features, nextCompetition(features));
  if (bannedNext.length) features.starXI = removeStarXIPlayersFromSquad(features.starXI, bannedNext);
  if (career.processedMatchIds.includes(id)) return features;
  for (const entry of features.transferSaga.unhappy) if (entry.matchesLeft <= 1) addHistory(features, { title: `${getStarXIPlayer(entry.playerId)?.name ?? 'Spieler'} ist wieder zufrieden`, detail: `Der geplatzte Wechsel zu ${entry.club} ist vergessen.`, tone: 'positive' });
  features.transferSaga.unhappy = features.transferSaga.unhappy.map(entry => ({ ...entry, matchesLeft: entry.matchesLeft - 1 })).filter(entry => entry.matchesLeft > 0);
  const minute = c.phase === "extra-time" || c.phase === "penalties" ? 120 : 90;
  const players = Object.keys(c.playerEnteredAt).map(playerId => getMatchRatingBreakdown(c,playerId,minute)).filter((p): p is PlayerMatchReport => Boolean(p));
  const ranked = [...players].filter(p => p.minutes >= 15).sort((a,b) => b.rating-a.rating || b.goals-a.goals || b.assists-a.assists || a.playerId.localeCompare(b.playerId));
  const key = rivalryKey(c.opponent);
  const old = career.rivals[key] ?? { opponent: c.opponent, played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, closeGames: 0, active: false, lastResults: [], lastPlayedAt: 0 };
  const draw = c.homeScore === c.awayScore && !c.penaltyEvents.length;
  const won = c.homeScore > c.awayScore || (c.homeScore === c.awayScore && c.penaltyHomeScore > c.penaltyAwayScore);
  // The fans react to every result once (this point runs once per match, solo and co-op): a shoot-out counts as decided.
  features.press = { ...features.press, fanMood: applyMatchResultToFanMood(features.press.fanMood, won ? 'win' : draw ? 'draw' : 'loss') };
  // Points of every card that played, by the result after 90 minutes: win 3, draw 1, loss 0. Extra time and a
  // shoot-out only happen after a draw at 90 minutes, so such a match is a draw (1) whoever goes through.
  const decidedAfter90 = c.phase === 'extra-time' || c.phase === 'penalties' || c.penaltyEvents.length > 0;
  const resultPoints = decidedAfter90 || c.homeScore === c.awayScore ? MATCH_RESULT_POINTS.draw : c.homeScore > c.awayScore ? MATCH_RESULT_POINTS.win : MATCH_RESULT_POINTS.loss;
  // Like Sofascore: the best rated player of the whole match, from either side and whatever the result.
  const ownBest = ranked[0], opponentBest = getOpponentMatchRatings(c, minute).sort((a,b) => b.rating-a.rating || b.goals-a.goals || b.assists-a.assists)[0];
  const opponentWins = Boolean(opponentBest && (!ownBest || opponentBest.rating > ownBest.rating || (opponentBest.rating === ownBest.rating && opponentBest.goals > ownBest.goals)));
  const motmId = opponentWins ? null : ownBest?.playerId ?? null;
  const opponentMotm = opponentWins && opponentBest ? { name: opponentBest.name.slice(0, 60), rating: opponentBest.rating, goals: opponentBest.goals } : null;
  const derbyReward = old.active ? won ? 400 : draw ? 150 : 0 : 0;
  const played = old.played+1, closeGames = old.closeGames + Number(Math.abs(c.homeScore-c.awayScore) <= 1);
  const active = old.active || (played >= 3 && closeGames >= 2) || played >= 5;
  const resultLabel = `${c.homeScore}:${c.awayScore}${c.penaltyEvents.length ? ` (${c.penaltyHomeScore}:${c.penaltyAwayScore} i.E.)` : ''}`;
  career.rivals[key] = { ...old, played, closeGames, active, wins: old.wins+Number(won), draws: old.draws+Number(draw), losses: old.losses+Number(!won&&!draw), goalsFor: old.goalsFor+c.homeScore, goalsAgainst: old.goalsAgainst+c.awayScore, lastResults: [...old.lastResults,resultLabel].slice(-5), lastPlayedAt: now };
  if (active && !old.active) addHistory(features, { title: `Neue Rivalität: ${c.opponent}`, detail: 'Die Fans haben ihren Derbygegner gefunden. Künftige Derbys bringen bis zu 400 Fragmente.', tone: 'positive' });
  if (old.active) addHistory(features, { title: won ? 'Derbysieg! Die Kurve eskaliert.' : draw ? 'Derbyremis. Die Revanche wartet.' : 'Derbyniederlage. Das vergessen die Fans nicht.', detail: `${resultLabel} gegen ${c.opponent}${derbyReward ? ` · +${derbyReward} Fragmente` : ''}`, tone: won ? 'positive' : draw ? 'neutral' : 'negative' });
  features.starXI.fragments += derbyReward;
  // The week starts before this match counts, so a match on Monday morning belongs to the new week's goals.
  ensureWeeklyGoals(features, now);
  recordChronicleMatch(features, { mode: c.mode, opponent: c.opponent, homeScore: c.homeScore, awayScore: c.awayScore, penaltyScore: c.penaltyEvents.length ? `${c.penaltyHomeScore}:${c.penaltyAwayScore}` : undefined, competition: c.mode === 'season' ? `Liga ${leagueForTier(seasonEntry?.division ?? features.seasonMode.division)}` : getTournament(c.tournamentId)?.label ?? 'Turnier', at: now, prestige: features.seasonMode.prestigeCount, won, draw, derby: old.active });
  for (const p of players) {
    const card = getStarXIPlayer(p.playerId)!;
    const grownBefore = hasPotential(card) ? getSpecialGrowth(career, card).levels : 0;
    career.players[p.playerId] = addStats(career.players[p.playerId],p,p.playerId===motmId,resultPoints);
    if (c.mode === 'season') career.seasonPlayers[p.playerId] = addStats(career.seasonPlayers[p.playerId],p,p.playerId===motmId,resultPoints);
    if (!career.collectedIds.includes(p.playerId)) career.collectedIds.push(p.playerId);
    career.milestoneCategories[p.playerId] ??= getMilestoneCategory(card);
    if (hasPotential(card)) {
      // Special cards grow with their own matches instead of collecting milestones.
      const grown = getSpecialGrowth(career, card);
      if (grown.levels > grownBefore) addHistory(features, { title: `${card.name} wächst auf ${grown.rating}`, detail: grown.nextLevelPoints === null ? `Potenzial ${grown.potential} erreicht.` : `Potenzial ${grown.potential} · noch ${grown.pointsToNext} ${grown.pointsToNext === 1 ? 'Punkt' : 'Punkte'} bis ${grown.rating + 1}.`, tone: 'positive' });
      continue;
    }
    const milestoneStats = getMilestoneStats(career, p.playerId);
    for (const m of getPlayerMilestones(career, getStarXIPlayer(p.playerId)!)) if (milestoneStats[m.metric] >= m.target && !(career.milestoneCards[p.playerId] || []).includes(m.id)) {
      career.milestoneCards[p.playerId] = [...(career.milestoneCards[p.playerId] || []),m.id];
      addHistory(features, { title: `${m.label}-Karte freigeschaltet`, detail: `${getStarXIPlayer(p.playerId)?.name} · ${m.target} ${MILESTONE_METRIC_LABELS[m.metric]}. Die stärkste Version ist automatisch aktiv.`, tone: 'positive' });
    }
  }
  const events: ArchivedMatchEvent[] = [
    ...c.matchEvents.map(e => ({ id:e.id, minute:e.minute, label:`⚽ ${goalLabel(e,false)}` })),
    ...c.cardEvents.map(e => ({ id:e.id, minute:e.minute, label:`🟥 ${e.player} · ${e.reason}` })),
    ...c.injuryEvents.map(e => ({ id:e.id, minute:e.minute, label:`🩹 ${e.player} · ${e.reason}` })),
    ...(c.broadcast?.events ?? []).filter(e => ['substitution','yellow','var'].includes(e.kind)).map(e => ({id:e.id, minute:e.minute, label:`${e.kind} · ${e.player}`})),
  ].sort((a,b)=>a.minute-b.minute);
  career.reports = [...career.reports,{ away:c.fixture?.away, competition:c.mode === 'season' ? `Saison ${career.seasonNumber}` : getTournament(c.tournamentId)?.label, penaltyScore:c.penaltyEvents.length ? `${c.penaltyHomeScore}:${c.penaltyAwayScore}` : undefined, startingIds:[...c.originalLineupIds], benchIds:[...c.originalBenchIds], events, id, opponent: c.opponent, homeScore: c.homeScore, awayScore: c.awayScore, mode: c.mode, createdAt: now, motmId, ...(opponentMotm ? { opponentMotm } : {}), derby: old.active, derbyReward, players }].slice(-10);
  career.processedMatchIds = [...career.processedMatchIds,id].slice(-100);
  if (c.mode === 'season') {
    career.seasonMatches += 1;
    if (seasonEntry?.completedSeason) {
      const eligible = Object.entries(career.seasonPlayers).filter(([,s]) => s.ratedMatches >= 3 && s.minutes >= 90);
      const pick = (entries: typeof eligible, score: (s: PlayerCareerStats) => number, display: (s: PlayerCareerStats) => string, ascending = false): AwardWinner => {
        const sorted = [...entries].sort((a,b) => (ascending?1:-1)*(score(a[1])-score(b[1])) || b[1].minutes-a[1].minutes || a[0].localeCompare(b[0]));
        return sorted[0] ? { playerId: sorted[0][0], value: display(sorted[0][1]) } : null;
      };
      const avg = (s: PlayerCareerStats) => s.ratingTotal/Math.max(1,s.ratedMatches);
      const award = { id, division: seasonEntry.division, seasonNumber: career.seasonNumber, matchesTracked: career.seasonMatches, createdAt: now,
        best: pick(eligible,avg,s=>`Ø ${avg(s).toFixed(2)} · ${s.motm}× Spieler des Spiels`),
        scorer: pick(Object.entries(career.seasonPlayers).filter(([,s])=>s.goals>0),s=>s.goals,s=>`${s.goals} Tore`),
        joker: pick(Object.entries(career.seasonPlayers).filter(([,s])=>s.subAppearances>=2&&s.subMinutes>=30),s=>s.subRatingTotal/s.subAppearances,s=>`Ø ${(s.subRatingTotal/s.subAppearances).toFixed(2)} · ${s.subAppearances} Einwechslungen`),
        disappointment: pick(eligible.filter(([,s])=>avg(s)<6.5),avg,s=>`Ø ${avg(s).toFixed(2)} · unter der Erwartung 6.5`,true),
      };
      career.awards = [...career.awards, award].slice(-20);
      const scorer = award.scorer ? career.seasonPlayers[award.scorer.playerId] : undefined;
      recordChronicleSeason(features, { id, entry: seasonEntry, season: career.seasonNumber, topScorer: award.scorer && scorer ? { playerId: award.scorer.playerId, goals: scorer.goals } : null, bestPlayerId: award.best?.playerId ?? null, at: now, leagueLabel: `Liga ${leagueForTier(seasonEntry.division)}` });
      addHistory(features,{title:`Saisonauszeichnungen · Saison ${career.seasonNumber}`,detail:`${career.seasonMatches} erfasste Ligaspiele. Die Gewinner stehen im Karrierebereich.`,tone:'positive'});
      career.seasonPlayers = {}; career.seasonMatches = 0; career.seasonNumber += 1;
    }
  }
  return features;
}
/** Old album group ids that now belong to a merged group; claiming any of them claimed the group. */
const ALBUM_GROUP_ALIASES: Record<string, readonly string[]> = { legendary: ['custom'] };
/**
 * Every album group pays fragments and, on top, seconds of the club's base passive income in goals
 * (`getBasePassivePower` when it is claimed), so a completed page is worth something in every league.
 */
export type AlbumGroup = { id: string; label: string; total: number; collected: number; reward: number; rewardSeconds: number; claimed: boolean };
export const ALBUM_REWARD_SECONDS = { base: 1800, scrap: 300, icons: 900, legendary: 900, nation: 120 } as const;
export function getAlbumGroups(career: Pick<CareerState, "collectedIds" | "claimedAlbumRewards">): AlbumGroup[] {
  const owned = new Set(career.collectedIds), claimed = new Set(career.claimedAlbumRewards);
  const definitions = [
    { id:'base',label:'Alle Basiskarten',players:STAR_XI_ACTIVE_PLAYERS.filter(p=>!p.id.startsWith('scrap-')&&!p.isCustom&&p.cardType!=='icon'&&p.cardType!=='legendary'),reward:10000,rewardSeconds:ALBUM_REWARD_SECONDS.base },
    { id:'scrap',label:'Alle Schrottkarten',players:SCRAP_PACK_PLAYERS,reward:500,rewardSeconds:ALBUM_REWARD_SECONDS.scrap },
    { id:'icons',label:'Alle Icons',players:STAR_XI_ACTIVE_PLAYERS.filter(p=>p.cardType==='icon'),reward:5000,rewardSeconds:ALBUM_REWARD_SECONDS.icons },
    // One group for the special cards: they are all custom and legendary, so "custom" and "legendary" were the same
    // ten cards paying twice. A save that claimed either old group counts as claimed (see ALBUM_GROUP_ALIASES).
    { id:'legendary',label:'Alle legendären Karten',players:STAR_XI_ACTIVE_PLAYERS.filter(p=>p.isCustom||p.cardType==='legendary'),reward:5000,rewardSeconds:ALBUM_REWARD_SECONDS.legendary },
    // Cards below MIN_DRAWABLE_RATING come from no pack any more, so a nation counts only the cards a club can still draw.
    ...[...new Set(STAR_XI_ACTIVE_PLAYERS.map(p=>p.countryCode).filter(Boolean))].sort().map(code=>({ id:`nation-${code}`,label:`Nation ${code}`,players:STAR_XI_ACTIVE_PLAYERS.filter(p=>p.countryCode===code&&p.rating>=MIN_DRAWABLE_RATING),reward:500,rewardSeconds:ALBUM_REWARD_SECONDS.nation })),
  ];
  const distinct = STAR_XI_ACTIVE_PLAYERS.filter(p=>owned.has(p.id)).length;
  // Near goals on the way to the full collections: a few different cards already pay out once.
  const milestones = ALBUM_MILESTONES.map(m=>({id:`collect-${m.cards}`,label:`${m.cards} verschiedene Karten`,total:m.cards,collected:Math.min(m.cards,distinct),reward:m.reward,rewardSeconds:m.rewardSeconds,claimed:claimed.has(`collect-${m.cards}`)}));
  return [...milestones, ...definitions.filter(d=>d.players.length).map(d=>({id:d.id,label:d.label,total:d.players.length,collected:d.players.filter(p=>owned.has(p.id)).length,reward:d.reward,rewardSeconds:d.rewardSeconds,claimed:claimed.has(d.id)||(ALBUM_GROUP_ALIASES[d.id]??[]).some(id=>claimed.has(id))}))];
}
/** Whether a card belongs to an album group (the same rules as getAlbumGroups), for "show the missing cards" (Q39). */
export function albumGroupIncludes(groupId: string, player: StarXIPlayer) {
  if (groupId === 'base') return !player.id.startsWith('scrap-') && !player.isCustom && player.cardType !== 'icon' && player.cardType !== 'legendary';
  if (groupId === 'scrap') return player.id.startsWith('scrap-');
  if (groupId === 'icons') return player.cardType === 'icon';
  if (groupId === 'legendary') return Boolean(player.isCustom) || player.cardType === 'legendary';
  if (groupId.startsWith('nation-')) return player.countryCode === groupId.slice(7) && player.rating >= MIN_DRAWABLE_RATING;
  return false;
}

export type NationScopePart = 'women' | 'icons' | 'special';
const nationScopeCache = new Map<string, readonly NationScopePart[]>();
const NATION_SCOPE_DE: Record<NationScopePart, string> = { women: 'Frauen', icons: 'Icons', special: 'Spezialkarten' };
/**
 * What a nation group really holds (Q42), as parts in display order. Most men's cards carry no nation, so "Deutschland"
 * is mostly women and icons: the album says so instead of promising the whole country. Empty when men are in it.
 * The album writes the parts in the current language (app/album-copy.ts).
 */
export function nationGroupScopeParts(code: string): readonly NationScopePart[] {
  const cached = nationScopeCache.get(code);
  if (cached !== undefined) return cached;
  const cards = STAR_XI_ACTIVE_PLAYERS.filter((player) => player.countryCode === code && player.rating >= MIN_DRAWABLE_RATING);
  const men = cards.some((player) => !player.isWomen && player.cardType !== 'icon' && player.cardType !== 'legendary' && !player.isCustom);
  const parts: NationScopePart[] = [];
  if (cards.some((player) => player.isWomen)) parts.push('women');
  if (cards.some((player) => player.cardType === 'icon')) parts.push('icons');
  if (cards.some((player) => player.isCustom || player.cardType === 'legendary')) parts.push('special');
  const scope = Object.freeze(men ? [] : parts);
  nationScopeCache.set(code, scope);
  return scope;
}
/** The German scope text as before ("Frauen und Icons", "nur Icons"); empty when men are in the group. */
export function nationGroupScope(code: string) {
  const parts = nationGroupScopeParts(code).map((part) => NATION_SCOPE_DE[part]);
  return !parts.length ? '' : parts.length === 1 ? `nur ${parts[0]}` : `${parts.slice(0, -1).join(', ')} und ${parts.at(-1)}`;
}
export const ALBUM_MILESTONES = [{ cards:10, reward:100, rewardSeconds:60 }, { cards:25, reward:250, rewardSeconds:120 }, { cards:50, reward:500, rewardSeconds:300 }] as const;

/** Goals an album group pays at `passivePerSecond` (the club's base passive income). */
export function getAlbumGoalReward(group: Pick<AlbumGroup, 'rewardSeconds'>, passivePerSecond: number) {
  return Math.floor(group.rewardSeconds * (Number.isFinite(passivePerSecond) ? Math.max(0, passivePerSecond) : 0));
}

export type AlbumClaim = { claimed: number; fragments: number; goals: number };
/**
 * Claims one album group, or every complete one with `"all"`. Fragments go to the club here; the goals
 * (`getAlbumGoalReward` at `passivePerSecond`) are returned for the caller to add to the balance.
 */
export function claimAlbumRewards(features: GameFeatures, groupId: string, passivePerSecond = 0): AlbumClaim {
  features.career.collectedIds = [...new Set([...features.career.collectedIds,...features.starXI.ownedIds])];
  const groups = getAlbumGroups(features.career).filter(group => (groupId === 'all' || group.id === groupId) && !group.claimed && group.collected >= group.total);
  const result: AlbumClaim = { claimed: 0, fragments: 0, goals: 0 };
  for (const group of groups) {
    const goals = getAlbumGoalReward(group, passivePerSecond);
    features.career.claimedAlbumRewards.push(group.id); features.starXI.fragments += group.reward;
    addHistory(features,{title:group.id.startsWith('collect-')?`Sammelalbum: ${group.label}`:`Sammelalbum: ${group.label} komplett`,detail:`+${group.reward} Fragmente${goals > 0 ? ` und +${goals.toLocaleString('de-CH')} Tore` : ''}. Einmalige Sammlungsprämie.`,tone:'positive'});
    result.claimed += 1; result.fragments += group.reward; result.goals += goals;
  }
  return result;
}

/** Fragments only; see claimAlbumRewards for the goals. */
export function claimAlbumReward(features: GameFeatures, groupId: string) {
  return groupId !== 'all' && claimAlbumRewards(features, groupId).claimed > 0;
}

export function claimAllAlbumRewards(features: GameFeatures) {
  return claimAlbumRewards(features, 'all').claimed;
}

/**
 * Fabrizio: a player kept against a paid offer starts his milestones again (owner's decision of 12 November 2026,
 * replacing the old -2 OVR for three matches). Only this card changes: its unlocked milestones go, and the
 * statistics it has now become its milestone baseline, so normalizing the save never unlocks them again from old
 * matches; only new matches count. Lifetime statistics, form, reports, awards and the album stay. Special cards
 * with a potential collect no milestones and keep their growth and upgrades untouched (`special`).
 * Returns the rating bonus the card lost. Mutates `career`.
 */
export function resetCardMilestones(career: CareerState, player: StarXIPlayer): { bonusLost: number; special: boolean } {
  if (hasPotential(player)) return { bonusLost: 0, special: true };
  const bonusLost = getCareerCard(career, player).bonus;
  delete career.milestoneCards[player.id];
  const stats = career.players[player.id] ?? emptyPlayerStats();
  career.milestoneBase = { ...(career.milestoneBase ?? {}), [player.id]: Object.fromEntries(MILESTONE_METRICS.map((metric) => [metric, Math.floor(stats[metric])])) as MilestoneStats };
  return { bonusLost, special: false };
}

/**
 * Prestige: every card that does not stay loses what it earned. Its milestones go, and the statistics it has now
 * become its milestone and growth baseline, so a copy obtained later starts at its base rating and earns everything
 * again. The history (`players`, reports, awards) and the album stay; retained cards keep everything.
 */
export function rebaseCareerForPrestige(career: CareerState, retainedIds: ReadonlySet<string>): CareerState {
  const next: CareerState = { ...career, players: { ...career.players }, milestoneCards: { ...career.milestoneCards }, milestoneCategories: { ...career.milestoneCategories }, growthBase: { ...career.growthBase }, milestoneBase: { ...(career.milestoneBase ?? {}) } };
  const ids = new Set([...career.collectedIds, ...Object.keys(career.players), ...Object.keys(career.milestoneCards), ...Object.keys(career.milestoneCategories), ...Object.keys(career.growthBase)]);
  for (const id of ids) {
    if (retainedIds.has(id)) continue;
    const player = getStarXIPlayer(id);
    const stats = career.players[id];
    delete next.milestoneCards[id];
    // The category follows the catalogue again, like for a card that was never owned.
    if (player) next.milestoneCategories[id] = getMilestoneCategory(player);
    else delete next.milestoneCategories[id];
    if (!stats) continue;
    next.milestoneBase[id] = Object.fromEntries(MILESTONE_METRICS.map((metric) => [metric, Math.floor(stats[metric])])) as MilestoneStats;
    if (player && hasPotential(player)) next.growthBase[id] = { points: Math.floor(stats.points) };
    // The form of the last five matches is a rating bonus as well; the totals stay.
    next.players[id] = { ...stats, recent: [] };
  }
  // Season awards only consider cards still in the club: a discarded card cannot win an award after the Prestige.
  next.seasonPlayers = Object.fromEntries(Object.entries(career.seasonPlayers).filter(([id]) => retainedIds.has(id)));
  return next;
}
