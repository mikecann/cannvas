// A pretend Pi server and house for the flow tests. Every /api request the
// kiosk makes is answered here, inside Playwright, so a test can never switch
// a real light, open a valve or charge the car. Taps change this state the
// way Home Assistant would, and switches on it (homeAssistantDown, hold,
// failNext...) make the awkward cases happen on demand.
import { readFileSync } from "node:fs";
import type { Page, Request, Route } from "@playwright/test";
import type { AirconStatus } from "../../src/lib/aircon";
import type { AirconPower } from "../../src/lib/airconPower";
import type { CarStatus } from "../../src/lib/car";
import type { HomeAssistantEntity, NetworkStatus } from "../../src/lib/homeAssistant";
import type { LightsStatus } from "../../src/lib/lights";
import type { ReticScheduleDraft, ReticStatus } from "../../src/lib/retic";
import type { SolarStatus } from "../../src/lib/solar";
import { aircon, airconPower, car, carHistory, NOW, homeEntities, LIVING_ROOM_LIGHTS, lightStrings, lights, network, RETIC_RAIN, retic, reticOlderWeek, reticRuns, solar, SUN } from "./fixtures";

type Body = Record<string, unknown>;
type Reply = { status: number; json?: unknown; text?: string; contentType?: string };

/** A request to one path that waits until the test lets it go. */
export type Hold = {
  /** Resolves once the kiosk has sent the request. */
  arrived: Promise<void>;
  /** Answers it as usual, or with this failure. */
  release: (failure?: { status: number; error: string }) => void;
};

const HOME_ASSISTANT_DOWN: Reply = { status: 502, json: { error: "Home Assistant is unavailable" } };
const ok = (json: unknown = { ok: true }): Reply => ({ status: 200, json });

// Paths that need Home Assistant on the real server, so they fail while it's down.
const NEEDS_HOME_ASSISTANT = /^\/api\/(home-assistant\/(status|entity|action)|lights(\/(power|schedule))?|aircon(\/power)?|car(\/.*)?|retic(\/(?!rain).*)?|sun|solar|vacuum|doorbell\/ding)$/;

// A tile for Leaflet maps and a stand-in for Yr's forecast picture.
const GREY_PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN48uTJfwAJTAPrz9kXJAAAAABJRU5ErkJggg==", "base64");
// A third of a second of plain blue, standing in for every video on Bruce.
const CLIP = readFileSync(new URL("./fixtures/clip.webm", import.meta.url));
const FORECAST_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 780 260"><rect width="780" height="260" fill="#f6f8fb"/><path d="M20 180 C140 120 240 90 360 110 S600 190 760 120" fill="none" stroke="#d6453d" stroke-width="5"/><text x="390" y="240" font-family="sans-serif" font-size="22" fill="#6b7280" text-anchor="middle">Forecast (flow test stand-in)</text></svg>`;

export class FakeHouse {
  /** Every Home Assistant request fails the way the server reports it. */
  homeAssistantDown = false;
  /** Home Assistant takes a lights plug change, but the plug never reports it. */
  lightsPlugStuck = false;
  entities: Map<string, HomeAssistantEntity>;
  lights: LightsStatus = lights();
  aircon: AirconStatus = aircon();
  airconPower: AirconPower = airconPower();
  /** The page's clock, for timers. Flows that jump ahead move it too. */
  pageTime = new Date(NOW).getTime();
  car: CarStatus = car();
  retic: ReticStatus = retic();
  solar: SolarStatus = solar();
  network: NetworkStatus = network();
  /** Videos on Bruce, as paths under /videos/. None shows the home screen's photo-free state. */
  videos: string[] = [];
  /** Bruce stops answering, as the Pi's proxy reports it. */
  videosDown = false;
  /** Every clip the kiosk asked for, in order. Clips load one ahead of the one playing. */
  readonly videoRequests: string[] = [];
  /** Every POST, in order, for checking what the kiosk sent. */
  readonly posts: Array<{ path: string; body: Body }> = [];
  /** Paths nothing here answers. Each flow checks this stays empty. */
  readonly unknown: string[] = [];
  /** Requests for anything outside the kiosk, all refused except the ones stood in for. */
  readonly external: string[] = [];
  private holds = new Map<string, { arrived: () => void; released: Promise<{ status: number; error: string } | undefined> }>();
  private failures = new Map<string, { status: number; error: string }>();

