import { useId, useState } from "react";

import type { Forecast } from "./api";
import { axisTicks, scale } from "./chart";
import { column } from "./FlowBars";
import { monthBefore, monthName, roundMoney, shortMonth } from "./format";
import { useWidth } from "./useWidth";

type Bar = {
  month: string;
  actual?: number;
  /** Set for the current month only. */
  soFar?: number;
  predicted: number;
  low?: number;
  high?: number;
};

const HEIGHT = 248;
const TOP = 28;
const BOTTOM = 28;
const LEFT = 52;

/** Past months are solid. The current one is solid up to what is spent so far. Predicted ones are striped, with the likely range drawn around the
 * end of each column. The line across a past month is what would have been predicted for it. */
export function ForecastBars({ forecast, past }: { forecast: Forecast; past: number }) {
  const id = useId();
  const [ref, width] = useWidth<HTMLDivElement>(560);
  const [picked, setPicked] = useState<number | null>(null);
  const { currency } = forecast;
  const bars: Bar[] = [
    ...forecast.past_months.slice(-past).map((item) => ({
      month: item.month,
      actual: Number(item.actual),
      predicted: Number(item.predicted),
    })),
    ...(forecast.month_end && forecast.months[0]
      ? [
          {
            month: monthBefore(forecast.months[0].month),
            soFar: Number(forecast.spent_so_far),
            predicted: Number(forecast.month_end.amount),
            low: Number(forecast.month_end.low),
            high: Number(forecast.month_end.high),
          },
        ]
      : []),
    ...forecast.months.map(({ month, range }) => ({
      month,
      predicted: Number(range.amount),
      low: Number(range.low),
      high: Number(range.high),
    })),
  ];
  const values = bars.flatMap((bar) => [bar.actual ?? 0, bar.predicted, bar.high ?? 0]);
  const ticks = axisTicks(Math.min(...values), Math.max(...values), 4);
  const y = scale([ticks[0]!, ticks.at(-1)!], [HEIGHT - BOTTOM, TOP]);
  const band = (width - LEFT) / bars.length;
  const size = Math.min(36, band * 0.6);
  const middle = (n: number) => LEFT + band * (n + 0.5);
  const firstAhead = bars.length - forecast.months.length;
  // Months that would touch each other go unlabelled, but never the first predicted one.
  const every = Math.ceil(32 / band);
  const show = (value: number) => roundMoney(value, currency);
  const describe = (bar: Bar) => {
    const name = monthName(bar.month);
    if (bar.actual !== undefined) {
      return `${name}: spent ${show(bar.actual)}, and ${show(bar.predicted)} would have been predicted`;
    }
    const likely =
      bar.low === bar.high
        ? show(bar.predicted)
        : `about ${show(bar.predicted)}, between ${show(bar.low!)} and ${show(bar.high!)}`;
    return bar.soFar === undefined
      ? `${name}, predicted: ${likely}`
      : `${name}: ${show(bar.soFar)} so far, likely to end at ${likely}`;
  };
  // The first predicted month is the one people came for.
  const shown = bars[picked ?? firstAhead]!;

  return (
    <div className="forecast-bars" ref={ref}>
      <p className="forecast-readout" aria-live="polite">
        {describe(shown)}
      </p>
      <svg width={width} height={HEIGHT} role="group" aria-label="Spending by month">
        <defs>
          <pattern
            id={`${id}hatch`}
            width="7"
            height="7"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="7" height="7" className="hatch-under" />
            <rect width="2.5" height="7" className="hatch-over" />
          </pattern>
        </defs>
        {ticks.map((tick) => (
          <g key={tick} aria-hidden="true">
            <line className="grid-line" x1={LEFT} x2={width} y1={y(tick)} y2={y(tick)} />
            <text className="axis" x={LEFT - 10} y={y(tick)} dy="0.32em" textAnchor="end">
              {roundMoney(tick, currency, true)}
            </text>
          </g>
        ))}
        {bars.map((bar, n) => {
          const value = bar.actual ?? bar.predicted;
          const height = y(value) - y(0);
          const x = middle(n);
          return (
            <g
              key={bar.month}
              className={bar === shown ? "month-bar month-bar-picked" : "month-bar"}
              tabIndex={0}
              role="img"
              aria-label={describe(bar)}
              onPointerEnter={() => setPicked(n)}
              onPointerDown={() => setPicked(n)}
              onPointerLeave={(event) => event.pointerType === "mouse" && setPicked(null)}
              onFocus={() => setPicked(n)}
              onBlur={() => setPicked(null)}
            >
              <rect x={x - band / 2} y={0} width={band} height={HEIGHT} fill="transparent" />
              <path
                d={column(x, y(0), size, height, Math.min(4, Math.abs(height)))}
                fill={bar.actual === undefined ? `url(#${id}hatch)` : undefined}
                className={bar.actual === undefined ? "bar-predicted" : "bar-actual"}
              />
              {bar.soFar !== undefined && bar.soFar > 0 && (
                <path className="bar-actual" d={column(x, y(0), size, y(bar.soFar) - y(0), 0)} />
              )}
              {bar.high !== undefined && bar.high !== bar.low && (
                <path
                  className="whisker"
                  d={`M${x} ${y(bar.low!)}V${y(bar.high)}M${x - 7} ${y(bar.high)}h14M${x - 7} ${y(bar.low!)}h14`}
                />
              )}
              {bar.actual !== undefined && (
                <line
                  className="would-be"
                  x1={x - size / 2 - 5}
                  x2={x + size / 2 + 5}
                  y1={y(bar.predicted)}
                  y2={y(bar.predicted)}
                />
              )}
              {(n - firstAhead) % every === 0 && (
                <text className="axis" x={x} y={HEIGHT - 8} textAnchor="middle">
                  {shortMonth(bar.month)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <p className="bars-key hint" aria-hidden="true">
        <span className="swatch swatch-actual">Spent</span>
        <span className="swatch swatch-predicted">Predicted, with its range</span>
        <span className="swatch swatch-would-be">Would have been predicted</span>
      </p>
    </div>
  );
}
