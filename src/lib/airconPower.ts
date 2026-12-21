// Kept free of React and imports, so the tests can run it directly.
import type { AirconMode } from "./aircon";

/** One hour of Forecast.Solar's forecast: `at` is the hour's start, `kw` its average. */
export type SolarHour = { at: string; kw: number };

/** What /api/aircon/power reports. See aircon_power_status in deploy/cannvas-server. */
export type AirconPower = {
  configured: boolean;
  /** What the panels can give now (Forecast.Solar), capped at the inverter. */
  solarKw?: number | null;
  /** The house without the aircon and the car. */
  houseKw?: number | null;
  carKw?: number;
  airconKw?: number | null;
  /** Cooling or heating flat out, and the fan alone, as measured. */
  fullKw?: number;
  fanKw?: number;
  /** Dollars per kWh from the grid. */
  price?: number;
  forecast?: SolarHour[];
  /** What it has used since midnight, or null if the history didn't answer. */
  today?: { kwh: number; gridKwh: number } | null;
};

export type RunEstimate = { kwh: number; gridKwh: number; cost: number };

const HOUR_MS = 60 * 60 * 1000;
const STEP_MS = 5 * 60 * 1000;

/** What the aircon draws flat out in a mode. */
export function drawKw(power: AirconPower, mode: AirconMode) {
  if (mode === "off") return 0;
  return mode === "fan_only" ? power.fanKw ?? 0.6 : power.fullKw ?? 6.5;
}

/**
 * The sun the panels can give at `time`: straight lines between the middle
 * of each forecast hour, starting from what they give now.
 */
export function solarAt(power: AirconPower, time: number, now: number) {
  const points = (power.forecast ?? [])
    .map(({ at, kw }) => ({ time: Date.parse(at) + HOUR_MS / 2, kw }))
    .filter((point) => point.time > now && Number.isFinite(point.time));
  if (power.solarKw != null) points.unshift({ time: now, kw: power.solarKw });
  if (!points.length) return 0;
  if (time <= points[0].time) return points[0].kw;
  for (let i = 1; i < points.length; i++) {
    const before = points[i - 1];
    const after = points[i];
    if (time <= after.time) return before.kw + (after.kw - before.kw) * (time - before.time) / (after.time - before.time);
  }
  return 0;
}

/** Sun left for the aircon at `time`, if the house and car carry on as now. */
export function spareAt(power: AirconPower, time: number, now: number) {
  return Math.max(0, solarAt(power, time, now) - (power.houseKw ?? 0) - (power.carKw ?? 0));
}

/**
 * Running flat out for `hours` from `now`: the energy, the part the spare sun
 * can't cover, and that part's price. Worst case: it rests once the house
 * reaches the set temperature.
 */
export function estimateRun(power: AirconPower, kw: number, hours: number, now: number): RunEstimate {
  let gridKwh = 0;
  for (let time = now; time < now + hours * HOUR_MS; time += STEP_MS) {
    gridKwh += Math.max(0, kw - spareAt(power, time + STEP_MS / 2, now)) * STEP_MS / HOUR_MS;
  }
  return { kwh: kw * hours, gridKwh, cost: gridKwh * (power.price ?? 0) };
}

/** When the spare sun first drops below `kw`: `now` if it already has. */
export function sunCoversUntil(power: AirconPower, kw: number, now: number): number {
  const end = forecastEnd(power, now);
  for (let time = now; time <= end; time += STEP_MS) {
    if (spareAt(power, time, now) < kw) return time;
  }
  return end;
}

/** The last forecast hour with any sun, or now. */
export function forecastEnd(power: AirconPower, now: number) {
  const sunny = (power.forecast ?? []).filter(({ kw }) => kw > 0).map(({ at }) => Date.parse(at) + HOUR_MS);
  return Math.max(now, ...sunny);
}

/** "13 kWh · 6 from the grid ($2.00)" */
function kwhText(kwh: number) {
  return kwh < 10 ? kwh.toFixed(1) : String(Math.round(kwh));
}

export function estimateText({ kwh, gridKwh, cost }: RunEstimate) {
  const total = `About ${kwhText(kwh)} kWh`;
  if (gridKwh < 0.1) return { total, grid: "All from the sun", fromGrid: false };
  return { total, grid: `${kwhText(gridKwh)} from the grid ($${cost.toFixed(2)})`, fromGrid: true };
}

/** "14 kWh · 3.2 from the grid ($1.06)" for what it has used today. */
export function todayText(power: AirconPower) {
  const today = power.today;
  if (!today) return null;
  if (today.kwh < 0.05) return "Not used yet";
  const grid = today.gridKwh < 0.1 ? "all from the sun" : `${kwhText(today.gridKwh)} from the grid ($${(today.gridKwh * (power.price ?? 0)).toFixed(2)})`;
  return `${kwhText(today.kwh)} kWh · ${grid}`;
}
