import type { CapturedPhoto } from './viewfinder';

export const BACKUP_BYTES = 2_390_264;

const DB_NAME = 'sony-a7c2-storage';
const DB_VERSION = 1;
const STORE_NVRAM = 'nvram';
const STORE_PHOTOS = 'photos';
const NVRAM_KEY = 'backup_v1';
const PHOTOS_KEY = 'gallery_v1';

interface NvramRecord {
  backup: Uint8Array;
  updatedAt: number;
  writeCount: number;
  setupComplete?: boolean;
  guideSeen?: boolean;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NVRAM)) {
        db.createObjectStore(STORE_NVRAM);
      }
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        db.createObjectStore(STORE_PHOTOS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Schedule requests synchronously. Resolve only after all their success
// callbacks (including nested requests) have committed, then close the DB.
async function transact<T>(
  name: typeof STORE_NVRAM | typeof STORE_PHOTOS,
  mode: 'readonly' | 'readwrite',
  schedule: (store: IDBObjectStore) => T,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(name, mode);
      tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted'));
      try {
        const result = schedule(tx.objectStore(name));
        tx.oncomplete = () => resolve(result);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export async function loadNvram(): Promise<NvramRecord | null> {
  try {
    const request = await transact(STORE_NVRAM, 'readonly', (store) => store.get(NVRAM_KEY));
    const record = request.result as NvramRecord | undefined;
    return record?.backup instanceof Uint8Array && record.backup.byteLength === BACKUP_BYTES ? record : null;
  } catch {
    return null;
  }
}

function writeBackup(record?: NvramRecord) {
  return transact(STORE_NVRAM, 'readwrite', (store) => {
    if (record) store.put(record, NVRAM_KEY);
    else store.delete(NVRAM_KEY);
  });
}

export const saveNvram = (record: NvramRecord) => writeBackup(record);
export const clearNvram = () => writeBackup();

// The original store contained a single array. Migrate on the next successful
// mutation, then only write new media and the ordered list of immutable IDs.
const MEDIA_ORDER = 'media_order';
const MEDIA_RATINGS = 'media_ratings';
const PROTECTED_IDS = 'protected_media_ids';
const mediaKey = (id: string) => 'media/' + id;

// Staged captures are recoverable but never part of the mounted gallery.
// Promotion and clearing the recovery marker share one transaction.
const pendingKey = (id: string) => 'pending/' + id;

export function stageCapture(photo: CapturedPhoto) {
  return transact(STORE_PHOTOS, 'readwrite', (store) => {
    store.put(photo, mediaKey(photo.id));
    store.put(photo.id, pendingKey(photo.id));
  });
}

export function loadPending(): Promise<CapturedPhoto[]> {
  return transact(STORE_PHOTOS, 'readonly', (store) => {
    const pending = store.getAll(IDBKeyRange.bound('pending/', 'pending/\uffff'));
    const photos: CapturedPhoto[] = [];
    pending.onsuccess = () => {
      for (const id of pending.result) {
        const item = store.get(mediaKey(id));
        item.onsuccess = () => {
          if (item.result) photos.push(item.result);
        };
      }
    };
    return photos;
  });
}

export function loadPhotos(): Promise<CapturedPhoto[]> {
  return transact(STORE_PHOTOS, 'readonly', (store) => {
    const protection = store.get(PROTECTED_IDS);
    const ratings = store.get(MEDIA_RATINGS);
    const order = store.get(MEDIA_ORDER);
    const photos: CapturedPhoto[] = [];
    order.onsuccess = () => {
      const ids: string[] | undefined = order.result;
      if (!ids) {
        const legacy = store.get(PHOTOS_KEY);
        legacy.onsuccess = () => {
          for (const item of legacy.result ?? []) photos.push(item);
        };
        return;
      }
      const locked = new Set<string>(protection.result);
      for (const id of ids) {
        const req = store.get(mediaKey(id));
        req.onsuccess = () => {
          if (!req.result) store.transaction.abort();
          else {
            if (ratings.result) req.result.rating = ratings.result.get(id);
            if (protection.result) req.result.protected = locked.has(id);
            photos.push(req.result);
          }
        };
      }
    };
    return photos;
  });
}

export function savePhotos(photos: CapturedPhoto[]): Promise<void> {
  return transact(STORE_PHOTOS, 'readwrite', (store) => {
    const order = store.get(MEDIA_ORDER);
    order.onsuccess = () => {
      const remaining = new Set<string>(order.result);
      for (const item of photos) {
        if (!remaining.delete(item.id)) {
          const marker = store.get(pendingKey(item.id));
          marker.onsuccess = () => {
            if (marker.result === item.id) store.delete(pendingKey(item.id));
            else store.put(item, mediaKey(item.id));
          };
        }
      }
      for (const id of remaining) store.delete(mediaKey(id));
      store.put(
        new Map(photos.filter((item) => item.rating != null).map((item) => [item.id, item.rating])),
        MEDIA_RATINGS,
      );
      // Protection can change without replacing a multi-megabyte payload.
      store.put(
        photos.filter((item) => item.protected).map((item) => item.id),
        PROTECTED_IDS,
      );
      store.put(
        photos.map((item) => item.id),
        MEDIA_ORDER,
      );
      if (!order.result) store.delete(PHOTOS_KEY);
    };
  });
}
