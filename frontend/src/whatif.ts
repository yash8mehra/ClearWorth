/** The math behind the What if page: where the balance is heading, and where it would head with
 * some changes. It only reads what it is given, so it can't touch anyone's real data. */

import type { BalancePoint } from "./api";
import { cents, type Loan, type LoanInput, solveLoan } from "./loan";

export type Assumptions = {
  /** Money in the bank today, minus what is owed on cards. */
  balance: number;
  /** Take-home pay and other income in a month. */
  income: number;
  spending: number;
  /** Money that moves without counting as either, such as cash withdrawals. Below zero when
   * more leaves than arrives. */
  other: number;
  /** Yearly, in percent. */
  savingsRate: number;
  incomeGrowth: number;
  spendingGrowth: number;
};

type Common = { name: string; /** "2026-01-02" */ start: string };
export type LoanChange = Common & {
  kind: "loan";
  /** What owning it costs in a month, on top of the loan. */
  running: number;
} & LoanInput;
export type IncomeChange = Common & { kind: "income"; before: number; after: number };
export type MoneyChange = Common & {
  kind: "money";
  direction: "in" | "out";
  amount: number;
  repeat: "once" | "month" | "year";
  /** The last day it can happen on, or null when it doesn't stop. */
  end: string | null;
};
export type Change = LoanChange | IncomeChange | MoneyChange;

export type Step = {
  /** The last day of the step. Each one is a month long, counted from today. */
  date: string;
  income: number;
  spending: number;
  other: number;
  /** Earned on savings. */
  interest: number;
  /** What the changes add, or take away when it is below zero. */
  changes: number;
  /** Everything together. */
  net: number;
  balance: number;
};
export type Projection = {
  steps: Step[];
  /** The first step that ends below zero, counted from 0. */
  firstNegative: number | null;
};

const pad = (part: number) => String(part).padStart(2, "0");

