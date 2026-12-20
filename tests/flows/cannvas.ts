// Cannvas helpers for the flow tests: start the kiosk against the fakes, move
// between apps the way a finger would, and drive the fakes mid-journey.
import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Stroke } from "../../src/data/types";
import type { FakeConvexCall, FakeConvexSeed } from "./fake/convexReact";
import { CALENDAR_EVENTS, NEWS, NOW, todos } from "./fixtures";
import { FakeHouse } from "./house";

export { FakeHouse } from "./house";
export { NOW } from "./fixtures";

const DEVICE_TOKEN = "flows-device-token";

declare global {
  interface Window {
    /** The stand-in for the Pi's voice service, set up by startCannvas. */
    __voice?: { listeners: () => number; emit: (event: unknown) => void };
  }
}

type StartOptions = {
  house?: FakeHouse;
  convex?: Partial<Omit<FakeConvexSeed, "deviceToken">>;
  /** Whiteboards already drawn on this screen, by date. */
  boards?: Record<string, Stroke[]>;
  /** Start the page's clock here instead of NOW. */
  time?: Date;
};

export type Cannvas = {
  house: FakeHouse;
  convex: FakeConvexControls;
  voice: VoiceControls;
  /** Fails the flow if the kiosk asked for anything the fakes don't answer, or threw. */
  expectNoSurprises: () => Promise<void>;
};

/**
 * Opens the kiosk at NOW (7:20 pm on Tuesday 1 December 2026, Perth) with
 * the house and Convex faked. Like the real wall it starts on the Whiteboard.
 */
export async function startCannvas(page: Page, options: StartOptions = {}): Promise<Cannvas> {
  const house = options.house ?? new FakeHouse();
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error("The flow config needs a baseURL");
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  // Time moves on from NOW as normal; a flow can jump ahead with page.clock.
  await page.clock.install({ time: options.time ?? NOW });
  if (options.time) house.pageTime = options.time.getTime();
  await house.install(page, new URL(baseURL).origin);
  const seed: FakeConvexSeed = {
    deviceToken: DEVICE_TOKEN,
    todos: todos(),
    calendar: { configured: true, events: CALENDAR_EVENTS },
    news: NEWS,
    ...options.convex,
  };
  // A screen that's been up for a while has its own data, so it opens straight away.
  const device = { revision: 1, boards: options.boards ?? {} };
  await page.addInitScript(({ seed, device }) => {
    window.__fakeConvexSeed = seed;
    if (!localStorage.getItem("cannvas-device-data-v2")) localStorage.setItem("cannvas-device-data-v2", JSON.stringify(device));

    // The Pi's voice service talks to the page over server-sent events. This
    // stands in for it, and window.__voice lets the test say what it heard.
    const sources = new Set<FakeEventSource>();
    class FakeEventSource extends EventTarget {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSED = 2;
      readonly url: string;
      readyState = 1;
      withCredentials = false;
      onopen: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      constructor(url: string | URL) {
        super();
        this.url = new URL(url, location.href).href;
        sources.add(this);
      }
      close() {
        this.readyState = 2;
        sources.delete(this);
      }
    }
    Object.defineProperty(window, "EventSource", { value: FakeEventSource, configurable: true, writable: true });
    Object.defineProperty(window, "__voice", {
      value: {
        listeners: () => [...sources].filter((source) => source.url.endsWith("/api/voice/events")).length,
        emit: (event: unknown) => {
          for (const source of sources) {
            if (!source.url.endsWith("/api/voice/events")) continue;
            const message = new MessageEvent("message", { data: JSON.stringify(event) });
            source.onmessage?.(message);
            source.dispatchEvent(message);
          }
        },
      },
    });
  }, { seed, device });

  await page.goto("/");
  await expect(dock(page)).toBeVisible();
  return {
    house,
    convex: new FakeConvexControls(page),
    voice: new VoiceControls(page),
    expectNoSurprises: async () => {
      expect(house.unknown, "requests the fake Pi server doesn't answer").toEqual([]);
      expect(house.external, "requests outside the kiosk").toEqual([]);
      expect(await page.evaluate(() => window.__fakeConvex?.unknown ?? []), "Convex functions the fake doesn't know").toEqual([]);
      expect(pageErrors, "uncaught errors in the page").toEqual([]);
    },
  };
}

