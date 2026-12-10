// Special card growth through a real completed Coop match (Notion 41daff63-6658-812f-8b2e-d96d2e9e0765).
// The server code of the route runs unchanged on an isolated in memory room (the pattern of tests/career-api.test.ts): the room is seeded BEFORE the kickoff
// (Champ Simu fielded with four career points), the match is started with the real `cup-start` and played with the real `cup-tick` / `cup-resume` while the
// clock (Date.now) and the random numbers (Math.random) are controlled. Nothing after the final whistle is written by the test: the points, appearances and OVR
// come from recordMultiplayerSeasonMatch / recordCareerMatch. Host and guest read the same room, before and after a cache reset (the "reload").
// The browser version with two real contexts is tests/browser/special-card-growth-coop.test.ts (fixture: tests/helpers/special-growth-world.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { getTableColumns } from 'drizzle-orm';
import { coopRooms } from '../db/schema.ts';
import { initialGameFeatures, normalizeGameFeatures, setBestStarXI, STAR_XI_PLAYERS, getStarXIPlayer } from '../app/feature-data.ts';
import { emptyPlayerStats, getCareerCard } from '../app/career-data.ts';
import { MULTIPLAYER_PROTOCOL_VERSION } from '../app/multiplayer-protocol.ts';
import type { GameFeatures } from '../app/feature-data.ts';
import type { RoomRow, RoomUpdate } from '../db/index.ts';
import { installLightRoomMocks } from './helpers/light-room-mock.ts';

const { GoalClickerDatabase } = await import('../db/index.ts');
const { POST, GET, clearRoomCacheForTests } = await import('../app/api/multiplayer/route.ts');
const SIMU = 'star-champ-simu', HOST = 'host-player-123', GUEST = 'guest-player-123', CODE = 'GROWTH';
let row: RoomRow;
GoalClickerDatabase.prototype.getRoom = async (code) => code === row.code ? structuredClone(row) : null;
GoalClickerDatabase.prototype.updateRoom = async (code, values: RoomUpdate, conditions = {}) => {
  if (code !== row.code || (conditions.sharedStateVersion !== undefined && conditions.sharedStateVersion !== row.sharedStateVersion) || (conditions.lastPassiveAt !== undefined && conditions.lastPassiveAt !== row.lastPassiveAt)) return null;
  row = { ...row, ...values }; return structuredClone(row);
};
installLightRoomMocks(GoalClickerDatabase);

