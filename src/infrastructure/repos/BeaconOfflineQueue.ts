import type { BeaconBrowserPoint } from "@/application/dtos/BeaconBroadcasterDto";

type QueuedPoint = { id: string; slug: string; point: BeaconBrowserPoint };

// Persists offline browser fixes in IndexedDB until the ingest function accepts them.
export class BeaconOfflineQueue {
  private databasePromise: Promise<IDBDatabase> | null = null;
  private readonly memory = new Map<string, BeaconBrowserPoint>();

  async enqueue(slug: string, point: BeaconBrowserPoint): Promise<void> {
    const key = `${slug}:${point.seq}`;
    this.memory.set(key, point);
    try {
      const database = await this.database();
      await completeTransaction(database, "readwrite", (store) => store.put({ id: key, slug, point }));
    } catch {
      // The in-memory copy remains available for this tab session.
    }
  }

  async list(slug: string, maximum = MAX_BATCH_SIZE): Promise<BeaconBrowserPoint[]> {
    const stored = await this.readStored(slug);
    const merged = new Map<number, BeaconBrowserPoint>(stored.map(({ point }) => [point.seq, point]));
    this.memory.forEach((point, key) => {
      if (key.startsWith(`${slug}:`)) merged.set(point.seq, point);
    });
    return [...merged.values()].sort((left, right) => left.seq - right.seq).slice(0, maximum);
  }

  async remove(slug: string, sequences: number[]): Promise<void> {
    const keys = sequences.map((sequence) => `${slug}:${sequence}`);
    keys.forEach((key) => this.memory.delete(key));
    try {
      const database = await this.database();
      await completeTransaction(database, "readwrite", (store) => keys.forEach((key) => store.delete(key)));
    } catch {
      // Failed persistence cleanup leaves no active in-memory points.
    }
  }

  async count(slug: string): Promise<number> {
    return (await this.list(slug, Number.MAX_SAFE_INTEGER)).length;
  }

  async clearAll(): Promise<void> {
    this.memory.clear();
    try {
      const database = await this.database();
      await completeTransaction(database, "readwrite", (store) => store.clear());
    } catch {
      // Browser storage may be unavailable.
    }
  }

  private async readStored(slug: string): Promise<QueuedPoint[]> {
    try {
      const database = await this.database();
      const transaction = database.transaction(OBJECT_STORE, "readonly");
      const request = transaction.objectStore(OBJECT_STORE).index(SLUG_INDEX).getAll(slug);
      return await requestValue<QueuedPoint[]>(request);
    } catch {
      return [];
    }
  }

  private database(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise;
    this.databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(OBJECT_STORE, { keyPath: "id" });
        store.createIndex(SLUG_INDEX, "slug");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.databasePromise;
  }
}

function completeTransaction(
  database: IDBDatabase,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(OBJECT_STORE, mode);
    action(transaction.objectStore(OBJECT_STORE));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const DATABASE_NAME = "youplot-web-beacon";
const DATABASE_VERSION = 1;
const OBJECT_STORE = "points";
const SLUG_INDEX = "slug";
const MAX_BATCH_SIZE = 100;
