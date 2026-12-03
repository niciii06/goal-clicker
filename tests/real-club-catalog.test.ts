// Owner rule of 16 November 2026: fictional AI clubs may only START in the lowest league (Liga 15); every other league
// starts with real clubs under their official names. This file covers the world league (done) and keeps the rest of
// the work visible as an exact backlog that can only shrink (docs/real-club-catalog.md).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { HOME_CITIES, HOME_CITY_IDS, catalogOf, worldCatalog } from "../app/home-cities.ts";
import routes from "../app/travel-route-cache.ts";
import { STATIONS, journeyCandidates } from "../app/journey-routing.ts";
import { OWN_CLUB_ID, advanceAiLeagues, normalizeAiLeagues } from "../app/season-leagues.ts";
import { LEAGUE_MEMBERS, SEASON_CLUBS, VENUES, defaultAiLeagues, seasonClubsOf, venueForClubName } from "../app/travel-geography.ts";
import { matchColours } from "../app/match-colours.ts";
import { planJourney } from "../app/journey-routing.ts";

/** The six clubs of the world league: stable id (minted for the old parody names), official name, catalogue ground. */
const WORLD_LEAGUE = [
  ["world-real-madreto", "Real Madrid CF", "madrid"],
  ["world-fc-barceloneta", "FC Barcelona", "barcelona"],
  ["world-liverpuhl-fc", "Liverpool FC", "liverpool"],
  ["world-manchester-cite", "Manchester City", "city"],
  ["world-bayern-muenchan", "FC Bayern München", "munich"],
  ["world-paris-saint-german", "Paris Saint-Germain", "paris"],
] as const;
const PARODY = /Madreto|Barceloneta|Liverpuhl|Manchester Cité|Münchan|Saint German/;

test("the world league has six real clubs with official names in all four home cities; ids and grounds are the old ones", () => {
  for (const city of HOME_CITY_IDS) {
    const league = worldCatalog(city).filter((club) => club.league === 1);
    assert.deepEqual(league.map((club) => club.id).sort(), WORLD_LEAGUE.map(([id]) => id).sort(), city);
    for (const [id, name, ground] of WORLD_LEAGUE) {
      const club = league.find((item) => item.id === id)!;
      assert.equal(club.name, name, `${city} ${id}`);
      assert.ok(!club.fictional, `${city} ${id} is a real club`);
      assert.equal(club.venue, VENUES[ground], `${city} ${id} keeps its audited catalogue ground (no new coordinates)`);
    }
    assert.ok(!worldCatalog(city).some((club) => PARODY.test(club.name)), `no parody name left in the ${city} catalogue`);
  }
});

/**
 * Fictional clubs outside the lowest league that are still in the initial catalogues, per city and league. This is the
 * remaining work of the real club rule: the numbers may only go down (replace a club, lower the number). Liga 15 is
 * allowed to be fictional and is not counted.
 */
const BACKLOG: Record<string, Record<number, number>> = {
  bern: {},
  zurich: { 8: 6, 9: 6, 10: 5, 11: 5, 12: 6, 13: 4, 14: 5 },
  basel: { 8: 5, 9: 4, 10: 6, 11: 5, 13: 2, 14: 2 },
  geneve: { 8: 6, 9: 5, 10: 6, 11: 5, 12: 5, 13: 6, 14: 4 },
};
test("fictional clubs outside Liga 15 are only the documented backlog, and the world league is not part of it", () => {
  for (const city of HOME_CITY_IDS) {
    const counts: Record<number, number> = {};
    for (const club of worldCatalog(city)) if (club.fictional && club.league < 15) counts[club.league] = (counts[club.league] ?? 0) + 1;
    assert.deepEqual(counts, BACKLOG[city], city);
    assert.equal(counts[1] ?? 0, 0, "the world league has no fictional club");
  }
});

test("every world has 15 leagues with six clubs (five in the lowest league), none twice", () => {
  for (const city of HOME_CITY_IDS) {
    const catalog = worldCatalog(city);
    assert.equal(catalog.length, 89);
    assert.equal(new Set(catalog.map((club) => club.id)).size, 89, `${city}: ids are unique`);
    for (let league = 1; league <= 15; league++) {
      const clubs = catalog.filter((club) => club.league === league);
      assert.equal(clubs.length, league === 15 ? 5 : 6, `${city} league ${league}`);
      assert.equal(new Set(clubs.map((club) => club.name)).size, clubs.length, `${city} league ${league}: no duplicate name`);
    }
  }
});

test("old saved league assignments stay valid: same ids, defaults reproduce in every city, old club names still find their ground", () => {
  for (const city of HOME_CITY_IDS) {
    const catalog = catalogOf(city);
    for (let division = 1; division <= 15; division++) {
      const defaults = defaultAiLeagues(division, catalog);
      assert.deepEqual(normalizeAiLeagues(defaults, division, catalog), defaults, `${city} division ${division}`);
      // A save that stored the world league under the old ids: the world clubs are in division 15 (or 14 for the sixth).
      for (const [id] of WORLD_LEAGUE) assert.ok(id in defaults, `${city}: ${id} is still keyed`);
    }
  }
  // A saved table or journey may still carry a parody name; it resolves to the same audited ground as the official name.
  for (const [oldName, officialName, ground] of [["Real Madreto", "Real Madrid CF", "madrid"], ["FC Barceloneta", "FC Barcelona", "barcelona"], ["Liverpuhl FC", "Liverpool FC", "liverpool"], ["Manchester Cité", "Manchester City", "city"], ["Bayern Münchan", "FC Bayern München", "munich"], ["Paris Saint German", "Paris Saint-Germain", "paris"]] as const) {
    assert.equal(venueForClubName(oldName, 15, 1), VENUES[ground], oldName);
    assert.equal(venueForClubName(officialName, 15, 1), VENUES[ground], officialName);
  }
  // The kits follow the official names as they did the parody names.
  assert.equal(matchColours("Real Madrid CF", "#000000", false).opponent, matchColours("Real Madreto", "#000000", false).opponent);
  assert.equal(matchColours("Manchester City", "#000000", false).opponent, matchColours("Manchester Cité", "#000000", false).opponent);
});

test("promotion and relegation are unchanged: one up and one down per boundary in every city, real clubs keep id and official name, a Liga 15 club may rise", () => {
  const ratingOf = (_division: number, index: number) => 100 - index * 12;
  const rollScore = (strength: number) => (strength > 0 ? 2 : 0);
  for (const city of HOME_CITY_IDS) {
    const catalog = catalogOf(city);
    let aiLeagues = defaultAiLeagues(8, catalog);
    let division = 8;
    const lowest = seasonClubsOf(1, aiLeagues, catalog)[0];
    let seenLowestClubUp = false;
    for (let season = 0; season < 3; season++) {
      const members = seasonClubsOf(division, aiLeagues, catalog).map((club) => club.id);
      const result = advanceAiLeagues({ aiLeagues, playerDivision: division, playerLeagueOrder: [OWN_CLUB_ID, ...members], ownClubName: "FC Goal", catalog, ratingOf, rollScore, random: () => 0.5 });
      assert.equal(result.moves.length, 28, `${city} season ${season}: 14 boundaries, one up and one down`);
      for (let boundary = 1; boundary <= 14; boundary++) {
        assert.equal(result.moves.filter((move) => move.from === boundary && move.to === boundary + 1).length, 1, `${city} up ${boundary}`);
        assert.equal(result.moves.filter((move) => move.from === boundary + 1 && move.to === boundary).length, 1, `${city} down ${boundary}`);
      }
      const official = new Map<string, string>(WORLD_LEAGUE.map(([id, name]) => [id, name]));
      for (const move of result.moves) if (official.has(move.clubId)) assert.equal(move.name, official.get(move.clubId), "a moving world club carries its official name");
      if (result.moves.some((move) => move.clubId === lowest.id && move.from === 1 && move.to === 2)) { seenLowestClubUp = true; assert.equal(catalog.find((club) => club.id === lowest.id)!.name, lowest.name, "name and identity stay after the rise"); }
      aiLeagues = result.aiLeagues; division = result.playerDivision;
      assert.ok(normalizeAiLeagues(aiLeagues, division, catalog), `${city} season ${season}: a valid assignment, six per league`);
      for (let d = 1; d <= 15; d++) assert.equal(seasonClubsOf(d, aiLeagues, catalog).length + (d === division ? 1 : 0), LEAGUE_MEMBERS);
    }
    assert.ok(seenLowestClubUp, `${city}: the best Liga 15 club (fictional or real) rises normally`);
  }
  assert.equal(SEASON_CLUBS.filter((club) => club.league === 1).length, 6);
});

// ---- FC Heimberg replaces the fictional sixth club of Liga 12 in the Bern world (first verified regional slot).
// Evidence: FVBJ ground listing "Waldgarten" (Hauptplatz natural grass 96 x 61 m, floodlights, training pitch 84 x 42 m, club at
// Schützenstrasse 73), swisstopo address register (Schützenstrasse 73, 3627 Heimberg at 46.79110, 7.59736), OpenStreetMap soccer pitch way 93077552.
const HEIMBERG_ID = "extra-12-fc-worblental-rangers";
/** Corners of OpenStreetMap way 93077552 (lat, lon). */
const HEIMBERG_PITCH: [number, number][] = [[46.7912046, 7.5974467], [46.7913326, 7.5982535], [46.7904685, 7.5985459], [46.7903405, 7.5977392]];
const METRES = (lat: number) => ({ y: 111320, x: 111320 * Math.cos((lat * Math.PI) / 180) });
const inPolygon = (lat: number, lon: number, polygon: [number, number][]) => polygon.some((_, i) => {
  const [aLat, aLon] = polygon[i], [bLat, bLon] = polygon[(i + 1) % polygon.length];
  return (aLat > lat) !== (bLat > lat) && lon < ((bLon - aLon) * (lat - aLat)) / (bLat - aLat) + aLon;
}) && polygon.filter((_, i) => { const [aLat, aLon] = polygon[i], [bLat, bLon] = polygon[(i + 1) % polygon.length]; return (aLat > lat) !== (bLat > lat) && lon < ((bLon - aLon) * (lat - aLat)) / (bLat - aLat) + aLon; }).length % 2 === 1;
const metresBetween = (a: [number, number], b: [number, number]) => { const m = METRES(a[0]); return Math.hypot((a[0] - b[0]) * m.y, (a[1] - b[1]) * m.x); };

test("FC Heimberg is the real sixth club of Liga 12 in Bern: old id, real name, no longer fictional, no other club of that name", () => {
  const bern = worldCatalog("bern");
  const club = bern.find((item) => item.id === HEIMBERG_ID)!;
  assert.ok(club, "the id of the old fictional club is kept");
  assert.equal(club.name, "FC Heimberg");
  assert.equal(club.league, 12);
  assert.ok(!club.fictional);
  assert.equal(bern.filter((item) => item.name === "FC Heimberg").length, 1);
  assert.equal(bern.filter((item) => item.league === 12).length, 6);
  assert.ok(!bern.some((item) => item.name === "FC Worblental Rangers"));
});

