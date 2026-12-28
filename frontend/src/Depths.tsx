import { type ReactNode, useId, useRef } from "react";

import { line, scale } from "./chart";
import { money, roundMoney } from "./format";
import { monthlyPayment } from "./loan";
import { useScrollProgress } from "./motion";
import { useWidth } from "./useWidth";

const dollars = (value: number) => roundMoney(value, "USD");
/** The part of `progress` that belongs to one step of several, from 0 to 1. */
const part = (progress: number, step: number, steps: number) =>
  Math.min(1, Math.max(0, progress * steps - step));

type DepthProps = { heading: string; text: ReactNode; draw: (progress: number) => ReactNode };

/** One stop on the way down. Its picture is drawn by scrolling. */
function Depth({ heading, text, draw }: DepthProps) {
  const ref = useRef<HTMLElement>(null);
  const progress = useScrollProgress(ref);
  return (
    <section className="depth" ref={ref}>
      <div className="depth-text">
        <h2>{heading}</h2>
        {text}
      </div>
      <div className="depth-picture">{draw(progress)}</div>
    </section>
  );
}

const CHECKING = 2140;
const BILLS: [name: string, amount: number][] = [
  ["Rent", 1250],
  ["Electricity", 92],
  ["Internet", 59],
  ["Streaming", 16],
];

