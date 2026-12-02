// AI promotion and relegation in all four home cities (Notion: Dynamischer Auf- und Abstieg für KI-Vereine, P1): the existing tests in
// tests/ai-promotion-relegation.test.ts run on the Bern catalogue; this file runs the same rules on the catalogue of every home city.
// Per city: all 15 own divisions x all 6 final places (one up and one down across each of the 14 boundaries, own club included, the
// real table decides, determinism, input not mutated), forty seasons with random results, and the season state end to end (mid season,
// finished season, save and reload, legacy save).
import assert from "node:assert/strict";
import test from "node:test";
import { SEASON_MODE_MATCHES_PER_SEASON, getSeasonOpponentRating, normalizeSeasonModeState, recordSeasonModeMatch } from "../app/feature-data.ts";
import type { SeasonModeState } from "../app/feature-data.ts";
import { HOME_CITY_IDS, catalogOf } from "../app/home-cities.ts";
import { OWN_CLUB_ID, advanceAiLeagues, normalizeAiLeagues } from "../app/season-leagues.ts";
import { LEAGUE_MEMBERS, defaultAiLeagues, seasonClubsOf } from "../app/travel-geography.ts";

const lcg = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const rollScore = (strength: number, random: () => number) => { let score = 0; const expected = Math.max(0.2, Math.min(3.8, 0.55 + strength * 0.035)); for (let i = 0; i < 5; i++) if (random() < Math.max(0.035, Math.min(0.9, expected / 5))) score++; return score; };
const CITIES = HOME_CITY_IDS as readonly string[];
const members = (division: number, leagues: Record<string, number>, catalog: ReturnType<typeof catalogOf>, own: number) => [...seasonClubsOf(division, leagues, catalog).map((c) => c.id), ...(division === own ? [OWN_CLUB_ID] : [])];
function check(leagues: Record<string, number>, catalog: ReturnType<typeof catalogOf>, own: number, label: string) {
  const all = Array.from({ length: 15 }, (_, i) => members(i + 1, leagues, catalog, own));
  assert.deepEqual(all.map((l) => l.length), new Array(15).fill(LEAGUE_MEMBERS), `${label}: six per league`);
  const flat = all.flat(); assert.equal(new Set(flat).size, flat.length, `${label}: no duplicates`); assert.equal(flat.length, catalog.length + 1, `${label}: nobody lost`);
}

