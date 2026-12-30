const DB_NAME = 'mastermind_offline_db';
const DB_VERSION = 1;

export const DRAFT_STORE_NAME = 'drafts';
export const OUTBOX_STORE_NAME = 'outbox';
export const CATALOG_STORE_NAME = 'catalog';

export type OfflineStoreName =
  | typeof DRAFT_STORE_NAME
  | typeof OUTBOX_STORE_NAME
  | typeof CATALOG_STORE_NAME;

const memoryStores: Record<OfflineStoreName, Map<string, unknown>> = {
  [DRAFT_STORE_NAME]: new Map<string, unknown>(),
  [OUTBOX_STORE_NAME]: new Map<string, unknown>(),
  [CATALOG_STORE_NAME]: new Map<string, unknown>(),
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined' && window.indexedDB !== null;
  } catch {
    return false;
  }
}

export async function openOfflineDatabase(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return null;
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DRAFT_STORE_NAME)) {
          db.createObjectStore(DRAFT_STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(OUTBOX_STORE_NAME)) {
          db.createObjectStore(OUTBOX_STORE_NAME, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(CATALOG_STORE_NAME)) {
          db.createObjectStore(CATALOG_STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export function resetOfflineDbHandleForTests(): void {
  dbPromise = null;
  memoryStores[DRAFT_STORE_NAME].clear();
  memoryStores[OUTBOX_STORE_NAME].clear();
  memoryStores[CATALOG_STORE_NAME].clear();
}

export async function idbPut<T>(storeName: OfflineStoreName, key: string, value: T): Promise<void> {
  const db = await openOfflineDatabase();
  if (!db) {
    memoryStores[storeName].set(key, structuredClone(value));
    return;
  }

  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB write failed on ${storeName}`));
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbGet<T>(storeName: OfflineStoreName, key: string): Promise<T | null> {
  const db = await openOfflineDatabase();
  if (!db) {
    const found = memoryStores[storeName].get(key);
    return found ? (structuredClone(found) as T) : null;
  }

  return new Promise<T | null>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGetAll<T>(storeName: OfflineStoreName): Promise<T[]> {
  const db = await openOfflineDatabase();
  if (!db) {
    return Array.from(memoryStores[storeName].values()).map((v) => structuredClone(v) as T);
  }

  return new Promise<T[]>((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function idbDelete(storeName: OfflineStoreName, key: string): Promise<void> {
  const db = await openOfflineDatabase();
  if (!db) {
    memoryStores[storeName].delete(key);
    return;
  }

  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error(`IndexedDB delete failed on ${storeName}`));
    } catch (err) {
      reject(err);
    }
  });
}