test("FC Heimberg ground: the point lies inside the mapped main pitch, the pitch matches the FVBJ size, the address and the public road are next to it", () => {
  const venue = worldCatalog("bern").find((item) => item.id === HEIMBERG_ID)!.venue;
  assert.equal(venue.verification, "stadium");
  assert.equal(venue.address, "Schützenstrasse 73");
  assert.equal(venue.postalCode, "3627");
  assert.equal(venue.coordinateSource, "https://www.openstreetmap.org/way/93077552");
  assert.ok(inPolygon(venue.lat, venue.lon, HEIMBERG_PITCH), "inside the pitch polygon");
  // Size of the mapped pitch (smallest rectangle) against the FVBJ Hauptplatz 96 x 61 m: the map includes about 1.5 m run-off on each side.
  const mid = METRES(venue.lat);
  const points = HEIMBERG_PITCH.map(([lat, lon]) => ({ x: lon * mid.x, y: lat * mid.y }));
  let best = { area: Infinity, length: 0, width: 0 };
  for (let degrees = 0; degrees < 180; degrees += 0.5) {
    const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180);
    const us = points.map((p) => p.x * c + p.y * s), vs = points.map((p) => -p.x * s + p.y * c);
    const w = Math.max(...us) - Math.min(...us), h = Math.max(...vs) - Math.min(...vs);
    if (w * h < best.area) best = { area: w * h, length: Math.max(w, h), width: Math.min(w, h) };
  }
  assert.ok(best.length >= 96 && best.length <= 101, `length ${best.length.toFixed(1)}`);
  assert.ok(best.width >= 61 && best.width <= 66, `width ${best.width.toFixed(1)}`);
  assert.ok(best.area >= 3500, "full size pitch");
  // Address Schützenstrasse 73 (swisstopo address register) and the public road in front of the ground (OSRM nearest road: Schützenstrasse).
  assert.ok(metresBetween([venue.lat, venue.lon], [46.79110, 7.59736]) < 80, "the club address is next to the pitch");
  assert.ok(metresBetween([venue.lat, venue.lon], [46.791334, 7.597882]) < 80, "the public road endpoint is next to the pitch");
});

test("FC Heimberg: old saved league assignments and journeys keep working, the old club name still finds its old ground, the journey ends at the new ground", () => {
  const catalog = catalogOf("bern");
  const defaults = defaultAiLeagues(8, catalog);
  assert.ok(HEIMBERG_ID in defaults, "the id is still keyed");
  assert.deepEqual(normalizeAiLeagues(defaults, 8, catalog), defaults);
  assert.equal(defaults[HEIMBERG_ID], 16 - 12, "still in the division of the old club (Liga 12)");
  const oldGround = venueForClubName("FC Worblental Rangers", 12, 0, catalog);
  const club = catalog.find((item) => item.id === HEIMBERG_ID)!;
  assert.notEqual(oldGround, club.venue, "a saved table that still carries the old name keeps its old ground");
  assert.equal(oldGround, catalog.find((item) => item.league === 12 && item.id !== HEIMBERG_ID)!.venue);
  assert.equal(venueForClubName("FC Heimberg", 12, 0, catalog), club.venue);
  const plan = planJourney(club.venue);
  const last = plan.segments.at(-1)!.points.at(-1)!;
  assert.ok(metresBetween([last.lat, last.lon], [club.venue.lat, club.venue.lon]) < 100, "the journey ends at the ground");
});

// ---- FC Stettlen 08 replaces the fictional sixth club of Liga 11 in the Bern world.
// Evidence: the club's own page (Spieltag) says the home games are played "auf dem Naturrasen beim Schulhaus in Walkringen"
// (training is in Stettlen, a different place). swisstopo: school area Primar and Sekundarschule Walkringen at 46.94925, 7.61889,
// address Dornistrasse 10, 3512 Walkringen. The only soccer pitch of Walkringen in OpenStreetMap is way 318117223.
const STETTLEN_ID = "extra-11-fc-g-rbetal-kickers";
const STETTLEN_PITCH: [number, number][] = [[46.9492003, 7.6194637], [46.9497349, 7.6197936], [46.9500671, 7.6186215], [46.9495243, 7.6183077]];

test("FC Stettlen 08 is the real sixth club of Liga 11 in Bern: old id, real name, no longer fictional, one club of that name", () => {
  const bern = worldCatalog("bern");
  const club = bern.find((item) => item.id === STETTLEN_ID)!;
  assert.ok(club, "the id of the old fictional club is kept");
  assert.equal(club.name, "FC Stettlen 08");
  assert.equal(club.league, 11);
  assert.ok(!club.fictional);
  assert.equal(bern.filter((item) => item.name === "FC Stettlen 08").length, 1);
  assert.equal(bern.filter((item) => item.league === 11).length, 6);
  assert.ok(!bern.some((item) => item.name === "FC Gürbetal Kickers"));
});

test("FC Stettlen 08 ground: the point lies inside the only mapped pitch of Walkringen, next to the school address and the public road", () => {
  const venue = worldCatalog("bern").find((item) => item.id === STETTLEN_ID)!.venue;
  assert.equal(venue.verification, "stadium");
  assert.equal(venue.city, "Walkringen", "the home games are in Walkringen, not in Stettlen");
  assert.equal(venue.address, "Dornistrasse 10");
  assert.equal(venue.postalCode, "3512");
  assert.equal(venue.coordinateSource, "https://www.openstreetmap.org/way/318117223");
  assert.ok(inPolygon(venue.lat, venue.lon, STETTLEN_PITCH), "inside the pitch polygon");
  const mid = METRES(venue.lat);
  const points = STETTLEN_PITCH.map(([lat, lon]) => ({ x: lon * mid.x, y: lat * mid.y }));
  let best = { area: Infinity, length: 0, width: 0 };
  for (let degrees = 0; degrees < 180; degrees += 0.5) {
    const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180);
    const us = points.map((p) => p.x * c + p.y * s), vs = points.map((p) => -p.x * s + p.y * c);
    const w = Math.max(...us) - Math.min(...us), h = Math.max(...vs) - Math.min(...vs);
    if (w * h < best.area) best = { area: w * h, length: Math.max(w, h), width: Math.min(w, h) };
  }
  assert.ok(best.area >= 3500 && best.length >= 90 && best.width >= 55, `full size pitch ${best.length.toFixed(1)} x ${best.width.toFixed(1)}`);
  assert.ok(metresBetween([venue.lat, venue.lon], [46.94925, 7.61889]) < 80, "the school area (swisstopo) is next to the pitch");
  assert.ok(metresBetween([venue.lat, venue.lon], [46.949452, 7.618341]) < 80, "the road endpoint of the route is next to the pitch");
});

test("all verified replacements together: ids and names unique, six clubs per league, old names keep their old grounds, journeys end at the new grounds", () => {
  const catalog = catalogOf("bern");
  assert.equal(new Set(catalog.map((club) => club.id)).size, catalog.length);
  assert.equal(new Set(catalog.map((club) => club.name)).size, catalog.length);
  for (const league of [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) assert.equal(catalog.filter((club) => club.league === league).length, 6, `league ${league}`);
  const replaced = [
    [YVERDON_ID, "Yverdon Sport FC", 4, "FC Alpenfestung"],
    [WIL_ID, "FC Wil 1900", 5, "FC Gotthard Murmeltiere"],
    [RAPPERSWIL_ID, "FC Rapperswil-Jona", 6, "FC Léman Mouettes"],
    [LOCARNO_ID, "FC Locarno", 7, "FC Zürisee Böötler"],
    [ORPUND_ID, "FC Orpund Safnern", 8, "FC Röstigraben United"],
    [ITTIGEN_ID, "SC Ittigen", 14, "FC Aarefüchse Bern"],
    [HEIMBERG_ID, "FC Heimberg", 12, "FC Worblental Rangers"],
    [STETTLEN_ID, "FC Stettlen 08", 11, "FC Gürbetal Kickers"],
    [OBERDIESSBACH_ID, "FC Oberdiessbach", 9, "FC Seeland Hechte"],
    [GROSSHOECHSTETTEN_ID, "FC Grosshöchstetten-Schlosswil", 10, "FC Emmental Käsekicker"],
    [GOLDSTERN_ID, "FC Goldstern", 13, "SC Marzili Bern"],
  ] as const;
  for (const [id, name, league, oldName] of replaced) {
    const club = catalog.find((item) => item.id === id)!;
    assert.equal(club.name, name);
    assert.equal(club.league, league);
    assert.ok(!club.fictional, name);
    assert.equal(defaultAiLeagues(1, catalog)[id], 16 - league, `${name}: same division as the old club (own league below, so the sixth club of the own league rule does not apply)`);
    const last = planJourney(club.venue).segments.at(-1)!.points.at(-1)!;
    assert.ok(metresBetween([last.lat, last.lon], [club.venue.lat, club.venue.lon]) < 100, `${name}: the journey ends at the ground`);
    // A saved table or journey that still carries the old name keeps the old ground of that league.
    assert.equal(venueForClubName(oldName, league, 0, catalog), catalog.find((item) => item.league === league && !replaced.some(([other]) => other === item.id))!.venue, oldName);
    assert.equal(venueForClubName(name, league, 0, catalog), club.venue, name);
  }
  // The shared slots (Liga 4 to 7) change in every world, the Bern slots only in Bern.
  for (const city of HOME_CITY_IDS) {
    const names = worldCatalog(city).map((club) => club.name);
    for (const [id, name] of replaced) assert.equal(names.includes(name), id === YVERDON_ID || id === WIL_ID || id === RAPPERSWIL_ID || id === LOCARNO_ID || city === "bern", `${city}: ${name}`);
    assert.equal(new Set(worldCatalog(city).map((club) => club.id)).size, worldCatalog(city).length, `${city}: ids unique`);
  }
});

// ---- FC Oberdiessbach (Liga 9) and FC Grosshöchstetten-Schlosswil (Liga 10) in the Bern world.
// Evidence: FVBJ ground listings (Work, 23 November 2026). Leimen: natural grass main field 100 x 64 m, synthetic field 90 x 57.6 m,
// Helisbühlstrasse. Arniacher: main field 100 x 64 m. The mapped pitches are larger by the run-off the map includes (about 3 m per side).
const OBERDIESSBACH_ID = "extra-9-fc-seeland-hechte";
const GROSSHOECHSTETTEN_ID = "extra-10-fc-emmental-k-sekicker";
/** Corners of OpenStreetMap way 208125381 (grass, Leimen) and way 185813961 (grass, Arniacher). */
const OBERDIESSBACH_PITCH: [number, number][] = [[46.8326755, 7.6158545], [46.8321609, 7.6170332], [46.8316364, 7.6165431], [46.8321508, 7.6153657]];
const GROSSHOECHSTETTEN_PITCH: [number, number][] = [[46.9117204, 7.6312431], [46.9107678, 7.6312969], [46.9107821, 7.6322165], [46.9117413, 7.6321749]];
const minRectangle = (polygon: [number, number][]) => {
  const mid = METRES(polygon[0][0]);
  const points = polygon.map(([lat, lon]) => ({ x: lon * mid.x, y: lat * mid.y }));
  let best = { area: Infinity, length: 0, width: 0 };
  for (let degrees = 0; degrees < 180; degrees += 0.5) {
    const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180);
    const us = points.map((p) => p.x * c + p.y * s), vs = points.map((p) => -p.x * s + p.y * c);
    const w = Math.max(...us) - Math.min(...us), h = Math.max(...vs) - Math.min(...vs);
    if (w * h < best.area) best = { area: w * h, length: Math.max(w, h), width: Math.min(w, h) };
  }
  return best;
};

