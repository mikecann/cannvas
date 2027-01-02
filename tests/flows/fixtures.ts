// The made-up house the flow tests run against: what the Pi's server would
// report on the evening of Tuesday 1 December 2026, a few minutes after
// sunset. Retic, lights and car follow the shapes the real server sent that
// evening; people, places and network devices are invented.
import type { CalendarEvent, NewsHeadline, Todo } from "../../src/data/types";
import type { AirconStatus } from "../../src/lib/aircon";
import type { AirconPower } from "../../src/lib/airconPower";
import type { CarHistory, CarStatus } from "../../src/lib/car";
import type { HomeAssistantEntity, NetworkStatus } from "../../src/lib/homeAssistant";
import type { LightsStatus } from "../../src/lib/lights";
import type { ReticStatus, ReticZoneRun } from "../../src/lib/retic";
import type { SolarStatus } from "../../src/lib/solar";
import { readFileSync } from "node:fs";

/** The kiosk's clock when a flow starts: 7:20 pm in Busselton. */
export const NOW = new Date("2026-12-01T19:20:00+08:00");

const minutes = (offset: number) => new Date(NOW.getTime() + offset * 60_000).toISOString();

/** Midnight at the start of a Perth day, which is how the calendar action sends all-day events. */
const perthMidnight = (date: string) => new Date(`${date}T00:00:00+08:00`).toISOString();
const perth = (date: string, time: string) => new Date(`${date}T${time}:00+08:00`).toISOString();

export function entity(entityId: string, state: string, name: string, attributes: HomeAssistantEntity["attributes"] = {}): HomeAssistantEntity {
  return { entityId, domain: entityId.split(".")[0], name, state, lastChanged: minutes(-90), attributes };
}

export const LIVING_ROOM_LIGHTS = "light.living_room_lights";

export function homeEntities(): HomeAssistantEntity[] {
  const vacuum = "roborock_q7_max";
  return [
    entity("person.mike_cann", "home", "Mike Cann", { latitude: -31.9523, longitude: 115.8613 }),
    entity("person.kelsie_cann", "not_home", "Kelsie Cann", { latitude: -31.9505, longitude: 115.8605 }),
    entity(LIVING_ROOM_LIGHTS, "off", "Living room lights"),
    entity("light.tv_lamp", "off", "TV Lamp"),
    entity("light.tree_light", "on", "Tree Light", { brightness: 180 }),
    entity("light.elgato_key_light_mk_2_e1a2", "off", "Elgato Key Light MK.2 E1A2"),
    entity("light.elgato_key_light_mk_2_b2d7", "off", "Elgato Key Light MK.2 B2D7"),
    entity("switch.coffee_machine", "off", "Coffee machine"),
    entity("switch.garage_fridge", "on", "Garage fridge"),
    entity("media_player.living_room_tv", "standby", "Living room TV"),
    entity("scene.movie_night", "2026-11-28T11:02:00+00:00", "Movie night"),
    entity("sensor.lounge_temperature", "22.4", "Lounge temperature", { device_class: "temperature", unit_of_measurement: "°C" }),
    entity("sensor.lounge_humidity", "58", "Lounge humidity", { device_class: "humidity", unit_of_measurement: "%" }),
    entity("binary_sensor.back_door", "off", "Back door", { device_class: "door" }),
    entity(`vacuum.${vacuum}`, "docked", "Roborock Q7 Max", { fan_speed: "balanced" }),
    entity(`sensor.${vacuum}_battery`, "100", "Roborock Q7 Max Battery", { device_class: "battery", unit_of_measurement: "%" }),
    entity(`sensor.${vacuum}_status`, "charging", "Roborock Q7 Max Status"),
  ];
}

export function lights(): LightsStatus {
  return {
    configured: true,
    on: false,
    watts: 0.4,
    strings: [],
    schedule: { onAt: "sunset", onTime: "19:00", offTime: "22:00", sunset: "2026-12-02T11:14:24+00:00" },
  };
}

/** The Daikin, off on a warm afternoon. */
export function aircon(): AirconStatus {
  return { configured: true, available: true, mode: "off", setpoint: 22, fan: "low", inside: 26.9, outside: 31.4, compressor: false, offAt: null, timerEndedAt: null };
}

/** 2pm on a clear December afternoon. */
export const AFTERNOON = new Date("2026-12-01T14:00:00+08:00");

