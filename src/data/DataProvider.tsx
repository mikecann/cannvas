import {
  type Context,
  createContext,
  type Dispatch,
  type PropsWithChildren,
  type SetStateAction,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConvexProvider, ConvexReactClient, useAction, useConvex, useMutation, useQueries } from "convex/react";
import { makeUseQueryWithStatus } from "convex-helpers/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  backupContentKey,
  backupRetryDelayMs,
  boardRevision,
  boardsNeedingBackup,
  isValidRevision,
  jsonLength,
  MAX_BACKUP_JSON_LENGTH,
  reconcileBoardRevisions,
  toBackupState,
  toBackupStrokes,
} from "../lib/deviceBackup";
import {
  isBoardStoreAvailable,
  loadAllBoardsFromStore,
  saveBoardsToStore,
  type StoredBoardRecord,
} from "../lib/boardStore";
import { boundBoardStrokes } from "../lib/strokes";
import { homeCalendarRange } from "../lib/calendar";
import { usePolling } from "../lib/usePolling";
import type {
  BackupStatus,
  BoardsData,
  CalendarData,
  CalendarEvent,
  CalendarMonth,
  CalendarStatus,
  Chore,
  ChoreCategory,
  ChoresData,
  Completion,
  DeviceStatus,
  NewsData,
  NewsHeadline,
  Stroke,
  TabletCompletion,
  TabletSchedule,
  TabletsData,
  Todo,
  TodosData,
} from "./types";

const DEVICE_STORAGE_KEY = "cannvas-device-data-v2";
const LEGACY_LOCAL_STORAGE_KEY = "cannvas-local-data-v1";
const DEVICE_ID = import.meta.env.VITE_CANNVAS_DEVICE_ID
  ?? (import.meta.env.PROD ? "mirror" : "development");
// Only the kiosk build on the Pi has this. The public site is a separate build
// that never includes this module.
const DEVICE_TOKEN = import.meta.env.VITE_CANNVAS_DEVICE_TOKEN?.trim() ?? "";
const BACKUP_DEBOUNCE_MS = 500;
const PERSIST_DEBOUNCE_MS = 400;
const MAX_PERSIST_WAIT_MS = 2_000;
const MAX_IDB_READ_RETRIES = 3;
const RECOVERY_PAGE_SIZE = 50;
const CALENDAR_CACHE_KEY = "cannvas-calendar-cache-v1";
const CALENDAR_REQUEST_TIMEOUT_MS = 30_000;
const CALENDAR_RETRY_MS = 60_000;
const CALENDAR_REFRESH_MS = 15 * 60_000;
const CALENDAR_RELOAD_COOLDOWN_MS = 10 * 60_000;
const CALENDAR_RELOAD_KEY = "cannvas-calendar-reload-at";
const NEWS_REFRESH_MS = 60 * 60_000;
const NEWS_RETRY_MS = 5 * 60_000;
const TABLET_SCHEDULE_VERSION = 1;
const COLORS = ["#ff8066", "#ffbf47", "#5ec6a5", "#6ba7ff", "#a77bea", "#ff7eb3"];
const PREVIEW_HEADLINES: NewsHeadline[] = [
  { title: "World headlines will update automatically", url: "https://www.bbc.com/news/world" },
  { title: "The news source can be changed later", url: "https://www.bbc.com/news/world" },
  { title: "Fresh stories appear throughout the day", url: "https://www.bbc.com/news/world" },
];
const INITIAL_TABLET_HISTORY: TabletCompletion[] = [
  { id: "history-nuheart-2025-08-20", tabletId: "nuheart", takenDate: "2025-08-20" },
  { id: "history-milbemax-2025-09-20", tabletId: "milbemax", takenDate: "2025-09-20" },
  { id: "history-bravecto-2025-09-25", tabletId: "bravecto", takenDate: "2025-09-25" },
  { id: "history-nuheart-2025-10-20", tabletId: "nuheart", takenDate: "2025-10-20" },
  { id: "history-nuheart-2025-11-20", tabletId: "nuheart", takenDate: "2025-11-20" },
  { id: "history-milbemax-2025-12-20", tabletId: "milbemax", takenDate: "2025-12-20" },
  { id: "history-bravecto-2025-12-25", tabletId: "bravecto", takenDate: "2025-12-25" },
  { id: "history-nuheart-2026-01-20", tabletId: "nuheart", takenDate: "2026-01-20" },
  { id: "history-nuheart-2026-02-20", tabletId: "nuheart", takenDate: "2026-02-20" },
  { id: "history-milbemax-2026-03-20", tabletId: "milbemax", takenDate: "2026-03-20" },
  { id: "history-bravecto-2026-03-25", tabletId: "bravecto", takenDate: "2026-03-25" },
  { id: "history-nuheart-2026-04-20", tabletId: "nuheart", takenDate: "2026-04-20" },
];

function previewCalendarEvents(): CalendarEvent[] {
  const at = (offset: number, hour: number, minute = 0) => {
    const value = new Date();
    value.setHours(hour, minute, 0, 0);
    value.setDate(value.getDate() + offset);
    return value.toISOString();
  };
  return [
    { id: "preview-school", title: "School assembly", start: at(0, 9), end: at(0, 10), allDay: false },
    { id: "preview-soccer", title: "Joshie Soccer", start: at(1, 15, 15), end: at(1, 16), allDay: false },
    { id: "preview-dinner", title: "Family dinner", start: at(3, 18), end: at(3, 19, 30), allDay: false },
    { id: "preview-doctor", title: "Doctor appointment", start: at(6, 11, 15), end: at(6, 11, 45), allDay: false },
  ];
}

function readCalendarCache(): CalendarEvent[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(CALENDAR_CACHE_KEY) ?? "[]") as CalendarEvent[];
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function hasCurrentCalendarEvents(events: CalendarEvent[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return events.some((event) => new Date(event.end) > today);
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = window.setTimeout(() => reject(new Error("Calendar request timed out")), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout !== undefined) window.clearTimeout(timeout);
  }
}

type LocalState = {
  boards: Record<string, Stroke[]>;
  chores: Chore[];
  completions: Completion[];
  todos: Todo[];
  tabletSchedules: TabletSchedule[];
  tabletCompletions: TabletCompletion[];
};

type DeviceState = LocalState & {
  // The device revision at which each board last changed. Boards are backed
  // up one document per date, so this says which ones need uploading.
  boardRevisions: Record<string, number>;
  version: 2;
  tabletScheduleVersion: number;
  revision: number;
  updatedAt: number;
};

type ConvexChore = Omit<Chore, "category"> & { category?: ChoreCategory; _id: string };

function createInitialLocalState(): LocalState {
  return {
    boards: {},
    chores: [
      { id: "make-bed", name: "Make my bed", valueCents: 50, category: "standard", color: COLORS[0], position: 0 },
      { id: "feed-pets", name: "Feed the pets", valueCents: 50, category: "standard", color: COLORS[2], position: 1 },
      { id: "tidy-room", name: "Tidy my room", valueCents: 100, category: "standard", color: COLORS[3], position: 2 },
    ],
    completions: [],
    todos: [],
    tabletSchedules: [
      { id: "nuheart", name: "Nuheart", purpose: "Heartworm", cadenceMonths: 1, color: "#ed6a5a", dueDate: "2026-08-20" },
      { id: "milbemax", name: "Milbemax", purpose: "Intestinal worms", cadenceMonths: 3, color: "#5f8fda", dueDate: "2026-09-20" },
      { id: "bravecto", name: "Bravecto", purpose: "Fleas and ticks", cadenceMonths: 3, color: "#8c6bc7", dueDate: "2026-09-25" },
    ],
    tabletCompletions: INITIAL_TABLET_HISTORY,
  };
}

