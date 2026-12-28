import { gsap } from "gsap";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import { axisTicks, line, scale } from "./chart";
import { isoDate, roundMoney, shortDate, shortMonth } from "./format";
import { wantsStill } from "./motion";
import { DAYS, dayAt, lakeLevels, type LakeNumbers, readLake } from "./lake";
import { useWidth } from "./useWidth";

const SLIDERS: { name: keyof LakeNumbers; label: string; max: number; step: number }[] = [
  { name: "balance", label: "In the bank today", max: 10_000, step: 100 },
  { name: "paycheck", label: "Each paycheck", max: 5_000, step: 50 },
  { name: "rent", label: "Rent", max: 4_000, step: 50 },
  { name: "other", label: "Everything else, a month", max: 5_000, step: 50 },
];
const START: LakeNumbers = { balance: 2400, paycheck: 1850, rent: 1400, other: 1750 };

// From the bed to the surface. The bed is the colour that the page carries on with.
const BANDS = ["#19767c", "#279391", "#45b3a9", "#74d3c4"];
// Room above the water for the buoy and its label.
const TOP = 84;

const dollars = (value: number) => roundMoney(value, "USD");

/** What is drawn right now. It glides towards the numbers on the sliders. */
type View = { levels: number[]; low: number; high: number; at: number; lean: number };

function reach(levels: number[]) {
  const ticks = axisTicks(Math.min(...levels), Math.max(...levels), 4);
  return { ticks, low: ticks[0]!, high: ticks.at(-1)! };
}

export function PlayLake() {
  const [start] = useState(() => new Date());
  const [numbers, setNumbers] = useState(START);
  const [day, setDay] = useState(0);
  const levels = lakeLevels(numbers, start);
  const { ticks, low, high } = reach(levels);

  const [view, setView] = useState<View>(() => ({
    // The lake fills up once when the page opens.
    levels: wantsStill() ? levels : levels.map(() => 0),
    low,
    high,
    at: 0,
    lean: 0,
  }));
  const drawn = useRef(view);
  const show = (change: Partial<View>) => {
    drawn.current = { ...drawn.current, ...change };
    setView(drawn.current);
  };

  useEffect(() => {
    const target = lakeLevels(numbers, start);
    const goal = reach(target);
    if (wantsStill()) {
      show({ levels: target, low: goal.low, high: goal.high });
      return;
    }
    const from = drawn.current;
    const mix = (a: number, b: number, part: number) => a + (b - a) * part;
    const state = { part: 0 };
    const tween = gsap.to(state, {
      part: 1,
      duration: 0.9,
      ease: "power3.out",
      onUpdate: () =>
        show({
          levels: target.map((level, n) => mix(from.levels[n]!, level, state.part)),
          low: mix(from.low, goal.low, state.part),
          high: mix(from.high, goal.high, state.part),
        }),
    });
    return () => {
      tween.kill();
    };
  }, [numbers, start]);

  useEffect(() => {
    if (wantsStill()) {
      show({ at: day });
      return;
    }
    // The buoy sails there leaning into the wind, then rocks until it is upright again.
    const state = { at: drawn.current.at, lean: drawn.current.lean };
    const update = () => show({ ...state });
    const away = day - state.at;
    const timeline = gsap
      .timeline({ onUpdate: update })
      .to(state, { at: day, duration: 0.6, ease: "power2.out" }, 0)
      .to(state, { lean: gsap.utils.clamp(-22, 22, away * 0.8), duration: 0.15 }, 0)
      .to(state, { lean: 0, duration: 1.4, ease: "elastic.out(1, 0.35)" }, 0.2);
    return () => {
      timeline.kill();
    };
  }, [day]);

  return (
    <>
      <div className="lake-controls">
        {SLIDERS.map(({ name, label, max, step }) => (
          <label key={name}>
            <span>{label}</span>
            <span className="lake-value" aria-hidden="true">{dollars(numbers[name])}</span>
            <input
              type="range"
              min={0}
              max={max}
              step={step}
              value={numbers[name]}
              aria-valuetext={dollars(numbers[name])}
              style={{ "--part": `${(numbers[name] / max) * 100}%` } as CSSProperties}
              onChange={(event) => setNumbers({ ...numbers, [name]: Number(event.target.value) })}
            />
          </label>
        ))}
        <p className="hint">Paid on the 15th and the last day of the month. Rent is due on the 1st.</p>
      </div>
      <Outcome levels={levels} start={start} />
      <Lake view={view} ticks={ticks} levels={levels} start={start} day={day} onDay={setDay} />
    </>
  );
}

function Outcome({ levels, start }: { levels: number[]; start: Date }) {
  const { end, lowest, dry } = readLake(levels);
  const date = (days: number) => shortDate(isoDate(dayAt(start, days)));
  const change = end - levels[0]!;
  return (
    <p className="lake-outcome" aria-live="polite">
      {dry !== null ? (
        <>
          <strong>The lake runs dry on {date(dry)}.</strong> At its lowest you would be{" "}
          {dollars(-levels[lowest]!)} short.
        </>
      ) : (
        <>
          <strong>
            {dollars(end)} in six months, {dollars(Math.abs(change))} {change < 0 ? "down" : "up"}.
          </strong>{" "}
          {lowest === 0
            ? "It never drops below where you are today."
            : `The lowest it gets is ${dollars(levels[lowest]!)}, on ${date(lowest)}.`}
        </>
      )}
    </p>
  );
}