/** mulberry32: the same sequence for the same seed, so a match is reproducible. */
function seeded(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function room(features: GameFeatures, now: number) {
  const iso = new Date(now).toISOString();
  const defaults = Object.fromEntries(Object.entries(getTableColumns(coopRooms)).map(([k, c]) => [k, c.default ?? null]));
  row = { ...defaults, code: CODE, hostPlayerId: HOST, hostName: 'Host', guestPlayerId: GUEST, guestName: 'Guest', hostLastSeenAt: iso, guestLastSeenAt: iso, lastPassiveAt: iso, updatedAt: iso, sharedFeaturesJson: JSON.stringify(features) } as RoomRow;
}
async function act(action: string, playerId = HOST, extra: Record<string, unknown> = {}) {
  const response = await POST(new Request('http://localhost/api/multiplayer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, code: CODE, playerId, protocol: MULTIPLAYER_PROTOCOL_VERSION, ...extra }) }));
  return { status: response.status, data: await response.json() as { room: { game: { features: GameFeatures } }; error?: string } };
}
async function view(playerId: string) {
  const response = await GET(new Request(`http://localhost/api/multiplayer?code=${CODE}&playerId=${playerId}&protocol=${MULTIPLAYER_PROTOCOL_VERSION}`));
  assert.equal(response.status, 200);
  return (await response.json() as { room: { game: { features: GameFeatures } } }).room.game.features;
}
/** Eligible, fielded Champ Simu with `relative` points since his growth baseline (`base` points earlier, the legacy case), an ordinary fielded card for the control. */
function seedWorld(now: number, relative: number, base = 0) {
  const f = initialGameFeatures(now);
  const ordinary = STAR_XI_PLAYERS.filter((p) => !p.isCustom && !p.potential && p.cardType !== 'icon').sort((a, b) => a.rating - b.rating).slice(0, 40);
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: [SIMU, ...ordinary.map((p) => p.id)], pinnedPlayerIds: [SIMU] });
  const control = f.starXI.lineupIds.find((id) => id && id !== SIMU)!;
  f.career.players[SIMU] = { ...emptyPlayerStats(), appearances: relative, points: base + relative, minutes: relative * 90, ratedMatches: relative };
  if (base) f.career.growthBase[SIMU] = { points: base };
  f.career.players[control] = { ...emptyPlayerStats(), appearances: 4, points: 4, minutes: 360, ratedMatches: 4 };
  f.nextEventAt = now + 1e12; f.nextVarAt = now + 1e12; f.transferSaga.nextAt = now + 1e12;
  return { features: normalizeGameFeatures(f), control };
}
/** Plays one real Coop season match; only the clock moves between the real API calls. */
async function playMatch(t: { mock: { method: (...a: never[]) => unknown } }, seed: number, relative: number, base = 0) {
  let clock = 1_900_000_000_000 + seed * 100_003; // the match is seeded by its kickoff time, so the "seed" is the kickoff time
  (t.mock.method as (o: object, m: string, f: () => number) => void)(Date, 'now', () => clock);
  const random = Math.random; Math.random = seeded(seed);
  try {
    clearRoomCacheForTests();
    const { features, control } = seedWorld(clock, relative, base);
    room(features, clock);
    const before = JSON.parse(row.sharedFeaturesJson) as GameFeatures;
    const start = await act('cup-start', HOST, { mode: 'season' });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    const kickoff = start.data.room.game.features;
    assert.equal(kickoff.cup.active, true); assert.ok(kickoff.starXI.lineupIds.includes(SIMU), 'Champ Simu is in the starting eleven');
    let last = start.data.room.game.features;
    for (let i = 0; i < 400 && last.cup.active; i++) {
      clock += 4000;
      if (last.cup.matchPaused) { const r = await act('cup-resume'); assert.equal(r.status, 200, JSON.stringify(r.data)); }
      const tick = await act('cup-tick', i % 2 ? GUEST : HOST); assert.equal(tick.status, 200, JSON.stringify(tick.data)); last = tick.data.room.game.features;
    }
    assert.equal(last.cup.active, false, 'the match finished through the real ticks');
    return { before, kickoff, last, control, score: [last.cup.homeScore, last.cup.awayScore] as const, seed };
  } finally { Math.random = random; }
}
const OUTCOME_POINTS = (h: number, a: number) => h === a ? 1 : h > a ? 3 : 0;

test('Coop: Champ Simu with 4 points plays a real draw, becomes 5 points and OVR 81; host and guest read the same, a reload adds nothing', async (t) => {
  let found: Awaited<ReturnType<typeof playMatch>> | undefined;
  for (let seed = 1; seed <= 60 && !found; seed++) { const r = await playMatch(t as never, seed, 4); if (r.score[0] === r.score[1] && !r.last.cup.penaltyEvents.length) found = r; }
  assert.ok(found, 'a seed with a draw after 90 minutes exists within 60 tries'); const { before, kickoff, last, control } = found!;
  const simuBefore = getStarXIPlayer(SIMU)!, kickoffCard = getCareerCard(before.career, simuBefore).growth!;
  assert.equal(kickoffCard.points, 4); assert.equal(kickoffCard.rating, 80); assert.equal(kickoff.cup.careerGrowth?.[SIMU], 0, 'the match is played at 80');
  assert.equal(last.career.players[SIMU].points, 5, '4 + 1 draw point'); assert.equal(last.career.players[SIMU].appearances, 5);
  const after = getCareerCard(last.career, getStarXIPlayer(SIMU)!).growth!;
  assert.equal(after.points, 5); assert.equal(after.levels, 1); assert.equal(after.rating, 81); assert.equal(after.pointsToNext, 5);
  assert.deepEqual(last.career.milestoneCards[SIMU] ?? [], [], 'special growth, no standard milestone card');
  assert.deepEqual(last.career.growthBase[SIMU], before.career.growthBase[SIMU] ?? { points: 0 }, 'growthBase untouched');
  assert.equal(last.career.players[control].points, 5, 'an ordinary card gets the same result points'); assert.equal(last.career.players[control].appearances, 5);
  assert.equal(last.career.processedMatchIds.length, 1);
  // Host and guest see the same, a reset of the server cache (reload) and repeated ticks add nothing.
  const readings = [] as number[];
  for (const reset of [false, true, false]) { if (reset) clearRoomCacheForTests(); for (const id of [HOST, GUEST]) { const f = await view(id); readings.push(f.career.players[SIMU].points); assert.equal(f.career.processedMatchIds.length, 1); assert.equal(getCareerCard(f.career, getStarXIPlayer(SIMU)!).growth!.rating, 81); } }
  for (let i = 0; i < 3; i++) await act('cup-tick', i % 2 ? GUEST : HOST);
  assert.deepEqual(readings, [5, 5, 5, 5, 5, 5]); assert.equal(JSON.parse(row.sharedFeaturesJson).career.players[SIMU].points, 5);
  // The next kickoff plays at 81.
  const next = JSON.parse(row.sharedFeaturesJson) as GameFeatures; assert.equal(getCareerCard(next.career, getStarXIPlayer(SIMU)!).growth!.rating, 81);
  console.log(`# coop draw: seed ${found!.seed}, score ${found!.score.join(':')}`);
});

test('Coop: a win adds 3 (4 to 7, OVR 81), a loss adds 0, a legacy growth baseline counts only the points since the baseline', async (t) => {
  const seen = new Map<string, Awaited<ReturnType<typeof playMatch>>>();
  for (let seed = 1; seed <= 80 && seen.size < 3; seed++) { const r = await playMatch(t as never, seed, 4); const k = r.score[0] === r.score[1] ? 'draw' : r.score[0] > r.score[1] ? 'win' : 'loss'; if (!r.last.cup.penaltyEvents.length && !seen.has(k)) seen.set(k, r); }
  assert.ok(seen.has('win'), 'a win occurs');
  for (const [kind, r] of seen) { const expected = 4 + OUTCOME_POINTS(r.score[0], r.score[1]); assert.equal(r.last.career.players[SIMU].points, expected, `${kind} ${r.score.join(':')}`); assert.equal(getCareerCard(r.last.career, getStarXIPlayer(SIMU)!).growth!.rating, 80 + Math.floor(expected / 5)); assert.deepEqual(r.last.career.milestoneCards[SIMU] ?? [], []); }
  // Legacy: growthBase 50, total 54 = 4 since the baseline. A draw gives 55 total, 5 since the baseline, 81.
  let legacy: Awaited<ReturnType<typeof playMatch>> | undefined;
  for (let seed = 1; seed <= 60 && !legacy; seed++) { const r = await playMatch(t as never, seed, 4, 50); if (r.score[0] === r.score[1] && !r.last.cup.penaltyEvents.length) legacy = r; }
  assert.ok(legacy); const g = getCareerCard(legacy!.last.career, getStarXIPlayer(SIMU)!).growth!;
  assert.equal(legacy!.before.career.players[SIMU].points, 54); assert.equal(legacy!.last.career.players[SIMU].points, 55); assert.deepEqual(legacy!.last.career.growthBase[SIMU], { points: 50 });
  assert.equal(g.points, 5); assert.equal(g.rating, 81);
  console.log(`# coop outcomes: ${[...seen].map(([k, r]) => `${k} seed ${r.seed} ${r.score.join(':')}`).join(', ')}; legacy draw seed ${legacy!.seed}`);
});
