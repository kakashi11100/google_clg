/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export const DB_STORAGE_KEY = 'KTU_RESULT_DB_V3';
export const STORAGE_MODE_KEY = 'KTU_RESULT_STORAGE_MODE';
const IDB_NAME = 'KTU_RESULT_ANALYTICS_IDB';
const IDB_VERSION = 2;
const IDB_STORE = 'snapshots';
const IDB_BACKUP_STORE = 'backups';
const IDB_KEY = 'main_db_v3';

export const LOCAL_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024; // ~5 MB standard browser localStorage quota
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
  idbQuotaKnown?: boolean;
}

export interface PersistSnapshotResult {
  ok: boolean;
  backend: StorageBackendMode;
  bytes: number;
  error?: string;
}

function formatBytesReadable(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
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

/**
 * Remove oversized legacy backup payloads stored in localStorage so localStorage stays tiny (flags only).
 */
export function cleanupLegacyLocalStorageBackups(): string[] {
  const removed: string[] = [];
  if (typeof localStorage === 'undefined') return removed;
  try {
    const toDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.startsWith('KTU_') && k.includes('BACKUP')) {
        toDelete.push(k);
      }
    }
    for (const k of toDelete) {
      localStorage.removeItem(k);
      removed.push(k);
    }
  } catch {
    // ignore
  }
  return removed;
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_BACKUP_STORE)) {
        db.createObjectStore(IDB_BACKUP_STORE);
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

export async function writeToIndexedDB(payload: string): Promise<{ ok: boolean; error?: string }> {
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
        const err = tx.error?.message || 'IndexedDB write failed';
        db.close();
        reject(new Error(err));
      };
      tx.onabort = () => {
        const err = tx.error?.message || 'IndexedDB write aborted';
        db.close();
        reject(new Error(err));
      };
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'IndexedDB write failed' };
  }
}

export async function writeBackupToIndexedDB(backupKey: string, payload: string): Promise<boolean> {
  try {
    const db = await openIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_BACKUP_STORE, 'readwrite');
      tx.objectStore(IDB_BACKUP_STORE).put(payload, backupKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error || new Error('IndexedDB backup write failed'));
      };
    });
    return true;
  } catch {
    return false;
  }
}

export async function readBackupFromIndexedDB(backupKey: string): Promise<string | null> {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_BACKUP_STORE, 'readonly');
      const req = tx.objectStore(IDB_BACKUP_STORE).get(backupKey);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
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
let cachedIdbUsage = 0;
let cachedIdbQuota = 0;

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

  if (cachedMode === 'indexedDB') {
    const effectiveUsage = cachedIdbUsage > 0 ? Math.max(dbBytes, cachedIdbUsage) : dbBytes;
    const quotaBytes = cachedIdbQuota > 0 ? cachedIdbQuota : Math.max(256 * 1024 * 1024, effectiveUsage * 4);
    const percentUsed =
      quotaBytes > 0 ? Math.min(100, Number(((effectiveUsage / quotaBytes) * 100).toFixed(2))) : 0;
    return {
      backend: 'indexedDB',
      dbBytes,
      totalLocalStorageBytes,
      quotaBytes,
      usedFormatted: formatBytesReadable(effectiveUsage),
      quotaFormatted: cachedIdbQuota > 0 ? formatBytesReadable(quotaBytes) : 'IndexedDB (~256+ MB)',
      percentUsed,
      nearLimit: cachedIdbQuota > 0 ? effectiveUsage / quotaBytes >= 0.85 : false,
      idbQuotaKnown: cachedIdbQuota > 0,
    };
  }

  const effectiveLsBytes = Math.max(dbBytes, totalLocalStorageBytes);
  const percentUsed = Math.min(100, Number(((effectiveLsBytes / LOCAL_STORAGE_QUOTA_BYTES) * 100).toFixed(1)));

  return {
    backend: 'localStorage',
    dbBytes,
    totalLocalStorageBytes,
    quotaBytes: LOCAL_STORAGE_QUOTA_BYTES,
    usedFormatted: formatBytesReadable(effectiveLsBytes),
    quotaFormatted: formatBytesReadable(LOCAL_STORAGE_QUOTA_BYTES),
    percentUsed,
    nearLimit: effectiveLsBytes >= LOCAL_STORAGE_MIGRATE_THRESHOLD_BYTES,
    idbQuotaKnown: true,
  };
}

