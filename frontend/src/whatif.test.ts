import { describe, expect, it } from "vitest";

import type { BalancePoint } from "./api";
import {
  addMonths,
  type Assumptions,
  type IncomeChange,
  type LoanChange,
  type MoneyChange,
  monthlyEffect,
  pastMiss,
  project,
  stepOf,
  usualMonth,
} from "./whatif";

const TODAY = "2026-01-10";
const usual: Assumptions = {
  balance: 5000,
  income: 3000,
  spending: 2500,
  other: 0,
  savingsRate: 0,
  incomeGrowth: 0,
  spendingGrowth: 0,
};
const car: LoanChange = {
  kind: "loan",
  name: "Car",
  start: "2026-02-10",
  price: 30000,
  down: 3000,
  apr: 0,
  months: 54,
  payment: null,
  running: 150,
};
const job: IncomeChange = {
  kind: "income",
  name: "New job",
  start: "2026-03-01",
  before: 3000,
  after: 2700,
};
const money = (over: Partial<MoneyChange>): MoneyChange => ({
  kind: "money",
  name: "Other",
  start: TODAY,
  direction: "out",
  amount: 100,
  repeat: "month",
  end: null,
  ...over,
});
const nets = (changes: Parameters<typeof project>[1], months = 4, start = usual) =>
  project(start, changes, TODAY, months).steps.map((step) => step.net);

it("counts months by the calendar", () => {
  expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
  expect(addMonths("2026-11-30", 14)).toBe("2028-01-30");
  expect(addMonths("2026-01-05", -1)).toBe("2025-12-05");
  expect(["2020-01-01", TODAY, "2026-02-10", "2026-02-11", "2027-01-10"].map((date) => stepOf(date, TODAY)))
    .toEqual([0, 0, 0, 1, 11]);
});

it("follows the current path when nothing changes", () => {
  const { steps, firstNegative } = project(usual, [], TODAY, 12);
  expect(steps[0]).toMatchObject({ date: "2026-02-10", net: 500, balance: 5500, changes: 0 });
  expect(steps.at(-1)).toMatchObject({ date: "2027-01-10", balance: 11000 });
  expect(firstNegative).toBeNull();
});

it("takes the down payment, then the payments, then only the running costs", () => {
  const { steps } = project(usual, [car], TODAY, 60);
  const changes = steps.map((step) => step.changes);
  // Bought in the first month: 3,000 down. 27,000 over 54 months is 500 a month.
  expect(changes[0]).toBe(-3150);
  expect(changes[1]).toBe(-650);
  expect(changes[54]).toBe(-650);
  expect(changes[55]).toBe(-150);
  expect(steps.at(-1)!.balance).toBe(5000 + 60 * 500 - 30000 - 60 * 150);
});

it("lowers income from the month the new job starts", () => {
  expect(nets([job])).toEqual([500, 200, 200, 200]);
  expect(monthlyEffect([job], TODAY, 12)).toEqual({
    amount: -300,
    income: -300,
    costs: 0,
    step: 1,
    date: "2026-03-10",
  });
  // A job that starts after a yearly raise is compared with the raised pay.
  expect(monthlyEffect([{ ...job, start: "2027-02-01" }], TODAY, 24, 10)!.amount).toBe(-330);
});

it("handles losing all income, and a raise", () => {
  expect(nets([{ ...job, start: TODAY, after: 0 }], 1)).toEqual([-2500]);
  expect(nets([{ ...job, start: TODAY, after: 3500 }], 1)).toEqual([1000]);
});

describe("one-time and recurring money", () => {
  it("happens once, monthly or yearly", () => {
    expect(nets([money({ repeat: "once", start: "2026-02-15" })])).toEqual([500, 400, 500, 500]);
    expect(nets([money({})])).toEqual([400, 400, 400, 400]);
    const yearly = nets([money({ repeat: "year" })], 25);
    expect(yearly.flatMap((value, step) => (value === 400 ? [step] : []))).toEqual([0, 12, 24]);
  });

  it("stops on its last day, and can bring money in", () => {
    // On the 10th of January, February and March.
    expect(nets([money({ end: "2026-03-10" })])).toEqual([400, 400, 400, 500]);
    expect(nets([money({ end: "2026-03-09" })])).toEqual([400, 400, 500, 500]);
    expect(nets([money({ direction: "in" })], 1)).toEqual([600]);
  });

  it("counts a start that has passed from today", () => {
    expect(nets([money({ start: "2024-05-31" })])).toEqual([400, 400, 400, 400]);
    expect(nets([money({ start: "2024-05-31", end: "2025-01-01" })])).toEqual([500, 500, 500, 500]);
  });

  it("happens exactly once in every month, even from the 31st", () => {
    const { steps } = project(usual, [money({ start: "2026-01-31" })], "2026-01-30", 12);
    expect(steps.map((step) => step.changes)).toEqual(Array(12).fill(-100));
  });
});

