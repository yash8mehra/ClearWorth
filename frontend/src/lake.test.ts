import { expect, it } from "vitest";

import { DAYS, dayAt, lakeLevels, readLake } from "./lake";

const start = new Date(2027, 0, 10);
const nothing = { balance: 1000, paycheck: 0, rent: 0, other: 0 };
const after = (levels: number[], month: number, day: number) =>
  levels[levels.findIndex((_, n) => dayAt(start, n).getTime() === new Date(2027, month, day).getTime())];

it("stays level when nothing comes in or goes out", () => {
  const levels = lakeLevels(nothing, start);
  expect(levels).toHaveLength(DAYS + 1);
  expect(new Set(levels)).toEqual(new Set([1000]));
});

it("pays on the 15th and the last day, whatever length the month has", () => {
  const levels = lakeLevels({ ...nothing, paycheck: 100 }, start);
  expect(after(levels, 0, 14)).toBe(1000);
  expect(after(levels, 0, 15)).toBe(1100);
  expect(after(levels, 0, 30)).toBe(1100);
  expect(after(levels, 0, 31)).toBe(1200);
  expect(after(levels, 1, 28)).toBe(1400);
  expect(after(levels, 3, 30)).toBe(1800);
});

it("takes rent on the 1st and spreads the rest over the year", () => {
  expect(after(lakeLevels({ ...nothing, rent: 400 }, start), 1, 1)).toBe(600);
  const levels = lakeLevels({ ...nothing, other: 365 }, start);
  expect(levels[10]).toBeCloseTo(1000 - 120);
});

it("finds the lowest day and the day the money runs out", () => {
  expect(readLake([500, 100, -20, -50, 300])).toEqual({ end: 300, lowest: 3, dry: 2 });
  expect(readLake([500, 0, 100])).toEqual({ end: 100, lowest: 1, dry: null });
});