test("FC Oberdiessbach and FC Grosshöchstetten-Schlosswil are real clubs in their slots, with the old ids and no duplicates", () => {
  const bern = worldCatalog("bern");
  for (const [id, name, league] of [[OBERDIESSBACH_ID, "FC Oberdiessbach", 9], [GROSSHOECHSTETTEN_ID, "FC Grosshöchstetten-Schlosswil", 10]] as const) {
    const club = bern.find((item) => item.id === id)!;
    assert.ok(club, `${name}: the id of the old fictional club is kept`);
    assert.equal(club.name, name);
    assert.equal(club.league, league);
    assert.ok(!club.fictional);
    assert.equal(bern.filter((item) => item.name === name).length, 1);
  }
  assert.ok(!bern.some((item) => item.name === "FC Seeland Hechte" || item.name === "FC Emmental Käsekicker"));
});

test("Leimen and Arniacher: the points lie inside the mapped main pitches, which match the FVBJ sizes plus the map's run-off; road and address are next to them", () => {
  const bern = worldCatalog("bern");
  const leimen = bern.find((item) => item.id === OBERDIESSBACH_ID)!.venue, arniacher = bern.find((item) => item.id === GROSSHOECHSTETTEN_ID)!.venue;
  for (const [venue, polygon, length, width, source] of [
    [leimen, OBERDIESSBACH_PITCH, 100, 64, "https://www.openstreetmap.org/way/208125381"],
    [arniacher, GROSSHOECHSTETTEN_PITCH, 100, 64, "https://www.openstreetmap.org/way/185813961"],
  ] as const) {
    assert.equal(venue.verification, "stadium");
    assert.equal(venue.coordinateSource, source);
    assert.ok(inPolygon(venue.lat, venue.lon, [...polygon]), `${venue.stadium}: inside the pitch polygon`);
    const best = minRectangle([...polygon]);
    assert.ok(best.length >= length && best.length <= length + 8, `${venue.stadium}: length ${best.length.toFixed(1)}`);
    assert.ok(best.width >= width && best.width <= width + 8, `${venue.stadium}: width ${best.width.toFixed(1)}`);
  }
  // The second pitch at Leimen is the synthetic field (90 x 57.6 m, mapped 95.6 x 63.5 m); the main field is the natural grass one.
  assert.equal(leimen.postalCode, "3672");
  assert.ok(metresBetween([leimen.lat, leimen.lon], [46.83212, 7.61709]) < 80, "Helisbühlstrasse 6a (swisstopo) is next to the pitch");
  assert.ok(metresBetween([leimen.lat, leimen.lon], [46.832562, 7.615532]) < 100, "public road endpoint at Leimen (Thunstrasse)");
  assert.ok(metresBetween([arniacher.lat, arniacher.lon], [46.91203, 7.63131]) < 150, "the field name Arniacher (swisstopo) is next to the pitch");
  assert.ok(metresBetween([arniacher.lat, arniacher.lon], [46.911278, 7.632258]) < 100, "public road endpoint at Arniacher (Gwattbergweg)");
});

// ---- Yverdon Sport FC (Liga 4) and FC Wil 1900 (Liga 5): the first two shared slots, replaced in every world.
// Evidence: Yverdon Sport: Stade Municipal, Rue des Pêcheurs 16, 1400 Yverdon-les-Bains (club page, public parking at the Patinoire);
// swisstopo: building "Stade municipal d'Yverdon-les-Bains" at 46.78357, 6.64639. FC Wil 1900: Lidl Arena in the Sportpark Bergholz,
// the club's artificial turf stadium since 2013/14 (club page); swisstopo: building "Lidl Arena" at 47.45815, 9.03685, and the pitch
// way 581466821 lies inside the OpenStreetMap way that is named Lidl Arena.
const YVERDON_ID = "extra-4-fc-alpenfestung";
const WIL_ID = "extra-5-fc-gotthard-murmeltiere";
/** Corners of OpenStreetMap way 79701353 (Stade Municipal) and way 581466821 (Lidl Arena). */
const YVERDON_PITCH: [number, number][] = [[46.7838649, 6.6469908], [46.783574, 6.6477739], [46.7827414, 6.6471254], [46.7830292, 6.6463433]];
const WIL_PITCH: [number, number][] = [[47.4589841, 9.0363659], [47.4583337, 9.0361509], [47.4581156, 9.0375939], [47.458766, 9.037809]];

test("Yverdon Sport FC and FC Wil 1900 are real clubs in their slots in all four worlds, with the old ids and no duplicates", () => {
  for (const city of HOME_CITY_IDS) {
    const catalog = worldCatalog(city);
    for (const [id, name, league] of [[YVERDON_ID, "Yverdon Sport FC", 4], [WIL_ID, "FC Wil 1900", 5]] as const) {
      const club = catalog.find((item) => item.id === id)!;
      assert.ok(club, `${city} ${name}: the id of the old fictional club is kept`);
      assert.equal(club.name, name);
      assert.equal(club.league, league);
      assert.ok(!club.fictional);
      assert.equal(catalog.filter((item) => item.name === name).length, 1);
    }
    assert.ok(!catalog.some((item) => item.name === "FC Alpenfestung" || item.name === "FC Gotthard Murmeltiere"), city);
  }
});

test("Stade Municipal and Lidl Arena: the points lie inside the mapped stadium pitches, which have stadium size; stadium building, address and road endpoint are next to them", () => {
  const catalog = worldCatalog("bern");
  const yverdon = catalog.find((item) => item.id === YVERDON_ID)!.venue, wil = catalog.find((item) => item.id === WIL_ID)!.venue;
  for (const [venue, polygon, lengths, widths, source] of [
    [yverdon, YVERDON_PITCH, [102, 110], [65, 71], "https://www.openstreetmap.org/way/79701353"],
    [wil, WIL_PITCH, [105, 115], [68, 78], "https://www.openstreetmap.org/way/581466821"],
  ] as const) {
    assert.equal(venue.verification, "stadium");
    assert.equal(venue.coordinateSource, source);
    assert.ok(inPolygon(venue.lat, venue.lon, [...polygon]), `${venue.stadium}: inside the pitch polygon`);
    const best = minRectangle([...polygon]);
    assert.ok(best.length >= lengths[0] && best.length <= lengths[1], `${venue.stadium}: length ${best.length.toFixed(1)}`);
    assert.ok(best.width >= widths[0] && best.width <= widths[1], `${venue.stadium}: width ${best.width.toFixed(1)}`);
  }
  assert.equal(yverdon.address, "Rue des Pêcheurs 16");
  assert.ok(metresBetween([yverdon.lat, yverdon.lon], [46.78357, 6.64639]) < 100, "the Stade Municipal building (swisstopo) is next to the pitch");
  assert.ok(metresBetween([yverdon.lat, yverdon.lon], [46.78309, 6.64602]) < 100, "Rue des Pêcheurs 16 (swisstopo) is next to the pitch");
  assert.ok(metresBetween([yverdon.lat, yverdon.lon], [46.783612, 6.646213]) < 100, "road endpoint of the route: Rue des Pêcheurs");
  assert.ok(metresBetween([wil.lat, wil.lon], [47.45815, 9.03685]) < 80, "the Lidl Arena building (swisstopo) is next to the pitch");
  assert.ok(metresBetween([wil.lat, wil.lon], [47.458705, 9.035941]) < 100, "road endpoint of the route: the stadium car park");
});

// ---- FC Goldstern (Liga 13, Bern). The current men's first team (2. Liga regional) plays its league games on the main pitch of the
// Sportanlage Bremgarten bB (FVBJ ground listing, Kalchackerstrasse, 3047 Bremgarten: exactly one synthetic field of 90.2 x 57.7 m),
// not at the clubhouse Waldruhe. The municipality confirms the public parking of the sports grounds (Parkierungsverordnung 2025).
const GOLDSTERN_ID = "extra-13-sc-marzili-bern";
/** Corners of OpenStreetMap way 72707053, the only artificial turf pitch of the site. */
const GOLDSTERN_PITCH: [number, number][] = [[46.9771363, 7.4333282], [46.9762766, 7.4334089], [46.976313, 7.4342411], [46.9771726, 7.4341604]];

test("FC Goldstern is the real sixth club of Liga 13 in Bern: old id, real name, no longer fictional, one club of that name", () => {
  const bern = worldCatalog("bern");
  const club = bern.find((item) => item.id === GOLDSTERN_ID)!;
  assert.ok(club, "the id of the old fictional club is kept");
  assert.equal(club.name, "FC Goldstern");
  assert.equal(club.league, 13);
  assert.ok(!club.fictional);
  assert.equal(bern.filter((item) => item.name === "FC Goldstern").length, 1);
  assert.ok(!bern.some((item) => item.name === "SC Marzili Bern"));
});

test("FC Goldstern ground: the Bremgarten synthetic pitch, not the clubhouse Waldruhe; size of the FVBJ listing plus run-off; street and parking approach next to it", () => {
  const venue = worldCatalog("bern").find((item) => item.id === GOLDSTERN_ID)!.venue;
  assert.equal(venue.verification, "stadium");
  assert.equal(venue.city, "Bremgarten bei Bern");
  assert.equal(venue.postalCode, "3047");
  assert.equal(venue.coordinateSource, "https://www.openstreetmap.org/way/72707053");
  assert.ok(inPolygon(venue.lat, venue.lon, GOLDSTERN_PITCH), "inside the pitch polygon");
  const best = minRectangle(GOLDSTERN_PITCH);
  assert.ok(best.length >= 90.2 && best.length <= 98.2, `length ${best.length.toFixed(1)}`);
  assert.ok(best.width >= 57.7 && best.width <= 65.7, `width ${best.width.toFixed(1)}`);
  // The Waldruhe pitch in Uettligen (46.9826, 7.4058) is not the ground of the first team.
  assert.ok(metresBetween([venue.lat, venue.lon], [46.982589, 7.4058465]) > 2000, "not the Waldruhe pitch");
  assert.ok(metresBetween([venue.lat, venue.lon], [46.977333, 7.433776]) < 100, "road endpoint of the route: Johanniterstrasse next to the sports grounds parking");
});

