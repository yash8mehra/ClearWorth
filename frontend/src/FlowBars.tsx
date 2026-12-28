import { axisTicks, type Flow, scale } from "./chart";

type Props = {
  flows: Flow[];
  width: number;
  height: number;
  left: number;
  label: (value: number) => string;
  active: number | null;
  dates: { step: number; text: string }[];
};

const TOP = 28;
const BOTTOM = 32;

/** Money in rises above one shared line and money out hangs below it, on the same scale. */
export function FlowBars({ flows, width, height, left, label, active, dates }: Props) {
  const tallest = Math.max(0, ...flows.flatMap((flow) => [flow.income, flow.spending]));
  const ticks = axisTicks(-tallest, tallest, 4);
  const bottom = height - BOTTOM;
  const y = scale([ticks[0]!, ticks.at(-1)!], [bottom, TOP]);
  const band = (width - left - 24) / flows.length;
  const bar = Math.min(28, band * 0.62);
  const middle = (n: number) => left + band * (n + 0.5);

  return (
    <svg className="water" width={width} height={height} aria-hidden="true">
      <g className="gauge">
        <line x1={left} x2={left} y1={TOP} y2={bottom} />
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={left - 14} x2={left} y1={y(tick)} y2={y(tick)} />
            <text x={left - 20} y={y(tick)} dy="0.32em" textAnchor="end">
              {label(Math.abs(tick))}
            </text>
          </g>
        ))}
      </g>
      {active !== null && (
        <rect
          className="flow-active"
          x={middle(active) - band / 2}
          width={band}
          y={TOP}
          height={bottom - TOP}
        />
      )}
      <g className="water-body">
        {flows.map((flow, n) => {
          const up = Math.max(0, y(0) - y(flow.income) - 1);
          const down = Math.max(0, y(-flow.spending) - y(0) - 1);
          const corner = (size: number) => Math.min(4, size, bar / 2);
          return (
            <g key={flow.start}>
              <path className="flow-in" d={column(middle(n), y(0) - 1, bar, -up, corner(up))} />
              <path className="flow-out" d={column(middle(n), y(0) + 1, bar, down, corner(down))} />
            </g>
          );
        })}
      </g>
      <line className="flow-line" x1={left} x2={width} y1={y(0)} y2={y(0)} />
      {dates.map(({ step, text }) => (
        <text
          key={step}
          className="water-date"
          x={middle(step)}
          y={height - 10}
          textAnchor="middle"
        >
          {text}
        </text>
      ))}
    </svg>
  );
}

/** A column from a baseline, square where it starts and rounded where the value ends. */
export function column(x: number, base: number, width: number, height: number, r: number): string {
  const sign = Math.sign(height);
  const end = base + height;
  const [a, b] = [x - width / 2, x + width / 2];
  return `M${a} ${base}V${end - sign * r}Q${a} ${end} ${a + r} ${end}H${b - r}Q${b} ${end} ${b} ${end - sign * r}V${base}Z`;
}