function toDeviceState(value: Partial<LocalState & Pick<DeviceState, "revision" | "tabletScheduleVersion" | "boardRevisions">>): DeviceState {
  const fallback = createInitialLocalState();
  const needsTabletScheduleMigration = value.tabletScheduleVersion !== TABLET_SCHEDULE_VERSION;
  return {
    version: 2,
    tabletScheduleVersion: TABLET_SCHEDULE_VERSION,
    // Older builds accepted any revision. One past the server's cap would be
    // rejected on every save, so start again from 0 and let the server's
    // answer move it forward.
    revision: isValidRevision(value.revision) ? value.revision : 0,
    updatedAt: Date.now(),
    boards: value.boards ?? fallback.boards,
    boardRevisions: isValidRevision(value.revision) && value.boardRevisions && typeof value.boardRevisions === "object"
      ? Object.fromEntries(Object.entries(value.boardRevisions).filter(([, revision]) => isValidRevision(revision)))
      : {},
    chores: (value.chores ?? fallback.chores).map((chore) => ({
      ...chore,
      category: chore.category ?? "standard",
    })),
    completions: value.completions ?? fallback.completions,
    // Older device snapshots pre-date To-do's. An empty list migrates them
    // without replacing any device-owned data with a remote default.
    todos: value.todos ?? fallback.todos,
    tabletSchedules: fallback.tabletSchedules.map((defaultSchedule) => {
      const stored = value.tabletSchedules?.find(({ id }) => id === defaultSchedule.id);
      // Seed Mike's agreed schedule once, then preserve any future manual
      // adjustment made from the date picker.
      return {
        ...defaultSchedule,
        dueDate: needsTabletScheduleMigration ? defaultSchedule.dueDate : stored?.dueDate,
      };
    }),
    tabletCompletions: [
      ...INITIAL_TABLET_HISTORY,
      ...(value.tabletCompletions ?? []).filter(({ id }) => !INITIAL_TABLET_HISTORY.some((entry) => entry.id === id)),
    ],
  };
}

function addMonthsToDateKey(dateKey: string, months: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const targetMonth = month - 1 + months;
  const targetYear = year + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  const result = new Date(targetYear, normalizedMonth, Math.min(day, lastDay));
  return [result.getFullYear(), String(result.getMonth() + 1).padStart(2, "0"), String(result.getDate()).padStart(2, "0")].join("-");
}

function nextTabletDueDate(tablet: TabletSchedule): string | undefined {
  if (!tablet.dueDate) return undefined;

  let nextDate = addMonthsToDateKey(tablet.dueDate, tablet.cadenceMonths);
  if (tablet.id !== "nuheart") return nextDate;

  // Milbemax is given on the 20th in March, June, September and December.
  // It replaces Nuheart in those months, so advance to the following month.
  const month = Number(nextDate.slice(5, 7));
  if (month % 3 === 0) nextDate = addMonthsToDateKey(nextDate, 1);
  return nextDate;
}

type StoredDevicePayload = Partial<LocalState & Pick<DeviceState, "revision" | "tabletScheduleVersion" | "boardRevisions">> & {
  boardsInIndexedDb?: boolean;
  storedBoardDates?: string[];
  partialInlineDates?: string[];
};

type StoredEnvelope = {
  state: DeviceState;
  boardsInIndexedDb: boolean;
  storedBoardDates: string[];
  partialInlineDates: string[];
};

function readStoredEnvelope(key: string): StoredEnvelope | null {
  try {
    const stored = window.localStorage.getItem(key);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as StoredDevicePayload;
    const storedBoardDates = Array.isArray(parsed.storedBoardDates)
      ? parsed.storedBoardDates.filter((date): date is string => typeof date === "string")
      : [];
    const partialInlineDates = Array.isArray(parsed.partialInlineDates)
      ? parsed.partialInlineDates.filter((date): date is string => typeof date === "string")
      : [];
    return {
      state: toDeviceState(parsed),
      boardsInIndexedDb: parsed.boardsInIndexedDb === true,
      storedBoardDates,
      partialInlineDates,
    };
  } catch {
    return null;
  }
}

type WriteDeviceOptions =
  | { boardsInIndexedDb: false }
  | {
      boardsInIndexedDb: true;
      durableBoardRevisions: Record<string, number>;
      storedBoardDates: string[];
      inlineBoards?: Record<string, Stroke[]>;
      partialInlineDates?: string[];
    };

