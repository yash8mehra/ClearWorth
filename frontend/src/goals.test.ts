import { expect, it } from "vitest";

import type { Goal } from "./api";
import { addUp, nextStep, percentSaved, wholePercent } from "./goals";

const goal: Goal = {
  id: "g",
  name: "Trip",
  target: "1000.00",
  saved: "250.00",
  left: "750.00",
  reached: false,
  monthly_needed: null,
  currency: "USD",
  target_date: null,
  account: null,
};
const today = "2026-01-20";

it("never says 100% before a goal is reached", () => {
  expect(percentSaved(goal)).toBe(25);
  expect(percentSaved({ ...goal, saved: "999.99", left: "0.01" })).toBe(99);
  expect(percentSaved({ ...goal, saved: "1500.00", left: "0.00", reached: true })).toBe(100);
});

it("keeps every exact percentage exact", () => {
  for (const whole of [1, 100, 1000, 1234, 9999999]) {
    for (let percent = 0; percent <= 100; percent++) {
      expect(wholePercent((whole * percent) / 100, whole)).toBe(percent);
    }
  }
  expect(percentSaved({ ...goal, saved: "289.99", target: "1000.00" })).toBe(28);
  expect(percentSaved({ ...goal, saved: "290.00", target: "1000.00" })).toBe(29);
});

it("says what is left to do", () => {
  expect(nextStep(goal, today)).toBe("$750.00 to go.");
  expect(nextStep({ ...goal, target_date: "2999-06-01", monthly_needed: "150.00" }, today)).toBe(
    "$750.00 to go. That is $150.00 a month until Jun 1, 2999.",
  );
  // In the last month the monthly amount is the whole amount, so saying both says nothing more.
  expect(nextStep({ ...goal, target_date: "2999-06-01", monthly_needed: "750.00" }, today)).toBe(
    "$750.00 to go by Jun 1, 2999.",
  );
  expect(nextStep({ ...goal, target_date: "1999-06-01" }, today)).toBe(
    "$750.00 to go. The date you picked was Jun 1, 1999.",
  );
  expect(nextStep({ ...goal, saved: "1000.00", left: "0.00", reached: true }, today)).toBe(
    "You have all of it.",
  );
});

it("adds money without drifting", () => {
  expect(addUp(["0.10", "0.20"])).toBe(0.3);
  expect(addUp(["1.005", "-1.00"])).toBe(0);
  expect(addUp([])).toBe(0);
});