// ---- FC Rapperswil-Jona (Liga 6, all worlds). OFV ground listing: main pitch 105 x 68 m; municipality: "Hauptspielfeld mit Zuschauertribüne
// (800 Plätze), Garderobentrakt und Clubraum (FC Rapperswil-Jona)". The municipal site plan (2024, drawn with north at the bottom: the tennis
// courts, the sports hall and the artificial turf field 3 lie opposite to the map) shows it as "Fussballfeld 1" (G1) next to the
// "Fussballstadion, Garderoben". That is OpenStreetMap way 203508979, 7 m from the mapped grandstand (way 220366252). The neighbouring way
// 203509029 (102.4 x 70.6 m) is shorter than the 105 m main pitch and is not it. The club allows no direct access over the Blumenaustrasse:
// the journey ends at the paid public car park at the Grünfeldstrasse.
const RAPPERSWIL_ID = "extra-6-fc-l-man-mouettes";
/** Corners of OpenStreetMap way 203509029, the neighbouring pitch (102.4 m long). */
const RAPPERSWIL_NEIGHBOUR: [number, number][] = [[47.221718, 8.8414558], [47.2217311, 8.8428075], [47.2210999, 8.8428207], [47.2210868, 8.841469]];
/** Corners of OpenStreetMap way 203508979. */
const RAPPERSWIL_PITCH: [number, number][] = [[47.2208534, 8.8407673], [47.2208682, 8.8422925], [47.2201883, 8.8423068], [47.2201735, 8.8407816]];

test("FC Rapperswil-Jona is a real club in Liga 6 of all four worlds, with the old id and no duplicates", () => {
  for (const city of HOME_CITY_IDS) {
    const catalog = worldCatalog(city);
    const club = catalog.find((item) => item.id === RAPPERSWIL_ID)!;
    assert.ok(club, `${city}: the id of the old fictional club is kept`);
    assert.equal(club.name, "FC Rapperswil-Jona");
    assert.equal(club.league, 6);
    assert.ok(!club.fictional);
    assert.equal(catalog.filter((item) => item.name === "FC Rapperswil-Jona").length, 1);
    assert.ok(!catalog.some((item) => item.name === "FC Léman Mouettes"), city);
  }
});

test("Stadion Grünfeld: the point lies in the main pitch next to the grandstand, which is at least 105 x 68 m; the other candidate is too short; the route ends at the legal car park", () => {
  const venue = worldCatalog("bern").find((item) => item.id === RAPPERSWIL_ID)!.venue;
  assert.equal(venue.verification, "stadium");
  assert.equal(venue.coordinateSource, "https://www.openstreetmap.org/way/203508979");
  assert.ok(inPolygon(venue.lat, venue.lon, RAPPERSWIL_PITCH), "inside the pitch polygon");
  const best = minRectangle(RAPPERSWIL_PITCH);
  assert.ok(best.length >= 105 && best.length <= 120, `length ${best.length.toFixed(1)}`);
  assert.ok(best.width >= 68 && best.width <= 80, `width ${best.width.toFixed(1)}`);
  // The mapped grandstand (way 220366252) and the swisstopo building "Stadion Grünfeld" lie at the pitch; way 203509029 is only 102.4 m long.
  assert.ok(metresBetween([venue.lat, venue.lon], [47.220963, 8.841258]) < 80, "the grandstand is next to the pitch");
  assert.ok(metresBetween([venue.lat, venue.lon], [47.22098, 8.84158]) < 80, "the swisstopo building Stadion Grünfeld is next to the pitch");
  const shorter = minRectangle(RAPPERSWIL_NEIGHBOUR);
  assert.ok(shorter.length < 105, "the neighbouring pitch (way 203509029, about 102 m) cannot be the 105 m main pitch");
  // Both routes end at the car park Grünfeldstrasse (parking aisle at 47.22211, 8.844756), not at the restricted Blaubrunnenstrasse south of the pitch.
  const plan = planJourney(venue);
  const road = plan.segments.filter((segment) => segment.mode === "bus").at(-1)!;
  const arrival = road.points.at(-2)!;
  assert.ok(metresBetween([arrival.lat, arrival.lon], [47.22211, 8.844756]) < 40, "the road ends at the car park");
  assert.ok(metresBetween([arrival.lat, arrival.lon], [47.2201, 8.84155]) > 150, "not at the Blaubrunnenstrasse (agricultural access only)");
});

// ---- FC Locarno (Liga 7, all worlds). Club page (fclocarno.ch/societa/stadio) and regional tourism: home games in the Stadio del Lido, main pitch
// 105 x 68 m; the Ticino federation lists Via Respini, "Terreno principale". The OpenStreetMap stadium "Stadio Lido" (way 486867520, with the
// athletics track) contains exactly one soccer pitch, way 278977348; ways 278977344 and 486872270 lie outside it and are the training pitches.
// The mapped polygon (99.9 x 64.4 m) is 5 m shorter than the official size, so it is used for the position only.
const LOCARNO_ID = "extra-7-fc-z-risee-b-tler";
/** Outline of OpenStreetMap way 486867520 (Stadio Lido, stadium with track). */
const LOCARNO_STADIUM: [number, number][] = [[46.1632502, 8.8003488], [46.1632058, 8.8003474], [46.1632036, 8.8003635], [46.1631981, 8.8003778], [46.1631897, 8.8003889], [46.1631794, 8.8003958], [46.1631681, 8.8003976], [46.1631569, 8.8003942], [46.1631469, 8.8003859], [46.1631393, 8.8003734], [46.1631348, 8.8003581], [46.163134, 8.8003462], [46.1630895, 8.8003454], [46.1630893, 8.800325], [46.1630675, 8.8003248], [46.1629143, 8.8003238], [46.1629086, 8.8002724], [46.1624848, 8.8002646], [46.1624123, 8.8002627], [46.1624116, 8.8003185], [46.1623437, 8.800316], [46.162295, 8.8003143], [46.1622382, 8.8003123], [46.1622207, 8.8027023], [46.1622205, 8.8027766], [46.162276, 8.8027768], [46.1630827, 8.8027908], [46.1630828, 8.8027701], [46.1631279, 8.8027696], [46.1631293, 8.802754], [46.163134, 8.8027398], [46.1631416, 8.8027285], [46.1631512, 8.8027211], [46.1631619, 8.8027184], [46.1631728, 8.8027207], [46.1631826, 8.8027278], [46.1631904, 8.802739], [46.1631953, 8.8027532], [46.1631969, 8.8027689], [46.1632421, 8.8027685]];
/** The pitch inside the track (way 278977348) and the two training pitches outside (way 278977344, way 486872270). */
const LOCARNO_PITCH: [number, number][] = [[46.1629725, 8.8008856], [46.162971, 8.8021809], [46.1623944, 8.8021792], [46.162397, 8.800887]];
const LOCARNO_TRAINING: [number, number][][] = [
  [[46.163862, 8.800401], [46.163851, 8.801697], [46.163292, 8.801687], [46.163303, 8.800391]],
  [[46.164063, 8.80187], [46.163381, 8.801865], [46.163378, 8.802748], [46.16406, 8.802752]],
];

test("FC Locarno is a real club in Liga 7 of all four worlds, with the old id and no duplicates", () => {
  for (const city of HOME_CITY_IDS) {
    const catalog = worldCatalog(city);
    const club = catalog.find((item) => item.id === LOCARNO_ID)!;
    assert.ok(club, `${city}: the id of the old fictional club is kept`);
    assert.equal(club.name, "FC Locarno");
    assert.equal(club.league, 7);
    assert.ok(!club.fictional);
    assert.equal(catalog.filter((item) => item.name === "FC Locarno").length, 1);
    assert.ok(!catalog.some((item) => item.name === "FC Zürisee Böötler"), city);
  }
});

test("Stadio del Lido: the point lies in the pitch inside the track, not in the two training pitches; the route ends on a public street at the Viale Respini", () => {
  const venue = worldCatalog("bern").find((item) => item.id === LOCARNO_ID)!.venue;
  assert.equal(venue.verification, "stadium");
  assert.equal(venue.coordinateSource, "https://www.openstreetmap.org/way/278977348");
  assert.ok(inPolygon(venue.lat, venue.lon, LOCARNO_PITCH), "inside the pitch polygon");
  assert.ok(inPolygon(venue.lat, venue.lon, LOCARNO_STADIUM), "inside the stadium outline with the track");
  for (const [index, training] of LOCARNO_TRAINING.entries()) {
    const centre: [number, number] = [training.reduce((n, p) => n + p[0], 0) / 4, training.reduce((n, p) => n + p[1], 0) / 4];
    assert.ok(!inPolygon(centre[0], centre[1], LOCARNO_STADIUM), `training pitch ${index + 1} lies outside the stadium outline`);
    assert.ok(!inPolygon(venue.lat, venue.lon, training), `the point is not in training pitch ${index + 1}`);
  }
  // The mapped pitch is 5 m shorter than 105 x 68 m, but of full size; the point is the pitch centre.
  const best = minRectangle(LOCARNO_PITCH);
  assert.ok(best.length >= 95 && best.length <= 112 && best.width >= 60 && best.width <= 75, `pitch ${best.length.toFixed(1)} x ${best.width.toFixed(1)}`);
  assert.equal(venue.address, "Via Respini");
  // Route end (Via della Posta / Viale al Lido / Viale Gioacchino Respini, public residential streets) and the stadium building (swisstopo).
  const plan = planJourney(venue);
  const arrival = plan.segments.filter((segment) => segment.mode === "bus").at(-1)!.points.at(-2)!;
  assert.ok(metresBetween([arrival.lat, arrival.lon], [46.162161, 8.801525]) < 30, "the road ends at the junction of the public streets");
  assert.ok(metresBetween([venue.lat, venue.lon], [46.16316, 8.80154]) < 80, "the swisstopo building Stadio del Lido is next to the pitch");
});