function writeDeviceState(state: DeviceState, options: WriteDeviceOptions): boolean {
  try {
    const payload = options.boardsInIndexedDb
      ? {
          ...state,
          boards: options.inlineBoards ?? {},
          boardRevisions: options.durableBoardRevisions,
          boardsInIndexedDb: true,
          storedBoardDates: options.storedBoardDates,
          ...(options.partialInlineDates && options.partialInlineDates.length > 0
            ? { partialInlineDates: options.partialInlineDates }
            : {}),
        }
      : { ...state, boardsInIndexedDb: false };
    window.localStorage.setItem(DEVICE_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    // localStorage is capped around 5 MiB. Never throw QuotaExceededError
    // out of a React effect and crash the wall.
    return false;
  }
}

function mergeStrokeLists(existing: Stroke[], incoming: Stroke[]): Stroke[] {
  const seen = new Set(existing.map((stroke) => stroke.id));
  const combined = [...existing, ...incoming.filter((stroke) => !seen.has(stroke.id))];
  return boundBoardStrokes(combined);
}

type PersistenceHandle = {
  stageBoardWrite: (date: string, strokes: Stroke[]) => void;
  persistNow: () => Promise<boolean>;
  markBoardsStoredInIdb: (boards: Record<string, Stroke[]>, boardRevisions: Record<string, number>) => void;
  markBoardsInlineFallback: () => void;
  markIdbWritesSuspended: (preserveIdbPointer: boolean, unreadDates?: Iterable<string>) => void;
};

// Persists whiteboards per date in IndexedDB (with each row's revision) and
// keeps only lightweight metadata in localStorage. Serializes flushes so
// localStorage never publishes a board revision before its strokes are durable
// in IndexedDB, and bounds debounce wait so a sustained burst flushes every 2s.
function useDevicePersistence(
  state: DeviceState | null,
  setState: Dispatch<SetStateAction<DeviceState | null>>,
  initialEnvelope: StoredEnvelope | null,
): PersistenceHandle {
  // Any boards left inline in an IndexedDB-mode envelope (saved while IDB was
  // unavailable) start dirty so they migrate into IndexedDB on the next flush.
  const dirtyBoards = useRef(new Set<string>(
    initialEnvelope?.boardsInIndexedDb ? Object.keys(initialEnvelope.state.boards) : [],
  ));
  // Synchronous buffer for strokes staged right before pagehide, before React
  // has had a chance to commit the new state render.
  const stagedBoards = useRef(new Map<string, Stroke[]>());
  // Dates saved inline in localStorage while IndexedDB writes are suspended.
  const fallbackInlineBoards = useRef<Record<string, Stroke[]>>(
    initialEnvelope?.boardsInIndexedDb ? { ...initialEnvelope.state.boards } : {},
  );
  // Dates whose base strokes could not be loaded from either IndexedDB or
  // Convex (local-only mode after read exhaustion); edits on these dates are
  // additive until merged with the unread IndexedDB row.
  const unreadBoardDates = useRef(new Set<string>(initialEnvelope?.partialInlineDates ?? []));
  const boardsInIdb = useRef(initialEnvelope?.boardsInIndexedDb === true);
  const needsInitialMigration = useRef(initialEnvelope?.boardsInIndexedDb !== true);
  // Set when IndexedDB was unreadable at startup: probe IndexedDB before
  // writing so we merge any surviving unread rows instead of overwriting them.
  const idbWritesSuspended = useRef(false);
  const durableBoardDates = useRef(new Set<string>(initialEnvelope?.storedBoardDates ?? []));
  const durableBoardRevisions = useRef<Record<string, number>>({
    ...(initialEnvelope?.state.boardRevisions ?? {}),
  });
  const inFlightPersist = useRef<Promise<boolean> | null>(null);
  const rerun = useRef(false);
  const firstPendingAt = useRef<number | null>(null);
  const debounceTimer = useRef<number | undefined>(undefined);
  const latestState = useRef(state);
  useEffect(() => {
    latestState.current = state;
  }, [state]);

  const persistNow = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(debounceTimer.current);
    debounceTimer.current = undefined;
    firstPendingAt.current = null;
    if (inFlightPersist.current) {
      rerun.current = true;
      return inFlightPersist.current;
    }

    let finished = false;
    const run = (async (): Promise<boolean> => {
      let allSaved = true;
      try {
        for (;;) {
          rerun.current = false;
          const snapshot = latestState.current;
          if (!snapshot) return true;

          if (needsInitialMigration.current) {
            for (const date of Object.keys(snapshot.boards)) dirtyBoards.current.add(date);
          }

          const dates = [...dirtyBoards.current];
          let idbFailed = false;
          let recoveredOnResume: Record<string, StoredBoardRecord> | null = null;

          if (idbWritesSuspended.current && dates.length > 0) {
            // Re-probe IndexedDB when new edits arrive: if it recovered, merge
            // surviving unread rows before writing; if still down, fall back to
            // inline localStorage for the edited dates so drawings aren't lost.
            const loaded = await loadAllBoardsFromStore();
            if (loaded !== null) {
              idbWritesSuspended.current = false;
              recoveredOnResume = loaded;
              if (!boardsInIdb.current) {
                // Full recovery had kept every board inline; migrate all of
                // them before switching localStorage to metadata-only mode.
                needsInitialMigration.current = true;
                for (const date of Object.keys(snapshot.boards)) {
                  if (!dates.includes(date)) dates.push(date);
                }
              }
              for (const [date, record] of Object.entries(loaded)) {
                durableBoardDates.current.add(date);
                if (isValidRevision(record.revision)) {
                  durableBoardRevisions.current[date] = Math.max(
                    durableBoardRevisions.current[date] ?? 0,
                    record.revision,
                  );
                }
              }
            } else {
              for (const date of dates) {
                const staged = stagedBoards.current.get(date);
                const snapshotStrokes = snapshot.boards[date] ?? [];
                const strokes = boundBoardStrokes(staged ?? snapshotStrokes);
                fallbackInlineBoards.current[date] = strokes;
                const isAheadOfSnapshot = staged !== undefined && staged !== snapshotStrokes;
                durableBoardRevisions.current[date] = isAheadOfSnapshot
                  ? Math.max(boardRevision(snapshot, date), snapshot.revision + 1)
                  : boardRevision(snapshot, date);
              }
            }
          }

          if (!idbWritesSuspended.current && isBoardStoreAvailable() && (dates.length > 0 || needsInitialMigration.current)) {
            dirtyBoards.current.clear();
            const isMigration = needsInitialMigration.current;
            const entries: StoredBoardRecord[] = dates.map((date) => {
              const staged = stagedBoards.current.get(date);
              const snapshotStrokes = snapshot.boards[date] ?? [];
              let strokes = boundBoardStrokes(staged ?? snapshotStrokes);
              const isAheadOfSnapshot = staged !== undefined && staged !== snapshotStrokes;
              let revision = isAheadOfSnapshot
                ? Math.max(boardRevision(snapshot, date), snapshot.revision + 1)
                : boardRevision(snapshot, date);
              const unread = recoveredOnResume?.[date];
              if (unread) {
                if (unreadBoardDates.current.has(date)) {
                  strokes = mergeStrokeLists(unread.strokes, strokes);
                  revision = Math.max(revision, (unread.revision ?? 0) + 1);
                } else if ((unread.revision ?? 0) > revision) {
                  strokes = boundBoardStrokes(unread.strokes);
                  revision = unread.revision ?? revision;
                }
              }
              return { date, strokes, revision };
            });
            const result = await saveBoardsToStore(entries, { preserveNewer: isMigration });
            if (result.saved) {
              boardsInIdb.current = true;
              needsInitialMigration.current = false;
              const toMergeIntoState: Record<string, StoredBoardRecord> = {
                ...(recoveredOnResume ?? {}),
                ...result.preservedNewer,
              };
              for (const entry of entries) {
                const preserved = result.preservedNewer[entry.date];
                durableBoardDates.current.add(entry.date);
                durableBoardRevisions.current[entry.date] = preserved?.revision ?? entry.revision ?? 1;
                delete fallbackInlineBoards.current[entry.date];
                unreadBoardDates.current.delete(entry.date);
                if (stagedBoards.current.get(entry.date) === entry.strokes) {
                  stagedBoards.current.delete(entry.date);
                }
                if (recoveredOnResume?.[entry.date] && !preserved) {
                  toMergeIntoState[entry.date] = entry;
                }
              }
              if (Object.keys(toMergeIntoState).length > 0) {
                setState((current) => {
                  if (!current) return current;
                  const nextBoards = { ...current.boards };
                  const nextRevisions = { ...current.boardRevisions };
                  let nextRev = current.revision;
                  for (const [date, record] of Object.entries(toMergeIntoState)) {
                    const currentRev = nextRevisions[date] ?? 0;
                    const recordRev = record.revision ?? 0;
                    if (!(date in nextBoards) || recordRev >= currentRev) {
                      nextBoards[date] = record.strokes;
                      if (isValidRevision(record.revision)) {
                        nextRevisions[date] = record.revision;
                        nextRev = Math.max(nextRev, record.revision);
                      }
                    }
                  }
                  return { ...current, boards: nextBoards, boardRevisions: nextRevisions, revision: nextRev };
                });
              }
            } else {
              idbFailed = true;
              allSaved = false;
              for (const date of dates) dirtyBoards.current.add(date);
            }
          }

          const inlineBoards = Object.keys(fallbackInlineBoards.current).length > 0
            ? { ...fallbackInlineBoards.current }
            : undefined;
          const partialInlineDates = inlineBoards
            ? Object.keys(inlineBoards).filter((date) => unreadBoardDates.current.has(date)).sort()
            : undefined;
          const metaSaved = boardsInIdb.current
            ? writeDeviceState(snapshot, {
                boardsInIndexedDb: true,
                durableBoardRevisions: { ...durableBoardRevisions.current },
                storedBoardDates: [...durableBoardDates.current].sort(),
                inlineBoards,
                partialInlineDates,
              })
            : writeDeviceState(snapshot, { boardsInIndexedDb: false });
          if (!metaSaved) allSaved = false;

          if (idbFailed || !metaSaved || (!rerun.current && latestState.current === snapshot)) break;
        }
        return allSaved;
      } finally {
        finished = true;
        inFlightPersist.current = null;
      }
    })();

    // A metadata-only flush with no await completes synchronously before this
    // line runs; never store an already-settled promise in inFlightPersist.
    if (!finished) inFlightPersist.current = run;
    return run;
  }, [setState]);

  useEffect(() => {
    if (!state) return;
    const now = Date.now();
    firstPendingAt.current ??= now;
    const remainingMaxWait = MAX_PERSIST_WAIT_MS - (now - firstPendingAt.current);
    window.clearTimeout(debounceTimer.current);
    if (remainingMaxWait <= 0) {
      void persistNow();
      return;
    }
    debounceTimer.current = window.setTimeout(
      () => void persistNow(),
      Math.min(PERSIST_DEBOUNCE_MS, remainingMaxWait),
    );
  }, [persistNow, state]);

  useEffect(() => {
    const flushOnHide = () => {
      void persistNow();
    };
    window.addEventListener("pagehide", flushOnHide);
    return () => {
      window.removeEventListener("pagehide", flushOnHide);
      window.clearTimeout(debounceTimer.current);
    };
  }, [persistNow]);

  const stageBoardWrite = useCallback((date: string, strokes: Stroke[]) => {
    dirtyBoards.current.add(date);
    stagedBoards.current.set(date, strokes);
  }, []);

  const markBoardsStoredInIdb = useCallback((
    boards: Record<string, Stroke[]>,
    boardRevisions: Record<string, number>,
  ) => {
    idbWritesSuspended.current = false;
    boardsInIdb.current = true;
    needsInitialMigration.current = false;
    dirtyBoards.current.clear();
    stagedBoards.current.clear();
    fallbackInlineBoards.current = {};
    durableBoardDates.current = new Set(Object.keys(boards));
    durableBoardRevisions.current = { ...boardRevisions };
  }, []);

  const markBoardsInlineFallback = useCallback(() => {
    idbWritesSuspended.current = false;
    boardsInIdb.current = false;
    needsInitialMigration.current = true;
    dirtyBoards.current.clear();
    stagedBoards.current.clear();
    fallbackInlineBoards.current = {};
    durableBoardDates.current.clear();
    durableBoardRevisions.current = {};
  }, []);

  const markIdbWritesSuspended = useCallback((preserveIdbPointer: boolean, unreadDates: Iterable<string> = []) => {
    idbWritesSuspended.current = true;
    boardsInIdb.current = preserveIdbPointer;
    needsInitialMigration.current = false;
    dirtyBoards.current.clear();
    stagedBoards.current.clear();
    unreadBoardDates.current = new Set(unreadDates);
  }, []);

  return useMemo(
    () => ({ stageBoardWrite, persistNow, markBoardsStoredInIdb, markBoardsInlineFallback, markIdbWritesSuspended }),
    [markBoardsInlineFallback, markBoardsStoredInIdb, markIdbWritesSuspended, persistNow, stageBoardWrite],
  );
}

