/** The math behind the lake on the landing page. No React, so it can be tested by itself. */

export type LakeNumbers = {
  /** What is in the bank today. */
  balance: number;
  /** Paid on the 15th and on the last day of each month. */
  paycheck: number;
  /** Paid on the 1st. */
  rent: number;
  /** Everything else in a month, spread evenly over the days. */
  other: number;
};

export const DAYS = 182;

export function dayAt(start: Date, days: number): Date {
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + days);
}

/** The balance at the end of each day. The first one is today's, as it was typed in. */
export function lakeLevels({ balance, paycheck, rent, other }: LakeNumbers, start: Date): number[] {
  const levels = [balance];
  for (let n = 1; n <= DAYS; n++) {
    const day = dayAt(start, n).getDate();
    const lastOfMonth = dayAt(start, n + 1).getDate() === 1;
    let level = levels[n - 1]! - (other * 12) / 365;
    if (day === 15 || lastOfMonth) level += paycheck;
    if (day === 1) level -= rent;
    levels.push(level);
  }
  return levels;
}

/** What is worth saying about the levels. Days are counted from today. */
export function readLake(levels: number[]) {
  const lowest = levels.reduce((low, level, n) => (level < levels[low]! ? n : low), 0);
  const dry = levels.findIndex((level) => level < 0);
  return { end: levels.at(-1)!, lowest, dry: dry === -1 ? null : dry };
}