  constructor() {
    this.entities = new Map(homeEntities().map((entity) => [entity.entityId, entity]));
  }

  /** The next request to `key` waits until the test releases it. `key` is a path, or `action:<entity id>`. */
  hold(key: string): Hold {
    let arrived!: () => void;
    let release!: Hold["release"];
    const arrival = new Promise<void>((resolve) => { arrived = resolve; });
    const released = new Promise<{ status: number; error: string } | undefined>((resolve) => { release = resolve; });
    this.holds.set(key, { arrived, released });
    return { arrived: arrival, release };
  }

  /** The next request to `key` fails with this status and message. `key` is a path, or `action:<entity id>`. */
  failNext(key: string, status: number, error: string) {
    this.failures.set(key, { status, error });
  }

  /** POST bodies sent to `path`. */
  sent(path: string) {
    return this.posts.filter((post) => post.path === path).map((post) => post.body);
  }

  setState(entityId: string, state: string) {
    const current = this.entities.get(entityId);
    if (!current) throw new Error(`The fake house has no ${entityId}`);
    this.entities.set(entityId, { ...current, state, lastChanged: new Date().toISOString() });
  }

  /** Answers the kiosk's /api and /videos requests, and refuses everything outside `appOrigin`. */
  async install(page: Page, appOrigin: string) {
    await page.route((url) => url.origin !== appOrigin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/videos"), (route) => this.answer(route));
  }

  private async answer(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/videos")) return this.outside(route, url);
    if (url.pathname.startsWith("/videos")) return this.video(route, decodeURIComponent(url.pathname).replace("/videos/", ""));
    const reply = await this.reply(request, url);
    await route.fulfill({
      status: reply.status,
      contentType: reply.contentType ?? (reply.json === undefined ? "text/plain" : "application/json"),
      body: reply.json === undefined ? reply.text ?? "" : JSON.stringify(reply.json),
    });
  }

  private video(route: Route, path: string) {
    const isFolder = path === "" || path.endsWith("/");
    if (!isFolder) this.videoRequests.push(path);
    if (this.videosDown) return route.fulfill({ status: 503, contentType: "text/plain", body: "Bruce video service is unavailable" });
    if (!isFolder) return route.fulfill({ status: 200, contentType: "video/webm", body: CLIP });
    // What's directly in this folder: a file, or the next folder down with its slash.
    const entries = new Set(this.videos.filter((video) => video.startsWith(path)).map((video) => /^[^/]+\/?/.exec(video.slice(path.length))?.[0] ?? ""));
    const links = [...entries].map((entry) => `<li><a href="${encodeURIComponent(entry).replace("%2F", "/")}">${entry}</a></li>`);
    return route.fulfill({ status: 200, contentType: "text/html", body: `<title>Cannvas videos</title><ul>${links.join("")}</ul>` });
  }

  private outside(route: Route, url: URL) {
    if (url.hostname.endsWith("tile.openstreetmap.org")) return route.fulfill({ status: 200, contentType: "image/png", body: GREY_PIXEL });
    if (url.hostname === "www.yr.no") return route.fulfill({ status: 200, contentType: "image/svg+xml", body: FORECAST_SVG });
    // The wall's fonts come from Google Fonts. Reading them is harmless, and the screenshots look like the wall.
    if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") return route.continue();
    // The Pi's on-screen keyboard controller. Refused, so no keyboard shows.
    if (url.host === "127.0.0.1:4174") return route.abort();
    this.external.push(url.href);
    return route.abort("blockedbyclient");
  }

  private async reply(request: Request, url: URL): Promise<Reply> {
    const path = url.pathname;
    const method = request.method();
    const body = method === "POST" ? (request.postDataJSON() ?? {}) as Body : {};
    if (method === "POST") this.posts.push({ path, body });
    const actionKey = path === "/api/home-assistant/action" ? `action:${String(body.entityId)}` : null;

    const holdKey = actionKey && this.holds.has(actionKey) ? actionKey : path;
    const hold = this.holds.get(holdKey);
    if (hold) {
      this.holds.delete(holdKey);
      hold.arrived();
      const failure = await hold.released;
      if (failure) return { status: failure.status, json: { error: failure.error } };
    }
    const failureKey = actionKey && this.failures.has(actionKey) ? actionKey : path;
    const failure = this.failures.get(failureKey);
    if (failure) {
      this.failures.delete(failureKey);
      return { status: failure.status, json: { error: failure.error } };
    }
    if (this.homeAssistantDown && NEEDS_HOME_ASSISTANT.test(path)) return HOME_ASSISTANT_DOWN;

    switch (`${method} ${path}`) {
      case "POST /api/heartbeat":
        return { status: 204 };
      case "GET /api/sun":
        return ok(SUN);
      case "GET /api/solar":
        return ok(this.solar);
      case "GET /api/doorbell/ding":
        return ok({ configured: true, ding: "2026-11-27T00:15:52+00:00", ageSeconds: 400_000 });
      case "GET /api/vacuum":
        return ok({ configured: true, entities: [...this.entities.values()].filter(({ entityId }) => entityId.includes("roborock")) });
      case "GET /api/unifi/status":
        return ok(this.network);
      case "GET /api/home-assistant/entity": {
        const id = url.searchParams.get("id") ?? "";
        return ok({ configured: true, entity: this.entities.get(id) ?? null });
      }
      case "GET /api/home-assistant/status":
        return ok({
          configured: true,
          connected: true,
          locationName: "Home",
          version: "2026.11.3",
          url: "https://homeassistant.flows.invalid",
          entities: [...this.entities.values()],
          network: this.network,
        });
      case "POST /api/home-assistant/action":
        return this.action(body);
      case "GET /api/lights":
        return ok(this.lights);
      case "POST /api/lights/power":
        if (!this.lightsPlugStuck) {
          const on = body.on === true;
          this.lights = { ...this.lights, on, watts: on ? 364 : 0.4, strings: on ? lightStrings() : [] };
        }
        return ok({ ok: true, on: body.on });
      case "POST /api/lights/schedule": {
        const schedule = this.lights.schedule;
        if (schedule) this.lights = { ...this.lights, schedule: { ...schedule, ...pick(body, ["onAt", "onTime", "offTime"]) } };
        return ok({ ok: true, schedule: body });
      }
      case "GET /api/aircon":
        return ok(this.aircon);
      case "GET /api/aircon/power":
        return ok(this.airconPower);
      case "POST /api/aircon": {
        this.aircon = { ...this.aircon, ...pick(body, ["mode", "setpoint", "fan"]) };
        this.aircon.compressor = this.aircon.mode === "cool" || this.aircon.mode === "heat";
        const minutes = typeof body.timerMinutes === "number" ? body.timerMinutes : undefined;
        if (minutes !== undefined) this.aircon.offAt = minutes ? new Date(this.pageTime + minutes * 60_000).toISOString() : null;
        // Home Assistant clears the timer whenever it turns off.
        if (this.aircon.mode === "off") this.aircon.offAt = null;
        return ok({ ok: true, aircon: body });
      }
      case "POST /api/lights/restart":
        return ok({ ok: true, string: body.string });
      case "GET /api/car":
        return ok(this.car);
      case "GET /api/car/history":
        return ok(carHistory());
      case "POST /api/car/mode":
        this.car = carInMode(this.car, body.mode as CarStatus["mode"], typeof body.target === "number" ? body.target : undefined);
        return ok({ ok: true, mode: body.mode });
      case "POST /api/car/settings":
        this.car = { ...this.car, settings: { ...this.car.settings, ...body } };
        return ok({ ok: true, settings: body });
      case "GET /api/retic":
        return ok(this.retic);
      case "GET /api/retic/rain":
        return ok(RETIC_RAIN);
      case "GET /api/retic/runs":
        return ok(url.searchParams.get("weekEnd") ? reticOlderWeek() : reticRuns());
      case "POST /api/retic/plan": {
        // Like the server: a skip, custom minutes, or back to what Auto plans.
        const plan = (this.retic.plan ?? []).map((day) => {
          if (day.date !== body.date) return day;
          const autoZones = day.autoZones;
          const autoTotal = autoZones.reduce((sum, zone) => sum + zone.minutes, 0);
          if (body.clear) return { ...day, override: null, zones: autoZones, totalMinutes: autoTotal, autoZones };
          if (body.skip) return { ...day, override: "skip" as const, zones: [], totalMinutes: 0, autoZones };
          const zones = body.zones as { entityId: string; minutes: number }[];
          return { ...day, override: "custom" as const, zones, totalMinutes: zones.reduce((sum, zone) => sum + zone.minutes, 0), autoZones };
        });
        this.retic = { ...this.retic, plan };
        return ok(this.retic);
      }
      case "POST /api/retic/schedule": {
        const draft = body as ReticScheduleDraft;
        const schedule = this.retic.schedule;
        if (schedule) this.retic = { ...this.retic, schedule: { ...schedule, start: draft.start, week: draft.week, mode: draft.mode, level: draft.level, zones: draft.zones } };
        return ok();
      }
      case "POST /api/retic/skip": {
        // Home Assistant closes this part and starts the next a few seconds later.
        const progress = this.retic.schedule?.progress;
        if (this.retic.schedule && progress) {
          this.retic = { ...this.retic, schedule: { ...this.retic.schedule, progress: { ...progress, skipped: [...progress.skipped, String(body.entityId)] } } };
        }
        return ok();
      }
      case "POST /api/retic/enabled":
        this.retic = { ...this.retic, enabled: body.enabled === true };
        return ok({ ok: true, enabled: body.enabled });
      case "POST /api/voice/listen":
      case "POST /api/voice/cancel":
        return ok();
      default:
        this.unknown.push(`${method} ${path}`);
        return { status: 404, json: { error: `The flow tests' fake server has no ${method} ${path}` } };
    }
  }

  private action(body: Body): Reply {
    const entityId = String(body.entityId);
    const action = String(body.action);
    if (entityId === "script.sleep_time" || entityId === "script.cannvas_power_off") {
      if (entityId === "script.sleep_time") this.setState(LIVING_ROOM_LIGHTS, "off");
      return ok({ ok: true, states: [] });
    }
    const current = this.entities.get(entityId);
    if (!current) return { status: 400, json: { error: "That Home Assistant action is not allowed" } };
    if (current.domain !== "scene" && (action === "turn_on" || action === "turn_off")) this.setState(entityId, action === "turn_on" ? "on" : "off");
    return ok({ ok: true, states: [] });
  }
}

function pick(body: Body, keys: string[]) {
  return Object.fromEntries(keys.filter((key) => key in body).map((key) => [key, body[key]]));
}

/** What the car reports once Home Assistant has switched it to `mode`. */
function carInMode(current: CarStatus, mode: CarStatus["mode"], target?: number): CarStatus {
  const boostTarget = target ?? current.boostTarget;
  if (mode === "boost") {
    return { ...current, mode, boostTarget, plugOn: true, powerKw: 1.78, currentA: 7.6, carCharging: true, batteryKw: 1.45, reason: null, retryAfter: null };
  }
  if (mode === "off") {
    return { ...current, mode, boostTarget, plugOn: false, powerKw: 0, currentA: 0, carCharging: false, batteryKw: 0, reason: "Switched off", retryAfter: null };
  }
  return { ...current, mode, boostTarget, plugOn: false, powerKw: 0, currentA: 0.03, carCharging: false, batteryKw: 0, reason: "Waiting for tomorrow's sun", retryAfter: "2026-12-01T23:35:00+00:00" };
}