type UpdateState = (update: (current: DeviceState) => LocalState & Partial<Pick<DeviceState, "boardRevisions">>) => void;

type DeviceSlices = {
  boards: BoardsData;
  chores: ChoresData;
  tablets: TabletsData;
  localTodos: TodosData;
};

// Each slice only changes when its own part of the device state changes.
// Updates spread the previous state, so untouched arrays keep their identity.
function useDeviceSlices(
  state: DeviceState | null,
  setState: Dispatch<SetStateAction<DeviceState | null>>,
  stageBoardWrite: (date: string, strokes: Stroke[]) => void,
): DeviceSlices {
  const updateState = useCallback<UpdateState>((update) => {
    setState((current) => {
      if (!current) return current;
      const next = update(current);
      return {
        ...next,
        boardRevisions: next.boardRevisions ?? current.boardRevisions,
        version: 2,
        tabletScheduleVersion: current.tabletScheduleVersion,
        revision: current.revision + 1,
        updatedAt: Date.now(),
      };
    });
  }, [setState]);

  const fallback = useMemo(() => toDeviceState({}), []);
  const visibleState = state ?? fallback;
  const { boards: boardMap, chores: choreList, completions, tabletSchedules, tabletCompletions, todos } = visibleState;

  const boards = useMemo<BoardsData>(() => ({
    boardDates: Object.entries(boardMap)
      .filter(([, strokes]) => strokes.length > 0)
      .map(([date]) => date),
    getBoard: (date) => boardMap[date] ?? [],
    saveBoard: async (date, strokes) => {
      const bounded = boundBoardStrokes(strokes);
      stageBoardWrite(date, bounded);
      updateState((current) => ({
        ...current,
        boards: { ...current.boards, [date]: bounded },
        boardRevisions: { ...current.boardRevisions, [date]: current.revision + 1 },
      }));
    },
  }), [boardMap, stageBoardWrite, updateState]);

  const chores = useMemo<ChoresData>(() => ({
    chores: choreList,
    completions,
    addChore: async (name, valueCents, category) => {
      updateState((current) => ({
        ...current,
        chores: [...current.chores, {
          id: crypto.randomUUID(),
          name,
          valueCents,
          category,
          color: COLORS[current.chores.length % COLORS.length],
          position: current.chores.length,
        }],
      }));
    },
    updateChore: async (id, name, valueCents, category) => {
      updateState((current) => ({
        ...current,
        chores: current.chores.map((chore) => chore.id === id ? { ...chore, name, valueCents, category } : chore),
      }));
    },
    removeChore: async (id) => {
      updateState((current) => ({
        ...current,
        chores: current.chores.filter((chore) => chore.id !== id),
        completions: current.completions.filter((completion) => completion.choreId !== id),
      }));
    },
    toggleCompletion: async (choreId, date) => {
      updateState((current) => {
        const exists = current.completions.some(
          (completion) => completion.choreId === choreId && completion.date === date,
        );
        return {
          ...current,
          completions: exists
            ? current.completions.filter(
                (completion) => !(completion.choreId === choreId && completion.date === date),
              )
            : [...current.completions, { choreId, date }],
        };
      });
    },
    clearWeek: async (weekStart) => {
      const start = new Date(`${weekStart}T00:00:00`);
      const end = new Date(start);
      end.setDate(end.getDate() + 7);
      updateState((current) => ({
        ...current,
        completions: current.completions.filter(({ date }) => {
          const value = new Date(`${date}T00:00:00`);
          return value < start || value >= end;
        }),
      }));
    },
  }), [choreList, completions, updateState]);

  const tablets = useMemo<TabletsData>(() => ({
    tabletSchedules,
    tabletCompletions,
    setTabletDueDate: async (tabletId, dueDate) => {
      updateState((current) => ({
        ...current,
        tabletSchedules: current.tabletSchedules.map((tablet) => tablet.id === tabletId
          ? { ...tablet, dueDate: dueDate || undefined }
          : tablet),
      }));
    },
    completeTablet: async (tabletId, takenDate) => {
      updateState((current) => {
        const tablet = current.tabletSchedules.find(({ id }) => id === tabletId);
        if (!tablet) return current;
        return {
          ...current,
          tabletSchedules: current.tabletSchedules.map((candidate) => candidate.id === tabletId
            ? { ...candidate, dueDate: nextTabletDueDate(candidate) }
            : candidate),
          tabletCompletions: [...current.tabletCompletions, {
            id: crypto.randomUUID(),
            tabletId,
            takenDate,
            previousDueDate: tablet.dueDate,
          }],
        };
      });
    },
    undoTabletCompletion: async (tabletId) => {
      updateState((current) => {
        const latest = [...current.tabletCompletions].reverse().find((completion) => completion.tabletId === tabletId);
        if (!latest) return current;
        return {
          ...current,
          tabletSchedules: current.tabletSchedules.map((tablet) => tablet.id === tabletId
            ? { ...tablet, dueDate: latest.previousDueDate }
            : tablet),
          tabletCompletions: current.tabletCompletions.filter(({ id }) => id !== latest.id),
        };
      });
    },
  }), [tabletCompletions, tabletSchedules, updateState]);

  // Used only without Convex. With Convex, to-dos come from the server.
  const localTodos = useMemo<TodosData>(() => ({
    todos,
    todosStatus: "ready",
    addTodo: async (title, assignee, priority, dueDate) => {
      updateState((current) => ({
        ...current,
        todos: [...current.todos, {
          id: crypto.randomUUID(),
          title,
          assignee,
          priority,
          dueDate: dueDate || undefined,
          completed: false,
          createdAt: Date.now(),
        }],
      }));
    },
    updateTodo: async (id, title, assignee, priority, dueDate) => {
      updateState((current) => ({
        ...current,
        todos: current.todos.map((todo) => todo.id === id
          ? { ...todo, title, assignee, priority, dueDate: dueDate || undefined }
          : todo),
      }));
    },
    toggleTodo: async (id) => {
      updateState((current) => ({
        ...current,
        todos: current.todos.map((todo) => todo.id === id ? { ...todo, completed: !todo.completed } : todo),
      }));
    },
    removeTodo: async (id) => {
      updateState((current) => ({
        ...current,
        todos: current.todos.filter((todo) => todo.id !== id),
      }));
    },
  }), [todos, updateState]);

  return { boards, chores, tablets, localTodos };
}

const BoardsContext = createContext<BoardsData | null>(null);
const ChoresContext = createContext<ChoresData | null>(null);
const TabletsContext = createContext<TabletsData | null>(null);
const TodosContext = createContext<TodosData | null>(null);
const CalendarContext = createContext<CalendarData | null>(null);
const NewsContext = createContext<NewsData | null>(null);
const StatusContext = createContext<DeviceStatus | null>(null);

type DataContextsProps = PropsWithChildren<{
  boards: BoardsData;
  chores: ChoresData;
  tablets: TabletsData;
  todos: TodosData;
  calendar: CalendarData;
  news: NewsData;
  status: DeviceStatus;
}>;

function DataContexts({ boards, chores, tablets, todos, calendar, news, status, children }: DataContextsProps) {
  return (
    <StatusContext.Provider value={status}>
      <BoardsContext.Provider value={boards}>
        <ChoresContext.Provider value={chores}>
          <TabletsContext.Provider value={tablets}>
            <TodosContext.Provider value={todos}>
              <CalendarContext.Provider value={calendar}>
                <NewsContext.Provider value={news}>{children}</NewsContext.Provider>
              </CalendarContext.Provider>
            </TodosContext.Provider>
          </TabletsContext.Provider>
        </ChoresContext.Provider>
      </BoardsContext.Provider>
    </StatusContext.Provider>
  );
}

const LOCAL_STATUS: DeviceStatus = { isReady: true, backupStatus: { state: "local" }, mode: "local" };
const PREVIEW_NEWS: NewsData = { newsHeadlines: PREVIEW_HEADLINES };