// ---- SC Ittigen (Liga 14) and FC Orpund Safnern (Liga 8): the last two fictional regional slots of the Bern world.
// Ittigen: club page "Hubelgut: Hier trägt der SC-Ittigen die Heimspiele in den Meisterschaften aus", men's first team in the 3. Liga;
// FVBJ main pitch 96 x 62 m. Orpund: club page (ground "an der Aare in Orpund", 3. Liga men, Garderobeneinteilung Orpund for the home games),
// FVBJ main pitch 99 x 60 m; OpenStreetMap describes way 228514411 as "Aare Hauptplatz FC Orpund", way 228514412 is the "Nebenplatz".
const ITTIGEN_ID = "extra-14-fc-aaref-chse-bern";
const ORPUND_ID = "extra-8-fc-r-stigraben-united";
/** Corners of OpenStreetMap way 26463168 (Hubelgut) and way 228514411 (Aare Hauptplatz). */
const ITTIGEN_PITCH: [number, number][] = [[46.9791342, 7.4559486], [46.9791576, 7.4567811], [46.9782441, 7.4568357], [46.9782265, 7.4560087]];
const ORPUND_PITCH: [number, number][] = [[47.136885, 7.3093583], [47.1371391, 7.3106198], [47.1366013, 7.3108604], [47.1363421, 7.3096015]];

test("SC Ittigen and FC Orpund Safnern are real clubs in the last two Bern slots, with the old ids and no duplicates, in Bern only", () => {
  for (const city of HOME_CITY_IDS) {
    const names = worldCatalog(city).map((item) => item.name);
    for (const name of ["SC Ittigen", "FC Orpund Safnern"]) assert.equal(names.includes(name), city === "bern", `${city}: ${name}`);
  }
  const bern = worldCatalog("bern");
  for (const [id, name, league] of [[ITTIGEN_ID, "SC Ittigen", 14], [ORPUND_ID, "FC Orpund Safnern", 8]] as const) {
    const club = bern.find((item) => item.id === id)!;
    assert.ok(club, `${name}: the id of the old fictional club is kept`);
    assert.equal(club.name, name);
    assert.equal(club.league, league);
    assert.ok(!club.fictional);
    assert.equal(bern.filter((item) => item.name === name).length, 1);
  }
  assert.ok(!bern.some((item) => item.name === "FC Aarefüchse Bern" || item.name === "FC Röstigraben United"));
  assert.equal(bern.filter((item) => item.league < 15 && item.fictional).length, 0, "no fictional club left outside Liga 15 in the Bern world");
});

test("Hubelgut and Aare: the points lie inside the mapped main pitches, which match the FVBJ sizes plus run-off; the routes end on public streets next to them", () => {
  const bern = worldCatalog("bern");
  const hubelgut = bern.find((item) => item.id === ITTIGEN_ID)!.venue, aare = bern.find((item) => item.id === ORPUND_ID)!.venue;
  for (const [venue, polygon, lengths, widths, source] of [
    [hubelgut, ITTIGEN_PITCH, [96, 108], [62, 70], "https://www.openstreetmap.org/way/26463168"],
    [aare, ORPUND_PITCH, [99, 107], [60, 68], "https://www.openstreetmap.org/way/228514411"],
  ] as const) {
    assert.equal(venue.verification, "stadium");
    assert.equal(venue.coordinateSource, source);
    assert.ok(inPolygon(venue.lat, venue.lon, [...polygon]), `${venue.stadium}: inside the pitch polygon`);
    const best = minRectangle([...polygon]);
    assert.ok(best.length >= lengths[0] && best.length <= lengths[1], `${venue.stadium}: length ${best.length.toFixed(1)}`);
    assert.ok(best.width >= widths[0] && best.width <= widths[1], `${venue.stadium}: width ${best.width.toFixed(1)}`);
  }
  // The Aare training pitch (way 228514412, "Nebenplatz") lies 60 m south of the main pitch point.
  assert.ok(metresBetween([aare.lat, aare.lon], [47.136209, 7.310367]) > 40, "not the Nebenplatz");
  assert.ok(metresBetween([hubelgut.lat, hubelgut.lon], [46.9799, 7.45598]) < 200, "Hubelgutstrasse 1 (swisstopo) is next to the pitch");
  assert.ok(metresBetween([hubelgut.lat, hubelgut.lon], [46.97871, 7.457047]) < 100, "road endpoint of the route: Tiefenaustrasse");
  assert.ok(metresBetween([aare.lat, aare.lon], [47.137119, 7.310013]) < 100, "road endpoint of the route: Byfangstrasse / service road at the Aare grounds");
});