it("adds up combined changes", () => {
  const changes = [car, job, money({ direction: "in", amount: 80 })];
  const apart = changes.map((change) => project(usual, [change], TODAY, 60).steps);
  const current = project(usual, [], TODAY, 60).steps;
  project(usual, changes, TODAY, 60).steps.forEach((step, n) => {
    const sum = apart.reduce((total, steps) => total + steps[n]!.balance - current[n]!.balance, 0);
    expect(step.balance - current[n]!.balance).toBeCloseTo(sum, 6);
  });
  // -500 for the loan, -150 to run it, -300 of pay and +80.
  expect(monthlyEffect(changes, TODAY, 60)).toMatchObject({
    amount: -870,
    income: -220,
    costs: 650,
    step: 1,
  });
});

it("says when the balance goes below zero", () => {
  const { steps, firstNegative } = project(usual, [car, job], TODAY, 12);
  // 5,000, then -2,650 and 500 - 650 - 300 = -450 a month.
  expect(steps.slice(0, 3).map((step) => step.balance)).toEqual([2350, 1900, 1450]);
  expect(firstNegative).toBe(6);
  expect(steps[6]!.balance).toBe(-350);
});

it("leaves one-time and yearly money, broken loans and far-off changes out of an ordinary month", () => {
  expect(monthlyEffect([money({ repeat: "once" }), money({ repeat: "year" })], TODAY, 12)).toBeNull();
  expect(monthlyEffect([{ ...car, months: null }], TODAY, 12)).toBeNull();
  expect(monthlyEffect([money({ start: "2030-01-01" })], TODAY, 12)).toBeNull();
  expect(monthlyEffect([], TODAY, 12)).toBeNull();
});

it("applies the yearly assumptions", () => {
  const { steps } = project(
    { ...usual, savingsRate: 12, incomeGrowth: 10, spendingGrowth: 20 },
    [{ ...job, start: TODAY }],
    TODAY,
    13,
  );
  // 1% of 5,000 in the first month.
  expect(steps[0]).toMatchObject({ interest: 50, net: 250 });
  expect(steps[12]).toMatchObject({ income: 3300, spending: 3000, changes: -330 });
});

it("earns nothing while below zero", () => {
  const start = { ...usual, balance: -1000, savingsRate: 5 };
  expect(project(start, [], TODAY, 1).steps[0]!.interest).toBe(0);
});

it("never changes what it is given", () => {
  const changes = [car, job, money({})];
  const before = structuredClone([usual, changes]);
  project(usual, changes, TODAY, 60);
  monthlyEffect(changes, TODAY, 60);
  expect([usual, changes]).toEqual(before);
});

/** Paid 3,000 on the 1st, 2,400 of rent on the 2nd, and 50 taken out in cash on the 3rd. */
function history(from: string, to: string): BalancePoint[] {
  const points: BalancePoint[] = [];
  let cash = 1000;
  const day = new Date(`${from}T00:00:00Z`);
  for (; day.toISOString().slice(0, 10) <= to; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    const income = date.endsWith("-01") ? 3000 : 0;
    const spending = date.endsWith("-02") ? 2400 : 0;
    cash += income - spending - (date.endsWith("-03") ? 50 : 0);
    points.push({
      date,
      cash: String(cash),
      owed: "0",
      income: String(income),
      spending: String(spending),
    });
  }
  return points;
}

it("averages full months, and finds money that isn't counted as spending", () => {
  expect(usualMonth(history("2025-01-01", TODAY), TODAY)).toEqual({
    income: 3000,
    spending: 2400,
    other: -50,
    months: 6,
  });
  expect(usualMonth(history("2025-09-20", TODAY), TODAY)).toMatchObject({ months: 3, other: -50 });
  expect(usualMonth(history("2025-10-20", TODAY), TODAY)).toBeNull();
  expect(usualMonth(history("2025-10-01", TODAY), TODAY)).toMatchObject({ months: 3, other: -50 });
  expect(usualMonth([], TODAY)).toBeNull();
});

it("tests itself on the past only as far as the history reaches", () => {
  const points = history("2024-01-01", TODAY);
  // From April 2024, the first date with 3 full months behind it, to January 2025.
  expect(pastMiss(points, TODAY, 12)).toEqual({ amount: 0, tests: 10 });
  expect(pastMiss(points, TODAY, 60)).toBeNull();
  // A surprise bill in October hits 3 of the 10 tests, more than the 2 the range leaves out.
  const surprise = points.map((point) =>
    point.date >= "2025-10-15" ? { ...point, cash: String(Number(point.cash) - 900) } : point,
  );
  expect(pastMiss(surprise, TODAY, 12)!.amount).toBe(900);
});