function mergeLoadedBoards(
  baseState: DeviceState,
  loaded: Record<string, StoredBoardRecord>,
  partialInlineDates: ReadonlySet<string> = new Set(),
): DeviceState {
  const boards: Record<string, Stroke[]> = {};
  const boardRevisions: Record<string, number> = { ...baseState.boardRevisions };
  let revision = baseState.revision;
  for (const [date, record] of Object.entries(loaded)) {
    boards[date] = record.strokes;
    if (isValidRevision(record.revision)) {
      const merged = Math.max(boardRevisions[date] ?? 0, record.revision);
      boardRevisions[date] = merged;
      revision = Math.max(revision, merged);
    }
  }
  // Preserve any fallback inline boards saved while IndexedDB was unreadable
  // when they are absent from IndexedDB or carry a newer revision. Only union
  // strokes for dates edited while their original drawing was unread, so
  // clears and erases on loaded boards are never resurrected.
  for (const [date, inlineStrokes] of Object.entries(baseState.boards)) {
    const idbRecord = loaded[date];
    const inlineRev = baseState.boardRevisions[date] ?? 0;
    const idbRev = idbRecord?.revision ?? 0;
    if (!idbRecord) {
      boards[date] = inlineStrokes;
    } else if (partialInlineDates.has(date)) {
      boards[date] = mergeStrokeLists(idbRecord.strokes, inlineStrokes);
    } else if (inlineRev > idbRev) {
      boards[date] = inlineStrokes;
    }
  }
  return { ...baseState, boards, boardRevisions, revision };
}

function LocalDataProvider({ children }: PropsWithChildren) {
  const [initialEnvelope] = useState<StoredEnvelope | null>(() =>
    readStoredEnvelope(DEVICE_STORAGE_KEY)
    ?? readStoredEnvelope(LEGACY_LOCAL_STORAGE_KEY),
  );
  const [state, setState] = useState<DeviceState | null>(() => {
    if (!initialEnvelope) return toDeviceState({});
    return initialEnvelope.boardsInIndexedDb ? null : initialEnvelope.state;
  });

  const persistence = useDevicePersistence(state, setState, initialEnvelope);
  const [idbRetryTick, setIdbRetryTick] = useState(0);

  useEffect(() => {
    if (!initialEnvelope?.boardsInIndexedDb || state !== null) return;
    let cancelled = false;
    let retryTimer: number | undefined;
    void loadAllBoardsFromStore().then((loaded) => {
      if (cancelled) return;
      if (loaded === null) {
        if (!isBoardStoreAvailable() || idbRetryTick >= MAX_IDB_READ_RETRIES) {
          // Do not overwrite unread IndexedDB drawings if the store recovers later.
          const unreadDates = new Set([
            ...initialEnvelope.storedBoardDates,
            ...Object.keys(initialEnvelope.state.boardRevisions),
          ]);
          persistence.markIdbWritesSuspended(true, unreadDates);
          setState(initialEnvelope.state);
          return;
        }
        retryTimer = window.setTimeout(() => setIdbRetryTick((tick) => tick + 1), 1_000);
        return;
      }
      setState(mergeLoadedBoards(initialEnvelope.state, loaded, new Set(initialEnvelope.partialInlineDates)));
    });
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [idbRetryTick, initialEnvelope, persistence, state]);

  const calendar = useMemo<CalendarData>(() => ({
    calendarEvents: previewCalendarEvents(),
    calendarStatus: "ready",
    calendarMonth: null,
    loadCalendarRange: async () => undefined,
  }), []);
  const { boards, chores, tablets, localTodos } = useDeviceSlices(state, setState, persistence.stageBoardWrite);
  const status = useMemo<DeviceStatus>(
    () => ({ ...LOCAL_STATUS, isReady: state !== null }),
    [state],
  );
  return (
    <DataContexts boards={boards} chores={chores} tablets={tablets} todos={localTodos} calendar={calendar} news={PREVIEW_NEWS} status={status}>
      {children}
    </DataContexts>
  );
}

const useQueryWithStatus = makeUseQueryWithStatus(useQueries);

function errorMessage(error: unknown) {
  if (error && typeof error === "object" && "data" in error && typeof error.data === "string") return error.data;
  return error instanceof Error ? error.message : String(error);
}

async function collectPages<T>(
  loadPage: (cursor: string | null) => Promise<{ page: T[]; isDone: boolean; continueCursor: string }>,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result = await loadPage(cursor);
    rows.push(...result.page);
    if (result.isDone) return rows;
    cursor = result.continueCursor;
  }
}

async function loadServerBoardRevisions(client: ConvexReactClient) {
  const rows = await collectPages((cursor) => client.query(api.deviceBoards.revisions, {
    deviceToken: DEVICE_TOKEN,
    deviceId: DEVICE_ID,
    paginationOpts: { cursor, numItems: 200 },
  }));
  return Object.fromEntries(rows.map(({ date, revision }) => [date, revision]));
}

// Rebuild a kiosk that has no local metadata. Preserves any newer drawings
// that survived in IndexedDB so losing localStorage cannot roll back offline
// edits with an older Convex copy.
async function recoverDeviceState(client: ConvexReactClient) {
  const deviceToken = DEVICE_TOKEN;
  const [backup, deviceBoards, survivingIdb] = await Promise.all([
    client.query(api.deviceBackups.get, { deviceToken, deviceId: DEVICE_ID }),
    collectPages((cursor) => client.query(api.deviceBoards.page, {
      deviceToken,
      deviceId: DEVICE_ID,
      paginationOpts: { cursor, numItems: RECOVERY_PAGE_SIZE },
    })),
    loadAllBoardsFromStore(),
  ]);
  const serverRevisions: Record<string, number> = {};
  const boardsFromDevice: Record<string, Stroke[]> = Object.fromEntries(deviceBoards.map(({ date, revision, strokes }) => {
    serverRevisions[date] = revision;
    return [date, strokes];
  }));
  const localRecoveredRevisions: Record<string, number> = {};
  if (survivingIdb) {
    for (const [date, record] of Object.entries(survivingIdb)) {
      const remoteRev = serverRevisions[date];
      const localRev = isValidRevision(record.revision) ? record.revision : 0;
      if (!isValidRevision(remoteRev) || localRev > remoteRev) {
        boardsFromDevice[date] = record.strokes;
        if (isValidRevision(record.revision)) {
          localRecoveredRevisions[date] = record.revision;
        }
      }
    }
  }
  // Boards recovered from deviceBoards start at the server's revision, while
  // surviving IndexedDB boards keep their higher local revision so they upload.
  const withBoardRevisions = (state: DeviceState) => {
    const recoveredRevisions = {
      ...Object.fromEntries(
        Object.entries(serverRevisions).filter(([, revision]) => isValidRevision(revision)),
      ),
      ...localRecoveredRevisions,
    };
    const reconciled = reconcileBoardRevisions(
      { ...state, boardRevisions: { ...state.boardRevisions, ...recoveredRevisions } },
      serverRevisions,
    );
    return {
      backedUp: reconciled.backedUp,
      state: { ...state, revision: reconciled.revision, boardRevisions: reconciled.boardRevisions },
      // If IndexedDB could not be read, do not write older Convex copies over it.
      canWriteIdb: survivingIdb !== null,
    };
  };

  if (backup) {
    // Older backups keep boards inline. Newer per-date documents win.
    const legacy = backup.state as Partial<LocalState>;
    return withBoardRevisions(toDeviceState({
      ...legacy,
      boards: { ...(legacy.boards ?? {}), ...boardsFromDevice },
      revision: backup.revision,
    }));
  }

  // No device backup at all: fall back to the original remote-first tables.
  const [legacyBoards, legacyChores, legacyCompletions] = await Promise.all([
    collectPages((cursor) => client.query(api.boards.list, {
      deviceToken,
      paginationOpts: { cursor, numItems: RECOVERY_PAGE_SIZE },
    })),
    client.query(api.chores.list, { deviceToken }) as Promise<ConvexChore[]>,
    collectPages((cursor) => client.query(api.chores.listCompletions, {
      deviceToken,
      paginationOpts: { cursor, numItems: 500 },
    })),
  ]);
  return withBoardRevisions(toDeviceState({
    revision: 0,
    boards: {
      ...Object.fromEntries(legacyBoards.map(({ date, strokes }) => [date, strokes])),
      ...boardsFromDevice,
    },
    chores: legacyChores.length > 0
      ? legacyChores.map(({ _id, ...chore }) => ({ ...chore, id: _id, category: chore.category ?? "standard" }))
      : undefined,
    completions: legacyCompletions,
  }));
}