// ---- FC Seefeld ZH (Zürich, Liga 13), FC Black Stars (Basel, Liga 9) and Lancy FC (Genève, Liga 14) replace one fictional slot each in their own world.
// Étoile Carouge (professional club) stays out of the Genève regional leagues (docs/home-cities-data.md); Lancy FC takes the Genève place.
// Evidence: Sportamt Zürich, Lengg: R1 Naturrasen 100 x 64 m, 1. Liga, "Keine Parkplätze vorhanden"; FVRZ first-team home game at Lengg R1.
// FVNWS home game 105653 on Buschweilerhof A (the only full pitch of the site is the grass one, the training pitch is 46 x 30 m artificial turf).
// ACGF: Stade de Marignac, Terrain 1 (Naturrasen, 100/64), first-team home games on 12.09. and 26.09.
/** Corners of OpenStreetMap ways 40808587 (Lengg), 39976253 (Buschweilerhof), 49722965 (Marignac), as (lat, lon). */
const LENGG_PITCH: [number, number][] = [[47.348926, 8.5718066], [47.3486606, 8.5709586], [47.3495519, 8.5703449], [47.3498213, 8.5711932]];
const BUSCHWEILER_PITCH: [number, number][] = [[47.558916, 7.5620943], [47.5598614, 7.5619736], [47.5599141, 7.5628854], [47.5589568, 7.5630314]];
const MARIGNAC_PITCH: [number, number][] = [[46.179308, 6.1234728], [46.1787331, 6.1235219], [46.1786813, 6.1222228], [46.1792584, 6.1221748]];
// SV Muttenz (Basel, Liga 9): FVNWS and Erste Liga facility entry sa=610216: field 1, main pitch natural grass 100 x 64 m, Sandgrubenweg 10, 1. Liga; first-team home
// game 105642 on 07.11. The only mapped grass pitch of that size is way 946997664 (101 x 65 m); the others are 96 x 68, 109 x 70 (larger) and the artificial turf 97 x 60 m.
const MARGELACKER_PITCH: [number, number][] = [[47.5305912, 7.6316866], [47.5301927, 7.6328842], [47.529675, 7.6325029], [47.5300723, 7.6313017]];
// FC Wiedikon ZH (Zürich, Liga 13): FVRZ first-team home games 163483 and 163522 at Heuried; the City of Zürich lists one football field there, KR1 synthetic 100 x 64 m
// (2. Liga), public paid parking. OSM way 34945595 (artificial turf, alt_name KR1, operator Sportamt, 109 x 70 m with run-off) is the only full field of the site.
const HEURIED_PITCH: [number, number][] = [[47.3660113, 8.5030756], [47.3669721, 8.5028242], [47.3670823, 8.503743], [47.3661216, 8.5039943]];
// FC Allschwil (Basel, Liga 14): FVNWS first-team games 110808 and 110795 on Im Brüel, field 1; facility entry: natural grass main pitch 105 x 68 m (field 2, artificial turf, is smaller).
// Mapped grass pitches at Im Brüel: 104 x 67 (way 503051595), 102 x 69, 106 x 61 and 96 x 63 m; only the first is within 1 m of 105 x 68 m. The mapped size is the official one minus 1 m: no run-off included.
const BRUEEL_PITCH: [number, number][] = [[47.5568245, 7.5468779], [47.5572203, 7.5475486], [47.5565099, 7.5484471], [47.5562109, 7.5479507], [47.5562525, 7.5478622], [47.5561801, 7.5477308], [47.556318, 7.5475496], [47.5566228, 7.5471438]];
// FC Vernier (Genève, Liga 11): ACGF first-team games 108678 and 108691 on main field A (artificial turf, 100 x 64 m, Avenue Louis-Pictet 17). SABERT (project engineer of the City of Vernier,
// file 3371): Terrain A converted in 2017 to synthetic turf 100 x 64 m plus a practice area 25 x 64 m. The only mapped pitch of that length is OSM way 87345848 (125 x 70.5 m, mapped from 2011 orthophotos);
// the swissimage orthophoto shows the painted match pitch at its south end and the practice area (small goals, penalty box) contiguous at the other end. The marker is the centre circle of the match pitch.
const VERNIER_AREA: [number, number][] = [[46.219475, 6.081697], [46.2190563, 6.0823839], [46.2199, 6.0834582], [46.2203187, 6.0827713]];
// FC Veyrier Sports (Genève, Liga 14): ACGF first-team games 108625 and 108681 on Veyrier-Village, field A; the facility's only (natural grass) pitch is 100 x 64 m, Chemin des Rasses.
// Mapped: OSM way 133087559 (100 x 65 m) inside the sports centre way 38346111, the only pitch of the site. A third-party directory lists the Stade du Grand-Donzel (about 1.1 km away, two larger pitches) for the club; ACGF is followed.
const VEYRIER_PITCH: [number, number][] = [[46.1669091, 6.1789867], [46.1663277, 6.1790154], [46.1663542, 6.1803112], [46.1669383, 6.1802786]];
// SC Binningen (Basel, Liga 14): FVNWS first-team home game 142866 and the game against Zwingen on Spiegelfeld; facility list sa=583085: pitch 1 main pitch artificial turf FIFA 1 Star 100 x 64 m (Ziegelweg 4a),
// pitch 2 natural grass 100 x 64 m. OSM has only one polygon for both (way 435937555, 142 x 104 m), so the pitch is taken from the swissimage orthophoto: the synthetic pitch south of the running track, 100 x 64 m
// around its centre circle (the halfway line measures 63 m on the photo), checked by overlaying the rectangle on the painted lines. The marker is the centre circle.
const SPIEGELFELD_AREA: [number, number][] = [[47.5349421, 7.5684751], [47.5345734, 7.5697376], [47.5334072, 7.5690211], [47.5337628, 7.567747], [47.5346211, 7.5682769]];
const SPIEGELFELD_PITCH1: [number, number][] = [[47.5337798, 7.5677743], [47.5343091, 7.5681069], [47.5339582, 7.5693317], [47.5334289, 7.5689991]];
// FC Urdorf (Zürich, Liga 11) and FC Richterswil (Zürich, Liga 10): FVRZ first-team home games 163525 (Chlösterli, Platz 1) and 163910 (Chalchbüel, Platz 1).
// Urdorf: Platz 1 is the natural main pitch (OSM way 38913829), Platz 2 the artificial turf (way 1014284327, 127 x 67 m); the club allows no vehicle access to the clubhouse and names the
// public paid car park Zwischenbächen (way 66959601), pin 47.383692, 8.4211888. Richterswil: the only grass pitch of the Chalchbüel (way 80588668); the car park way 296774112 (access yes, fee no) on the Mülibachstrasse.
const URDORF_PITCH: [number, number][] = [[47.3825067, 8.4181827], [47.3827225, 8.4190328], [47.3818635, 8.4195068], [47.3816489, 8.4186602]];
const ZWISCHENBAECHEN: [number, number][] = [[47.3838911, 8.4214157], [47.3835434, 8.421729], [47.3833877, 8.4218096], [47.3832927, 8.4211764], [47.3842251, 8.4207718], [47.3843165, 8.4211182], [47.3843764, 8.4213455], [47.3842364, 8.4214196], [47.3839728, 8.4213805]];
const CHALCHBUEEL_PITCH: [number, number][] = [[47.1990573, 8.7001725], [47.1985761, 8.6995484], [47.1979724, 8.7005566], [47.1984536, 8.7011807]];
// FC Liestal (Basel, Liga 13): FVNWS first-team home game 110757 on the Stadion Gitterli, Feld 1. The orthophoto shows exactly one artificial turf pitch (Feld 2, the bright green pitch north east of the stadium,
// OSM way 222182866) and the natural grass pitch inside the running track (OSM way 222182867, named «Stadion Gitterli»). The polygon is the grass area inside the track (OSM), the marker its centre.
const GITTERLI_PITCH: [number, number][] = [[47.480856, 7.7424778], [47.4804971, 7.7416624], [47.4797139, 7.7424027], [47.4800765, 7.7432234]];
// FC Aesch (Basel, Liga 13): FVNWS first-team home game 142850 on the Löhrenacker, Feld 1 = Hauptplatz (natural grass, 100 x 64.8 m). The club lists Hauptplatz and Feld A separately; the municipal plan puts the natural pitch B (105 x 68 m) next to
// the clubhouse FCA and the pitch A (90 x 68 m) east of it, and the orthophoto shows the two pitches side by side (B west, A east). OSM way 203389839 («Feld B», 101 x 68 m) is the only natural pitch of the site of 100 m or more.
const LOEHRENACKER_B_PITCH: [number, number][] = [[47.4735405, 7.5875153], [47.4733721, 7.5883799], [47.4725029, 7.5880093], [47.4726713, 7.5871447]];
// FC Reinach (Basel, Liga 14): FVNWS Cup fixture 513493 (FC Reinach, 2. FAEW, against FC Pratteln) on the Sportanlage Fiechten 1. The official FVNWS facility index lists live #1 as the 2019 artificial pitch, #2 as the 2021 artificial pitch and
// #3 as natural grass of 1980. Dated swissimage orthophotos (2019/2020: no pitch yet, 2021/2022: northern pitch finished next to the new clubhouse, southern pitch only as a base) put #1 on the northern OSM way 1028666615 (70 x 106 m); the southern way
// 1028666616 is #2. The municipal 2016 proposal numbers the initial layout differently (existing grass Platz 1, first artificial field Platz 2) and is used for the 2019 construction geometry and clubhouse only.
const FIECHTEN_PLATZ1: [number, number][] = [[47.4852967, 7.5860715], [47.4846928, 7.5857875], [47.4844139, 7.5871393], [47.4850175, 7.5874121]];
// FC Röschenz (Basel, Liga 12): FVNWS facility 610232 (address Fluhstrasse 38) lists the first-team Cup match 513498 and league match 146964 on field 1 = Hauptplatz, natural grass, 96 x 62 m; field 2 is an artificial junior pitch of 55.2 x 41 m.
// OSM way 796368536 (68 x 105 m, lit) is the mowed area including run-off; the playing lines in the orthophoto measure about 97 x 61 m, so it is field 1. The artificial pitch next to it (way 203658164, 47 x 60 m) is field 2. The builder address Vor der Fluh 29 is a farm.
// The municipal traffic concept of 1 September 2020 serves the school Fluh (Fluhstrasse 66) with its Aula and sports grounds from the paved square where Fluhstrasse, Sinsenstrasse and Vor der Fluh meet; the orthophoto shows parking bays along Vor der Fluh next to the pitch.
const FLUH_PLATZ1: [number, number][] = [[47.419692, 7.478087], [47.4189305, 7.4789053], [47.4185704, 7.4781734], [47.4193319, 7.477355]];
// FC Laufen (Basel, Liga 12): FVNWS facility 611614 (Schliffweg 5, Laufen) lists exactly one full-size artificial main field of 102.5 x 65.3 m; the first-team 3. Liga group 1 match 143003 against FC Bubendorf (Im Nau, field 1) and Cup match 513502 are played there.
// The City of Laufen confirms the main field next to the outdoor pool and the ice rink and public parking on the Schliffweg. OSM way 162564902 (leisure=pitch, soccer) is the only pitch at that spot; its mapped outline (about 114 x 70 m) includes the run-off around the playing lines (about 103 x 65 m).
// The route ends on the Schliffweg south of the pitch (swissTLM3D 4 m road, hard surface, no restriction), not on the clubhouse car park aisle (OSM service way 1355641252) north of it, which is not proven public.
const NAU_PITCH: [number, number][] = [[47.4220603, 7.5076207], [47.4220203, 7.5072981], [47.4219308, 7.5065776], [47.421876, 7.5061367], [47.4212572, 7.5063047], [47.4214417, 7.5077887]];
// FC Birsfelden (Basel, Liga 12): FVNWS home match 147017 against FC Amicitia Riehen (3. Liga, group 2) at Sternenfeld, field A. The municipal regulation (par. 31 para. 3 lit. a) names A the natural grass main field and B the artificial one; par. 21 forbids motor vehicles inside the grounds.
// The municipality links the location 47.5532873, 7.6315950, inside the central natural grass OSM way 546831309 (68 x 100 m). The playing lines in the 2015, 2021 and 2023 orthophotos measure about 99.7 x 67.5 m, matching the mapped outline.
// The route ends on the public Rebackerstrasse (OSM way 143768880, residential, zone 30, parking lanes, swissTLM3D hard surface without restriction) outside the grounds, not on the paved Sportplatz lot or inside the area.
const STERNENFELD_A: [number, number][] = [[47.5537339, 7.6311988], [47.5537041, 7.6320978], [47.5528015, 7.6320289], [47.552835, 7.6311299]];
// FC Therwil (Basel, Liga 12): FVNWS home match 143053 (3. Liga, group 1) on Känelboden, field 1. The page of FFC Therwil on the shared facility lists Känelboden as a natural grass pitch of 100 x 64 m and a separate artificial pitch of 90 x 48 m.
// OSM way 113208555 (grass, 106 x 73 m outline including the run-off) is the natural pitch, way 113202580 (artificial turf, checked 2026-10-05) the other. The playing lines in the 2023 orthophoto measure about 99.7 x 63.2 m, matching 100 x 64 m.
// The municipal zoning report names the Känelrain an access street (Erschliessungsstrasse). The route ends on the unrestricted part (OSM way 24420768, swissTLM3D 3 m road, hard surface, no restriction) about 15 m before the junction with Stefanstrasse and Stutzweg, where the neighbouring Känelrain way 48359750 is tagged motorcar=no and motorcycle=no, and it reaches the point over Vogesenstrasse, Hochfeldweg and way 24420768 without a restricted way. The last segment of about 170 m to the pitch is an approximate straight map connector, not a road and not bus access.
const KAENELBODEN_PITCH: [number, number][] = [[47.4934669, 7.5553284], [47.4926332, 7.5545935], [47.492307, 7.5554196], [47.4931225, 7.5561599]];
// FC Bubendorf (Basel, Liga 13): FVNWS home match 142809 against FC Amicitia Riehen (2. Liga FAEW) on Brühl, field 1; the club page lists the first team as 2. Liga and gives Düblerstrasse as the access (address Düblerstrasse, 4416 Bubendorf).
// At the Brühl OSM has the artificial turf pitch way 203524868 (105 x 69 m outline) west of the clubhouse and way 247628487 (78 x 39 m outline, tartan) east of it; only the first is an eleven-a-side pitch, so it is field 1. The playing lines in the 2024 orthophoto measure about 99.2 x 63.5 m.
// The route ends on the public Düblerstrasse (swissTLM3D hard surface, no restriction; OSM residential, street side parking strip way 247628478 in front of the pitch) outside the fence; the last segment to the pitch is an approximate straight map connector.
const BRUEHL_FELD1: [number, number][] = [[47.4585468, 7.7352987], [47.4584688, 7.7367042], [47.4578468, 7.7366264], [47.4579266, 7.7352344]];
const GRIEN_FELD1: [number, number][] = [[47.410902, 7.538009], [47.410863, 7.539343], [47.410291, 7.539307], [47.41033, 7.537973]];
// FC Gelterkinden (Basel, Liga 12): FVNWS home match 142810 against FC Reinach (2. Liga FAEW) on Wolfstiege, field 1 (the facility overview names the Hauptplatz). OSM way 54106153 (artificial turf, outline 104.2 x 67.3 m) is the main pitch; the playing lines in the orthophoto measure about 99.2 x 63.2 m, the municipal facility size is 106 x 70 m with run-off.
// The small pitch (way 1264127967, access=private) is not field 1. The route ends on the public Lachmattstrasse at the Bleichiring junction before the pool car park (swissTLM3D hard surface, no restriction); the last segment of about 485 m is an approximate straight map connector, not a road and not a parking recommendation.
const BIFANG_HAUPTFELD: [number, number][] = [[47.4741566, 7.7633304], [47.4736418, 7.7629489], [47.4740539, 7.7617507], [47.4745632, 7.7621348]];
const WOLFSTIEGE_FELD1: [number, number][] = [[47.457036, 7.8699346], [47.4575506, 7.87039], [47.4570809, 7.8715891], [47.4565549, 7.871131]];
const REGIONAL_REPLACED = [
  { city: "zurich", id: "zh-3-6", name: "FC Seefeld ZH", league: 13, oldName: "Sporting Seebach Frösche", polygon: LENGG_PITCH, length: [105, 115], width: [66, 75], end: [47.348989, 8.570622], endMetres: 60 },
  { city: "basel", id: "bs-7-1", name: "FC Black Stars", league: 9, oldName: "Inter Gondel Reigoldswil", polygon: BUSCHWEILER_PITCH, length: [100, 112], width: [64, 74], end: [47.559355, 7.563063], endMetres: 60 },
  { city: "basel", id: "bs-7-2", name: "SV Muttenz", league: 9, oldName: "Real Homburg", polygon: MARGELACKER_PITCH, length: [99, 104], width: [63, 67], end: [47.529627, 7.631809], endMetres: 100 },
  { city: "zurich", id: "zh-3-3", name: "FC Wiedikon ZH", league: 13, oldName: "SV Hönggerberg Igel", polygon: HEURIED_PITCH, length: [105, 112], width: [66, 74], end: [47.365132, 8.501444], endMetres: 260 },
  { city: "basel", id: "bs-2-1", name: "FC Allschwil", league: 14, oldName: "Sporting Dreiländereck", polygon: BRUEEL_PITCH, length: [103, 108], width: [66, 70], end: [47.5558757, 7.5475097], endMetres: 100 },
  { city: "geneve", id: "ge-5-3", name: "FC Vernier", league: 11, oldName: "FC Jura Vaudois", polygon: VERNIER_AREA, length: [123, 128], width: [69, 73], end: [46.220044, 6.081715], endMetres: 100 },
  { city: "geneve", id: "ge-2-2", name: "FC Veyrier Sports", league: 14, oldName: "FC Plainpalais Puces", polygon: VEYRIER_PITCH, length: [99, 103], width: [63, 67], end: [46.166198, 6.179552], endMetres: 100 },
  { city: "basel", id: "bs-2-2", name: "SC Binningen", league: 14, oldName: "Atletico Morgestraich", polygon: SPIEGELFELD_PITCH1, length: [99.5, 100.5], width: [63.5, 64.5], end: [47.533422, 7.568294], endMetres: 100 },
  { city: "zurich", id: "zh-5-1", name: "FC Urdorf", league: 11, oldName: "SV Limmattal Lerchen", polygon: URDORF_PITCH, length: [101, 103], width: [67.5, 69.5], end: [47.383891, 8.421416], endMetres: 300 },
  { city: "zurich", id: "zh-6-2", name: "FC Richterswil", league: 10, oldName: "Olympia Türlersee", polygon: CHALCHBUEEL_PITCH, length: [100.5, 103], width: [70, 73], end: [47.199292, 8.699035], endMetres: 200 },
  { city: "basel", id: "bs-3-2", name: "FC Liestal", league: 13, oldName: "SC Birsig", polygon: GITTERLI_PITCH, length: [102, 105], width: [72, 75], end: [47.479926, 7.741378], endMetres: 120 },
  { city: "basel", id: "bs-3-1", name: "FC Aesch", league: 13, oldName: "FC Gundeli Gnome", polygon: LOEHRENACKER_B_PITCH, length: [99, 103], width: [66, 70], end: [47.473559, 7.588005], endMetres: 100 },
  { city: "basel", id: "bs-2-3", name: "FC Reinach", league: 14, oldName: "Dynamo Waggis", polygon: FIECHTEN_PLATZ1, length: [104, 108], width: [69, 72], end: [47.48474, 7.58746], endMetres: 100 },
  { city: "basel", id: "bs-4-2", name: "FC Röschenz", league: 12, oldName: "Dynamo Diegter Bach", polygon: FLUH_PLATZ1, length: [103, 107], width: [66, 70], end: [47.419283, 7.478746], endMetres: 100 },
  { city: "basel", id: "bs-4-1", name: "FC Laufen", league: 12, oldName: "Atletico Ergolz", polygon: NAU_PITCH, length: [110, 118], width: [66, 72], end: [47.421186, 7.507102], endMetres: 100 },
  { city: "basel", id: "bs-4-4", name: "FC Birsfelden", league: 12, oldName: "Racing Blauen", polygon: STERNENFELD_A, length: [98, 103], width: [66, 70], end: [47.5541, 7.63076], endMetres: 150 },
  { city: "basel", id: "bs-4-5", name: "FC Therwil", league: 12, oldName: "Olympia Gempen Geissen", polygon: KAENELBODEN_PITCH, length: [104, 110], width: [70, 75], end: [47.4942296, 7.5569583], endMetres: 220 },
  { city: "basel", id: "bs-3-4", name: "FC Bubendorf", league: 13, oldName: "Inter Chrischona", polygon: BRUEHL_FELD1, length: [103, 108], width: [67, 71], end: [47.457753, 7.736041], endMetres: 100 },
  { city: "basel", id: "bs-3-6", name: "FC Breitenbach", league: 13, oldName: "Sporting Belchen", polygon: GRIEN_FELD1, length: [99.5, 101.5], width: [63, 64.5], end: [47.409297, 7.538744], endMetres: 160 },
  { city: "basel", id: "bs-4-6", name: "FC Gelterkinden", league: 12, oldName: "FC Hülften", polygon: WOLFSTIEGE_FELD1, length: [103, 106], width: [66.5, 68.5], end: [47.45897, 7.864947], endMetres: 500 },
  { city: "basel", id: "bs-5-1", name: "FC Lausen 72", league: 11, oldName: "SC Kleinbasler Kämpfer", polygon: BIFANG_HAUPTFELD, length: [100, 102], width: [63.5, 65], end: [47.47444, 7.760069], endMetres: 250 },
  { city: "geneve", id: "ge-2-1", name: "Lancy FC", league: 14, oldName: "Athletic Cornavin Express", polygon: MARIGNAC_PITCH, length: [99, 104], width: [63, 67], end: [46.17769, 6.123535], endMetres: 170 },
] as const;