/** The sun that afternoon: what Home Assistant forecast on 20 Dec 2026, with the car charging. */
export function airconPower(): AirconPower {
  const hour = (time: string, kw: number) => ({ at: new Date(`2026-12-01T${time}:00+08:00`).toISOString(), kw });
  return {
    configured: true, solarKw: 6.1, houseKw: 0.4, carKw: 1.8, airconKw: 0, fullKw: 6.5, fanKw: 0.6, price: 0.332621,
    today: { kwh: 9.7, gridKwh: 2.4 },
    forecast: [hour("13:00", 8), hour("14:00", 5.4), hour("15:00", 4.2), hour("16:00", 3.1), hour("17:00", 2), hour("18:00", 1.1), hour("19:00", 0.1), hour("19:27", 0)],
  };
}

/** The strings once the plug is on, as the real ones answered that night. */
export function lightStrings(): NonNullable<LightsStatus["strings"]> {
  return [
    { string: 1, online: true, rssi: -24, via: "extender", playing: true, version: "16.0.1" },
    { string: 2, online: true, rssi: -39, via: "extender", playing: true, version: "16.0.1" },
    { string: 4, online: true, rssi: -75, via: "indoor", playing: true, version: "16.0.1" },
    { string: 5, online: true, rssi: -72, via: "indoor", playing: false, version: "16.0.1" },
    { string: 7, online: true, rssi: -46, via: "extender", playing: true, version: "16.0.1" },
    { string: 9, online: false, rssi: null, via: null, playing: false, version: null },
  ];
}

export function car(): CarStatus {
  return {
    configured: true,
    mode: "solar",
    plugOn: false,
    powerKw: 0,
    currentA: 0.03,
    todayKwh: 11.06,
    monthKwh: 11.06,
    spareKw: 0.17,
    reason: "Waiting for tomorrow's sun",
    retryAfter: "2026-12-01T23:35:00+00:00",
    batteryPct: 62,
    batteryUpdatedAt: minutes(-9),
    rangeKm: 291,
    pluggedIn: true,
    minimumActive: false,
    boostTarget: 70,
    batteryKw: 0,
    fullInMinutes: null,
    carCharging: false,
    telemetryAt: minutes(-8),
    settings: { chargeLimit: 100, keepAtLeast: 50 },
  };
}

/** The last day of charging in 10-minute steps: sun at midday, nothing since. */
export function carHistory(): CarHistory {
  const steps = 145;
  const start = new Date(NOW.getTime() - 24 * 60 * 60_000);
  const sunKw = Array.from({ length: steps }, (_, index) => {
    const hour = new Date(start.getTime() + index * 10 * 60_000).getUTCHours() + 8;
    return hour % 24 >= 10 && hour % 24 < 15 ? 1.78 : 0;
  });
  return {
    configured: true,
    start: start.toISOString(),
    end: NOW.toISOString(),
    stepMinutes: 10,
    sunKw,
    gridKw: sunKw.map(() => 0),
    battery: [
      [start.getTime(), 41],
      [Date.parse(perth("2026-12-01", "10:00")), 41],
      [Date.parse(perth("2026-12-01", "15:00")), 62],
      [Date.parse(minutes(-8)), 62],
    ],
    days: [
      { date: "2026-11-25", sunKwh: 11.93, gridKwh: 0.44 },
      { date: "2026-11-26", sunKwh: 9.97, gridKwh: 0.54 },
      { date: "2026-11-27", sunKwh: 14.25, gridKwh: 0.44 },
      { date: "2026-11-28", sunKwh: 6.1, gridKwh: 0 },
      { date: "2026-11-29", sunKwh: 0, gridKwh: 0 },
      { date: "2026-11-30", sunKwh: 8.4, gridKwh: 0 },
      { date: "2026-12-01", sunKwh: 11.06, gridKwh: 0 },
    ],
  };
}

const ZONES = [
  ["valve.retic_back_grass_right", "Back grass right", 15],
  ["valve.retic_back_grass_left", "Back grass left", 15],
  ["valve.retic_back_flower_beds", "Back flower beds", 10],
  ["valve.retic_front_garden_beds", "Front garden beds", 10],
  ["valve.retic_front_grass", "Front grass", 15],
] as const;