// Recover only the boards missing from IndexedDB while keeping local chores,
// completions, tablet schedules, and any surviving boards intact. Checks older
// inline/legacy backup tables when a missing date isn't in deviceBoards, then
// prunes truly absent offline-only dates so future restarts do not loop.
async function recoverMissingBoards(
  client: ConvexReactClient,
  baseState: DeviceState,
  survivingBoards: Record<string, StoredBoardRecord>,
  expectedDates: ReadonlySet<string>,
  idbUnreadable: boolean,
) {
  const deviceToken = DEVICE_TOKEN;
  const deviceBoards = await collectPages((cursor) => client.query(api.deviceBoards.page, {
    deviceToken,
    deviceId: DEVICE_ID,
    paginationOpts: { cursor, numItems: RECOVERY_PAGE_SIZE },
  }));
  const hydrated = mergeLoadedBoards(baseState, survivingBoards);
  const mergedBoards: Record<string, Stroke[]> = { ...hydrated.boards };
  const serverRevisions: Record<string, number> = {};
  for (const { date, revision, strokes } of deviceBoards) {
    serverRevisions[date] = revision;
    if (!(date in mergedBoards)) mergedBoards[date] = strokes;
  }
  const hasMissing = () => [...expectedDates].some((date) => !(date in mergedBoards));
  if (hasMissing()) {
    const backup = await client.query(api.deviceBackups.get, { deviceToken, deviceId: DEVICE_ID });
    const inlineBoards = (backup?.state as Partial<LocalState> | undefined)?.boards;
    if (inlineBoards) {
      for (const [date, strokes] of Object.entries(inlineBoards)) {
        if (!(date in mergedBoards)) mergedBoards[date] = strokes;
      }
    }
    if (hasMissing()) {
      const legacyBoards = await collectPages((cursor) => client.query(api.boards.list, {
        deviceToken,
        paginationOpts: { cursor, numItems: RECOVERY_PAGE_SIZE },
      }));
      for (const { date, strokes } of legacyBoards) {
        if (expectedDates.has(date) && !(date in mergedBoards)) mergedBoards[date] = strokes;
      }
    }
  }
  // When IndexedDB was unreadable, never stamp older Convex strokes with a
  // higher local metadata revision (which would overwrite the cloud copy).
  // Otherwise prune dates absent from both IndexedDB and Convex so offline
  // restarts do not loop on recovery.
  const baseRevisions: Record<string, number> = {};
  for (const date of Object.keys(mergedBoards)) {
    if (idbUnreadable) {
      const serverRev = serverRevisions[date];
      baseRevisions[date] = isValidRevision(serverRev) ? serverRev : 1;
    } else if (date in hydrated.boardRevisions) {
      baseRevisions[date] = hydrated.boardRevisions[date];
    }
  }
  const reconciled = reconcileBoardRevisions(
    { ...hydrated, boards: mergedBoards, boardRevisions: baseRevisions },
    serverRevisions,
  );
  return {
    backedUp: reconciled.backedUp,
    state: {
      ...hydrated,
      boards: mergedBoards,
      revision: reconciled.revision,
      boardRevisions: reconciled.boardRevisions,
    },
    canWriteIdb: !idbUnreadable,
  };
}

type PendingBoardRecovery = {
  baseState: DeviceState;
  survivingBoards: Record<string, StoredBoardRecord>;
  expectedDates: ReadonlySet<string>;
  idbUnreadable: boolean;
};

function useDeviceBackup(
  state: DeviceState | null,
  setState: Dispatch<SetStateAction<DeviceState | null>>,
  hydratingFromIdb: boolean,
  pendingBoardRecovery: PendingBoardRecovery | null,
  clearPendingBoardRecovery: () => void,
  persistence: PersistenceHandle,
) {
  const client = useConvex();
  const saveBackup = useMutation(api.deviceBackups.save);
  const saveBoard = useMutation(api.deviceBoards.save);
  const [status, setStatus] = useState<BackupStatus>({ state: "pending" });
  const [retryTick, setRetryTick] = useState(0);
  const latestState = useRef(state);
  // Which board revisions the server is known to hold. Rebuilt from the
  // server on every start, so a lost or restored table is noticed rather than
  // trusted from local bookkeeping.
  const backedUpBoards = useRef<Record<string, number> | null>(null);
  const lastSavedContent = useRef<string | null>(null);
  const running = useRef(false);
  const rerunRequested = useRef(false);
  const failures = useRef(0);
  const retryTimer = useRef<number | undefined>(undefined);

  latestState.current = state;

  const fail = useCallback((message: string) => {
    failures.current += 1;
    setStatus((current) => current.state === "error" && current.message === message
      ? current
      : { state: "error", message, since: current.state === "error" ? current.since : Date.now() });
    window.clearTimeout(retryTimer.current);
    retryTimer.current = window.setTimeout(
      () => setRetryTick((tick) => tick + 1),
      backupRetryDelayMs(failures.current),
    );
  }, []);

  // First run with no local data (or IndexedDB missing expected boards):
  // recover before the app becomes usable, and keep retrying rather than
  // starting empty and overwriting the backup.
  useEffect(() => {
    if (state || hydratingFromIdb) return;
    let cancelled = false;
    const recover = pendingBoardRecovery
      ? recoverMissingBoards(
          client,
          pendingBoardRecovery.baseState,
          pendingBoardRecovery.survivingBoards,
          pendingBoardRecovery.expectedDates,
          pendingBoardRecovery.idbUnreadable,
        )
      : recoverDeviceState(client);
    void recover.then(async (recovered) => {
      if (cancelled) return;
      // Persist before exposing the app, so a refresh during the first render
      // cannot send us back to a remote-first state.
      const records: StoredBoardRecord[] = Object.entries(recovered.state.boards).map(([date, strokes]) => ({
        date,
        strokes: boundBoardStrokes(strokes),
        revision: boardRevision(recovered.state, date),
      }));
      const saveResult = recovered.canWriteIdb
        ? await saveBoardsToStore(records, { preserveNewer: true })
        : { saved: false, preservedNewer: {} };
      const savedInIdb = saveResult.saved;
      const finalState = Object.keys(saveResult.preservedNewer).length > 0
        ? mergeLoadedBoards(recovered.state, saveResult.preservedNewer)
        : recovered.state;
      if (cancelled) return;
      if (savedInIdb) {
        persistence.markBoardsStoredInIdb(finalState.boards, finalState.boardRevisions);
        writeDeviceState(finalState, {
          boardsInIndexedDb: true,
          durableBoardRevisions: { ...finalState.boardRevisions },
          storedBoardDates: Object.keys(finalState.boards).sort(),
        });
      } else if (!recovered.canWriteIdb) {
        // IndexedDB was unreadable, so suspend IndexedDB writes until it can
        // be read and merged safely, rather than overwriting surviving rows.
        const preserveIdbPointer = pendingBoardRecovery !== null;
        persistence.markIdbWritesSuspended(preserveIdbPointer);
        if (!preserveIdbPointer) {
          writeDeviceState(finalState, { boardsInIndexedDb: false });
        }
      } else {
        persistence.markBoardsInlineFallback();
        writeDeviceState(finalState, { boardsInIndexedDb: false });
      }
      backedUpBoards.current = recovered.backedUp;
      clearPendingBoardRecovery();
      setState(finalState);
    }).catch((error: unknown) => {
      if (!cancelled) fail(`Could not load the backup: ${errorMessage(error)}`);
    });
    return () => {
      cancelled = true;
    };
  }, [clearPendingBoardRecovery, client, fail, hydratingFromIdb, pendingBoardRecovery, persistence, retryTick, setState, state]);

  const flush = useCallback(async (): Promise<void> => {
    if (running.current) {
      rerunRequested.current = true;
      return;
    }
    running.current = true;
    rerunRequested.current = false;
    const oversized = new Set<string>();
    try {
      if (!latestState.current) return;

      if (!backedUpBoards.current) {
        const server = await loadServerBoardRevisions(client);
        const current = latestState.current;
        if (!current) return;
        const reconciled = reconcileBoardRevisions(current, server);
        backedUpBoards.current = reconciled.backedUp;
        if (
          reconciled.revision !== current.revision
          || JSON.stringify(reconciled.boardRevisions) !== JSON.stringify(current.boardRevisions)
        ) {
          // Boards the server holds at a newer revision are moved past it.
          // The state change runs this again.
          setState((latest) => latest && {
            ...latest,
            revision: Math.max(latest.revision, reconciled.revision),
            boardRevisions: { ...latest.boardRevisions, ...reconciled.boardRevisions },
            updatedAt: Date.now(),
          });
          return;
        }
      }

      for (;;) {
        const current = latestState.current;
        if (!current) return;

        const payload = toBackupState(current);
        const content = backupContentKey(payload);
        if (content !== lastSavedContent.current) {
          if (jsonLength(payload) > MAX_BACKUP_JSON_LENGTH) {
            throw new Error("The device backup is too large. Old chores or tablet history need trimming.");
          }
          const result = await saveBackup({
            deviceToken: DEVICE_TOKEN,
            deviceId: DEVICE_ID,
            revision: current.revision,
            state: payload,
          });
          if (!result.accepted) {
            // The server has an equal or newer revision, usually because an
            // earlier upload got further than local bookkeeping. Local data is
            // the authority, so move past it and save again.
            setState((latest) => latest && latest.revision <= result.revision
              ? { ...latest, revision: result.revision + 1, updatedAt: Date.now() }
              : latest);
            rerunRequested.current = true;
            return;
          }
          lastSavedContent.current = content;
          continue;
        }

        const [date] = boardsNeedingBackup(current, backedUpBoards.current, oversized);
        if (!date) break;
        // Never upload a newer revision to Convex before local persistence has
        // succeeded, otherwise a reload after a failed local write would
        // promote the older local strokes over the cloud copy.
        const durable = await persistence.persistNow();
        if (!durable) {
          throw new Error("Could not save the board locally before backing up.");
        }
        const strokes = toBackupStrokes(boundBoardStrokes(current.boards[date] ?? []));
        if (jsonLength(strokes) > MAX_BACKUP_JSON_LENGTH) {
          oversized.add(date);
          continue;
        }
        const revision = boardRevision(current, date);
        const result = await saveBoard({ deviceToken: DEVICE_TOKEN, deviceId: DEVICE_ID, date, revision, strokes });
        if (result.accepted || result.revision === revision) {
          backedUpBoards.current = { ...backedUpBoards.current, [date]: revision };
          continue;
        }
        // The server holds a newer revision of this board (a rolled-back
        // kiosk, or another client using this device ID). The screen is the
        // authority, so move this board past it and upload again.
        const next = Math.max(result.revision, current.revision) + 1;
        setState((latest) => latest && {
          ...latest,
          revision: Math.max(latest.revision, next),
          boardRevisions: { ...latest.boardRevisions, [date]: Math.max(next, boardRevision(latest, date)) },
          updatedAt: Date.now(),
        });
        rerunRequested.current = true;
        return;
      }

      if (oversized.size > 0) {
        fail(`Too large to back up: whiteboard ${[...oversized].join(", ")}. It is still saved on this screen.`);
        return;
      }
      failures.current = 0;
      window.clearTimeout(retryTimer.current);
      // Every change re-renders the whole app through this context, so only
      // refresh the timestamp occasionally.
      setStatus((current) => current.state === "ok" && Date.now() - current.lastBackedUpAt < 60_000
        ? current
        : { state: "ok", lastBackedUpAt: Date.now() });
    } catch (error) {
      console.error("Cannvas backup failed", error);
      fail(`Backup failed: ${errorMessage(error)}`);
    } finally {
      running.current = false;
      // Wait a tick so a state change made above has rendered first.
      if (rerunRequested.current && failures.current === 0) window.setTimeout(() => void flush(), 0);
    }
  }, [client, fail, persistence, saveBackup, saveBoard, setState]);

  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => void flush(), BACKUP_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [flush, retryTick, state]);

  useEffect(() => () => window.clearTimeout(retryTimer.current), []);

  return status;
}

