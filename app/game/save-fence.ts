// The revision of the last commit, kept in IndexedDB next to the shared save (docs/save-coordination.md).
// Browser storage reaches other tabs a moment later and a tab cannot ask whether it has caught up yet. IndexedDB transactions
// of one origin are ordered for every tab: a commit stores its revision here before it lets go of the save lock, so the next
// holder of the lock knows which revision its view of the storage has to show at least before it may decide anything.
import { readSaveRevision, SAVE_REVISION_KEY } from "./save-revision";

const DB_NAME = "goal-clicker-save-fence";
const STORE = "fence";
const KEY = "revision";
/** How long the lock holder waits for the storage to show the fenced revision; then it gives up and writes nothing. */
export const FENCE_WAIT_MS = 3_000;

export type SaveFence = { read: () => Promise<number>; write: (revision: number) => Promise<void> };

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
      const value = await request(tx.objectStore(STORE).get(KEY));
      const revision = Number(value);
      return Number.isSafeInteger(revision) && revision > 0 ? revision : 0;
    },
    async write(revision: number) {
      const tx = (await db()).transaction(STORE, "readwrite");
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
        tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write aborted"));
      });
      const store = tx.objectStore(STORE);
      // Never backwards: a revision only grows (a slower commit of an older revision must not lower it).
      const current = Number(await request(store.get(KEY)));
      if (!(Number.isSafeInteger(current) && current >= revision)) store.put(revision, KEY);
      await done;
    },
  };
}

type StorageEvents = { addEventListener: (type: "storage", listener: (event: StorageEvent) => void) => void; removeEventListener: (type: "storage", listener: (event: StorageEvent) => void) => void };

/**
 * Resolves true as soon as this tab's view of the storage shows `revision` or a newer one, false after `waitMs`.
 * The wait only bounds how long to try; it never decides who may write (that is the lock).
 */
export function storageShowsRevision(revision: number, storage: Pick<Storage, "getItem"> = localStorage, events: StorageEvents | undefined = typeof window === "undefined" ? undefined : window, waitMs = FENCE_WAIT_MS): Promise<boolean> {
  const shows = () => { try { return readSaveRevision(storage) >= revision; } catch { return false; } };
  if (shows()) return Promise.resolve(true);
  if (!events) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (value: boolean) => { clearTimeout(timer); events.removeEventListener("storage", onStorage); resolve(value); };
    const onStorage = (event: StorageEvent) => { if ((event.key === SAVE_REVISION_KEY || event.key === null) && shows()) finish(true); };
    const timer = setTimeout(() => finish(shows()), waitMs);
    events.addEventListener("storage", onStorage);
  });
}
