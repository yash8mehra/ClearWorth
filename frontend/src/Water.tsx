import { useId } from "react";

import { axisTicks, line, scale } from "./chart";

// From the bottom of the lake to its surface.
const DEPTHS = ["#0c4650", "#115c66", "#19767c", "#279391", "#45b3a9", "#74d3c4"];

export type Level = { value: number; low?: number; high?: number };

type Props = {
  /** One balance per step, then the predicted ones. */
  levels: Level[];
  /** How many of them really happened. */
  known: number;
  width: number;
  height: number;
  /** Where the water starts. The gauge is drawn to the left of it. */
  left: number;
  label: (value: number) => string;
  active: number | null;
  /** How many steps wide the graph is, when there are more than there are levels. */
  steps?: number;
  /** A second level to compare with, drawn as a line over the water. */
  usual?: number[];
  buoy?: boolean;
  /** Dates under the graph, by step. */
  dates: { step: number; text: string }[];
};

const TOP = 36;
const BOTTOM = 32;

/**
 * The balance as the level of a lake, with a depth gauge beside it. Each band of colour is one
 * step of the gauge, so the water can be read without gridlines. A buoy floats on today.
 */
export function Water({
  levels,
  known,
  width,
  height,
  left,
  label,
  active,
  dates,
  steps = levels.length,
  usual = [],
  buoy = true,
}: Props) {
  const id = useId();
  // Before the page has its layout there may be no room to draw in.
  if (width <= left) return <svg className="water" height={height} aria-hidden="true" />;
  const values = [
    ...levels.flatMap(({ value, low, high }) => [value, low ?? value, high ?? value]),
    ...usual,
  ];
  const ticks = axisTicks(Math.min(...values), Math.max(...values), height < 200 ? 3 : 5);
  const bottom = height - BOTTOM;
  const x = scale([0, Math.max(1, steps - 1)], [left, width]);
  const y = scale([ticks[0]!, ticks.at(-1)!], [bottom, TOP]);

  const path = (from: number, to: number, pick: (level: Level) => number) =>
    levels.slice(from, to).map((level, n): [number, number] => [x(from + n), y(pick(level))]);
  const surface = path(0, known, (level) => level.value);
  const zero = y(0);
  const water = `${line(surface)}L${x(known - 1)} ${zero}L${left} ${zero}Z`;
  const ahead = known < levels.length;
  const fan = ahead
    ? `${line(path(known - 1, levels.length, (level) => level.high ?? level.value))}${line(
        path(known - 1, levels.length, (level) => level.low ?? level.value).reverse(),
      ).replace("M", "L")}Z`
    : "";
  const above = ticks.filter((tick) => tick >= 0).length - 1;
  const today = surface.at(-1)!;
  const at = active === null ? undefined : (levels[active]?.value ?? usual[active]);

  return (
    <svg className="water" width={width} height={height} aria-hidden="true">
      <defs>
        <clipPath id={`${id}lake`}>
          <path d={water} />
        </clipPath>
        <pattern
          id={`${id}hatch`}
          width="7"
          height="7"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="7" height="7" fill="#74d3c4" opacity="0.14" />
          <rect width="2" height="7" fill="#74d3c4" opacity="0.6" />
        </pattern>
      </defs>

      <g className="water-body">
        <g clipPath={`url(#${id}lake)`}>
          {ticks.slice(0, -1).map((tick, n) => {
            const next = ticks[n + 1]!;
            const depth = above > 1 ? Math.round((tick / ticks.at(-2)!) * (DEPTHS.length - 1)) : 3;
            return (
              <rect
                key={tick}
                x={left}
                width={width - left}
                y={y(next)}
                height={y(tick) - y(next) + 0.5}
                fill={tick < 0 ? "#ff9273" : DEPTHS[Math.max(0, depth)]}
              />
            );
          })}
        </g>
        {ahead && <path d={fan} fill={`url(#${id}hatch)`} />}
      </g>

      <g className="gauge">
        <line x1={left} x2={left} y1={TOP} y2={bottom} />
        {ticks.map((tick, n) => {
          const next = ticks[n + 1];
          return (
            <g key={tick}>
              <line x1={left - 14} x2={left} y1={y(tick)} y2={y(tick)} />
              {next !== undefined &&
                [1, 2, 3, 4].map((part) => {
                  const minor = y(tick + ((next - tick) * part) / 5);
                  return <line key={part} x1={left - 6} x2={left} y1={minor} y2={minor} />;
                })}
              <text x={left - 20} y={y(tick)} dy="0.32em" textAnchor="end">
                {label(tick)}
              </text>
            </g>
          );
        })}
      </g>

      <path className="water-line" d={line(surface)} />
      {ahead && (
        <path
          className="water-line water-line-ahead"
          d={line(path(known - 1, levels.length, (level) => level.value))}
        />
      )}

      {dates.map(({ step, text }) => (
        <text
          key={step}
          className="water-date"
          x={x(step)}
          y={height - 10}
          textAnchor={x(step) > width - 40 ? "end" : step === 0 ? "start" : "middle"}
        >
          {text}
        </text>
      ))}

      {usual.length > 0 && (
        <path
          className="water-usual"
          d={line(usual.map((value, step): [number, number] => [x(step), y(value)]))}
        />
      )}

      {buoy && <Buoy x={today[0]} y={today[1]} edge={width} />}

      {at !== undefined && active !== null && (
        <g className="water-cursor">
          <line x1={x(active)} x2={x(active)} y1={TOP - 12} y2={bottom} />
          <circle cx={x(active)} cy={y(at)} r="5" />
        </g>
      )}
    </svg>
  );
}

function Buoy({ x, y, edge }: { x: number; y: number; edge: number }) {
  // Keep it whole when today is the right-hand edge of the screen.
  const place = Math.min(x, edge - 16);
  return (
    <g transform={`translate(${place.toFixed(1)} ${y.toFixed(1)})`}>
      <g className="buoy">
        <path d="M-5 -8 -2.5 -24h5L5 -8Z" fill="#ffc83a" />
        <path d="M-4.1 -14h8.2l.6 4h-9.4Z" fill="#07262d" />
        <circle cy="-27.5" r="3" fill="#fff3cf" />
        <path d="M-12 -8h24l-3.5 9.5a3 3 0 0 1-2.8 2h-11.4a3 3 0 0 1-2.8-2Z" fill="#ffc83a" />
      </g>
    </g>
  );
}