export function retic(): ReticStatus {
  return {
    configured: true,
    enabled: true,
    available: true,
    zones: ZONES.map(([entityId, name], index) => ({ zone: index + 1, entityId, name, state: "closed", open: false })),
    run: null,
    runMinutes: [5, 10, 15],
    // 4 to 8 am, then 6 to 9 pm.
    startTimes: Array.from({ length: 17 + 13 }, (_, index) => {
      const total = index < 17 ? 4 * 60 + index * 15 : 18 * 60 + (index - 17) * 15;
      return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    }),
    queue: [],
    queueRunning: false,
    controllerMinutesLeft: null,
    dial: "Run",
    rainDetected: false,
    batteryLow: false,
    batteryVolts: 8.5,
    mainsProblem: false,
    schedule: {
      nextRun: "2026-12-01T22:00:00+00:00",
      // Sunday, Wednesday and Friday evenings, for when Set days is chosen.
      week: Array.from({ length: 7 }, (_, day) => ({
        start: "20:00",
        on: [2, 4, 6].includes(day),
        zones: ZONES.map(([entityId], index) => ({ entityId, minutes: [25, 15, 15, 20, 25][index] })),
      })),
      mode: "smart",
      level: "normal",
      start: "06:00",
      skipPastMm: 3,
      skipForecastMm: 5,
      zones: ZONES.map(([entityId, , minutes]) => ({ entityId, minutes })),
      running: false,
      lastResult: "Watered Tue 1 Dec, 6:00 AM",
      rainLast24h: 0,
      rainNext12h: 0,
    },
    history: [
      { at: "2026-11-20T06:00:00+08:00", result: "watered", reason: null, minutes: 21, rainBefore: 1.8, rainAfter: 12.1 },
      { at: "2026-11-24T06:00:00+08:00", result: "watered", reason: null, minutes: 46, rainBefore: 0, rainAfter: 0.1 },
      { at: "2026-11-26T06:00:00+08:00", result: "watered", reason: null, minutes: 36, rainBefore: 0, rainAfter: 0 },
      { at: "2026-11-28T06:00:00+08:00", result: "stopped", reason: null, minutes: 12, rainBefore: 0, rainAfter: 0 },
      { at: "2026-11-30T06:00:00+08:00", result: "watered", reason: null, minutes: 32, rainBefore: 0, rainAfter: 0 },
      { at: "2026-12-01T06:00:00+08:00", result: "watered", reason: null, minutes: 40, rainBefore: 0, rainAfter: 0 },
    ],
    dryness: ZONES.map(([entityId], index) => ({ entityId, shortMm: index === 4 ? 6 : 0, minutes: index === 4 ? 9 : 0, triggerMm: 7 })),
    // Auto's next mornings, as the server works them out from Home Assistant's numbers.
    plan: [
      {
        date: "2026-12-02",
        at: "2026-12-02T06:00:00+08:00",
        zones: [
          { entityId: "valve.retic_back_grass_right", minutes: 15 },
          { entityId: "valve.retic_back_grass_left", minutes: 9 },
          { entityId: "valve.retic_back_flower_beds", minutes: 10 },
          { entityId: "valve.retic_front_garden_beds", minutes: 8 },
          { entityId: "valve.retic_front_grass", minutes: 12 },
        ],
        autoZones: [
          { entityId: "valve.retic_back_grass_right", minutes: 15 },
          { entityId: "valve.retic_back_grass_left", minutes: 9 },
          { entityId: "valve.retic_back_flower_beds", minutes: 10 },
          { entityId: "valve.retic_front_garden_beds", minutes: 8 },
          { entityId: "valve.retic_front_grass", minutes: 12 },
        ],
        totalMinutes: 54,
        reason: null,
        override: null,
      },
      { date: "2026-12-03", at: "2026-12-03T06:00:00+08:00", zones: [], autoZones: [], totalMinutes: 0, reason: "Auto waters Sunday, Wednesday and Friday", override: null },
      { date: "2026-12-04", at: "2026-12-04T06:00:00+08:00", zones: [], autoZones: [], totalMinutes: 0, reason: "nothing's dry enough to need it", override: null },
    ],
    weather: [
      ["2026-11-25", 27.1, 0, 6.2, 1],
      ["2026-11-26", 29.4, 0, 6.9, 0],
      ["2026-11-27", 24.0, 3.2, 4.1, 61],
      ["2026-11-28", 22.6, 0.4, 4.4, 3],
      ["2026-11-29", 26.8, 0, 6.0, 2],
      ["2026-11-30", 30.2, 0, 7.1, 0],
      ["2026-12-01", 31.5, 0, 7.6, 1],
      ["2026-12-02", 33.0, 0, 7.9, 0],
      ["2026-12-03", 28.4, 0.2, 6.3, 2],
      ["2026-12-04", 23.1, 6.5, 3.8, 63],
    ].map(([date, maxC, rainMm, et0Mm, code]) => ({ date: date as string, maxC: maxC as number, rainMm: rainMm as number, et0Mm: et0Mm as number, code: code as number })),
  };
}

