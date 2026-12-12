import assert from "node:assert/strict";
import test from "node:test";
import {
  isBoardStoreAvailable,
  loadAllBoardsFromStore,
  resetBoardStoreCacheForTests,
  saveBoardsToStore,
} from "../src/lib/boardStore.ts";

function installWindow(context, descriptor) {
  const previous = globalThis.window;
  const fakeWindow = {};
  Object.defineProperty(fakeWindow, "indexedDB", descriptor);
  globalThis.window = fakeWindow;
  resetBoardStoreCacheForTests();
  context.after(() => {
    resetBoardStoreCacheForTests();
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
  return fakeWindow;
}

function makeFakeIndexedDb(initialRecords = []) {
  const rows = new Map(initialRecords.map((record) => [record.date, record]));
  let openCalls = 0;

  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => undefined,
    close: () => undefined,
    transaction: () => {
      const tx = { oncomplete: null, onerror: null, onabort: null };
      const finish = () => queueMicrotask(() => tx.oncomplete?.());
      let pending = 0;
      const doneOne = () => {
        pending -= 1;
        if (pending === 0) finish();
      };
      const store = {
        getAll: () => {
          const req = { result: [...rows.values()], onsuccess: null, onerror: null };
          queueMicrotask(() => {
            req.onsuccess?.();
            finish();
          });
          return req;
        },
        get: (key) => {
          pending += 1;
          const req = { result: rows.get(key), onsuccess: null, onerror: null };
          queueMicrotask(() => {
            req.onsuccess?.();
            doneOne();
          });
          return req;
        },
        put: (record) => {
          pending += 1;
          rows.set(record.date, record);
          queueMicrotask(doneOne);
        },
      };
      tx.objectStore = () => store;
      return tx;
    },
  };

  return {
    rows,
    getOpenCalls: () => openCalls,
    indexedDB: {
      open: () => {
        openCalls += 1;
        const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    },
  };
}

test("isBoardStoreAvailable and loadAllBoardsFromStore survive a throwing window.indexedDB getter", async (context) => {
  installWindow(context, {
    configurable: true,
    get() {
      throw new DOMException("blocked", "SecurityError");
    },
  });

  assert.equal(isBoardStoreAvailable(), false);
  assert.equal(await loadAllBoardsFromStore(), null);
});

test("synchronous indexedDB.open() failure is not cached across subsequent retries", async (context) => {
  const fake = makeFakeIndexedDb([{ date: "2026-12-12", revision: 8, strokes: [] }]);
  let attempts = 0;
  installWindow(context, {
    configurable: true,
    value: {
      open: () => {
        attempts += 1;
        if (attempts === 1) throw new Error("transient open error");
        return fake.indexedDB.open();
      },
    },
  });

  assert.equal(await loadAllBoardsFromStore(), null);
  const loaded = await loadAllBoardsFromStore();
  assert.equal(attempts, 2);
  assert.equal(loaded?.["2026-12-12"]?.revision, 8);
});

test("saveBoardsToStore with preserveNewer keeps higher-revision IndexedDB rows untouched", async (context) => {
  const newerStroke = { id: "new", kind: "stroke", color: "#000", width: 5, points: [{ x: 0.2, y: 0.2 }] };
  const olderStroke = { id: "old", kind: "stroke", color: "#000", width: 5, points: [{ x: 0.1, y: 0.1 }] };
  const fake = makeFakeIndexedDb([{ date: "2026-12-12", revision: 8, strokes: [newerStroke] }]);
  installWindow(context, { configurable: true, value: fake.indexedDB });

  const result = await saveBoardsToStore(
    [
      { date: "2026-12-12", revision: 7, strokes: [olderStroke] },
      { date: "2026-12-13", revision: 2, strokes: [olderStroke] },
    ],
    { preserveNewer: true },
  );

  assert.equal(result.saved, true);
  assert.equal(fake.rows.get("2026-12-12")?.revision, 8);
  assert.deepEqual(fake.rows.get("2026-12-12")?.strokes, [newerStroke]);
  assert.equal(result.preservedNewer["2026-12-12"]?.revision, 8);
  assert.equal(fake.rows.get("2026-12-13")?.revision, 2);
});
