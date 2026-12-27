import { describe, expect, it } from "vitest";

import { barLength, category, day, isoDate, monthName, shortDate, signedMoney } from "./format";

describe("signedMoney", () => {
  it("marks money in with a plus and leaves money out plain", () => {
    expect(signedMoney("-1840.00", "USD")).toBe("+$1,840.00");
    expect(signedMoney("4.50", "USD")).toBe("$4.50");
  });

  it("shows a bare number when the bank gives no currency", () => {
    expect(signedMoney("4.5", null)).toBe("4.50");
  });
});

describe("day", () => {
  const today = new Date(2026, 0, 2, 0, 30);

  it("names recent days and adds the year to older ones", () => {
    expect(day("2026-01-02", today)).toBe("Today");
    expect(day("2026-01-01", today)).toBe("Yesterday");
    expect(day("2025-12-30", today)).toBe("Tue, Dec 30, 2025");
  });
});

it("names months and dates without a time zone shift", () => {
  expect(monthName("2026-01-01")).toBe("January 2026");
  expect(shortDate("2026-03-01", new Date(2026, 5, 1))).toBe("Mar 1");
  expect(shortDate("2025-12-31", new Date(2026, 0, 1))).toBe("Dec 31, 2025");
  expect(isoDate(new Date(2026, 0, 2, 23, 59))).toBe("2026-01-02");
});

it("turns bank category codes into words", () => {
  expect(category("FOOD_AND_DRINK")).toBe("Food and drink");
  expect(category(null)).toBe("Uncategorized");
});

it("scales bars against the largest amount in either direction", () => {
  expect(barLength("-100", 100)).toBe(100);
  expect(barLength("25", 100)).toBe(50);
  expect(barLength("0", 0)).toBe(0);
});