test("Seefeld ZH, Black Stars and Lancy FC are real clubs in their slots with the old ids, official names, no duplicates in any world and unchanged names for the other clubs", () => {
  for (const item of REGIONAL_REPLACED) {
    const catalog = worldCatalog(item.city);
    const club = catalog.find((c) => c.id === item.id)!;
    assert.ok(club, `${item.name}: the slot id stays`);
    assert.equal(club.name, item.name);
    assert.equal(club.league, item.league);
    assert.ok(!club.fictional);
    assert.equal(club.venue.verification, "stadium");
    assert.equal(catalog.filter((c) => c.league === item.league).length, 6);
    assert.equal(catalog.filter((c) => c.name === item.name).length, 1);
    for (const other of HOME_CITY_IDS) if (other !== item.city) assert.ok(!worldCatalog(other).some((c) => c.name === item.name), `${item.name} exists in the ${item.city} world only`);
    // The old fictional name is still known and finds its old ground, which is not the new one.
    assert.ok(!catalog.some((c) => c.name === item.oldName));
    const old = venueForClubName(item.oldName, item.league, 0, catalog);
    assert.notEqual(old.id, undefined);
    // Black Stars take over the very ground the old fictional club already used; the other two moved to the real home pitch.
    const moved = metresBetween([old.lat, old.lon], [club.venue.lat, club.venue.lon]);
    // Black Stars take over the very ground the old fictional club already used, FC Vernier and FC Aesch the same sports centre (about 70 m and 35 m away).
    assert.ok(item.id === "bs-7-1" ? moved < 1 : item.id === "ge-5-3" || item.id === "bs-3-1" ? moved < 150 : moved > 500, `${item.oldName} keeps its old ground`);
  }
  // Names of the remaining fictional clubs did not move when a slot became real.
  const names = (city: Parameters<typeof worldCatalog>[0], ids: string[]) => ids.map((id) => worldCatalog(city).find((c) => c.id === id)!.name);
  assert.deepEqual(names("zurich", ["zh-3-5", "zh-8-6"]), ["Real Dolder Bähnli", "Sporting Schanzengraben"]);
  assert.deepEqual(names("basel", ["bs-8-6"]), ["Inter Rebberg"]);
  assert.deepEqual(names("geneve", ["ge-8-6"]), ["Racing Barque des Pâquis"]);
  // Étoile Carouge is a professional club and not part of any regional league.
  for (const city of HOME_CITY_IDS) assert.ok(!worldCatalog(city).some((c) => /Étoile Carouge/.test(c.name)));
});

test("Lengg R1, Buschweilerhof and Marignac Terrain 1: the points lie inside the mapped main pitches with the official size plus run-off, the routes end on public streets next to them", () => {
  for (const item of REGIONAL_REPLACED) {
    const city = HOME_CITIES[item.city];
    const club = city.regionalClubs.find((c) => c.id === item.id)!;
    assert.ok(inPolygon(club.venue.lat, club.venue.lon, [...item.polygon]), `${item.name}: inside the pitch polygon`);
    const best = minRectangle([...item.polygon]);
    assert.ok(best.length >= item.length[0] && best.length <= item.length[1], `${item.name}: length ${best.length.toFixed(1)}`);
    assert.ok(best.width >= item.width[0] && best.width <= item.width[1], `${item.name}: width ${best.width.toFixed(1)}`);
    assert.ok(best.length * best.width >= 3500);
    // The cached road starts at the city home, ends at the pitch, and its last road point is the public street checked in OSM.
    const leg = journeyCandidates(club.venue, city.homeVenue, STATIONS[city.station]).road[0];
    const route = (routes as Record<string, { points: { lat: number; lon: number }[]; geometry: string; km: number }>)[leg.id];
    assert.ok(route && route.geometry === "road" && route.points.length > 10, `${item.name}: cached road route`);
    assert.deepEqual(route.points.at(-1), { lat: club.venue.lat, lon: club.venue.lon });
    const roadEnd = route.points.at(-2)!;
    assert.ok(metresBetween([roadEnd.lat, roadEnd.lon], [item.end[0], item.end[1]]) < 10, `${item.name}: road ends at the checked street point`);
    assert.ok(metresBetween([roadEnd.lat, roadEnd.lon], [club.venue.lat, club.venue.lon]) < item.endMetres, `${item.name}: street end next to the pitch`);
    assert.ok(route.km > 3 && route.km < 40, `${item.name}: ${route.km.toFixed(1)} km`);
    const plan = planJourney(club.venue, undefined, city.homeVenue, STATIONS[city.station]);
    assert.ok(plan.segments.some((segment) => segment.geometry === "road"), `${item.name}: the journey uses the cached road`);
  }
  assert.equal(HOME_CITIES.zurich.regionalClubs.find((c) => c.id === "zh-3-6")!.venue.coordinateSource, "https://www.openstreetmap.org/way/40808587");
  assert.equal(HOME_CITIES.basel.regionalClubs.find((c) => c.id === "bs-7-1")!.venue.coordinateSource, "https://www.openstreetmap.org/way/39976253");
  assert.equal(HOME_CITIES.geneve.regionalClubs.find((c) => c.id === "ge-2-1")!.venue.coordinateSource, "https://www.openstreetmap.org/way/49722965");
  assert.equal(HOME_CITIES.zurich.regionalClubs.find((c) => c.id === "zh-3-3")!.venue.coordinateSource, "https://www.openstreetmap.org/way/34945595");
  assert.equal(HOME_CITIES.zurich.regionalClubs.find((c) => c.id === "zh-5-1")!.venue.coordinateSource, "https://www.openstreetmap.org/way/38913829");
  assert.equal(HOME_CITIES.zurich.regionalClubs.find((c) => c.id === "zh-6-2")!.venue.coordinateSource, "https://www.openstreetmap.org/way/80588668");
  assert.ok(inPolygon(47.383692, 8.4211888, ZWISCHENBAECHEN), "the club's pin lies inside the public car park Zwischenbächen");
  assert.ok(metresBetween([47.383891, 8.421416], ZWISCHENBAECHEN[0]) < 5, "the road route of FC Urdorf ends at the entrance of that car park (on the edge of its polygon)");
  assert.equal(HOME_CITIES.basel.regionalClubs.find((c) => c.id === "bs-2-2")!.venue.coordinateSource, "https://www.openstreetmap.org/way/435937555");
  assert.ok(inPolygon(47.53387, 7.56855, SPIEGELFELD_AREA), "the marker also lies inside the only mapped polygon of the Spiegelfeld");
  assert.equal(HOME_CITIES.geneve.regionalClubs.find((c) => c.id === "ge-2-2")!.venue.coordinateSource, "https://www.openstreetmap.org/way/133087559");
  assert.equal(HOME_CITIES.geneve.regionalClubs.find((c) => c.id === "ge-5-3")!.venue.coordinateSource, "https://www.openstreetmap.org/way/87345848");
  // The 100 x 64 m match area around the marker lies inside the mapped area, along its long axis, and the rest is the practice area (25 m minus the run-off).
  {
    const venue = HOME_CITIES.geneve.regionalClubs.find((c) => c.id === "ge-5-3")!.venue, m = METRES(venue.lat);
    const [b, c] = [VERNIER_AREA[1], VERNIER_AREA[2]];
    const axis = { x: (c[1] - b[1]) * m.x, y: (c[0] - b[0]) * m.y }, length = Math.hypot(axis.x, axis.y), u = { x: axis.x / length, y: axis.y / length }, v = { x: -u.y, y: u.x };
    const corners: [number, number][] = [[-50, -32], [-50, 32], [50, 32], [50, -32]].map(([along, across]) => [venue.lat + (u.y * along + v.y * across) / m.y, venue.lon + (u.x * along + v.x * across) / m.x]);
    assert.ok(corners.every(([lat, lon]) => inPolygon(lat, lon, VERNIER_AREA)), "the 100 x 64 m match area lies inside the mapped area");
    const toEnd = (VERNIER_AREA[2][1] - venue.lon) * m.x * u.x + (VERNIER_AREA[2][0] - venue.lat) * m.y * u.y;
    assert.ok(toEnd - 50 > 10 && toEnd - 50 < 30, `${(toEnd - 50).toFixed(1)} m of practice area behind the match area`);
  }
  assert.equal(HOME_CITIES.basel.regionalClubs.find((c) => c.id === "bs-2-1")!.venue.coordinateSource, "https://www.openstreetmap.org/way/503051595");
  assert.equal(HOME_CITIES.basel.regionalClubs.find((c) => c.id === "bs-7-2")!.venue.coordinateSource, "https://www.openstreetmap.org/way/946997664");
});

