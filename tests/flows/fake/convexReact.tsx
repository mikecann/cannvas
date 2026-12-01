// Stands in for "convex/react" in the flow tests (vite.flows.config.ts aliases
// it). The kiosk's DataProvider talks to this instead of a Convex deployment:
// the data lives in the page, seeded by the test before the page loads, and a
// test can hold or fail any call to see the screen while it waits.
// Only what src/data/DataProvider.tsx and convex-helpers/react use is here.
import { type FunctionReference, getFunctionName } from "convex/server";
import { createContext, type PropsWithChildren, useContext, useEffect, useMemo, useReducer } from "react";
import type { CalendarEvent, NewsHeadline, Todo } from "../../../src/data/types";

/** What a test puts in window.__fakeConvexSeed (see cannvas.ts). */
export type FakeConvexSeed = {
  deviceToken: string;
  todos: Todo[];
  calendar: { configured: boolean; events: CalendarEvent[] };
  news: NewsHeadline[];
};

type Kind = "query" | "mutation" | "action";
type Args = Record<string, unknown>;
type Waiting = { name: string; resolve: () => void; reject: (error: Error) => void };

/** One call the kiosk made, for the test to check. */
export type FakeConvexCall = { kind: Kind; name: string; args: Args };

const PAGE = { isDone: true, continueCursor: "" };

class FakeConvex {
  todos: Todo[];
  calendar: FakeConvexSeed["calendar"];
  news: NewsHeadline[];
  calls: FakeConvexCall[] = [];
  /** Functions the fake doesn't know. The tests fail if any were called. */
  unknown: string[] = [];
  private readonly deviceToken: string;
  private held = new Set<string>();
  private waiting: Waiting[] = [];
  private failNext = new Map<string, string>();
  private listeners = new Set<() => void>();
  private nextId = 1;

  constructor(seed: FakeConvexSeed) {
    this.deviceToken = seed.deviceToken;
    this.todos = seed.todos.map((todo) => ({ ...todo }));
    this.calendar = seed.calendar;
    this.news = seed.news;
  }

  /** Calls to `name` wait until release(), and a reactive query of it shows as loading. */
  hold(name: string) {
    this.held.add(name);
    this.notify();
  }

  /** Lets held calls to `name` go on, or fail with `error`. */
  release(name: string, error?: string) {
    this.held.delete(name);
    const released = this.waiting.filter((call) => call.name === name);
    this.waiting = this.waiting.filter((call) => call.name !== name);
    for (const call of released) {
      if (error) call.reject(new Error(error));
      else call.resolve();
    }
    this.notify();
  }

  /** The next call to `name` (a mutation, action or one-off query) fails with `error`, as a Convex server error would. */
  fail(name: string, error: string) {
    this.failNext.set(name, error);
  }

