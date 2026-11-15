/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const DB_STORAGE_KEY = 'KTU_RESULT_DB_V3';
export const STORAGE_MODE_KEY = 'KTU_RESULT_STORAGE_MODE';
const IDB_NAME = 'KTU_RESULT_ANALYTICS_IDB';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'main_db_v3';

export const LOCAL_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024; // ~5 MB standard browser quota
export const LOCAL_STORAGE_MIGRATE_THRESHOLD_BYTES = Math.floor(LOCAL_STORAGE_QUOTA_BYTES * 0.7); // 3.5 MB (70%)

export type StorageBackendMode = 'localStorage' | 'indexedDB';

export interface StorageStats {
  backend: StorageBackendMode;
  dbBytes: number;
  totalLocalStorageBytes: number;
  quotaBytes: number;
  usedFormatted: string;
  quotaFormatted: string;
  percentUsed: number;
  nearLimit: boolean;
}

function formatBytesReadable(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

function getAllLocalStorageBytes(): number {
  try {
    let total = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null) {
        const v = localStorage.getItem(k) || '';
        total += utf8ByteLength(k) + utf8ByteLength(v);
      }
    }
    return total;
  } catch {
    return 0;
  }
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function readFromIndexedDB(): Promise<string | null> {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(IDB_KEY);
      getReq.onsuccess = () => resolve(typeof getReq.result === 'string' ? getReq.result : null);
      getReq.onerror = () => reject(getReq.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function writeToIndexedDB(payload: string): Promise<boolean> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(payload, IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB write failed'));
      };
    });
    return true;
  } catch {
    return false;
  }
}

export async function clearIndexedDB(): Promise<void> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}

let cachedMode: StorageBackendMode =
  typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_MODE_KEY) === 'indexedDB'
    ? 'indexedDB'
    : 'localStorage';

let lastSerializedBytes = 0;

export function getStorageMode(): StorageBackendMode {
  return cachedMode;
}

export function getStorageStats(currentPayloadJson?: string): StorageStats {
  const lsPayload = typeof localStorage !== 'undefined' ? localStorage.getItem(DB_STORAGE_KEY) || '' : '';
  const dbBytes = currentPayloadJson
    ? utf8ByteLength(currentPayloadJson)
    : lastSerializedBytes > 0
    ? lastSerializedBytes
    : utf8ByteLength(lsPayload);
  const totalLocalStorageBytes = getAllLocalStorageBytes();
  const effectiveLsBytes = cachedMode === 'localStorage' ? Math.max(dbBytes, totalLocalStorageBytes) : totalLocalStorageBytes;
  const percentUsed =
    cachedMode === 'localStorage'
      ? Math.min(100, Number(((effectiveLsBytes / LOCAL_STORAGE_QUOTA_BYTES) * 100).toFixed(1)))
      : Number(((dbBytes / LOCAL_STORAGE_QUOTA_BYTES) * 100).toFixed(1));

  return {
    backend: cachedMode,
    dbBytes,
    totalLocalStorageBytes,
    quotaBytes: LOCAL_STORAGE_QUOTA_BYTES,
    usedFormatted: formatBytesReadable(cachedMode === 'localStorage' ? effectiveLsBytes : dbBytes),
    quotaFormatted: formatBytesReadable(LOCAL_STORAGE_QUOTA_BYTES),
    percentUsed,
    nearLimit: cachedMode === 'localStorage' && effectiveLsBytes >= LOCAL_STORAGE_MIGRATE_THRESHOLD_BYTES,
  };
}

export async function persistSnapshot(
  jsonPayload: string,
  onMigrated?: () => void
): Promise<{ backend: StorageBackendMode; bytes: number }> {
  const bytes = utf8ByteLength(jsonPayload);
  lastSerializedBytes = bytes;

  if (cachedMode === 'indexedDB' || bytes >= LOCAL_STORAGE_MIGRATE_THRESHOLD_BYTES) {
    const ok = await writeToIndexedDB(jsonPayload);
    if (ok) {
      const wasLs = cachedMode !== 'indexedDB';
      cachedMode = 'indexedDB';
      try {
        localStorage.setItem(STORAGE_MODE_KEY, 'indexedDB');
        localStorage.removeItem(DB_STORAGE_KEY);
      } catch {
        // ignore
      }
      if (wasLs && onMigrated) onMigrated();
      return { backend: 'indexedDB', bytes };
    }
  }

  try {
    localStorage.setItem(DB_STORAGE_KEY, jsonPayload);
    localStorage.setItem(STORAGE_MODE_KEY, 'localStorage');
    cachedMode = 'localStorage';
    return { backend: 'localStorage', bytes };
  } catch {
    // QuotaExceeded fallback to IndexedDB
    const ok = await writeToIndexedDB(jsonPayload);
    if (ok) {
      cachedMode = 'indexedDB';
      try {
        localStorage.setItem(STORAGE_MODE_KEY, 'indexedDB');
        localStorage.removeItem(DB_STORAGE_KEY);
      } catch {
        // ignore
      }
      if (onMigrated) onMigrated();
      return { backend: 'indexedDB', bytes };
    }
    return { backend: 'localStorage', bytes };
  }
}

export async function migrateLocalStorageToIndexedDB(currentJsonPayload: string): Promise<boolean> {
  const bytes = utf8ByteLength(currentJsonPayload);
  lastSerializedBytes = bytes;
  const ok = await writeToIndexedDB(currentJsonPayload);
  if (!ok) return false;
  cachedMode = 'indexedDB';
  try {
    localStorage.setItem(STORAGE_MODE_KEY, 'indexedDB');
    localStorage.removeItem(DB_STORAGE_KEY);
  } catch {
    // ignore
  }
  return true;
}