function Payday({ progress }: { progress: number }) {
  const left = BILLS.reduce(
    (sum, [, amount], n) => sum - amount * part(progress, n, BILLS.length),
    CHECKING,
  );
  return (
    <div className="payday">
      <div className="tank" aria-hidden="true">
        <span style={{ clipPath: `inset(${(1 - left / CHECKING) * 100}% 0 0)` }} />
      </div>
      <div>
        <p className="big-figure">{money(left, "USD")}</p>
        <p className="depth-note">left until Friday's paycheck, from {money(CHECKING, "USD")}</p>
        <ul className="rows">
          {BILLS.map(([name, amount], n) => (
            <li key={name} style={{ opacity: 0.45 + 0.55 * part(progress, n, BILLS.length) }}>
              <span>{name}</span>
              <span className="amount">-{money(amount, "USD")}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// What was predicted, and what was then spent. The last three months haven't happened yet.
const MONTHS: { name: string; low: number; high: number; spent?: number }[] = [
  { name: "Jul", low: 2300, high: 2860, spent: 2610 },
  { name: "Aug", low: 2340, high: 2900, spent: 2420 },
  { name: "Sep", low: 2310, high: 2870, spent: 3050 },
  { name: "Oct", low: 2390, high: 2950, spent: 2700 },
  { name: "Nov", low: 2400, high: 2960, spent: 2880 },
  { name: "Dec", low: 2430, high: 2990, spent: 2560 },
  { name: "Jan", low: 2420, high: 2980 },
  { name: "Feb", low: 2360, high: 2920 },
  { name: "Mar", low: 2400, high: 2960 },
];

function Misses({ progress }: { progress: number }) {
  const id = useId();
  const [ref, width] = useWidth<HTMLDivElement>(560);
  const height = 320;
  const x = scale([0, MONTHS.length], [64, width]);
  const y = scale([2000, 3200], [height - 32, 12]);
  const wide = (width - 64) / MONTHS.length;
  return (
    <div ref={ref}>
      <svg
        className="water"
        width={width}
        height={height}
        role="img"
        aria-label="Sample chart: in 5 of 6 past months the amount spent landed inside the predicted range, and in September it was higher. Three more months are predicted."
      >
        <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="7" height="7" fill="#74d3c4" opacity="0.16" />
          <rect width="2" height="7" fill="#74d3c4" opacity="0.7" />
        </pattern>
        <g className="gauge">
          <line x1={64} x2={64} y1={12} y2={height - 32} />
          {[2000, 2400, 2800, 3200].map((tick) => (
            <g key={tick}>
              <line x1={54} x2={64} y1={y(tick)} y2={y(tick)} />
              <text x={48} y={y(tick)} dy="0.32em" textAnchor="end">
                {roundMoney(tick, "USD", true)}
              </text>
            </g>
          ))}
        </g>
        {MONTHS.map(({ name, low, high, spent }, n) => {
          const grown = part(progress, n, MONTHS.length);
          const middle = (low + high) / 2;
          const half = ((high - low) / 2) * grown;
          const missed = spent !== undefined && (spent < low || spent > high);
          return (
            <g key={name}>
              <rect
                x={x(n) + wide * 0.15}
                width={wide * 0.7}
                y={y(middle + half)}
                height={y(middle - half) - y(middle + half)}
                rx="3"
                fill={`url(#${id})`}
              />
              {spent !== undefined && (
                <rect
                  x={x(n) + wide * 0.08}
                  width={wide * 0.84}
                  y={y(spent) - 2 - (1 - grown) * 40}
                  height="4"
                  rx="2"
                  opacity={grown}
                  fill={missed ? "#ff9273" : "#fff"}
                />
              )}
              <text x={x(n) + wide / 2} y={height - 8} textAnchor="middle">
                {name}
              </text>
            </g>
          );
        })}
      </svg>
      <ul className="depth-key">
        <li>
          <span className="key-hatch" /> Predicted
        </li>
        <li>
          <span className="key-line" /> Spent
        </li>
        <li>
          <span className="key-line key-missed" /> Spent, outside the range
        </li>
      </ul>
    </div>
  );
}

const CAR = { price: 24_000, down: 4_000, apr: 7, months: 60, running: 150 };
const PAYMENT = monthlyPayment(CAR.price - CAR.down, CAR.apr, CAR.months);
const YEARS = 5;
const SAVED = { now: 8_000, month: 700 };
const without = Array.from({ length: YEARS * 12 + 1 }, (_, n) => SAVED.now + SAVED.month * n);
const withCar = without.map((level, n) => (n ? level - CAR.down - (PAYMENT + CAR.running) * n : level));

function TwoPaths({ progress }: { progress: number }) {
  const id = useId();
  const [ref, width] = useWidth<HTMLDivElement>(560);
  const height = 320;
  const x = scale([0, YEARS * 12], [64, width]);
  const y = scale([0, 50_000], [height - 32, 28]);
  const path = (levels: number[]) => line(levels.map((level, n) => [x(n), y(level)]));
  return (
    <div ref={ref}>
      <svg
        className="water"
        width={width}
        height={height}
        role="img"
        aria-label={`Sample chart: after ${YEARS} years, ${dollars(without.at(-1)!)} saved without the car and ${dollars(withCar.at(-1)!)} with it.`}
      >
        <clipPath id={id}>
          <rect x={64} y={0} width={(width - 64) * progress} height={height} />
        </clipPath>
        <g className="gauge">
          <line x1={64} x2={64} y1={28} y2={height - 32} />
          {[0, 25_000, 50_000].map((tick) => (
            <g key={tick}>
              <line x1={54} x2={64} y1={y(tick)} y2={y(tick)} />
              <text x={48} y={y(tick)} dy="0.32em" textAnchor="end">
                {roundMoney(tick, "USD", true)}
              </text>
            </g>
          ))}
        </g>
        <g clipPath={`url(#${id})`}>
          <path d={`${path(withCar)}L${width} ${y(0)}L64 ${y(0)}Z`} fill="#279391" />
          <path className="water-line" d={path(withCar)} />
          <path className="water-usual" d={path(without)} />
        </g>
        {Array.from({ length: YEARS }, (_, n) => (
          <text key={n} x={x((n + 1) * 12) - 4} y={height - 8} textAnchor="end">
            {n ? `${n + 1} years` : "1 year"}
          </text>
        ))}
        <g opacity={part(progress, 3, 4)} className="path-ends">
          <text x={width - 6} y={y(without.at(-1)!) - 12} textAnchor="end">
            {dollars(without.at(-1)!)}
          </text>
          <text x={width - 6} y={y(withCar.at(-1)!) - 12} textAnchor="end">
            {dollars(withCar.at(-1)!)}
          </text>
        </g>
      </svg>
      <ul className="depth-key">
        <li>
          <span className="key-dashes" /> Without the car
        </li>
        <li>
          <span className="key-water" /> With the car
        </li>
      </ul>
    </div>
  );
}

/** Each stop is deeper, and looks further ahead. */
export function Depths() {
  return (
    <>
      <Depth
        heading="This week: what's yours until payday"
        text={
          <p>
            ClearWorth finds your bills in your transactions and takes off the ones that are due
            before you're paid again. What stays is what you can spend.
          </p>
        }
        draw={(progress) => <Payday progress={progress} />}
      />
      <Depth
        heading="Three months: a forecast that shows its misses"
        text={
          <>
            <p>
              Bills go on the day they're due, and the rest is your six-month average. The same
              method then runs on your past months, so you see how often it was right before you
              trust it.
            </p>
            <p>On 12 simulated accounts, next month's spending was off by 8.6% on average.</p>
          </>
        }
        draw={(progress) => <Misses progress={progress} />}
      />
      <Depth
        heading="Five years: try a decision before you make it"
        text={
          <p>
            Say you buy a {dollars(CAR.price)} car with {dollars(CAR.down)} down, at {CAR.apr}% over{" "}
            {CAR.months / 12} years. That is {money(PAYMENT, "USD")} a month, plus{" "}
            {dollars(CAR.running)} to run it. See both futures side by side, or do the same for a new
            job.
          </p>
        }
        draw={(progress) => <TwoPaths progress={progress} />}
      />
    </>
  );
}