  waitingCount(name: string) {
    return this.waiting.filter((call) => call.name === name).length;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async run(kind: Kind, name: string, args: Args): Promise<unknown> {
    this.calls.push({ kind, name, args });
    if (this.held.has(name)) {
      await new Promise<void>((resolve, reject) => this.waiting.push({ name, resolve, reject }));
    }
    // The answer arrives as its own task, as a WebSocket message would, never
    // inside the click that asked for it. A message channel, not a timer, so
    // a test that pauses the page's clock doesn't pause Convex.
    await new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
    const failure = this.failNext.get(name);
    if (failure !== undefined) {
      this.failNext.delete(name);
      throw new Error(failure);
    }
    const result = this.handle(kind, name, args);
    this.notify();
    return result;
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  /** What a reactive query shows right now. Undefined while it's held, like a query still loading. */
  read(name: string, args: Args): unknown {
    if (this.held.has(name)) return undefined;
    try {
      return this.handle("query", name, args);
    } catch (error) {
      return error;
    }
  }

  private handle(kind: Kind, name: string, args: Args): unknown {
    // Every device function on the real backend refuses a call without the token.
    if (args.deviceToken !== this.deviceToken) throw new Error(`${name} was called without the device token`);
    const id = String(args.id ?? "");
    switch (`${kind} ${name}`) {
      case "query todos:list":
        return this.todos;
      case "mutation todos:create":
        this.todos = [...this.todos, {
          id: `todo-new-${this.nextId++}`,
          title: String(args.title),
          assignee: args.assignee as Todo["assignee"],
          priority: args.priority as Todo["priority"],
          dueDate: args.dueDate as string | undefined,
          completed: false,
          createdAt: Date.now(),
        }];
        return this.todos.at(-1)?.id;
      case "mutation todos:update":
        this.todos = this.todos.map((todo) => todo.id === id ? {
          ...todo,
          title: String(args.title),
          assignee: args.assignee as Todo["assignee"],
          priority: args.priority as Todo["priority"],
          dueDate: args.dueDate as string | undefined,
        } : todo);
        return null;
      case "mutation todos:toggle":
        this.todos = this.todos.map((todo) => todo.id === id ? { ...todo, completed: !todo.completed } : todo);
        return null;
      case "mutation todos:remove":
        this.todos = this.todos.filter((todo) => todo.id !== id);
        return null;
      case "mutation todos:importLegacy":
        return null;
      case "action calendar:events": {
        const start = new Date(String(args.start));
        const end = new Date(String(args.end));
        return {
          configured: this.calendar.configured,
          events: this.calendar.events.filter((event) => new Date(event.start) < end && new Date(event.end) > start),
        };
      }
      case "action news:world":
        return this.news;
      case "query deviceBackups:get":
        return null;
      case "query deviceBoards:revisions":
      case "query deviceBoards:page":
      case "query boards:list":
      case "query chores:listCompletions":
        return { page: [], ...PAGE };
      case "query chores:list":
        return [];
      case "mutation deviceBackups:save":
      case "mutation deviceBoards:save":
        return { accepted: true, revision: args.revision };
      default:
        this.unknown.push(`${kind} ${name}`);
        throw new Error(`The flow tests' fake Convex has no ${kind} called ${name}`);
    }
  }
}

declare global {
  interface Window {
    __fakeConvexSeed?: FakeConvexSeed;
    __fakeConvex?: FakeConvex;
  }
}

// One store for the page, however many copies of this module load.
function store(): FakeConvex {
  if (!window.__fakeConvex) {
    const seed = window.__fakeConvexSeed;
    if (!seed) throw new Error("The flow tests' fake Convex needs window.__fakeConvexSeed, set by startCannvas");
    window.__fakeConvex = new FakeConvex(seed);
  }
  return window.__fakeConvex;
}

type AnyFunction = FunctionReference<Kind>;

export class ConvexReactClient {
  readonly url: string;
  constructor(url: string) {
    if (url !== "https://flows.invalid") throw new Error(`The flow tests' fake Convex refuses ${url}`);
    this.url = url;
  }
  query(reference: AnyFunction, args: Args = {}) {
    return store().run("query", getFunctionName(reference), args);
  }
  mutation(reference: AnyFunction, args: Args = {}) {
    return store().run("mutation", getFunctionName(reference), args);
  }
  action(reference: AnyFunction, args: Args = {}) {
    return store().run("action", getFunctionName(reference), args);
  }
  close() {
    return Promise.resolve();
  }
}

const ClientContext = createContext<ConvexReactClient | null>(null);

export function ConvexProvider({ client, children }: PropsWithChildren<{ client: ConvexReactClient }>) {
  return <ClientContext.Provider value={client}>{children}</ClientContext.Provider>;
}

export function useConvex() {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useConvex needs a ConvexProvider");
  return client;
}

function useCaller(kind: Kind, reference: AnyFunction) {
  const name = getFunctionName(reference);
  return useMemo(() => {
    const call = (args: Args = {}) => store().run(kind, name, args);
    return Object.assign(call, { withOptimisticUpdate: () => call });
  }, [kind, name]);
}

export const useMutation = (reference: AnyFunction) => useCaller("mutation", reference);
export const useAction = (reference: AnyFunction) => useCaller("action", reference);

export function useQueries(queries: Record<string, { query: AnyFunction; args: Args }>) {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => store().subscribe(rerender), []);
  return Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, store().read(getFunctionName(query), args)]));
}

export function useQuery(reference: AnyFunction, args: Args | "skip" = {}) {
  const result = useQueries(args === "skip" ? {} : { value: { query: reference, args } });
  const value = result.value;
  if (value instanceof Error) throw value;
  return value;
}
