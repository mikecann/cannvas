import type { Stroke } from "../data/types";

const DB_NAME = "cannvas-boards";
const DB_VERSION = 1;
const STORE_NAME = "boards";

export type StoredBoardRecord = {
  date: string;
  strokes: Stroke[];
  revision?: number;
};

export type SaveBoardsResult = {
  saved: boolean;
  /** Any existing IndexedDB records kept because their revision was newer. */
  preservedNewer: Record<string, StoredBoardRecord>;
};

let openPromise: Promise<IDBDatabase | null> | null = null;

export function resetBoardStoreCacheForTests(): void {
  openPromise = null;
}

export function isBoardStoreAvailable(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.indexedDB !== "undefined" && window.indexedDB !== null;
  } catch {
    return false;
  }
}

function openBoardDb(): Promise<IDBDatabase | null> {
  if (!isBoardStoreAvailable()) return Promise.resolve(null);
  if (openPromise) return openPromise;
  let failed = false;
  const promise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "date" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          openPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        failed = true;
        openPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        failed = true;
        openPromise = null;
        resolve(null);
      };
    } catch {
      failed = true;
      openPromise = null;
      resolve(null);
    }
  });
  // A synchronous throw inside open() runs catch before this line; never cache
  // a settled null promise or subsequent retries cannot reopen IndexedDB.
  if (!failed) openPromise = promise;
  return promise;
}

export async function loadAllBoardsFromStore(): Promise<Record<string, StoredBoardRecord> | null> {
  const db = await openBoardDb();
  if (!db) return null;
  return new Promise<Record<string, StoredBoardRecord> | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).getAll();
      request.onsuccess = () => {
        const boards: Record<string, StoredBoardRecord> = {};
        for (const row of request.result as StoredBoardRecord[]) {
          if (row && typeof row.date === "string" && Array.isArray(row.strokes)) {
            boards[row.date] = {
              date: row.date,
              strokes: row.strokes,
              ...(typeof row.revision === "number" ? { revision: row.revision } : {}),
            };
          }
        }
        resolve(boards);
      };
      request.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function normalizeRecord(row: unknown): StoredBoardRecord | null {
  if (!row || typeof row !== "object") return null;
  const candidate = row as Partial<StoredBoardRecord>;
  if (typeof candidate.date !== "string" || !Array.isArray(candidate.strokes)) return null;
  return {
    date: candidate.date,
    strokes: candidate.strokes,
    ...(typeof candidate.revision === "number" ? { revision: candidate.revision } : {}),
  };
}

export async function saveBoardsToStore(
  entries: ReadonlyArray<StoredBoardRecord>,
  options: { preserveNewer?: boolean } = {},
): Promise<SaveBoardsResult> {
  const db = await openBoardDb();
  if (!db) return { saved: false, preservedNewer: {} };
  if (entries.length === 0) return { saved: true, preservedNewer: {} };
  return new Promise<SaveBoardsResult>((resolve) => {
    const preservedNewer: Record<string, StoredBoardRecord> = {};
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const entry of entries) {
        if (options.preserveNewer) {
          const existingReq = store.get(entry.date);
          existingReq.onsuccess = () => {
            const existing = normalizeRecord(existingReq.result);
            const existingRev = existing?.revision ?? 0;
            const incomingRev = entry.revision ?? 0;
            if (existing && existingRev > incomingRev) {
              preservedNewer[entry.date] = existing;
              return;
            }
            store.put(entry satisfies StoredBoardRecord);
          };
        } else {
          store.put(entry satisfies StoredBoardRecord);
        }
      }
      tx.oncomplete = () => resolve({ saved: true, preservedNewer });
      tx.onerror = () => resolve({ saved: false, preservedNewer: {} });
      tx.onabort = () => resolve({ saved: false, preservedNewer: {} });
    } catch {
      resolve({ saved: false, preservedNewer: {} });
    }
  });
}
