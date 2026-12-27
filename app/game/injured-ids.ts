// Ids of the currently injured players (more than zero matches left), in the order of the saved record.
// The list is cached per record object: every write to `cup.injuredPlayerIds` builds a new object (decrement after a
// match, normalisation, new injury on a cloned cup, sale), so the same object always has the same list. That keeps the
// list stable across the per second renders and the Kader reserve filter does not rebuild the whole collection each time.
const cache = new WeakMap<object, readonly string[]>();
const NONE: readonly string[] = Object.freeze([]);

export function injuredPlayerIdList(injuredPlayerIds: Readonly<Record<string, unknown>> | null | undefined): readonly string[] {
  if (!injuredPlayerIds || typeof injuredPlayerIds !== "object") return NONE;
  const cached = cache.get(injuredPlayerIds);
  if (cached) return cached;
  const ids = Object.freeze(Object.entries(injuredPlayerIds).filter(([, matches]) => Number(matches) > 0).map(([playerId]) => playerId));
  cache.set(injuredPlayerIds, ids);
  return ids;
}
