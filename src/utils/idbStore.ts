import type { LocationProfile, Project } from '../types';

const DB_NAME = 'cineforge_zero_cost_backup_db';
const DB_VERSION = 1;
const STORE_SNAPSHOTS = 'snapshots';

export interface BrowserStorageQuota {
  supported: boolean;
  indexedDbAvailable: boolean;
  usageBytes: number;
  quotaBytes: number;
  percentUsed: number;
  warning: string | null;
}

function isIndexedDbSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openBackupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbSupported()) {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SNAPSHOTS)) {
        db.createObjectStore(STORE_SNAPSHOTS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB.'));
  });
}

export async function saveSnapshotToIndexedDb(
  projects: Project[],
  locations: LocationProfile[]
): Promise<{ saved: boolean; savedAt?: string; error?: string }> {
  try {
    const db = await openBackupDb();
    const savedAt = new Date().toISOString();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readwrite');
      tx.objectStore(STORE_SNAPSHOTS).put({
        id: 'studio_state',
        savedAt,
        projects,
        locations,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed.'));
    });
    db.close();
    return { saved: true, savedAt };
  } catch (err: any) {
    return {
      saved: false,
      error: err?.message || 'IndexedDB storage quota reached or unavailable.',
    };
  }
}

export async function loadSnapshotFromIndexedDb(): Promise<{
  projects: Project[];
  locations: LocationProfile[];
  savedAt: string;
} | null> {
  try {
    const db = await openBackupDb();
    const result = await new Promise<any>((resolve, reject) => {
      const tx = db.transaction(STORE_SNAPSHOTS, 'readonly');
      const req = tx.objectStore(STORE_SNAPSHOTS).get('studio_state');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('IndexedDB read failed.'));
    });
    db.close();
    if (!result || !Array.isArray(result.projects)) return null;
    return {
      projects: result.projects,
      locations: Array.isArray(result.locations) ? result.locations : [],
      savedAt: result.savedAt || '',
    };
  } catch {
    return null;
  }
}

export async function getBrowserStorageQuota(): Promise<BrowserStorageQuota> {
  const idbOk = isIndexedDbSupported();
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return {
      supported: false,
      indexedDbAvailable: idbOk,
      usageBytes: 0,
      quotaBytes: 0,
      percentUsed: 0,
      warning:
        'Browser storage quota API unavailable. Browser caches can be evicted anytime — always download ZIP backups.',
    };
  }
  try {
    const est = await navigator.storage.estimate();
    const usage = est.usage || 0;
    const quota = est.quota || 0;
    const percentUsed = quota > 0 ? Math.min(100, Math.round((usage / quota) * 1000) / 10) : 0;
    const warning =
      percentUsed >= 80
        ? `Browser storage is ${percentUsed}% full. Download ZIP backups and clear old snapshots to prevent data loss.`
        : 'IndexedDB is an optional client-side convenience cache only. Clearing site data removes it — always download ZIP backups for permanent safety.';
    return {
      supported: true,
      indexedDbAvailable: idbOk,
      usageBytes: usage,
      quotaBytes: quota,
      percentUsed,
      warning,
    };
  } catch {
    return {
      supported: false,
      indexedDbAvailable: idbOk,
      usageBytes: 0,
      quotaBytes: 0,
      percentUsed: 0,
      warning: 'Could not read browser storage quota. Keep downloaded ZIP backups.',
    };
  }
}