/** The week before the chart's current page (Tue 18 to Tue 24 Nov), from the Pi's run archive. */
export function reticOlderWeek(): { configured: boolean; runs: ReticZoneRun[]; earliest: string; weekEnd: string } {
  const run = (date: string, start: string, end: string, entityId: string, minutes: number, rate: number): ReticZoneRun => ({
    entityId,
    startAt: `${date}T${start}:00+08:00`,
    endAt: `${date}T${end}:00+08:00`,
    minutes,
    mm: Math.round(minutes * rate * 10) / 10,
    kind: "scheduled",
    open: false,
  });
  return {
    configured: true,
    earliest: RETIC_EARLIEST,
    weekEnd: "2026-11-24",
    runs: [
      run("2026-11-20", "06:00", "06:12", "valve.retic_back_grass_right", 12, 0.6),
      run("2026-11-20", "06:12", "06:21", "valve.retic_back_grass_left", 9, 1.0),
      run("2026-11-22", "06:00", "06:10", "valve.retic_front_grass", 10, 0.7),
      run("2026-11-24", "06:00", "06:15", "valve.retic_back_grass_right", 15, 0.6),
      run("2026-11-24", "06:15", "06:25", "valve.retic_back_grass_left", 10, 1.0),
      run("2026-11-24", "06:25", "06:35", "valve.retic_back_flower_beds", 10, 0.6),
      run("2026-11-24", "06:35", "06:46", "valve.retic_front_grass", 11, 0.7),
    ],
  };
}

/** The first day the Pi's run archive has. */
export const RETIC_EARLIEST = "2026-11-18";

/** Open-Meteo's hourly rain for Busselton, 10 November to 5 December 2026. */
export const RETIC_RAIN = JSON.parse(readFileSync(new URL("fixtures/retic-rain.json", import.meta.url), "utf8")) as { configured: boolean; time: string[]; precipitation: (number | null)[] };

/** Seven days of per-zone watering runs up to Tuesday 1 December 2026. */
export function reticRuns(): { configured: boolean; runs: ReticZoneRun[]; earliest: string } {
  const run = (date: string, start: string, end: string, entityId: string, minutes: number, rate: number, kind: "scheduled" | "manual" = "scheduled"): ReticZoneRun => ({
    entityId,
    startAt: `${date}T${start}:00+08:00`,
    endAt: `${date}T${end}:00+08:00`,
    minutes,
    mm: Math.round(minutes * rate * 10) / 10,
    kind,
    open: false,
  });
  return {
    configured: true,
    earliest: RETIC_EARLIEST,
    runs: [
      run("2026-11-26", "06:00", "06:08", "valve.retic_back_grass_right", 8, 0.6),
      run("2026-11-26", "06:08", "06:13", "valve.retic_back_grass_left", 5, 1.0),
      run("2026-11-26", "06:13", "06:24", "valve.retic_back_flower_beds", 11, 0.6),
      run("2026-11-26", "06:24", "06:30", "valve.retic_front_garden_beds", 6, 0.6),
      run("2026-11-26", "06:30", "06:36", "valve.retic_front_grass", 6, 0.7),
      run("2026-11-28", "06:00", "06:07", "valve.retic_back_grass_right", 7, 0.6),
      run("2026-11-28", "06:07", "06:12", "valve.retic_back_grass_left", 5, 1.0),
      run("2026-11-29", "06:00", "06:08", "valve.retic_back_grass_right", 8, 0.6),
      run("2026-11-29", "06:08", "06:13", "valve.retic_back_grass_left", 5, 1.0),
      run("2026-11-29", "06:13", "06:24", "valve.retic_back_flower_beds", 11, 0.6),
      run("2026-11-29", "06:24", "06:32", "valve.retic_front_garden_beds", 8, 0.6),
      run("2026-11-29", "06:32", "06:39", "valve.retic_front_grass", 7, 0.7),
      run("2026-11-30", "06:00", "06:09", "valve.retic_back_grass_right", 9, 0.6),
      run("2026-11-30", "06:09", "06:15", "valve.retic_back_grass_left", 6, 1.0),
      run("2026-11-30", "06:15", "06:24", "valve.retic_front_garden_beds", 9, 0.6),
      run("2026-11-30", "06:24", "06:32", "valve.retic_front_grass", 8, 0.7),
      run("2026-12-01", "06:00", "06:08", "valve.retic_back_grass_right", 8, 0.6),
      run("2026-12-01", "06:08", "06:13", "valve.retic_back_grass_left", 5, 1.0),
      run("2026-12-01", "06:13", "06:25", "valve.retic_back_flower_beds", 12, 0.6),
      run("2026-12-01", "06:25", "06:33", "valve.retic_front_garden_beds", 8, 0.6),
      run("2026-12-01", "06:33", "06:40", "valve.retic_front_grass", 7, 0.7),
      run("2026-12-01", "07:30", "07:40", "valve.retic_front_garden_beds", 10, 0.6, "manual"),
    ],
  };
}

