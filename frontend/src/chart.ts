/** Round values to label an axis with, covering `low` to `high` and always including zero. */
export function axisTicks(low: number, high: number, about = 5): number[] {
  const bottom = Math.min(0, low);
  const top = Math.max(0, high);
  const rough = (top - bottom) / about || 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? rough;
  const first = Math.floor(bottom / step);
  const last = Math.max(first + 1, Math.ceil(top / step));
  return Array.from({ length: last - first + 1 }, (_, n) => (first + n) * step);
}

/** Maps a value from one range to another. */
export function scale(from: [number, number], to: [number, number]) {
  const span = from[1] - from[0] || 1;
  return (value: number) => to[0] + ((value - from[0]) / span) * (to[1] - to[0]);
}

/** An SVG path through the points. */
export function line(points: [x: number, y: number][]): string {
  return points.map(([x, y], n) => `${n ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
}

export type Flow = { start: string; end: string; income: number; spending: number };

/** Adds up income and spending by calendar month, or by week for shorter stretches. Weeks are
 * counted back from the last day, so the newest one is always whole. */
export function flows(
  days: { date: string; income: string; spending: string }[],
  by: "week" | "month",
): Flow[] {
  const found: Flow[] = [];
  let key = "";
  days.forEach((day, index) => {
    const next =
      by === "month" ? day.date.slice(0, 7) : String(Math.floor((days.length - 1 - index) / 7));
    if (next !== key) {
      found.push({ start: day.date, end: day.date, income: 0, spending: 0 });
      key = next;
    }
    const current = found.at(-1)!;
    current.end = day.date;
    current.income += Number(day.income);
    current.spending += Number(day.spending);
  });
  return found;
}

type Day = { date: string; spending: string };

/** The total spent by the end of each day of a month, up to the last day there is. */
export function runningTotals(points: Day[], month: string): { totals: number[]; days: number } {
  let total = 0;
  const totals = points
    .filter((point) => point.date.slice(0, 7) === month.slice(0, 7))
    .map((point) => (total += Number(point.spending)));
  return { totals, days: new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate() };
}

/** The average running total over as many as 6 full months before `month`. A shorter month
 * keeps its final total on the days it doesn't have. */
export function usualTotals(points: Day[], month: string): { usual: number[]; months: number } {
  const names = [...new Set(points.map((point) => point.date.slice(0, 7)))];
  const before = names
    .filter((name) => name < month.slice(0, 7) && points[0]!.date <= `${name}-01`)
    .slice(-6)
    .map((name) => runningTotals(points, `${name}-01`).totals);
  const { days } = runningTotals([], month);
  const usual = before.length
    ? Array.from(
        { length: days },
        (_, day) =>
          before.reduce((sum, totals) => sum + (totals[day] ?? totals.at(-1)!), 0) / before.length,
      )
    : [];
  return { usual, months: before.length };
}
