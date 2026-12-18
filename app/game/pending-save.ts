// Progress a tab could not commit yet, kept under a key that only this tab writes (docs/save-coordination.md).
// A slot is never the save itself: it is the game this tab had on top of revision `base`. Only a commit under the save lock
// turns it into the stored game, or into the restore copy of the replacement that came after it.

/** One slot per tab: `goalClickerPendingV1:<tab id>`. */
export const PENDING_SAVE_PREFIX = "goalClickerPendingV1:";
/** The account the save belongs to lives in the cloud metadata (cloud-sync CLOUD_META_KEY, same text). */
export const SAVE_OWNER_META_KEY = "goalClickerCloudMetaV1";

export type PendingSlot = { v: 1; tab: string; base: number; owner: string | null; at: number; game: string };
type ListStorage = Pick<Storage, "getItem"> & Partial<Pick<Storage, "key" | "length">>;

export function pendingSaveKey(tab: string) {
  return PENDING_SAVE_PREFIX + tab;
}

/** The account of the stored save, null for a guest (also when the metadata cannot be read). */
export function readSaveOwner(storage: Pick<Storage, "getItem">): string | null {
  try {
    const meta = JSON.parse(storage.getItem(SAVE_OWNER_META_KEY) ?? "null") as { userId?: unknown } | null;
    return typeof meta?.userId === "string" ? meta.userId : null;
  } catch {
    return null;
  }
}

export function parsePendingSlot(raw: string | null): PendingSlot | null {
  try {
    const slot = JSON.parse(raw ?? "null") as Partial<PendingSlot> | null;
    if (!slot || slot.v !== 1 || typeof slot.tab !== "string" || typeof slot.game !== "string") return null;
    if (!Number.isSafeInteger(slot.base) || (slot.base as number) < 0 || !Number.isFinite(slot.at)) return null;
    if (slot.owner !== null && typeof slot.owner !== "string") return null;
    return slot as PendingSlot;
  } catch {
    return null;
  }
}

/** Every readable slot in this storage (a storage without key enumeration has none). */
export function readPendingSlots(storage: ListStorage): { key: string; slot: PendingSlot }[] {
  if (typeof storage.key !== "function" || typeof storage.length !== "number") return [];
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key && key.startsWith(PENDING_SAVE_PREFIX)) keys.push(key);
  }
  const slots: { key: string; slot: PendingSlot }[] = [];
  for (const key of keys) {
    const slot = parsePendingSlot(storage.getItem(key));
    if (slot && key === pendingSaveKey(slot.tab)) slots.push({ key, slot });
  }
  return slots;
}
