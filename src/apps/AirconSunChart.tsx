import { clockText } from "../lib/aircon";
import { type AirconPower, forecastEnd, spareAt } from "../lib/airconPower";

const W = 960;
const H = 360;
const LEFT = 48;
const RIGHT = 16;
const TOP = 16;
const BOTTOM = 40;
const SAMPLE_MS = 10 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * The spare sun forecast from now until it's gone, against what the aircon
 * would draw. Where the line is under the dashed draw, the rest comes from
 * the grid.
 */
export function AirconSunChart({ power, kw, label, now }: { power: AirconPower; kw: number; label: string; now: number }) {
  const end = Math.max(forecastEnd(power, now), now + HOUR_MS);
  const times: number[] = [];
  for (let time = now; time < end; time += SAMPLE_MS) times.push(time);
  times.push(end);
  const spare = times.map((time) => spareAt(power, time, now));
  const top = Math.max(8, Math.ceil(kw * 1.15));
  const x = (time: number) => LEFT + (time - now) / (end - now) * (W - LEFT - RIGHT);
  const y = (value: number) => H - BOTTOM - value / top * (H - BOTTOM - TOP);
  const line = times.map((time, i) => `${x(time).toFixed(1)},${y(spare[i]).toFixed(1)}`).join(" ");
  const area = `${x(now)},${y(0)} ${line} ${x(end)},${y(0)}`;
  const shortfall = `${times.map((time) => `${x(time).toFixed(1)},${y(kw).toFixed(1)}`).join(" ")} ${[...times].reverse().map((time, i) => {
    const value = Math.min(kw, spare[times.length - 1 - i]);
    return `${x(time).toFixed(1)},${y(value).toFixed(1)}`;
  }).join(" ")}`;
  const step = end - now > 8 * HOUR_MS ? 2 * HOUR_MS : HOUR_MS;
  const ticks: number[] = [];
  for (let time = Math.ceil(now / HOUR_MS) * HOUR_MS; time <= end; time += step) ticks.push(time);
  const gridLines = Array.from({ length: Math.floor(top / 2) + 1 }, (_, i) => i * 2);
  const labelY = y(kw) - 10 < TOP + 14 ? y(kw) + 24 : y(kw) - 10;

  return (
    <svg className="aircon-sun-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Spare sun from now until ${clockText(new Date(end))}, against ${label.toLowerCase()} at ${kw} kW`}>
      {gridLines.map((value) => (
        <g key={value}>
          <line x1={LEFT} x2={W - RIGHT} y1={y(value)} y2={y(value)} className="grid" />
          <text x={LEFT - 10} y={y(value) + 5} textAnchor="end">{value}</text>
        </g>
      ))}
      <polygon points={shortfall} className="shortfall" />
      <polygon points={area} className="spare-area" />
      <polyline points={line} className="spare-line" />
      <line x1={LEFT} x2={W - RIGHT} y1={y(kw)} y2={y(kw)} className="draw" />
      <text x={W - RIGHT - 4} y={labelY} textAnchor="end" className="draw-label">{label} ≈ {kw} kW</text>
      {ticks.map((time) => (
        <text key={time} x={x(time)} y={H - 12} textAnchor="middle">{clockText(new Date(time)).replace(":00", "")}</text>
      ))}
      <text x={LEFT + 6} y={H - BOTTOM - 10} className="now-label">Now</text>
    </svg>
  );
}
