import { brand } from "./brand";

export interface CachedApiEntry<T = unknown> {
  url: string;
  data: T;
  etag: string | null;
  savedAt: string;
  updatedAtMs: number;
}

const STORAGE_PREFIX = `${brand.storageKeyPrefix}_api_cache_v1:`;
const ROUTE_MAP_PREFIX = `${brand.storageKeyPrefix}_route_map_v1:`;
const IDB_NAME = `${brand.storageKeyPrefix}_api_cache`;
const IDB_STORE = "responses";
const MAX_LOCAL_ENTRIES = 40;

const BLOCKED_PATH_PREFIXES = ["/api/admin", "/api/auth", "/api/ingest", "/api/stream"];

export function isCacheablePublicUrl(urlOrPath: string): boolean {
  try {
    const pathname = urlOrPath.startsWith("http")
      ? new URL(urlOrPath).pathname
      : urlOrPath.split("?")[0] ?? "";
    return !BLOCKED_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  } catch {
    return false;
  }
}

function storageKey(url: string): string {
  return `${STORAGE_PREFIX}${url}`;
}

function getLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function evictOldestLocalEntries(storage: Storage, keepCount = MAX_LOCAL_ENTRIES): void {
  try {
    const entries: Array<{ key: string; updatedAtMs: number }> = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key || !key.startsWith(STORAGE_PREFIX)) continue;
      let updatedAtMs = 0;
      try {
        const raw = storage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<CachedApiEntry>;
          updatedAtMs = typeof parsed.updatedAtMs === "number" ? parsed.updatedAtMs : 0;
        }
      } catch {
        updatedAtMs = 0;
      }
      entries.push({ key, updatedAtMs });
    }
    if (entries.length <= keepCount) return;
    entries.sort((a, b) => a.updatedAtMs - b.updatedAtMs);
    const toRemove = entries.length - keepCount;
    for (let i = 0; i < toRemove; i += 1) {
      const item = entries[i];
      if (item) storage.removeItem(item.key);
    }
  } catch {
    // ignore storage eviction failures
  }
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "url" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbEntry<T>(entry: CachedApiEntry<T>): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function readIdbEntry<T>(url: string): Promise<CachedApiEntry<T> | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(url);
      req.onsuccess = () => {
        db.close();
        const res = req.result as CachedApiEntry<T> | undefined;
        resolve(res && res.data !== undefined ? res : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export function readPersistentEntrySync<T>(url: string): CachedApiEntry<T> | null {
  if (!isCacheablePublicUrl(url)) return null;
  const storage = getLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKey(url));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedApiEntry<T>;
    if (!parsed || parsed.data === undefined) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function readPersistentEntry<T>(url: string): Promise<CachedApiEntry<T> | null> {
  const sync = readPersistentEntrySync<T>(url);
  if (sync) return sync;
  if (!isCacheablePublicUrl(url)) return null;
  return readIdbEntry<T>(url);
}

export function writePersistentEntry<T>(entry: CachedApiEntry<T>): void {
  if (!isCacheablePublicUrl(entry.url)) return;
  const storage = getLocalStorage();
  if (storage) {
    const key = storageKey(entry.url);
    const serialized = JSON.stringify(entry);
    try {
      storage.setItem(key, serialized);
      evictOldestLocalEntries(storage, MAX_LOCAL_ENTRIES);
    } catch {
      // Retry once after evicting half of cached entries on quota overflow
      evictOldestLocalEntries(storage, Math.floor(MAX_LOCAL_ENTRIES / 2));
      try {
        storage.setItem(key, serialized);
      } catch {
        // localStorage full; IndexedDB mirror below still catches it
      }
    }
  }
  void writeIdbEntry(entry);
}

export function saveRouteApiUrl(routeKey: string, apiUrl: string): void {
  const storage = getLocalStorage();
  if (!storage || !routeKey || !isCacheablePublicUrl(apiUrl)) return;
  try {
    storage.setItem(`${ROUTE_MAP_PREFIX}${routeKey}`, apiUrl);
  } catch {
    // ignore storage errors
  }
}

export function readRouteApiUrl(routeKey: string): string | null {
  const storage = getLocalStorage();
  if (!storage || !routeKey) return null;
  try {
    return storage.getItem(`${ROUTE_MAP_PREFIX}${routeKey}`);
  } catch {
    return null;
  }
}

export function clearPersistentCache(): void {
  const storage = getLocalStorage();
  if (storage) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const k = storage.key(i);
        if (k && (k.startsWith(STORAGE_PREFIX) || k.startsWith(ROUTE_MAP_PREFIX))) {
          keys.push(k);
        }
      }
      for (const k of keys) storage.removeItem(k);
    } catch {
      // ignore
    }
  }
}