/** The same day some months later, or the last day of a month that is too short for it. */
export function addMonths(date: string, count: number): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const months = year * 12 + month - 1 + count;
  const [y, m] = [Math.floor(months / 12), (months % 12) + 1];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${pad(m)}-${pad(Math.min(day, last))}`;
}

/** The step a date falls in, counted from 0. A date that has passed counts as today. */
export function stepOf(date: string, today: string): number {
  const [y1 = 0, m1 = 0] = today.split("-").map(Number);
  const [y2 = 0, m2 = 0] = date.split("-").map(Number);
  const months = (y2 - y1) * 12 + m2 - m1;
  // Dates in this form sort the same way as the days they stand for.
  return Math.max(0, date > addMonths(today, months) ? months : months - 1);
}

type Effect = {
  /** The first step it changes anything in. */
  from: number;
  /** What it does to the balance in a step: once, and as part of every month's routine. */
  once: (step: number) => number;
  monthly: (step: number) => number;
};

function effectOf(change: Change, today: string, loan: Loan | undefined): Effect {
  const from = stepOf(change.start, today);
  if (change.kind === "income") {
    return {
      from,
      once: () => 0,
      monthly: (step) => (step >= from ? change.after - change.before : 0),
    };
  }
  if (change.kind === "loan") {
    if (!loan) return { from, once: () => 0, monthly: () => 0 };
    return {
      from,
      once: (step) => (step === from ? -loan.down : 0),
      // The first payment is due a month after the purchase.
      monthly: (step) =>
        step < from ? 0 : -(loan.payments[step - from - 1] ?? 0) - change.running,
    };
  }
  const amount = change.direction === "in" ? change.amount : -change.amount;
  const first = change.start < today ? today : change.start;
  const every = change.repeat === "year" ? 12 : 1;
  const happens = (step: number) => {
    const since = step - from;
    if (since < 0 || (change.repeat === "once" && since > 0) || since % every) return false;
    return change.end === null || change.repeat === "once" || addMonths(first, since) <= change.end;
  };
  return {
    from,
    once: (step) => (change.repeat !== "month" && happens(step) ? amount : 0),
    monthly: (step) => (change.repeat === "month" && happens(step) ? amount : 0),
  };
}

/** The loan behind a change, when its numbers work. */
export const loanOf = (change: Change): Loan | undefined =>
  change.kind === "loan" ? solveLoan(change).loan : undefined;

/** Follows the balance for some months. With no changes, this is the current path. */
export function project(
  start: Assumptions,
  changes: Change[],
  today: string,
  months: number,
): Projection {
  const effects = changes.map((change) => ({
    ...effectOf(change, today, loanOf(change)),
    isPay: change.kind === "income",
  }));
  const steps: Step[] = [];
  let balance = start.balance;
  for (let n = 0; n < months; n++) {
    const year = Math.floor(n / 12);
    const payRise = (1 + start.incomeGrowth / 100) ** year;
    const income = cents(start.income * payRise);
    const spending = cents(start.spending * (1 + start.spendingGrowth / 100) ** year);
    // Nothing is earned on a debt, and what an overdraft costs isn't known.
    const interest = cents((Math.max(0, balance) * start.savingsRate) / 1200);
    const changed = cents(
      effects.reduce(
        // Different pay rises like any other pay.
        (sum, item) => sum + item.once(n) + item.monthly(n) * (item.isPay ? payRise : 1),
        0,
      ),
    );
    const net = cents(income - spending + start.other + interest + changed);
    balance = cents(balance + net);
    steps.push({
      date: addMonths(today, n + 1),
      income,
      spending,
      other: start.other,
      interest,
      changes: changed,
      net,
      balance,
    });
  }
  const negative = steps.findIndex((step) => step.balance < 0);
  return { steps, firstNegative: negative === -1 ? null : negative };
}

export type MonthlyEffect = {
  /** Below zero means less money each month. */
  amount: number;
  /** The two sides of it: a smaller income is below zero, and so is a smaller cost. */
  income: number;
  costs: number;
  /** The step from which every change is under way, and its last day. */
  step: number;
  date: string;
};

/** What the changes do to an ordinary month once all of them have begun. Things that happen
 * once or yearly aren't part of an ordinary month. */
export function monthlyEffect(
  changes: Change[],
  today: string,
  months: number,
  incomeGrowth = 0,
): MonthlyEffect | null {
  const effects = changes
    .map((change) => {
      const loan = loanOf(change);
      const effect = effectOf(change, today, loan);
      return { ...effect, change, settled: effect.from + (loan?.payments.length ? 1 : 0) };
    })
    .filter((effect) => effect.monthly(effect.settled) !== 0 && effect.settled < months);
  if (effects.length === 0) return null;
  const step = Math.max(...effects.map((effect) => effect.settled));
  const payRise = (1 + incomeGrowth / 100) ** Math.floor(step / 12);
  let [income, costs] = [0, 0];
  for (const { change, monthly } of effects) {
    if (change.kind === "income") income += monthly(step) * payRise;
    else if (change.kind === "money" && change.direction === "in") income += monthly(step);
    else costs -= monthly(step);
  }
  [income, costs] = [cents(income), cents(costs)];
  return { amount: cents(income - costs), income, costs, step, date: addMonths(today, step + 1) };
}

const MONTHS_AVERAGED = 6;
/** With fewer full months, the visitor is asked for their usual amounts instead. */
export const FEWEST_MONTHS = 3;

const net = (point: BalancePoint) => Number(point.cash) - Number(point.owed);

export type Usual = { income: number; spending: number; other: number; months: number };

/** Averages over as many as 6 full months before `today`, or null when there are too few. */
export function usualMonth(points: BalancePoint[], today: string): Usual | null {
  const thisMonth = `${today.slice(0, 7)}-01`;
  const first = points[0]?.date;
  if (!first) return null;
  let from = addMonths(thisMonth, -MONTHS_AVERAGED);
  while (from < first) from = addMonths(from, 1);
  const inside = points.filter((point) => point.date >= from && point.date < thisMonth);
  const months = new Set(inside.map((point) => point.date.slice(0, 7))).size;
  if (months < FEWEST_MONTHS) return null;

  const sum = (key: "income" | "spending") =>
    inside.reduce((total, point) => total + Number(point[key]), 0);
  const income = sum("income");
  const spending = sum("spending");
  const start = inside[0]!;
  // The balance at the end of the first day, with that day undone, is the balance before it.
  const before = points.findLast((point) => point.date < from);
  const opening = before ? net(before) : net(start) - Number(start.income) + Number(start.spending);
  const change = net(inside.at(-1)!) - opening;
  return {
    income: cents(income / months),
    spending: cents(spending / months),
    other: cents((change - income + spending) / months),
    months,
  };
}

const MOST_TESTS = 12;
const COVERAGE = 0.8;

export type PastMiss = { amount: number; tests: number };

/** How far off the current path would have been `months` ahead, had it been drawn at earlier
 * dates with only what was known then. Null when the history is too short to test that far.
 * As wide as 8 in 10 misses, or the largest one with fewer than 5 tests, like the forecast. */
export function pastMiss(points: BalancePoint[], today: string, months: number): PastMiss | null {
  const byDate = new Map(points.map((point) => [point.date, net(point)]));
  const misses: number[] = [];
  for (let back = months; misses.length < MOST_TESTS; back++) {
    const asOf = addMonths(today, -back);
    const usual = usualMonth(
      points.filter((point) => point.date <= asOf),
      asOf,
    );
    const from = byDate.get(asOf);
    const actual = byDate.get(addMonths(asOf, months));
    if (!usual || from === undefined || actual === undefined) break;
    const predicted = from + (usual.income - usual.spending + usual.other) * months;
    misses.push(Math.abs(actual - predicted));
  }
  if (misses.length === 0) return null;
  misses.sort((a, b) => a - b);
  return {
    amount: cents(misses[Math.ceil(COVERAGE * misses.length) - 1]!),
    tests: misses.length,
  };
}
