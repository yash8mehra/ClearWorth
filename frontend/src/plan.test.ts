import { describe as group, expect, it } from "vitest";

import type { Balances, Goal, Scenario } from "./api";
import {
  bankFacts,
  describe,
  draftAssumptions,
  type DraftLoan,
  type DraftMoney,
  draftOf,
  goalDates,
  goalTiming,
  inputOf,
  newChange,
  paidOff,
  readAssumptions,
  readChange,
  readNumber,
  sameDraft,
  startNote,
} from "./plan";
import { type Assumptions, type Change, loanOf, monthlyEffect, project } from "./whatif";

const TODAY = "2026-01-10";
const base: Assumptions = {
  balance: 5000,
  income: 3000,
  spending: 2500,
  other: 0,
  savingsRate: 0,
  incomeGrowth: 0,
  spendingGrowth: 0,
};
const loan = (over: Partial<DraftLoan>): DraftLoan => ({
  ...(newChange("loan", TODAY, null) as DraftLoan),
  price: "30000",
  apr: "7",
  months: "60",
  ...over,
});
const cost = (over: Partial<DraftMoney>): DraftMoney => ({
  ...(newChange("money", TODAY, null) as DraftMoney),
  amount: "100",
  ...over,
});

it("reads amounts the way people type them, and refuses unclear ones", () => {
  const texts = ["", " ", "30,000", "$1,250.50", "6.5%", ".5", "5.", "-20", "-0"];
  expect(texts.map(readNumber)).toEqual([null, null, 30000, 1250.5, 6.5, 0.5, 5, -20, 0]);
  for (const text of ["30,5", "30.000,50", "1e5", "abc", "1.2.3", "--1", ",", ".", "Infinity"]) {
    expect(readNumber(text), text).toBeNaN();
  }
});

group("a purchase with a loan", () => {
  const wrong = (over: Partial<DraftLoan>) => {
    const read = readChange(loan(over), "USD");
    expect(read.change).toBeUndefined();
    return read;
  };

  it("works out the empty number", () => {
    const read = readChange(loan({}), "USD");
    expect(read.loan).toMatchObject({ payment: 594.04, interest: 5642.12, solved: "payment" });
    expect(read.change).toMatchObject({ kind: "loan", payment: null, running: 0 });
  });

  it("explains numbers that can't be right", () => {
    expect(wrong({ payment: "450" })).toMatchObject({
      message: {
        wrong: true,
        text: "These numbers contradict each other. With this APR and term, the payment would be $594.04. Paying $450.00 instead would take 85 months.",
      },
      fittingPayment: 594.04,
    });
    expect(wrong({ payment: "650" }).message!.text).toContain("or mean an APR of 10.85%");
    expect(wrong({ months: "", payment: "175" }).message!.text).toContain("never pay this loan off");
    expect(wrong({ months: "", payment: "175.10" }).message!.text).toContain("more than 40 years");
    expect(wrong({ apr: "", payment: "100" }).message!.text).toContain("$6,000.00, which is less");
  });

  it("marks each field that is wrong", () => {
    expect(wrong({ price: "-5" }).problems.price).toBe("Enter 0 or more.");
    expect(wrong({ price: "0" }).problems.price).toBeDefined();
    expect(wrong({ price: "10,000,000" }).problems.price).toBe("Enter 9,999,999.99 or less.");
    expect(wrong({ price: "1.999" }).problems.price).toBe("Use at most 2 decimals.");
    expect(wrong({ down: "30001" }).problems.down).toContain("more than the price");
    expect(wrong({ apr: "101" }).problems.apr).toBe("Enter 100 or less.");
    for (const months of ["0", "1.5", "481", "x"]) {
      expect(wrong({ months }).problems.months).toBeDefined();
    }
    expect(wrong({ name: " ", start: "" }).problems).toEqual({
      name: "Give it a name.",
      start: "Pick a date.",
    });
    expect(wrong({ start: "0026-01-01" }).problems.start).toBeDefined();
  });

  it("isn't wrong while it is only half filled in", () => {
    const read = wrong({ price: "", apr: "" });
    expect(read.problems).toEqual({});
    expect(read.message!.wrong).toBe(false);
  });
});

it("checks other costs and income", () => {
  expect(readChange(cost({}), null).change).toMatchObject({ amount: 100, end: null });
  expect(readChange(cost({ amount: "" }), null).message!.wrong).toBe(false);
  expect(readChange(cost({ amount: "0" }), null).problems.amount).toBeDefined();
  expect(readChange(cost({ end: "2025-01-01" }), null).problems.end).toBe("This is before it starts.");
  // An end date left over from a monthly cost doesn't matter once it happens only once.
  expect(readChange(cost({ repeat: "once", end: "2025-01-01" }), null).problems).toEqual({});
});

it("comes back the same after saving", () => {
  const draft = {
    id: null,
    name: " Plan ",
    changes: [loan({ price: "30,000", running: "" }), cost({}), newChange("income", TODAY, 3680)],
  };
  draft.changes[2] = { ...draft.changes[2]!, after: "3,400.50" } as (typeof draft.changes)[2];
  const input = inputOf(draft);
  expect(input).toMatchObject({
    name: "Plan",
    changes: [
      { price: "30000", down: "0", months: 60, payment: null, running: "0" },
      { amount: "100", end: null },
      { before: "3680", after: "3400.5" },
    ],
  });
  const saved: Scenario = { ...input, id: "a" };
  expect(inputOf(draftOf(saved))).toEqual(input);
  expect(sameDraft(draftOf(saved), draftOf(saved))).toBe(true);
  expect(sameDraft(draftOf(saved), { ...draftOf(saved), name: "Other" })).toBe(false);
});