type LakeProps = {
  view: View;
  ticks: number[];
  /** Where the water is heading, for the words. The drawing follows `view`. */
  levels: number[];
  start: Date;
  day: number;
  onDay: (day: number) => void;
};

function Lake({ view, ticks, levels, start, day, onDay }: LakeProps) {
  const id = useId();
  const [ref, width] = useWidth<HTMLDivElement>(1200);
  const small = width <= 768;
  const height = small ? 270 : 380;
  // The same edge as --gauge in the styles, where 100vw is the window with its scroll bar.
  const left = Math.max(64, (window.innerWidth - 1200) / 2);
  const x = scale([0, DAYS], [left, width]);
  const y = scale([view.low, view.high], [height, TOP]);
  const surface = view.levels.map((level, n): [number, number] => [x(n), y(level)]);
  const zero = y(0);
  const above = ticks.filter((tick) => tick >= 0).length - 1;

  const whole = Math.floor(view.at);
  const next = Math.min(DAYS, whole + 1);
  const floating =
    view.levels[whole]! + (view.levels[next]! - view.levels[whole]!) * (view.at - whole);
  const place = Math.min(Math.max(x(view.at), left), width - 16);
  const label = `${day === 0 ? "Today" : shortDate(isoDate(dayAt(start, day)))}, ${dollars(levels[day]!)}`;

  const firsts = view.levels
    .map((_, n) => ({ n, date: dayAt(start, n) }))
    .filter(({ n, date }) => date.getDate() === 1 && x(n) > left + 24 && x(n) < width - 40);

  const pick = (value: number) => onDay(Math.min(DAYS, Math.max(0, Math.round(value))));
  function onPointer(event: PointerEvent<HTMLElement>) {
    const across = event.clientX - event.currentTarget.getBoundingClientRect().left;
    pick(((across - left) / (width - left)) * DAYS);
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const jump = { ArrowLeft: -1, ArrowRight: 1, PageDown: -30, PageUp: 30 }[event.key];
    if (jump) pick(day + jump);
    else if (event.key === "Home") pick(0);
    else if (event.key === "End") pick(DAYS);
    else return;
    event.preventDefault();
  }

  return (
    <div
      ref={ref}
      className="play-lake"
      role="slider"
      tabIndex={0}
      aria-label="Day to look at"
      aria-valuemin={0}
      aria-valuemax={DAYS}
      aria-valuenow={day}
      aria-valuetext={label}
      onPointerDown={onPointer}
      onPointerMove={onPointer}
      onKeyDown={onKeyDown}
    >
      <svg className="water" width={width} height={height} aria-hidden="true">
        <clipPath id={id}>
          <path d={`${line(surface)}L${width} ${zero}L${left} ${zero}Z`} />
        </clipPath>
        <g clipPath={`url(#${id})`}>
          {/* The bed reaches past the gauge, for the moments when the gauge is changing. */}
          <rect x={left} y={0} width={width - left} height={zero} fill={BANDS.at(-1)} />
          {ticks.slice(0, -1).map((tick, n) => {
            const depth = above > 1 ? Math.round((tick / ticks.at(-2)!) * (BANDS.length - 1)) : 0;
            const top = y(ticks[n + 1]!);
            return (
              <rect
                key={n}
                x={left}
                y={top}
                width={width - left}
                height={Math.max(0, y(tick) - top + 0.5)}
                fill={tick < 0 ? "#ff9273" : BANDS[Math.max(0, depth)]}
              />
            );
          })}
        </g>
        <g className="gauge">
          <line x1={left} x2={left} y1={TOP} y2={height} />
          {ticks.map((tick, n) => (
            <g key={n}>
              <line x1={left - 14} x2={left} y1={y(tick)} y2={y(tick)} />
              {/* The lowest label would be cut in half by the edge. */}
              {y(tick) < height - 8 && (
                <text x={left - 20} y={y(tick)} dy="0.32em" textAnchor="end">
                  {roundMoney(tick, "USD", true)}
                </text>
              )}
            </g>
          ))}
        </g>
        <path className="water-line" d={line(surface)} />
        {firsts.map(({ n, date }) => (
          <text key={n} className="lake-month" x={x(n)} y={height - 14}>
            {shortMonth(isoDate(date))}
          </text>
        ))}
        <g transform={`translate(${place.toFixed(1)} ${y(floating).toFixed(1)})`}>
          <g transform={`rotate(${view.lean.toFixed(1)}) scale(1.3)`}>
            <path d="M-5 -8 -2.5 -24h5L5 -8Z" fill="#ffc83a" />
            <path d="M-4.1 -14h8.2l.6 4h-9.4Z" fill="#07262d" />
            <circle cy="-27.5" r="3" fill="#fff3cf" />
            <path d="M-12 -8h24l-3.5 9.5a3 3 0 0 1-2.8 2h-11.4a3 3 0 0 1-2.8-2Z" fill="#ffc83a" />
          </g>
          <text
            className="lake-label"
            y={-50}
            x={place > width - 110 ? 14 : place < left + 90 ? 20 : 0}
            textAnchor={place > width - 110 ? "end" : place < left + 90 ? "start" : "middle"}
          >
            {label}
          </text>
        </g>
      </svg>
    </div>
  );
}

