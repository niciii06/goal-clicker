import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readStyles } from "./helpers/styles.mjs";
import { germanSource } from "./helpers/german-source.mjs";

test("walkout avatar renders the revealed player without crashing", async () => {
  const [pageSource, avatarSource] = await Promise.all([
    readFile(new URL("../app/game-app.tsx", import.meta.url), "utf8").then(germanSource),
    readFile(new URL("../app/walkout-avatar.tsx", import.meta.url), "utf8").then(germanSource),
  ]);

  assert.match(pageSource, /<WalkoutAvatar presentation=\{starWalkoutPresentation\} rating=\{starReveal\.player\.rating\}/);
  assert.match(avatarSource, /avatar-torso[\s\S]*?\{rating\}/);
  assert.doesNotMatch(pageSource, /starWalkout\.player/);
});

test("walkout keeps only the fireworks and confetti effects", async () => {
  const [pageSource, styleSource] = await Promise.all([
    readFile(new URL("../app/game-app.tsx", import.meta.url), "utf8").then(germanSource),
    Promise.resolve(readStyles()),
  ]);

  assert.match(pageSource, /className="star-walkout-pyro"/);
  assert.match(pageSource, /className="star-walkout-confetti"/);
  assert.doesNotMatch(pageSource, /star-walkout-banter|STADIONSPRECHER|starWalkoutBanter|star-walkout-smoke|star-walkout-beams|star-walkout-doors|star-walkout-flashes|star-walkout-crowd/);
  assert.doesNotMatch(styleSource, /star-walkout-banter|star-walkout-smoke|star-walkout-beams|star-walkout-doors|star-walkout-flashes|star-walkout-crowd|star-walkout-glow|star-walkout-rays|star-walkout-floor|star-walkout-beam|star-walkout-flash|star-walkout-door|star-walkout-crowd/);
  assert.match(styleSource, /\.star-walkout-pyro\s*\{/);
  assert.match(styleSource, /\.star-walkout-confetti\s*\{/);
  assert.match(pageSource, /starWalkoutIsTop/);
  assert.match(pageSource, /star-reveal-top-walkout/);
  assert.match(styleSource, /\.star-reveal-top-walkout \.star-walkout-pyro i/);
  assert.match(styleSource, /\.star-reveal-top-walkout \.star-walkout-avatar-wrap/);
});

test("walkout continue action unlocks when the visible animation finishes", async () => {
  const [pageSource, styleSource] = await Promise.all([
    readFile(new URL("../app/game-app.tsx", import.meta.url), "utf8").then(germanSource),
    Promise.resolve(readStyles()),
  ]);

  assert.match(pageSource, /const STAR_WALKOUT_ANIMATION_MS = 9500/);
  assert.match(pageSource, /const STAR_TOP_WALKOUT_ANIMATION_MS = 11500/);
  assert.match(pageSource, /const STAR_WALKOUT_READY_MS = 7500/);
  assert.match(pageSource, /const STAR_TOP_WALKOUT_READY_MS = 10900/);
  assert.match(pageSource, /"--walkout-duration": `\$\{starWalkoutAnimationDuration\}ms`/);
  assert.match(pageSource, /onAnimationEnd=\{finishStarWalkout\}/);
  assert.match(pageSource, /event\.animationName !== "star-avatar-walk"/);
  assert.match(pageSource, /star-walkout-dismiss\$\{starWalkoutReady \? " ready" : ""\}`} disabled=\{!starWalkoutReady\} onClick=\{dismissStarReveal\}>\{starRevealTrollActive[\s\S]*?starWalkoutReady[\s\S]*?Walkout läuft …/);
  assert.match(pageSource, /"WALKOUT LÄUFT"/);
  assert.match(pageSource, /PACK_TROLL_INTRO_MS/);
  assert.match(pageSource, /star-pack-troll-mascot/);
  assert.doesNotMatch(pageSource, /Walkout überspringen|ÜBERSPRINGEN MÖGLICH/);
  assert.match(styleSource, /\.star-reveal-walkout \.star-walkout-dismiss:disabled \{ cursor: not-allowed; opacity: \.42; \}/);
  assert.match(styleSource, /animation: star-avatar-walk var\(--walkout-duration, 9500ms\)/);
});

test("every Icon and current 86+ base card has a fixed appearance", async () => {
  const [featureSource, walkoutSource, poolSource, ratingSource] = await Promise.all([
    readFile(new URL("../app/feature-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/fc26-player-pool.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/fc27-ratings.ts", import.meta.url), "utf8"),
  ]);
  const iconBlock = [/const FC27_ICON_DATA = \[([\s\S]*?)\] as const/, /const RETIRED_FC26_ICON_DATA = \[([\s\S]*?)\] as const/]
    .map((pattern) => featureSource.match(pattern)?.[1] ?? "")
    .join("\n");
  const appearanceBlock = walkoutSource.match(/const ICON_APPEARANCE_BY_PLAYER_ID[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const iconIds = [...iconBlock.matchAll(/^  \["([^"]+)",/gm)].map((match) => `icon-${match[1]}`).sort();
  const appearanceIds = [...appearanceBlock.matchAll(/^  "(icon-[^"]+)":/gm)].map((match) => match[1]).sort();

  assert.equal(iconIds.length, 143);
  assert.deepEqual(appearanceIds, iconIds);
  assert.match(appearanceBlock, /"icon-ferenc-puskas": \[T2, "slick", BLACK/);

  const officialRatings = new Map(
    [...ratingSource.matchAll(/^  "(\d+)": (\d+),$/gm)].map((match) => [match[1], Number(match[2])]),
  );
  const baseWalkouts = [...poolSource.matchAll(/\{ id: "[^"]+", sourceId: "([^"]+)", name: "[^"]+", rating: (\d+)/g)]
    .filter((match) => (officialRatings.get(match[1]) ?? Number(match[2])) >= 86)
    .map((match) => match[1]);
  const rawProfileBlock = walkoutSource.match(/const RAW_PROFILES[^=]*= \[([\s\S]*?)\n\];/)?.[1] ?? "";
  const fixedBaseProfiles = new Set([...rawProfileBlock.matchAll(/^  \["([^"]+)",/gm)].map((match) => match[1]));
  assert.equal(baseWalkouts.length, 65);
  assert.deepEqual(baseWalkouts.filter((sourceId) => !fixedBaseProfiles.has(sourceId)), []);

  const womenSource = await readFile(new URL("../app/fc27-women-pool.ts", import.meta.url), "utf8");
  const addedSource = await readFile(new URL("../app/fc27-added-players.ts", import.meta.url), "utf8");
  const addedWomen = addedSource.slice(addedSource.indexOf("FC27_ADDED_WOMEN_SEEDS"));
  const womenWalkouts = [...`${womenSource}\n${addedWomen}`.matchAll(/^  \["(\d+)",/gm)]
    .map((match) => match[1])
    .filter((sourceId) => (officialRatings.get(sourceId) ?? 0) >= 86);
  const womenAppearanceBlock = walkoutSource.match(/const WOMEN_APPEARANCE_BY_SOURCE_ID[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const womenAppearanceIds = [...womenAppearanceBlock.matchAll(/^  "(\d+)":/gm)].map((match) => match[1]);
  assert.equal(womenWalkouts.length, 38);
  assert.deepEqual(womenAppearanceIds.sort(), womenWalkouts.sort());

  const physicalBlock = walkoutSource.match(/const FC26_PHYSICAL_BY_SOURCE_ID[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const physicalIds = new Set([...physicalBlock.matchAll(/^  "([^"]+)":/gm)].map((match) => match[1]));
  assert.equal(physicalIds.size, 103);
  assert.deepEqual([...fixedBaseProfiles].filter((sourceId) => !physicalIds.has(sourceId)), []);
  assert.match(physicalBlock, /"239085": \[195, 94, "unique"\]/);
});

test("walkout uses real SVG flags and shortens GOAT Nicu positions", async () => {
  const [pageSource, boardSource, flagSource] = await Promise.all([
    readFile(new URL("../app/game-app.tsx", import.meta.url), "utf8").then(germanSource),
    readFile(new URL("../app/squad-board.tsx", import.meta.url), "utf8").then(germanSource),
    readFile(new URL("../app/walkout-flags.tsx", import.meta.url), "utf8"),
  ]);

  // The flag SVGs are their own chunk, loaded on demand, so the start of every page does not carry them.
  assert.match(flagSource, /country-flag-icons\/react\/3x2/);
  assert.doesNotMatch(pageSource, /from "country-flag-icons/);
  assert.match(pageSource, /import\("\.\/walkout-flags"\)/);
  assert.match(pageSource, /<WalkoutCountryFlag code=\{starWalkoutPresentation\.countryCode\}/);
  assert.match(pageSource, /formatStarXIPositions/);
  assert.match(boardSource, /player\.id === 'star-goat-nicu' \? ['"]Alle Positionen['"]/);
  assert.doesNotMatch(pageSource, /star-walkout-country"><span aria-hidden="true">/);
});

test("Flurin Fabrice is a special card (start 80, potential 100) with a slim fixed walkout appearance independent of clothing", async () => {
  const [featureSource, walkoutSource] = await Promise.all([
    readFile(new URL("../app/feature-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8"),
  ]);
  const flurinProfile = walkoutSource.match(/"star-flurin-fabrice": \{([\s\S]*?)\n  \},/)?.[1] ?? "";

  assert.match(featureSource, /id: "star-flurin-fabrice",[\s\S]*?name: "Flurin Fabrice",[\s\S]*?rating: SPECIAL_START_RATING, potential: SPECIAL_POTENTIAL, packRating: 100,/);
  assert.match(flurinProfile, /hair: "medium"/);
  assert.match(flurinProfile, /hairColor: LIGHT_BROWN/);
  assert.match(flurinProfile, /face: "long"/);
  assert.match(flurinProfile, /height: \.98/);
  assert.match(flurinProfile, /build: \.84/);
  assert.doesNotMatch(flurinProfile, /kitPrimary|kitSecondary/);
});

test("Champ Simu keeps a slim long-haired walkout appearance independent of clothing", async () => {
  const walkoutSource = await readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8");
  const champProfile = walkoutSource.match(/"star-champ-simu": \{([\s\S]*?)\n  \},/)?.[1] ?? "";

  assert.match(champProfile, /hair: "pony"/);
  assert.match(champProfile, /hairColor: BLACK/);
  assert.match(champProfile, /beard: "short"/);
  assert.match(champProfile, /face: "long"/);
  assert.match(champProfile, /height: 1\.06/);
  assert.match(champProfile, /build: \.92/);
  assert.doesNotMatch(champProfile, /kitPrimary|kitSecondary|boots/);
});

test("Mätthu matches Nedu's strong walkout appearance except for being bald", async () => {
  const walkoutSource = await readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8");
  const maetthuProfile = walkoutSource.match(/"star-maetthu": \{([\s\S]*?)\n  \},/)?.[1] ?? "";

  assert.match(maetthuProfile, /hair: "bald"/);
  assert.match(maetthuProfile, /hairColor: BLACK/);
  assert.match(maetthuProfile, /beard: "full"/);
  assert.match(maetthuProfile, /face: "round"/);
  assert.match(maetthuProfile, /height: 1\.03/);
  assert.match(maetthuProfile, /build: 1\.1/);
  assert.match(maetthuProfile, /celebration: "arms"/);
  assert.doesNotMatch(maetthuProfile, /kitPrimary|kitSecondary|boots/);
});

test("Silvanzambi (formerly Silvuz) is a fixed Swiss special card pack player (potential 100)", async () => {
  const [featureSource, walkoutSource] = await Promise.all([
    readFile(new URL("../app/feature-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8"),
  ]);

  assert.match(featureSource, /id: "star-silvuz",[\s\S]*?countryCode: "CH",[\s\S]*?name: "Silvanzambi",[\s\S]*?position: "LF",[\s\S]*?positions: \["LF", "LM", "RF"\],[\s\S]*?rating: SPECIAL_START_RATING, potential: SPECIAL_POTENTIAL, packRating: 100,[\s\S]*?packWeight: 0\.02/);
  assert.match(walkoutSource, /"star-silvuz": \{ \.\.\.GOAT_PROFILE/);
});

test("Mikeboy Jr. is a Swiss legendary centre-back (start 80, potential 100) with a fixed walkout", async () => {
  const [featureSource, walkoutSource, pageSource] = await Promise.all([
    readFile(new URL("../app/feature-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/game-app.tsx", import.meta.url), "utf8").then(germanSource),
  ]);

  assert.match(featureSource, /id: "star-benxli",[\s\S]*?countryCode: "CH",[\s\S]*?name: "Mikeboy Jr\.",[\s\S]*?position: "IV",[\s\S]*?positions: \["IV"\],[\s\S]*?rating: SPECIAL_START_RATING, potential: SPECIAL_POTENTIAL, packRating: 67,[\s\S]*?cardType: "legendary",[\s\S]*?packWeight: 0\.04/);
  assert.match(walkoutSource, /"star-benxli": \{ \.\.\.GOAT_PROFILE/);
  assert.match(pageSource, /function formatStableInteger\(value: number\)/);
  assert.match(pageSource, /formatStableInteger\(STAR_XI_TOTAL_CARD_COUNT\)/);
  assert.match(pageSource, /STAR_XI_SPECIAL_CARD_COUNT} einzigartige Spezialkarten/);
});

test("Nedu Mann Yesss is a Bosnian legendary ZM and ZDM pack player (potential 100)", async () => {
  const [featureSource, walkoutSource, pageSource] = await Promise.all([
    readFile(new URL("../app/feature-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/game-app.tsx", import.meta.url), "utf8").then(germanSource),
  ]);

  assert.match(featureSource, /id: "star-nedu-mann-yesss",[\s\S]*?countryCode: "BA",[\s\S]*?name: "Nedu Mann Yesss",[\s\S]*?position: "ZM",[\s\S]*?positions: \["ZM", "ZDM"\],[\s\S]*?rating: SPECIAL_START_RATING, potential: SPECIAL_POTENTIAL, packRating: 100,[\s\S]*?cardType: "legendary",[\s\S]*?packWeight: 0\.02/);
  assert.match(walkoutSource, /BA: \{ name: "Bosnien und Herzegowina"/);
  const neduProfile = walkoutSource.match(/"star-nedu-mann-yesss": \{([\s\S]*?)\n  \},/)?.[1] ?? "";
  assert.match(neduProfile, /\.\.\.GOAT_PROFILE/);
  assert.match(neduProfile, /countryCode: "BA"/);
  assert.match(neduProfile, /hair: "slick"/);
  assert.match(neduProfile, /hairColor: BLACK/);
  assert.match(neduProfile, /beard: "full"/);
  assert.match(neduProfile, /face: "round"/);
  assert.match(neduProfile, /height: 1\.03/);
  assert.match(neduProfile, /build: 1\.1/);
  assert.match(await readFile(new URL("../app/walkout-flags.tsx", import.meta.url), "utf8"), /import \{[^}]*\bBA\b[^}]*\} from "country-flag-icons\/react\/3x2"/);
});

test("Di Santo is a Dutch ST (potential 100) whose walkout borrows only the body", async () => {
  const [featureSource, walkoutSource] = await Promise.all([
    readFile(new URL("../app/feature-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8"),
  ]);
  const diSantoProfile = walkoutSource.match(/"star-di-santo": \{([\s\S]*?)\n  \},/)?.[1] ?? "";

  assert.match(featureSource, /id: "star-di-santo",[\s\S]*?countryCode: "NL",[\s\S]*?name: "Di Santo",[\s\S]*?position: "ST",[\s\S]*?positions: \["ST"\],[\s\S]*?rating: SPECIAL_START_RATING, potential: SPECIAL_POTENTIAL, packRating: 100,[\s\S]*?cardType: "legendary",[\s\S]*?packWeight: 0\.02/);
  assert.match(diSantoProfile, /skin: S2/);
  assert.match(diSantoProfile, /hair: "slick"/);
  assert.match(diSantoProfile, /hairColor: BLACK/);
  assert.match(diSantoProfile, /beard: "short"/);
  assert.match(diSantoProfile, /face: "angular"/);
  assert.match(diSantoProfile, /height: 1\.04/);
  assert.match(diSantoProfile, /build: 1\.02/);
  assert.doesNotMatch(diSantoProfile, /kitPrimary|kitSecondary|boots/);
  assert.match(walkoutSource, /function fromSpecialBody\(player: StarXIPlayer, body: WalkoutBodyProfile\)/);
});

test("every nation on a card has a walkout country and a real flag", async () => {
  const [walkoutSource, pageSource, womenSource, featureSource] = await Promise.all([
    readFile(new URL("../app/walkout-data.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/game-app.tsx", import.meta.url), "utf8").then(germanSource),
    readFile(new URL("../app/fc27-women-pool.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/feature-data.ts", import.meta.url), "utf8"),
  ]);
  const countryBlock = walkoutSource.match(/const COUNTRY[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const countries = new Set([...countryBlock.matchAll(/^  ([A-Z]{2}): \{/gm)].map((match) => match[1]));
  const flagBlock = (await readFile(new URL("../app/walkout-flags.tsx", import.meta.url), "utf8")).match(/const WALKOUT_COUNTRY_FLAGS[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? "";
  const flags = new Set([...flagBlock.matchAll(/\b([A-Z]{2})\b(?=[:,])/g)].map((match) => match[1]));
  const womenCodes = [...womenSource.matchAll(/^  \["\d+", "[^"]+", "([A-Z]{2})"\],$/gm)].map((match) => match[1]);
  const iconCodes = [...featureSource.matchAll(/^  \["[^"]+", "[^"]+", \d+, "([A-Z]{2})",/gm)].map((match) => match[1]);
  assert.equal(womenCodes.length, 1220);
  for (const code of new Set([...womenCodes, ...iconCodes])) {
    assert.ok(countries.has(code), `walkout country missing for ${code}`);
    assert.ok(flags.has(code), `flag missing for ${code}`);
  }
});

test("no card reveal can be skipped, and the card type is not shown before the animation ends", async () => {
  const pageSource = await readFile(new URL("../app/game-app.tsx", import.meta.url), "utf8").then(germanSource);
  const styleSource = readStyles();
  // The skip button, its timer, state and handler are gone for every card category.
  assert.doesNotMatch(pageSource, /Überspringen|walkoutSkippable|WalkoutSkippable|skipStarReveal|walkoutSkipTimerRef|STAR_WALKOUT_SKIP_AFTER_MS|starRevealSkipped|WALKOUT_SEEN_STORAGE_KEY/);
  assert.doesNotMatch(styleSource, /star-walkout-skip/);
  // The tier label (86+, 90+, Icon, Legendary, rare range) and the description only carry text once the reveal is ready.
  assert.match(pageSource, /!starWalkoutReady \? "\\u00a0" : starRevealIsLegendary/);
  assert.match(pageSource, /\{starWalkoutReady \? "SELTENE KARTE · 80 BIS 85" : "\\u00a0"\}/);
  assert.equal((pageSource.match(/!starWalkoutReady \? "\\u00a0" : `\$\{/g) ?? []).length, 2, "walkout and rare descriptions wait for the end");
  assert.match(styleSource, /\.star-reveal-walkout-label\.pending \{ visibility: hidden; \}/);
  // The invisible pending label is a rule of its own for every variant (it was scoped to the icon variant, so the other variants showed an empty bordered pill).
  assert.match(styleSource, /^\.star-reveal-walkout-label\.pending \{ visibility: hidden; \}/m);
  // Screen readers get the card once, when it is ready: the animated scene is decorative and no live region announces it early.
  assert.match(pageSource, /className="star-walkout-stage" aria-hidden="true"/);
  assert.doesNotMatch(pageSource, /className="star-walkout-stage" aria-live/);
  assert.match(pageSource, /starWalkoutAnnouncement = starReveal && starWalkoutPresentation && starWalkoutReady && !starRevealTrollActive \?/);
  assert.match(pageSource, /<span className="sr-only" role="status">\{starWalkoutAnnouncement\}<\/span>/);
  // Reduced motion: the staggered reveal of country, rating, tier caption and name is instant, so the label never comes before the card.
  assert.match(styleSource, /@media \(prefers-reduced-motion: reduce\) \{\n  \.star-walkout-country, \.star-walkout-rating-panel > span[^}]*animation-delay: 0ms !important/);
  // The way out after the reveal stays: the continue button is enabled only once the reveal is ready.
  assert.match(pageSource, /disabled=\{!starWalkoutReady\} onClick=\{dismissStarReveal\}/);
});