function writeCalendarCache(events: CalendarEvent[]) {
  try {
    window.localStorage.setItem(CALENDAR_CACHE_KEY, JSON.stringify(events));
  } catch {
    // The cache only helps the next start. A full store is not worth an error.
  }
}

function useCalendarFeed(): CalendarData {
  const loadPrimaryCalendar = useAction(api.calendar.events);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>(readCalendarCache);
  const [calendarStatus, setCalendarStatus] = useState<CalendarStatus>(() => (
    hasCurrentCalendarEvents(readCalendarCache()) ? "ready" : "loading"
  ));
  const [calendarMonth, setCalendarMonth] = useState<CalendarMonth | null>(null);
  // Only the newest month request may update the month. Swiping through
  // months quickly would otherwise let an older, slower answer win.
  const monthRequest = useRef(0);

  const fetchRange = useCallback((start: string, end: string) => withTimeout(
    loadPrimaryCalendar({ deviceToken: DEVICE_TOKEN, start, end }),
    CALENDAR_REQUEST_TIMEOUT_MS,
  ), [loadPrimaryCalendar]);

  // The home screen's week. Retry every minute until it loads, then refresh
  // every 15 minutes so the calendar feed is not hammered.
  usePolling(async () => {
    const { start, end } = homeCalendarRange(new Date());
    try {
      const result = await fetchRange(start, end);
      if (!result.configured) {
        setCalendarStatus("not-configured");
        return CALENDAR_REFRESH_MS;
      }
      setCalendarEvents(result.events);
      setCalendarStatus("ready");
      writeCalendarCache(result.events);
      return CALENDAR_REFRESH_MS;
    } catch {
      setCalendarStatus((current) => current === "ready" || current === "not-configured" ? current : "error");
      return CALENDAR_RETRY_MS;
    }
  }, CALENDAR_RETRY_MS);

  const loadCalendarRange = useCallback(async (start: string, end: string) => {
    const request = ++monthRequest.current;
    const isSameRange = (month: CalendarMonth | null): month is CalendarMonth => month?.start === start && month.end === end;
    setCalendarMonth((current) => {
      if (!isSameRange(current)) return { start, end, events: [], status: "loading" };
      // A retry after a failure shows as loading, so a second failure registers.
      return current.status === "error" ? { ...current, status: "loading" } : current;
    });
    try {
      const result = await fetchRange(start, end);
      if (request !== monthRequest.current) return;
      setCalendarMonth({
        start,
        end,
        events: result.configured ? result.events : [],
        status: result.configured ? "ready" : "not-configured",
      });
    } catch {
      if (request !== monthRequest.current) return;
      setCalendarMonth((current) => isSameRange(current) && current.status !== "ready" ? { ...current, status: "error" } : current);
    }
  }, [fetchRange]);

  useEffect(() => {
    if (hasCurrentCalendarEvents(calendarEvents) || calendarStatus === "ready" || calendarStatus === "not-configured") return;

    // Chromium occasionally starts with a dead Convex request and leaves the
    // screensaver calendar blank forever. One guarded reload recreates the
    // connection. The cooldown prevents a reload loop during a real outage.
    const timer = window.setTimeout(() => {
      const lastReload = Number(window.sessionStorage.getItem(CALENDAR_RELOAD_KEY) ?? "0");
      if (Date.now() - lastReload < CALENDAR_RELOAD_COOLDOWN_MS) return;
      window.sessionStorage.setItem(CALENDAR_RELOAD_KEY, String(Date.now()));
      window.location.reload();
    }, calendarStatus === "error" ? 5_000 : CALENDAR_REQUEST_TIMEOUT_MS + 5_000);

    return () => window.clearTimeout(timer);
  }, [calendarEvents, calendarStatus]);

  return useMemo(() => ({ calendarEvents, calendarStatus, calendarMonth, loadCalendarRange }), [
    calendarEvents,
    calendarMonth,
    calendarStatus,
    loadCalendarRange,
  ]);
}

