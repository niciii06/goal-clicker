// The commit chain of the save lock, kept in IndexedDB next to the shared save (docs/save-coordination.md).
// Browser storage reaches other tabs a moment later and a tab cannot ask whether it has caught up. IndexedDB transactions of one
// origin are ordered for every tab. So before a lock holder writes anything, it stores an intent (a fresh ticket, its tab, the
// revision it starts from) in IndexedDB; as its very last write it puts the same ticket into the browser storage. The next
// holder reads the intent and decides only once its own storage shows that ticket: writes of one tab arrive in order, so it then
// sees everything the previous holder wrote. An intent that cannot be stored stops the commit before its first write.
import { readSaveRevision } from "./save-revision";

/** The ticket of the last finished commit, written last by every lock holder that stored an intent. */
export const SAVE_TICKET_KEY = "goalClickerSaveTicketV1";
export type SaveIntent = { ticket: string; tab: string; base: number };
const DB_NAME = "goal-clicker-save-fence";
const STORE = "fence";
const KEY = "intent";
/** How long the lock holder waits for its storage to show the previous ticket; then it gives up and writes nothing. */
export const FENCE_WAIT_MS = 3_000;

export type SaveFence = { read: () => Promise<SaveIntent | null>; write: (intent: SaveIntent) => Promise<void> };

type IdbFactory = Pick<IDBFactory, "open">;

function request<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

let opened: Promise<IDBDatabase> | null = null;

/** The fence of this origin, or null where IndexedDB does not exist. Opening errors surface on the first read or write. */
export function browserSaveFence(factory: IdbFactory | undefined = (globalThis as { indexedDB?: IdbFactory }).indexedDB): SaveFence | null {
  if (!factory || typeof factory.open !== "function") return null;
  const db = () => {
    if (!opened) {
      opened = new Promise<IDBDatabase>((resolve, reject) => {
        const req = factory.open(DB_NAME, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
        req.onblocked = () => reject(new Error("IndexedDB open blocked"));
      });
      opened.catch(() => { opened = null; });
    }
    return opened;
  };
  return {
    async read() {
      const tx = (await db()).transaction(STORE, "readonly");
      const value = await request(tx.objectStore(STORE).get(KEY)) as Partial<SaveIntent> | undefined;
      if (!value || typeof value.ticket !== "string" || typeof value.tab !== "string" || !Number.isSafeInteger(value.base)) return null;
      return { ticket: value.ticket, tab: value.tab, base: value.base as number };
    },
    async write(intent: SaveIntent) {
      const tx = (await db()).transaction(STORE, "readwrite");
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
        tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write aborted"));
      });
      tx.objectStore(STORE).put({ ...intent }, KEY);
      await done;
    },
  };
}

type StorageEvents = { addEventListener: (type: "storage", listener: (event: StorageEvent) => void) => void; removeEventListener: (type: "storage", listener: (event: StorageEvent) => void) => void };

/**
 * Resolves true as soon as this tab's view of the storage shows `ticket` (or, with `orRevision`, a revision above it), false after
 * `waitMs`. The wait only bounds how long to try; it never decides who may write (that is the lock).
 */
export function storageShowsTicket(ticket: string, storage: Pick<Storage, "getItem"> = localStorage, events: StorageEvents | undefined = typeof window === "undefined" ? undefined : window, waitMs = FENCE_WAIT_MS, orRevision?: number): Promise<boolean> {
  const shows = () => {
    try { return storage.getItem(SAVE_TICKET_KEY) === ticket || (orRevision !== undefined && readSaveRevision(storage) > orRevision); } catch { return false; }
  };
  if (shows()) return Promise.resolve(true);
  if (!events || waitMs <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (value: boolean) => { clearTimeout(timer); events.removeEventListener("storage", onStorage); resolve(value); };
    const onStorage = () => { if (shows()) finish(true); };
    const timer = setTimeout(() => finish(shows()), waitMs);
    events.addEventListener("storage", onStorage);
  });
}