export const dock = (page: Page) => page.getByRole("navigation", { name: "Cannvas apps" });

/** Opens an app from the dock, or from More for the ones kept there. */
export async function openApp(page: Page, label: string) {
  const primary = dock(page).getByRole("button", { name: label, exact: true });
  if (await primary.count()) {
    await primary.click();
    return;
  }
  await dock(page).getByRole("button", { name: "More", exact: true }).click();
  const more = page.getByRole("dialog", { name: "More apps" });
  await more.getByRole("button").filter({ has: page.getByText(label, { exact: true }) }).click();
}

/** The dock's Home button: the clock, calendar and widgets the wall rests on. */
export async function goHome(page: Page) {
  await dock(page).getByRole("button", { name: "Home", exact: true }).click();
  await expect(dock(page)).toBeHidden();
}

/**
 * Moves the wall's clock on a second at a time until `check` passes. For
 * timers that only start once a request comes back, so a single jump could
 * land before they exist. Keep `check`'s own timeouts short.
 */
export async function letTimePass(page: Page, check: () => Promise<void>, upToMs = 20_000) {
  await expect(async () => {
    await page.clock.fastForward(1_000);
    await check();
  }).toPass({ timeout: upToMs, intervals: [50] });
}

/** A finger tap at the middle of `target`, as the IR touch frame sends it. */
export async function touch(page: Page, target: Locator | { x: number; y: number }) {
  const point = "x" in target ? target : await centre(target);
  await page.touchscreen.tap(point.x, point.y);
}

async function centre(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Can't touch something that isn't on screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Holds, fails and reads the in-page fake Convex (fake/convexReact.tsx). */
export class FakeConvexControls {
  constructor(private readonly page: Page) {}

  /** Calls to `name` (like "todos:toggle") wait until release(). */
  async hold(name: string) {
    await this.page.evaluate((name) => window.__fakeConvex?.hold(name), name);
  }

  /** Lets held calls go, or fails them with `error`. */
  async release(name: string, error?: string) {
    await this.page.evaluate(({ name, error }) => window.__fakeConvex?.release(name, error), { name, error });
  }

  /** The next call to `name` fails with `error`. */
  async failNext(name: string, error: string) {
    await this.page.evaluate(({ name, error }) => window.__fakeConvex?.fail(name, error), { name, error });
  }

  /** Waits until a call to `name` is being held. */
  async waitForHeld(name: string) {
    await expect.poll(() => this.page.evaluate((name) => window.__fakeConvex?.waitingCount(name) ?? 0, name)).toBeGreaterThan(0);
  }

  async calls(name?: string): Promise<FakeConvexCall[]> {
    const calls = await this.page.evaluate(() => window.__fakeConvex?.calls ?? []);
    return name ? calls.filter((call) => call.name === name) : calls;
  }
}

type VoicePhase = "idle" | "listening" | "thinking" | "speaking";

/** Plays the Pi's voice service (deploy/cannvas-voice) to the page. */
export class VoiceControls {
  constructor(private readonly page: Page) {}

  async state(phase: VoicePhase, heard = "", reply = "") {
    await this.emit({ type: "state", phase, heard, reply });
  }

  async openApp(app: string) {
    await this.emit({ type: "command", name: "open_app", app });
  }

  private async emit(event: unknown) {
    await expect.poll(() => this.page.evaluate(() => window.__voice?.listeners() ?? 0)).toBeGreaterThan(0);
    await this.page.evaluate((event) => window.__voice?.emit(event), event);
  }
}