function useNewsFeed(): NewsData {
  const loadWorldNews = useAction(api.news.world);
  const [newsHeadlines, setNewsHeadlines] = useState<NewsHeadline[]>([]);
  const hasHeadlines = useRef(false);

  usePolling(async () => {
    try {
      const headlines = await loadWorldNews({ deviceToken: DEVICE_TOKEN });
      if (headlines.length > 0) {
        hasHeadlines.current = true;
        setNewsHeadlines(headlines);
      }
    } catch {
      // Keep the last headlines. Try again sooner if there are none yet.
    }
    return hasHeadlines.current ? NEWS_REFRESH_MS : NEWS_RETRY_MS;
  }, NEWS_REFRESH_MS);

  return useMemo(() => ({ newsHeadlines }), [newsHeadlines]);
}

function useCanonicalTodos(state: DeviceState | null): TodosData {
  const todosQuery = useQueryWithStatus(api.todos.list, { deviceToken: DEVICE_TOKEN });
  const lastTodos = useRef<Todo[] | undefined>(undefined);
  if (todosQuery.data) lastTodos.current = todosQuery.data;
  const canonicalTodos = todosQuery.data ?? lastTodos.current;
  const createTodo = useMutation(api.todos.create);
  const updateTodo = useMutation(api.todos.update);
  const toggleTodo = useMutation(api.todos.toggle);
  const removeTodo = useMutation(api.todos.remove);
  const importTodos = useMutation(api.todos.importLegacy);
  const legacyTodoImportStarted = useRef(false);

  useEffect(() => {
    if (todosQuery.isError) console.error("Could not load to-dos", todosQuery.error);
  }, [todosQuery.error, todosQuery.isError]);

  useEffect(() => {
    if (!state || canonicalTodos === undefined || legacyTodoImportStarted.current) return;
    legacyTodoImportStarted.current = true;
    void importTodos({ deviceToken: DEVICE_TOKEN, todos: state.todos }).catch(() => {
      // A transient deployment or network failure should be retried on the
      // next render. The mutation itself is idempotent by legacy to-do ID.
      legacyTodoImportStarted.current = false;
    });
  }, [canonicalTodos, importTodos, state]);

  // Only the To-do's app waits for this. The rest of the screen runs from
  // local data, so a Convex outage at boot can't hold up the whole kiosk.
  const todosStatus = canonicalTodos !== undefined ? "ready" : todosQuery.isError ? "error" : "loading";

  return useMemo<TodosData>(() => ({
    todos: canonicalTodos ?? [],
    todosStatus,
    addTodo: async (title, assignee, priority, dueDate) => {
      await createTodo({ deviceToken: DEVICE_TOKEN, title, assignee, priority, dueDate });
    },
    updateTodo: async (id, title, assignee, priority, dueDate) => {
      await updateTodo({ deviceToken: DEVICE_TOKEN, id: id as Id<"todos">, title, assignee, priority, dueDate });
    },
    toggleTodo: async (id) => {
      await toggleTodo({ deviceToken: DEVICE_TOKEN, id: id as Id<"todos"> });
    },
    removeTodo: async (id) => {
      await removeTodo({ deviceToken: DEVICE_TOKEN, id: id as Id<"todos"> });
    },
  }), [canonicalTodos, createTodo, removeTodo, todosStatus, toggleTodo, updateTodo]);
}

function LocalFirstBackupProvider({ children }: PropsWithChildren) {
  // Once this key exists, it is the authority. Remote values are used only
  // for first-run recovery (or missing IndexedDB boards) and never overwrite
  // surviving local chores, completions, or tablet schedules.
  const [initialEnvelope] = useState<StoredEnvelope | null>(() => readStoredEnvelope(DEVICE_STORAGE_KEY));
  const [state, setState] = useState<DeviceState | null>(() => (
    initialEnvelope && !initialEnvelope.boardsInIndexedDb ? initialEnvelope.state : null
  ));
  const [hydratingFromIdb, setHydratingFromIdb] = useState(() => initialEnvelope?.boardsInIndexedDb === true);
  const [idbRetryTick, setIdbRetryTick] = useState(0);
  const [pendingBoardRecovery, setPendingBoardRecovery] = useState<PendingBoardRecovery | null>(null);
  const clearPendingBoardRecovery = useCallback(() => setPendingBoardRecovery(null), []);

  useEffect(() => {
    if (!initialEnvelope?.boardsInIndexedDb || state !== null) return;
    if (!hydratingFromIdb && !pendingBoardRecovery?.idbUnreadable) return;
    let cancelled = false;
    let retryTimer: number | undefined;
    void loadAllBoardsFromStore().then((loaded) => {
      if (cancelled) return;
      const expectedDates = new Set<string>([
        ...initialEnvelope.storedBoardDates,
        ...Object.keys(initialEnvelope.state.boardRevisions),
      ]);
      if (loaded === null) {
        // Retry briefly for transient IndexedDB errors before letting Convex
        // recovery run, then keep checking IndexedDB every 2 s while still
        // waiting on recovery so an offline wall opens as soon as IDB returns.
        if (hydratingFromIdb && (!isBoardStoreAvailable() || idbRetryTick >= MAX_IDB_READ_RETRIES)) {
          setPendingBoardRecovery({
            baseState: initialEnvelope.state,
            survivingBoards: {},
            expectedDates,
            idbUnreadable: true,
          });
          setHydratingFromIdb(false);
        }
        // Keep polling even if the API was temporarily unavailable so an
        // offline kiosk opens locally as soon as IndexedDB returns.
        retryTimer = window.setTimeout(
          () => setIdbRetryTick((tick) => tick + 1),
          hydratingFromIdb ? 1_000 : 2_000,
        );
        return;
      }
      const missingAny = [...expectedDates].some(
        (date) => !(date in loaded) && !(date in initialEnvelope.state.boards),
      );
      if (!missingAny) {
        setPendingBoardRecovery(null);
        setState(mergeLoadedBoards(initialEnvelope.state, loaded, new Set(initialEnvelope.partialInlineDates)));
      } else {
        // IndexedDB genuinely lost some or all boards while localStorage
        // survived: recover only the missing boards from Convex while
        // preserving local metadata and surviving boards.
        setPendingBoardRecovery({
          baseState: initialEnvelope.state,
          survivingBoards: loaded,
          expectedDates,
          idbUnreadable: false,
        });
      }
      setHydratingFromIdb(false);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [hydratingFromIdb, idbRetryTick, initialEnvelope, pendingBoardRecovery?.idbUnreadable, state]);

  const persistence = useDevicePersistence(state, setState, initialEnvelope);
  const backupStatus = useDeviceBackup(
    state,
    setState,
    hydratingFromIdb,
    pendingBoardRecovery,
    clearPendingBoardRecovery,
    persistence,
  );
  const { boards, chores, tablets } = useDeviceSlices(state, setState, persistence.stageBoardWrite);
  const todos = useCanonicalTodos(state);
  const calendar = useCalendarFeed();
  const news = useNewsFeed();
  const hasState = state !== null;
  const status = useMemo<DeviceStatus>(() => ({ isReady: hasState, backupStatus, mode: "backup" }), [backupStatus, hasState]);

  return (
    <DataContexts boards={boards} chores={chores} tablets={tablets} todos={todos} calendar={calendar} news={news} status={status}>
      {children}
    </DataContexts>
  );
}

export function DataProvider({ children }: PropsWithChildren) {
  const url = import.meta.env.VITE_CONVEX_URL;
  const client = useMemo(() => (url && DEVICE_TOKEN ? new ConvexReactClient(url) : null), [url]);

  if (!client) {
    if (url) console.warn("VITE_CANNVAS_DEVICE_TOKEN is not set, so Cannvas is running without a Convex backup.");
    return <LocalDataProvider>{children}</LocalDataProvider>;
  }
  return (
    <ConvexProvider client={client}>
      <LocalFirstBackupProvider>{children}</LocalFirstBackupProvider>
    </ConvexProvider>
  );
}

function useSlice<T>(context: Context<T | null>, name: string): T {
  const value = useContext(context);
  if (!value) throw new Error(`${name} must be used inside DataProvider`);
  return value;
}

export const useBoards = () => useSlice(BoardsContext, "useBoards");
export const useChores = () => useSlice(ChoresContext, "useChores");
export const useTablets = () => useSlice(TabletsContext, "useTablets");
export const useTodos = () => useSlice(TodosContext, "useTodos");
export const useCalendar = () => useSlice(CalendarContext, "useCalendar");
export const useNews = () => useSlice(NewsContext, "useNews");
export const useDeviceStatus = () => useSlice(StatusContext, "useDeviceStatus");