// ---- CS Chênois (already a real club of Liga 6 in all four worlds): its ground was only the municipality centre. ACGF stadium entry
// (dev-matchcenter.acgf.ch, sa=628516): Stade des Trois-Chêne, main field A natural grass 105 x 68 m, Route de Sous-Moulin 22; direct vehicle
// access is blocked by construction, the P+R Sous-Moulin is recommended. The journey therefore ends at the P+R and walks to the field.
const CHENOIS_PITCH: [number, number][] = [[46.1912763, 6.1911046], [46.1918777, 6.1915538], [46.1923464, 6.190243], [46.1917447, 6.1897955]];
test("CS Chênois: stable id, official name, the point lies in main field A (105 x 68 m plus run-off), the road ends at the public P+R Sous-Moulin", () => {
  for (const city of HOME_CITY_IDS) {
    const club = worldCatalog(city).find((item) => item.id === "cs-chenois")!;
    assert.equal(club.name, "CS Chênois");
    assert.equal(club.league, 6);
    assert.equal(worldCatalog(city).filter((item) => item.name === "CS Chênois").length, 1);
    assert.equal(club.venue.verification, "stadium");
    assert.equal(club.venue.address, "Route de Sous-Moulin 22");
  }
  const venue = worldCatalog("bern").find((item) => item.id === "cs-chenois")!.venue;
  assert.equal(venue.coordinateSource, "https://www.openstreetmap.org/way/132470618");
  assert.ok(inPolygon(venue.lat, venue.lon, CHENOIS_PITCH), "inside the pitch polygon");
  const best = minRectangle(CHENOIS_PITCH);
  assert.ok(best.length >= 105 && best.length <= 118 && best.width >= 68 && best.width <= 78, `${best.length.toFixed(1)} x ${best.width.toFixed(1)}`);
  // The other mapped pitches of the site are too short for 105 x 68 m (99 x 66, 106 x 65 m).
  assert.ok(metresBetween([venue.lat, venue.lon], [46.19226, 6.19159]) < 120, "Route de Sous-Moulin 22 (swisstopo) is next to the pitch");
  const route = (routes as Record<string, { points: { lat: number; lon: number }[]; geometry: string }>)[`bus:46.94689,7.39373:${venue.lat.toFixed(5)},${venue.lon.toFixed(5)}`];
  assert.ok(route && route.geometry === "road", "cached road route from Bern");
  assert.deepEqual(route.points.at(-1), { lat: venue.lat, lon: venue.lon });
  const end = route.points.at(-2)!;
  assert.ok(metresBetween([end.lat, end.lon], [46.190308, 6.192606]) < 40, "the road ends at the P+R Sous-Moulin (OSM way 35514353)");
  assert.ok(metresBetween([end.lat, end.lon], [venue.lat, venue.lon]) > 150, "not at the blocked direct access");
});

// Compatibility of saved seasons and journeys (draft check of 3 December 2026): FC Gelterkinden took the slot bs-4-6 (FC Hülften) and the fictional SC Eggflue (bs-6-5) moved from the Wolfstiege to the Sportplatz MZH.
test("saved Basel seasons stay valid: ids keep their league, FC Hülften and SC Eggflue still resolve to a ground with a cached road journey", () => {
  const catalog = worldCatalog("basel");
  const gelterkinden = catalog.find((c) => c.id === "bs-4-6")!;
  const eggflue = catalog.find((c) => c.id === "bs-6-5")!;
  assert.equal(gelterkinden.name, "FC Gelterkinden");
  assert.equal(gelterkinden.legacy?.name, "FC Hülften");
  assert.equal(eggflue.name, "SC Eggflue");
  assert.ok(eggflue.fictional);
  // A saved table that stores the ids (any player league) is still accepted unchanged, in both league assignments.
  for (const own of [8, 12, 10]) {
    const saved = defaultAiLeagues(own, catalog);
    assert.deepEqual(normalizeAiLeagues(JSON.parse(JSON.stringify(saved)), own, catalog), saved);
    assert.equal(saved["bs-4-6"], 16 - 12);
    assert.ok(saved["bs-6-5"] === 16 - 10 || saved["bs-6-5"] === 1);
  }
  // A saved name resolves: the old fictional name to its old ground, SC Eggflue to the new one, which is that very old ground (same village, about 1.5 km from the Wolfstiege).
  const hulften = venueForClubName("FC Hülften", 12, 0, catalog);
  assert.equal(hulften.lat, gelterkinden.legacy!.venue.lat);
  assert.ok(metresBetween([hulften.lat, hulften.lon], [gelterkinden.venue.lat, gelterkinden.venue.lon]) > 500, "the old ground is not the new one");
  const eggVenue = venueForClubName("SC Eggflue", 10, 4, catalog);
  assert.deepEqual([eggVenue.lat, eggVenue.lon], [eggflue.venue.lat, eggflue.venue.lon]);
  assert.equal(eggVenue.city, "Gelterkinden");
  assert.ok(metresBetween([eggVenue.lat, eggVenue.lon], [hulften.lat, hulften.lon]) < 1, "SC Eggflue now plays on the ground that FC Hülften used");
  // Journeys: each of the three grounds has a cached road leg that ends at their ground.
  const city = HOME_CITIES.basel;
  for (const venue of [hulften, eggVenue, gelterkinden.venue]) {
    const leg = journeyCandidates(venue, city.homeVenue, STATIONS[city.station]).road[0];
    const route = (routes as Record<string, { points: { lat: number; lon: number }[]; geometry: string; km: number }>)[leg.id];
    assert.ok(route && route.geometry === "road", `${venue.id}: cached road route`);
    assert.deepEqual(route.points.at(-1), { lat: venue.lat, lon: venue.lon });
    assert.ok(planJourney(venue, undefined, city.homeVenue, STATIONS[city.station]).segments.some((s) => s.geometry === "road"));
  }
});

// Older synthetic saves: tests/fixtures/catalog-before-real-clubs.json is the catalogue of every world as main shipped it before the real clubs (id, name, league, venue). A save made then only carries these ids, names and venues.
test("older saves: every old id, name and ground still resolves; only the documented SC Eggflue and CS Chênois changed their ground", () => {
  const old = JSON.parse(readFileSync(new URL("./fixtures/catalog-before-real-clubs.json", import.meta.url), "utf8")) as Record<string, [string, string, number, number, number][]>;
  const moved: string[] = [];
  for (const city of HOME_CITY_IDS) {
    const catalog = worldCatalog(city);
    assert.equal(old[city].length, catalog.length, `${city}: same number of slots`);
    const home = HOME_CITIES[city];
    for (const [id, name, league, lat, lon] of old[city]) {
      const now = catalog.find((c) => c.id === id);
      assert.ok(now, `${city} ${id}: the id stays`);
      assert.equal(now.league, league, `${id}: same league`);
      // A saved name still finds a ground: its own (real clubs keep the old fictional ground through the alias) ...
      const venue = venueForClubName(name, 16 - league, 0, catalog);
      if (metresBetween([venue.lat, venue.lon], [lat, lon]) > 1) moved.push(`${city}:${id}:${name}`);
      // ... and a cached road journey ends at it.
      const leg = journeyCandidates(venue, home.homeVenue, STATIONS[home.station]).road[0];
      if (leg) {
        const route = (routes as Record<string, { points: { lat: number; lon: number }[]; geometry: string }>)[leg.id];
        if (route) { const end = route.points.at(-1)!; assert.ok(metresBetween([end.lat, end.lon], [venue.lat, venue.lon]) < 1, `${id}: cached road ends at the ground`); }
      }
    }
    // Old tables stored by id keep their meaning.
    const saved = Object.fromEntries(old[city].map(([id, , league]) => [id, 16 - league]));
    for (const [id, division] of Object.entries(defaultAiLeagues(8, catalog))) if (id in saved) assert.ok(division === saved[id] || division === 1, `${id}: same default division (or the sixth club of the player league)`);
  }
  // The only saved grounds that moved: CS Chênois (earlier work of this PR, verified main field A, all four worlds, documented) and SC Eggflue (Basel bs-6-5, fictional, Liga 10) now plays on the Sportplatz MZH instead of the Wolfstiege, both in Gelterkinden.
  assert.deepEqual(moved.sort(), ["basel:bs-6-5:SC Eggflue", "basel:cs-chenois:CS Chênois", "bern:cs-chenois:CS Chênois", "geneve:cs-chenois:CS Chênois", "zurich:cs-chenois:CS Chênois"]);
});