export async function getAsyncStorageStats(currentPayloadJson?: string): Promise<StorageStats> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number' && est.usage >= 0) {
        cachedIdbUsage = est.usage;
      }
      if (typeof est.quota === 'number' && est.quota > 0) {
        cachedIdbQuota = est.quota;
      }
    }
  } catch {
    // ignore storage estimate errors in restricted contexts
  }
  return getStorageStats(currentPayloadJson);
}

export async function persistSnapshot(
  jsonPayload: string,
  onMigrated?: () => void
): Promise<PersistSnapshotResult> {
  const bytes = utf8ByteLength(jsonPayload);
  lastSerializedBytes = bytes;
  cleanupLegacyLocalStorageBackups();

  if (cachedMode === 'indexedDB' || bytes >= LOCAL_STORAGE_MIGRATE_THRESHOLD_BYTES) {
    const idbRes = await writeToIndexedDB(jsonPayload);
    if (idbRes.ok) {
      const wasLs = cachedMode !== 'indexedDB';
      cachedMode = 'indexedDB';
      try {
        localStorage.setItem(STORAGE_MODE_KEY, 'indexedDB');
        localStorage.removeItem(DB_STORAGE_KEY);
      } catch {
        // ignore
      }
      if (wasLs && onMigrated) onMigrated();
      return { ok: true, backend: 'indexedDB', bytes };
    }
    if (bytes >= LOCAL_STORAGE_MIGRATE_THRESHOLD_BYTES) {
      // Do not fall back to localStorage for huge payloads that exceed quota unless localStorage accepts it
      try {
        localStorage.setItem(DB_STORAGE_KEY, jsonPayload);
        localStorage.setItem(STORAGE_MODE_KEY, 'localStorage');
        cachedMode = 'localStorage';
        return { ok: true, backend: 'localStorage', bytes };
      } catch (lsErr) {
        const msg = `IndexedDB save failed (${idbRes.error || 'unknown'}) and localStorage quota exceeded (${lsErr instanceof Error ? lsErr.message : 'QuotaExceededError'}).`;
        return { ok: false, backend: cachedMode, bytes, error: msg };
      }
    }
  }

  try {
    localStorage.setItem(DB_STORAGE_KEY, jsonPayload);
    localStorage.setItem(STORAGE_MODE_KEY, 'localStorage');
    cachedMode = 'localStorage';
    return { ok: true, backend: 'localStorage', bytes };
  } catch (lsErr) {
    // QuotaExceeded fallback to IndexedDB
    const idbRes = await writeToIndexedDB(jsonPayload);
    if (idbRes.ok) {
      cachedMode = 'indexedDB';
      try {
        localStorage.setItem(STORAGE_MODE_KEY, 'indexedDB');
        localStorage.removeItem(DB_STORAGE_KEY);
      } catch {
        // ignore
      }
      if (onMigrated) onMigrated();
      return { ok: true, backend: 'indexedDB', bytes };
    }
    const msg = `Failed to save database (${lsErr instanceof Error ? lsErr.message : 'localStorage error'}; IndexedDB: ${idbRes.error || 'unavailable'}).`;
    return { ok: false, backend: cachedMode, bytes, error: msg };
  }
}

export async function migrateLocalStorageToIndexedDB(currentJsonPayload: string): Promise<boolean> {
  const bytes = utf8ByteLength(currentJsonPayload);
  lastSerializedBytes = bytes;
  cleanupLegacyLocalStorageBackups();
  const res = await writeToIndexedDB(currentJsonPayload);
  if (!res.ok) return false;
  cachedMode = 'indexedDB';
  try {
    localStorage.setItem(STORAGE_MODE_KEY, 'indexedDB');
    localStorage.removeItem(DB_STORAGE_KEY);
  } catch {
    // ignore
  }
  return true;
}
