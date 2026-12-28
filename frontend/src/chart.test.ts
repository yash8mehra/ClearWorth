import { expect, it } from "vitest";

import { axisTicks, flows, runningTotals, scale, usualTotals } from "./chart";

it("labels an axis with round numbers that cover the data", () => {
  expect(axisTicks(300, 9200)).toEqual([0, 2000, 4000, 6000, 8000, 10000]);
  expect(axisTicks(-400, 900)).toEqual([-500, 0, 500, 1000]);
  expect(axisTicks(0, 0).length).toBeGreaterThan(1);
});

it("maps values between ranges", () => {
  const y = scale([0, 100], [200, 0]);
  expect([y(0), y(50), y(100)]).toEqual([200, 100, 0]);
});

const day = (date: string, income: string, spending: string) => ({ date, income, spending });

it("adds up income and spending without losing a day", () => {
  const days = Array.from({ length: 10 }, (_, n) =>
    day(`2026-01-${String(n + 25).padStart(2, "0")}`, "1.00", "2.50"),
  );
  const weeks = flows(days, "week");
  expect(weeks.map((week) => week.spending)).toEqual([7.5, 17.5]);
  const months = flows([day("2026-01-31", "5", "1"), day("2026-02-01", "0", "2")], "month");
  expect(months.map((month) => [month.income, month.spending])).toEqual([
    [5, 1],
    [0, 2],
  ]);
});

const spent = (date: string, spending: string) => ({ date, spending });
const points = [
  spent("2026-01-31", "999"),
  ...Array.from({ length: 28 }, (_, n) => spent(`2026-02-${String(n + 1).padStart(2, "0")}`, "10")),
  spent("2026-03-01", "5"),
  spent("2026-03-02", "7.50"),
];

it("adds up a month day by day", () => {
  expect(runningTotals(points, "2026-03-01")).toEqual({ totals: [5, 12.5], days: 31 });
});

it("compares with full earlier months only, and carries a short one to the end", () => {
  const { usual, months } = usualTotals(points, "2026-03-01");
  expect(months).toBe(1);
  expect(usual).toHaveLength(31);
  expect(usual[1]).toBe(20);
  expect(usual[30]).toBe(280);
});

it("has nothing to compare the first month with", () => {
  expect(usualTotals(points, "2026-01-01")).toEqual({ usual: [], months: 0 });
});
