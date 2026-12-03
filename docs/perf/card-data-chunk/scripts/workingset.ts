// Which entries of the FC27 lookup tables does building the player catalogue read? (scratch copy with Proxy-wrapped tables)
const W = '/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/ws/app/';
async function main() {
  const pos = await import(W + 'fc27-positions.ts'); const rat = await import(W + 'fc27-ratings.ts');
  const fd = await import(W + 'feature-data.ts');
  const used = (globalThis as any).__used as Record<string, Set<string>>;
  const report = (name: string, keys: string[]) => { const u = used[name] ?? new Set(); const hit = keys.filter((k) => u.has(k)); console.log(`${name}: ${keys.length} keys, read while building the catalogue ${hit.length}, never read ${keys.length - hit.length}`); return new Set(keys.filter((k) => !u.has(k))); };
  const unusedPos = report('FC27_POSITION_BY_SOURCE_ID', pos.__RAW_KEYS_FC27_POSITION_BY_SOURCE_ID);
  const unusedRat = report('FC27_RATING_BY_SOURCE_ID', rat.__RAW_KEYS_FC27_RATING_BY_SOURCE_ID);
  console.log('catalogue players', fd.STAR_XI_PLAYERS.length);
  // normalisation of a fresh and a big returning save must not read further keys
  const before = new Set([...(used.FC27_POSITION_BY_SOURCE_ID ?? []), ...(used.FC27_RATING_BY_SOURCE_ID ?? [])]).size;
  const f = fd.normalizeGameFeatures(undefined as never);
  f.starXI = { ...f.starXI, ownedIds: fd.STAR_XI_PLAYERS.map((p: any) => p.id) };
  fd.normalizeGameFeatures(JSON.parse(JSON.stringify(f)));
  const after = new Set([...(used.FC27_POSITION_BY_SOURCE_ID ?? []), ...(used.FC27_RATING_BY_SOURCE_ID ?? [])]).size;
  console.log('extra keys read by normalisation (all players owned):', after - before);
  const fs = await import('node:fs');
  fs.writeFileSync('/tmp/claude-0/-home-user-goal-clicker/8bb97686-a60b-5aca-8557-d66f0e670e9e/scratchpad/perf/workingset.json', JSON.stringify({ unusedPos: [...unusedPos], unusedRat: [...unusedRat] }));
}
main();
