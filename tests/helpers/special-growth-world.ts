// Shared fixture of the special card growth tests (Notion 41daff63-6658-812f-8b2e-d96d2e9e0765): an eligible, fielded Champ Simu with a number of
// career points BEFORE the kickoff, and an in memory Coop room on which the unchanged route code plays a whole season match with the real actions
// (cup-start, cup-tick, cup-resume). The match is seeded by its kickoff time (not by Math.random), so a kickoff time is a reproducible match.
import assert from 'node:assert/strict';
import { getTableColumns } from 'drizzle-orm';
import { coopRooms } from '../../db/schema.ts';
import { initialGameFeatures, normalizeGameFeatures, setBestStarXI, STAR_XI_PLAYERS } from '../../app/feature-data.ts';
import { emptyPlayerStats } from '../../app/career-data.ts';
import { MULTIPLAYER_PROTOCOL_VERSION } from '../../app/multiplayer-protocol.ts';
import type { GameFeatures } from '../../app/feature-data.ts';
import type { RoomRow, RoomUpdate } from '../../db/index.ts';
import { installLightRoomMocks } from './light-room-mock.ts';

export const SIMU = 'star-champ-simu', HOST = 'host-player-123', GUEST = 'guest-player-123', CODE = 'GROWTH';
const { GoalClickerDatabase } = await import('../../db/index.ts');
const { POST, GET, clearRoomCacheForTests } = await import('../../app/api/multiplayer/route.ts');
let row: RoomRow;
GoalClickerDatabase.prototype.getRoom = async (code) => code === row.code ? structuredClone(row) : null;
GoalClickerDatabase.prototype.updateRoom = async (code, values: RoomUpdate, conditions = {}) => {
  if (code !== row.code || (conditions.sharedStateVersion !== undefined && conditions.sharedStateVersion !== row.sharedStateVersion) || (conditions.lastPassiveAt !== undefined && conditions.lastPassiveAt !== row.lastPassiveAt)) return null;
  row = { ...row, ...values }; return structuredClone(row);
};
installLightRoomMocks(GoalClickerDatabase);

export const currentRow = () => row;
export { clearRoomCacheForTests };
export function room(features: GameFeatures, now: number) {
  const iso = new Date(now).toISOString();
  const defaults = Object.fromEntries(Object.entries(getTableColumns(coopRooms)).map(([k, c]) => [k, c.default ?? null]));
  row = { ...defaults, code: CODE, hostPlayerId: HOST, hostName: 'Host', guestPlayerId: GUEST, guestName: 'Guest', hostLastSeenAt: iso, guestLastSeenAt: iso, lastPassiveAt: iso, updatedAt: iso, sharedFeaturesJson: JSON.stringify(features) } as RoomRow;
}
export async function act(action: string, playerId = HOST, extra: Record<string, unknown> = {}) {
  const response = await POST(new Request('http://localhost/api/multiplayer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, code: CODE, playerId, protocol: MULTIPLAYER_PROTOCOL_VERSION, ...extra }) }));
  return { status: response.status, data: await response.json() as { room: { game: { features: GameFeatures } }; error?: string } };
}
export async function view(playerId: string) {
  const response = await GET(new Request(`http://localhost/api/multiplayer?code=${CODE}&playerId=${playerId}&protocol=${MULTIPLAYER_PROTOCOL_VERSION}`));
  assert.equal(response.status, 200);
  return (await response.json() as { room: { game: { features: GameFeatures } } }).room.game.features;
}
/** Eligible, fielded Champ Simu with `relative` points since his growth baseline (`base` points earlier, the legacy case), an ordinary fielded card for the control. */
export function seedWorld(now: number, relative: number, base = 0) {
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
/** Plays one real Coop season match in memory from `kickoff` (ms); only the clock moves between the real API calls. */
export async function playRoomMatch(kickoff: number, relative: number, base = 0) {
  let clock = kickoff;
  const realNow = Date.now; Date.now = () => clock;
  try {
    clearRoomCacheForTests();
    const { features, control } = seedWorld(clock, relative, base);
    room(features, clock);
    const before = JSON.parse(row.sharedFeaturesJson) as GameFeatures;
    const start = await act('cup-start', HOST, { mode: 'season' });
    assert.equal(start.status, 200, JSON.stringify(start.data));
    const kick = start.data.room.game.features;
    assert.equal(kick.cup.active, true); assert.ok(kick.starXI.lineupIds.includes(SIMU), 'Champ Simu is in the starting eleven');
    let last = kick;
    for (let i = 0; i < 400 && last.cup.active; i++) {
      clock += 4000;
      if (last.cup.matchPaused) { const r = await act('cup-resume'); assert.equal(r.status, 200, JSON.stringify(r.data)); }
      const tick = await act('cup-tick', i % 2 ? GUEST : HOST); assert.equal(tick.status, 200, JSON.stringify(tick.data)); last = tick.data.room.game.features;
    }
    assert.equal(last.cup.active, false, 'the match finished through the real ticks');
    return { before, kickoffFeatures: kick, last, control, score: [last.cup.homeScore, last.cup.awayScore] as const, kickoff, shootout: last.cup.penaltyEvents.length > 0 };
  } finally { Date.now = realNow; }
}
export const isDraw = (r: { score: readonly [number, number]; shootout: boolean }) => r.score[0] === r.score[1] && !r.shootout;
