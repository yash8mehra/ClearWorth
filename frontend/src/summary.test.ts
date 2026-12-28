import { expect, it } from "vitest";

import { inWords } from "./summary";

const show = (amount: number) => `$${amount.toFixed(2)}`;

it.each([
  [0, 0, "Nothing came in or went out."],
  [150, 100, "You spent $50.00 more than came in."],
  [150, 0, "You spent $150.00 more than came in."],
  [100, 100, "You spent exactly what came in."],
  [99.5, 100, "You kept less than 1% of your income."],
  [75, 100, "You kept 25% of your income."],
  [71, 100, "You kept 29% of your income."],
  [0, 100, "You kept 100% of your income."],
  [-44.5, 0, "You got $44.50 more in refunds than you spent."],
  [-0.5, 100, "You got $0.50 more in refunds than you spent, and kept all of your income."],
])("describes %d spent and %d in", (spent, income, words) => {
  expect(inWords(spent, income, show)).toBe(words);
});