for (const city of CITIES) {
  const catalog = catalogOf(city);
  test(`${city}: every league six, own club place decides, one up and one down per boundary, all tiers and positions`, () => {
    let combos = 0;
    for (let own = 1; own <= 15; own++) {
      const base = defaultAiLeagues(own, catalog); check(base, catalog, own, `${city} d${own} start`);
      for (let place = 1; place <= 6; place++) {
        const ai = members(own, base, catalog, own).filter((id) => id !== OWN_CLUB_ID);
        const order = [...ai]; order.splice(place - 1, 0, OWN_CLUB_ID);
        const before = JSON.stringify(base);
        const run = (seed: number) => advanceAiLeagues({ aiLeagues: base, playerDivision: own, playerLeagueOrder: order, ownClubName: "FC Goal", catalog, ratingOf: getSeasonOpponentRating, rollScore, random: lcg(seed) });
        const result = run(7), again = run(7);
        assert.deepEqual(result, again, `${city} d${own} p${place}: same seed, same result (deterministic)`);
        assert.equal(JSON.stringify(base), before, `${city} d${own} p${place}: the input is not changed`);
        // Boundaries: exactly one up and one down across each of the 14 boundaries, own club included; none across the ends.
        for (let b = 1; b <= 14; b++) {
          assert.equal(result.moves.filter((m) => m.from === b && m.to === b + 1).length, 1, `${city} d${own} p${place}: one up across ${b}/${b + 1}`);
          assert.equal(result.moves.filter((m) => m.from === b + 1 && m.to === b).length, 1, `${city} d${own} p${place}: one down across ${b}/${b + 1}`);
        }
        assert.equal(result.moves.length, 28);
        assert.ok(result.moves.every((m) => Math.abs(m.from - m.to) === 1 && m.from >= 1 && m.to <= 15 && m.to >= 1));
        // The own club's real final place decides its move: first goes up (not in the top league), last goes down (not in the lowest).
        const expected = place === 1 && own < 15 ? own + 1 : place === 6 && own > 1 ? own - 1 : own;
        assert.equal(result.playerDivision, expected, `${city} d${own} p${place}: own club's next division`);
        // The real table of the own league fully decides who moves there: the AI club on top goes up, the AI club at the bottom goes down.
        const topAi = order[0] === OWN_CLUB_ID ? null : order[0], bottomAi = order.at(-1) === OWN_CLUB_ID ? null : order.at(-1)!;
        if (topAi && own < 15) assert.equal(result.aiLeagues[topAi], own + 1, `${city} d${own} p${place}: the AI winner of the own league goes up`);
        if (bottomAi && own > 1) assert.equal(result.aiLeagues[bottomAi], own - 1, `${city} d${own} p${place}: the AI last of the own league goes down`);
        // Middle places stay where they are.
        for (const id of order.slice(1, -1)) if (id !== OWN_CLUB_ID) assert.equal(result.aiLeagues[id], own, `${city} d${own} p${place}: middle club stays`);
        check(result.aiLeagues, catalog, result.playerDivision, `${city} d${own} p${place} after`);
        assert.ok(normalizeAiLeagues(result.aiLeagues, result.playerDivision, catalog), `${city} d${own} p${place}: the result is a valid assignment for the next division`);
        combos++;
      }
    }
    assert.equal(combos, 90);
  });

  test(`${city}: forty seasons with a random own result keep every league at six, no duplicate, no identity change, and replay identically`, () => {
    const play = (seed: number) => {
      const random = lcg(seed); let own = 1 + Math.floor(random() * 15), leagues = defaultAiLeagues(own, catalog); const log: string[] = [];
      for (let season = 0; season < 40; season++) {
        const ai = members(own, leagues, catalog, own).filter((id) => id !== OWN_CLUB_ID); const order = [...ai].sort(() => random() - 0.5); order.splice(Math.floor(random() * 6), 0, OWN_CLUB_ID);
        const r = advanceAiLeagues({ aiLeagues: leagues, playerDivision: own, playerLeagueOrder: order, ownClubName: "FC Goal", catalog, ratingOf: getSeasonOpponentRating, rollScore, random });
        leagues = r.aiLeagues; own = r.playerDivision; check(leagues, catalog, own, `${city} season ${season}`); log.push(`${own}:${r.moves.map((m) => `${m.clubId}>${m.to}`).join(",")}`);
      }
      assert.deepEqual(Object.keys(leagues).sort(), catalog.map((c) => c.id).sort());
      return log.join("|");
    };
    assert.equal(play(11), play(11), "the same seed replays the same forty seasons");
    assert.notEqual(play(11), play(12));
  });

  test(`${city}: end to end through the season state: mid season changes nothing, the finished season moves the leagues, reload keeps them, a legacy save stays`, () => {
    const home = city === "bern" ? undefined : city;
    const start = (division: number): SeasonModeState => normalizeSeasonModeState({ division, highestDivision: division, ...(home ? { homeCity: home } : {}) }, "FC Goal");
    for (const division of [1, 8, 14]) {
      let state = start(division);
      const tableIds = state.table.map((r) => r.id).sort();
      const roundTrip = normalizeSeasonModeState(JSON.parse(JSON.stringify(state)), "FC Goal");
      assert.deepEqual(roundTrip, state, `${city} d${division}: save and reload keep the state`);
      assert.deepEqual(normalizeSeasonModeState(roundTrip, "FC Goal"), roundTrip, "normalizing twice changes nothing");
      // A save without aiLeagues (older game) shows the default league of the catalogue.
      const legacy = JSON.parse(JSON.stringify(state)); delete legacy.aiLeagues;
      assert.deepEqual(normalizeSeasonModeState(legacy, "FC Goal").table.map((r) => r.id).sort(), tableIds, `${city} d${division}: a legacy save keeps its five opponents`);
      const random = lcg(5);
      for (let day = 0; day < SEASON_MODE_MATCHES_PER_SEASON - 1; day++) {
        const before = JSON.stringify(state.aiLeagues ?? null); state = recordSeasonModeMatch(state, 3, 0, "FC Goal", 1000 + day, random).state;
        assert.equal(JSON.stringify(state.aiLeagues ?? null), before, `${city} d${division}: nothing moves before the last match`);
        assert.equal(state.division, division);
      }
      const finished = recordSeasonModeMatch(state, 3, 0, "FC Goal", 9000, random).state;
      if (division < 15) assert.equal(finished.division, division + 1, `${city} d${division}: winning every match goes up`);
      assert.equal(finished.lastAiMoves?.length, 28, `${city} d${division}: 14 up and 14 down in total`); assert.equal(finished.lastAiMoves?.filter((m) => m.clubId !== OWN_CLUB_ID).length, 27, `${city} d${division}: the own club is one of the 28 moves`);
      assert.equal(finished.table.length, 6);
      assert.equal(finished.fixtures?.length, SEASON_MODE_MATCHES_PER_SEASON);
      const reloaded = normalizeSeasonModeState(JSON.parse(JSON.stringify(finished)), "FC Goal");
      assert.deepEqual(reloaded.aiLeagues, finished.aiLeagues, `${city} d${division}: the moved leagues survive saving and reloading`);
      assert.deepEqual(reloaded.table.map((r) => r.id), finished.table.map((r) => r.id));
      // The finished season stays visible and its table is the real one: the own club first with 30 points.
      assert.equal(finished.lastTable[0].id, "club"); assert.equal(finished.lastTable[0].points, 30);
    }
  });
}