export const SUN = {
  configured: true,
  state: "below_horizon",
  nextRising: "2026-12-01T21:01:17+00:00",
  nextSetting: "2026-12-02T11:14:24+00:00",
};

export function solar(): SolarStatus {
  return {
    configured: true,
    connected: true,
    updatedAt: minutes(-1),
    status: "Generating",
    now: { solarKw: 0.02, houseKw: 0.95, gridKw: 0.93, pvKw: 0.13, temperatureC: 34.7 },
    today: { generatedKwh: 21.26, consumedKwh: 23.35, importedKwh: 2.16, exportedKwh: 0.07, selfPoweredPct: 91, peakSolarKw: 4.99, peakSolarAt: "2026-12-01T04:13:10+00:00" },
  };
}

export function network(): NetworkStatus {
  return {
    configured: true,
    connected: true,
    online: 3,
    downloadBps: 1_650_000,
    uploadBps: 485_000,
    clients: [
      { name: "Lounge TV", network: "Home", isWired: true, downloadBps: 1_500_000, uploadBps: 40_000 },
      { name: "Kitchen iPad", network: "Home", isWired: false, signal: -52, satisfaction: 98, downloadBps: 120_000, uploadBps: 30_000 },
      { name: "Cannvas", network: "Home", isWired: false, signal: -61, satisfaction: 91, downloadBps: 30_000, uploadBps: 15_000 },
    ],
  };
}

export const NEWS: NewsHeadline[] = [
  { title: "Heatwave warning for the South West this weekend", url: "https://www.bbc.com/news/world" },
  { title: "Scientists name a new deep-sea octopus", url: "https://www.bbc.com/news/world" },
  { title: "Football fans gather for the final", url: "https://www.bbc.com/news/world" },
];

/** The family calendar around 1 December, with all-day events sent the way the Convex action sends them. */
export const CALENDAR_EVENTS: CalendarEvent[] = [
  // Yesterday's all-day event. It mustn't show today.
  { id: "bins", title: "Bin day", start: perthMidnight("2026-11-30"), end: perthMidnight("2026-12-01"), allDay: true },
  { id: "school-concert", title: "School concert", start: perthMidnight("2026-12-01"), end: perthMidnight("2026-12-02"), allDay: true },
  { id: "dentist", title: "Josh dentist", start: perth("2026-12-01", "15:30"), end: perth("2026-12-01", "16:00"), allDay: false, location: "Busselton Dental" },
  { id: "dinner", title: "Family dinner", start: perth("2026-12-01", "18:00"), end: perth("2026-12-01", "19:00"), allDay: false },
  { id: "soccer", title: "Josh soccer", start: perth("2026-12-02", "16:00"), end: perth("2026-12-02", "17:00"), allDay: false, location: "Barnard Park" },
  // Three days away camping: Friday to Sunday.
  { id: "camping", title: "Camping at Margaret River", start: perthMidnight("2026-12-04"), end: perthMidnight("2026-12-07"), allDay: true },
  { id: "market", title: "Farmers market", start: perth("2026-12-05", "08:00"), end: perth("2026-12-05", "10:00"), allDay: false },
];

export function todos(): Todo[] {
  const created = (index: number) => NOW.getTime() - (10 - index) * 60 * 60_000;
  return [
    { id: "todo-bins", title: "Take the bins out", assignee: "josh", priority: "high", completed: false, createdAt: created(1) },
    { id: "todo-reading", title: "Reading log", assignee: "josh", priority: "medium", dueDate: "2026-12-03", completed: false, createdAt: created(2) },
    { id: "todo-lego", title: "Pack away the Lego", assignee: "josh", priority: "low", completed: true, createdAt: created(3) },
    { id: "todo-presents", title: "Wrap Nan's present", assignee: "mum", priority: "medium", dueDate: "2026-12-05", completed: false, createdAt: created(4) },
    { id: "todo-car", title: "Book the car service", assignee: "dad", priority: "high", completed: false, createdAt: created(5) },
    { id: "todo-gutters", title: "Clear the gutters", assignee: "dad", priority: "low", completed: false, createdAt: created(6) },
  ];
}
