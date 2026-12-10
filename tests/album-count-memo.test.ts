// The album count in game-app.tsx is memoized on career.collectedIds, career.claimedAlbumRewards and starXI.ownedIds.
// These tests hold the contract it relies on: the same count as the whole features rule, a live match tick keeps the
// three lists (nothing to recompute, the open actions stay the same), and every change of the album gives new lists.
import assert from 'node:assert/strict';
import test from 'node:test';
import { STAR_XI_PLAYERS, addStarXIPlayer, advanceCupMatch, applyPendingMatchChanges, beginSeasonCupMatch, getBestXIUnavailablePlayerIds, getCupMatchMinute, getStarXIEffectiveMatchRating, getStarXISelection, initialGameFeatures, normalizeGameFeatures, setBestStarXI, type GameFeatures } from '../app/feature-data.ts';
import { claimAlbumRewards, prepareCareerMatch } from '../app/career-data.ts';
import { claimableAlbumGroups, claimableAlbumGroupsOf, getOpenActions } from '../app/qol/status.ts';

/** useMemo with the dependencies of game-app.tsx: recomputes only when one of the three lists is another array. */
function albumCountMemo() {
  let deps: unknown[] | null = null, value = 0, runs = 0;
  return {
    get runs() { return runs; },
    read(f: GameFeatures) {
      const next = [f.career.collectedIds, f.career.claimedAlbumRewards, f.starXI.ownedIds];
      if (!deps || next.some((d, i) => d !== deps![i])) { deps = next; runs++; value = claimableAlbumGroupsOf(f.career.collectedIds, f.career.claimedAlbumRewards, f.starXI.ownedIds).length; }
      return value;
    },
  };
}
const ALL_IDS = STAR_XI_PLAYERS.map((p) => p.id);

function seasonMatch(now: number) {
  let f = initialGameFeatures(now);
  f.starXI = setBestStarXI({ ...f.starXI, ownedIds: ALL_IDS.slice(0, 60) });
  f = normalizeGameFeatures(f);
  f.career.collectedIds = ALL_IDS.slice(0, 400);
  f.cup = beginSeasonCupMatch(f.cup, f.seasonMode, now, getStarXISelection(f.starXI.ownedIds, f.starXI.lineupIds), f.starXI.formationPositions, f.starXI.lineupIds, f.starXI.benchIds);
  prepareCareerMatch(f);
  return f;
}

test('album count from the three lists equals the rule on the whole features', () => {
  const groups = claimableAlbumGroups(initialGameFeatures(1)).length;
  assert.equal(groups, 0);
  const states: GameFeatures[] = [];
  const full = initialGameFeatures(1); full.career.collectedIds = [...ALL_IDS]; states.push(full);
  // Owned cards count for the album even before a match put them in the collection; duplicates count once.
  const owned = initialGameFeatures(1); owned.starXI.ownedIds = ALL_IDS.slice(0, 300); owned.career.collectedIds = [...ALL_IDS.slice(250), ALL_IDS[260]]; states.push(owned);
  const claimed = normalizeGameFeatures(full); claimAlbumRewards(claimed, 'base'); states.push(claimed);
  const empty = initialGameFeatures(1); states.push(empty);
  const counts = states.map((f) => claimableAlbumGroupsOf(f.career.collectedIds, f.career.claimedAlbumRewards, f.starXI.ownedIds).length);
  assert.deepEqual(counts, states.map((f) => claimableAlbumGroups(f).length));
  assert.ok(counts[0] > 1 && counts[1] === counts[0] && counts[2] === counts[0] - 1 && counts[3] === 0, `counts ${counts}`);
});

test('a live match tick keeps the album lists: no recompute and the same open actions', () => {
  const start = 1_000_000;
  let shown = seasonMatch(start);
  const memo = albumCountMemo();
  const actions = (f: GameFeatures, now: number, albumClaimable?: number) => getOpenActions({ features: f, now, albumClaimable });
  const first = memo.read(shown);
  assert.equal(first, claimableAlbumGroups(shown).length);
  let ticks = 0;
  for (let now = start + 1_000; now <= start + 120_000; now += 1_000) {
    // The local tick in game-app.tsx (advanceLocalCup) while the match is not finished.
    const features = { ...shown };
    const minute = getCupMatchMinute(features.cup, now);
    const rating = getStarXIEffectiveMatchRating(features.starXI.ownedIds, features.starXI.lineupIds, features.cup, minute);
    const result = advanceCupMatch(features.cup, rating, now, () => 0.5, getStarXISelection(features.starXI.ownedIds, features.starXI.lineupIds), features.starXI.formationPositions);
    if (result.finished || result.cup.lastTickAt === features.cup.lastTickAt) continue;
    features.cup = result.cup;
    applyPendingMatchChanges(features, now);
    assert.notEqual(features, shown);
    shown = features; ticks++;
    assert.equal(memo.read(shown), first);
    // The navigation dots and the title read the open actions: memoized count and full rule give the same list.
    assert.deepEqual(actions(shown, now, memo.read(shown)), actions(shown, now));
  }
  assert.ok(ticks >= 30, `ticks ${ticks}`);
  assert.equal(memo.runs, 1);
});

test('pack, album reward, save load and a new game give new lists and the right count', () => {
  const memo = albumCountMemo();
  const missing = ALL_IDS.find((id) => !id.startsWith('scrap-'))!;
  // One card short of the base album.
  let shown = normalizeGameFeatures(initialGameFeatures(1));
  shown.career.collectedIds = ALL_IDS.filter((id) => id !== missing);
  shown = normalizeGameFeatures(JSON.parse(JSON.stringify(shown)));
  const before = memo.read(shown);
  assert.equal(before, claimableAlbumGroups(shown).length);
  const step = (next: GameFeatures, label: string) => { const runs = memo.runs; const count = memo.read(next); assert.equal(count, claimableAlbumGroups(next).length, label); assert.equal(memo.runs, runs + 1, `${label} recomputes`); shown = next; return count; };

  // Opening a pack with the missing card (the purchase updater: normalize, then addStarXIPlayer).
  const pack = normalizeGameFeatures(shown);
  pack.starXI = addStarXIPlayer(pack.starXI, missing, getBestXIUnavailablePlayerIds(pack));
  const afterPack = step(pack, 'pack');
  assert.ok(afterPack > before, `pack ${before} -> ${afterPack}`);

  // Claiming every complete album (handleAlbumClaim and the Co-op route both call claimAlbumRewards on a normalized copy).
  const claim = normalizeGameFeatures(shown);
  assert.ok(claimAlbumRewards(claim, 'all').claimed > 0);
  assert.equal(step(claim, 'reward'), 0);

  // Loading the save again (and every Co-op poll, which parses the room): same count, new lists.
  assert.equal(step(normalizeGameFeatures(JSON.parse(JSON.stringify(shown))), 'load'), 0);

  // A new game.
  const fresh = normalizeGameFeatures(initialGameFeatures(2));
  assert.equal(step(fresh, 'new game'), claimableAlbumGroups(fresh).length);
});
