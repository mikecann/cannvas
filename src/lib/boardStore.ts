import type { Stroke } from "../data/types";

const DB_NAME = "cannvas-boards";
const DB_VERSION = 1;
const STORE_NAME = "boards";

export type StoredBoardRecord = {
  date: string;
  strokes: Stroke[];
  revision?: number;
};

let openPromise: Promise<IDBDatabase | null> | null = null;

export function isBoardStoreAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined" && window.indexedDB !== null;
}

function openBoardDb(): Promise<IDBDatabase | null> {
  if (!isBoardStoreAvailable()) return Promise.resolve(null);
  if (openPromise) return openPromise;
  openPromise = new Promise<IDBDatabase | null>((resolve) => {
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
        openPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        openPromise = null;
        resolve(null);
      };
    } catch {
      openPromise = null;
      resolve(null);
    }
  });
  return openPromise;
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

export async function saveBoardsToStore(entries: ReadonlyArray<StoredBoardRecord>): Promise<boolean> {
  const db = await openBoardDb();
  if (!db) return false;
  if (entries.length === 0) return true;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      for (const entry of entries) {
        store.put(entry satisfies StoredBoardRecord);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