const SAVED = {
  balance: null,
  income: null,
  spending: null,
  other: null,
  savings_rate: "4.250",
  income_growth: "0.000",
  spending_growth: "0.000",
};

it("prefers typed assumptions, and names what nobody has given", () => {
  const usual = { income: 3000, spending: 2500, other: -50, months: 6 };
  const draft = draftAssumptions(SAVED);
  expect(draft.savings_rate).toBe("4.25");
  expect(readAssumptions(draft, { balance: 10, usual }).values).toEqual({
    ...base,
    balance: 10,
    other: -50,
    savingsRate: 4.25,
  });
  const mine = { ...draft, balance: "-1,000", income: "0", other: "0" };
  expect(readAssumptions(mine, { balance: 10, usual }).values).toMatchObject({
    balance: -1000,
    income: 0,
    other: 0,
  });
  const nothing = readAssumptions(draft, { balance: null, usual: null });
  expect(nothing.values).toBeUndefined();
  expect(nothing.missing).toEqual(["balance", "monthly income", "monthly spending"]);
  expect(readAssumptions({ ...mine, income: "-1" }, { balance: 1, usual }).values).toBeUndefined();
});

it("doesn't mistake accounts without a balance for an empty wallet", () => {
  const points = Array.from({ length: 130 }, (_, n) => ({
    date: new Date(Date.UTC(2025, 8, 3 + n)).toISOString().slice(0, 10),
    cash: "0.00",
    owed: "0.00",
    income: "10.00",
    spending: "0.00",
  }));
  const balances: Balances = { currency: "USD", points, left_out: [], starts_with: null };
  expect(bankFacts(balances, TODAY)).toMatchObject({ balance: null, usual: { other: 0 } });
  expect(bankFacts({ ...balances, points: [] }, TODAY)).toEqual({ balance: null, usual: null });
});

function results(changes: Change[], start = base, months = 12) {
  return {
    today: TODAY,
    current: project(start, [], TODAY, months),
    whatIf: project(start, changes, TODAY, months),
    effect: monthlyEffect(changes, TODAY, months),
    loans: changes.flatMap((change) => {
      const found = loanOf(change);
      return found ? [{ name: change.name, start: change.start, loan: found }] : [];
    }),
  };
}

it("says what would change in plain words", () => {
  const car = readChange(loan({}), "USD").change!;
  expect(describe(results([car]), "USD", "1 year")).toEqual([
    "You'd have $594.04 less per month",
    "That is for an ordinary month, from Feb 2026 on.",
    "Your balance after 1 year would be $4,465.56, instead of $11,000.00.",
    "Car: $5,642.12 of interest in total, paid off in Jan 2031.",
  ]);
  const raise = { ...base, kind: "income", name: "Raise", start: TODAY, before: 0, after: 50 } as const;
  expect(describe(results([raise]), "USD", "1 year")[0]).toBe("You'd have $50.00 more per month");
  const once = readChange(cost({ repeat: "once", amount: "900" }), "USD").change!;
  expect(describe(results([once]), "USD", "1 year")[0]).toBe("You'd have $900.00 less after 1 year");
  expect(describe(results([]), "USD", "1 year")[0]).toBe("Nothing would change in the time shown");
});

it("says when the money would run out, on either path", () => {
  const rent = (amount: string, direction: "in" | "out" = "out") =>
    readChange(cost({ amount, direction }), "USD").change!;
  const line = (change: Change, start = base) =>
    describe(results([change], start), "USD", "1 year").find((text) => text.includes("zero"));
  expect(line(rent("2000"))).toBe(
    "You'd run out of money: the balance drops below zero by May 2026.",
  );
  const sinking = { ...base, spending: 4000 };
  expect(line(rent("1000"), sinking)).toBe(
    "The balance drops below zero by Apr 2026, instead of by Jul 2026.",
  );
  expect(line(rent("1000", "in"), sinking)).toBe(
    "The balance stays above zero. On your current path it drops below by Jul 2026.",
  );
  expect(line(rent("1"), { ...base, spending: 4100 })).toBe(
    "The balance drops below zero by Jun 2026 on both paths.",
  );
});

it("moves goals by what is left over, one after the other", () => {
  const goals = [{ left: "1000.00" }, { left: "500.00" }, { left: "90000.00" }] as Goal[];
  const { current, whatIf } = results([readChange(cost({ amount: "250" }), null).change!]);
  expect(goalDates(goals, 5000, current)).toEqual(["2026-03-10", "2026-04-10", null]);
  expect(goalDates(goals, 5000, whatIf)).toEqual(["2026-05-10", "2026-07-10", null]);
});

it("only calls a goal late when the time shown reaches its date", () => {
  // One year from 2026-01-10.
  const { current } = results([]);
  expect(goalTiming("2026-06-01", "2026-05-10", current)).toBe("in_time");
  expect(goalTiming("2026-05-01", "2026-05-10", current)).toBe("late");
  expect(goalTiming("2027-01-10", null, current)).toBe("late");
  expect(goalTiming("2029-12-01", null, current)).toBe("unknown");
});

it("counts from today when a start has passed, and says so", () => {
  const car = readChange(loan({}), null).loan!;
  expect(paidOff("2020-01-01", car, TODAY)).toBe("2031-01-10");
  expect(startNote("2020-01-01", TODAY, 12)).toContain("counts from today");
  expect(startNote("2028-01-01", TODAY, 12)).toContain("after the time shown");
  expect(startNote("2026-05-01", TODAY, 12)).toBeNull();
});
