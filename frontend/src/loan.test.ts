import { describe, expect, it } from "vitest";

import { type LoanInput, solveLoan } from "./loan";

const input = (over: Partial<LoanInput> = {}): LoanInput => ({
  price: 30000,
  down: 0,
  apr: 7,
  months: 60,
  payment: null,
  ...over,
});
const solve = (over: Partial<LoanInput> = {}) => {
  const result = solveLoan(input(over));
  if (!result.loan) throw new Error(JSON.stringify(result.problem));
  return result.loan;
};

// Worked out separately in Python with 60-digit decimals: the payment found by trial from the
// month-by-month definition of a loan, then paid off in whole cents.
it.each([
  [30000, 7, 60, 594.04, 5642.12, 593.76],
  [25000, 6.5, 72, 420.25, 5257.82, 420.07],
  [18000, 0, 36, 500, 0, 500],
  [10000, 0, 36, 277.78, 0, 277.7],
  [200000, 6, 360, 1199.1, 231677.04, 1200.14],
  [500, 29.99, 12, 48.74, 84.89, 48.75],
  [30000, 0.01, 60, 500.13, 7.65, 499.98],
])("matches %d at %d%% over %d months", (price, apr, months, payment, interest, last) => {
  const loan = solve({ price, apr, months });
  expect(loan.payment).toBe(payment);
  expect(loan.interest).toBe(interest);
  expect(loan.payments).toHaveLength(months);
  expect(loan.payments.at(-1)).toBe(last);
  expect(loan.solved).toBe("payment");
});

describe("works out whichever number is missing", () => {
  const all = { price: 30000, down: 4000, apr: 7, months: 60, payment: 514.83 };
  it.each(["price", "down", "apr", "months", "payment"] as const)("%s", (field) => {
    const loan = solve({ ...all, [field]: null });
    expect(loan.solved).toBe(field);
    expect(Math.abs(loan[field] - all[field])).toBeLessThan(field === "months" ? 0.1 : 0.5);
  });

  it("finds the APR, including 0%", () => {
    expect(solve({ apr: null, payment: 594.04 }).apr).toBe(7);
    expect(solve({ price: 10000, apr: null, months: 36, payment: 277.78 }).apr).toBe(0);
    expect(solve({ price: 18000, apr: null, months: 36, payment: 500 }).apr).toBe(0);
  });

  it("finds the term, with a smaller last payment when it doesn't divide evenly", () => {
    const loan = solve({ price: 1000, apr: 0, months: null, payment: 300 });
    expect(loan.payments).toEqual([300, 300, 300, 100]);
    expect(solve({ price: 200000, apr: 6, months: null, payment: 1199.1 }).months).toBe(360);
  });
});

it("always pays back exactly what was borrowed plus the interest", () => {
  for (const apr of [0, 0.01, 3.9, 24, 100]) {
    for (const months of [1, 2, 59, 480]) {
      for (const price of [0.05, 999.99, 30000, 9_999_999.99]) {
        const { payments, borrowed, interest, payment } = solve({ price, apr, months });
        const total = payments.reduce((sum, value) => sum + value, 0);
        expect(total).toBeCloseTo(borrowed + interest, 1);
        expect(interest).toBeGreaterThanOrEqual(0);
        expect(Math.min(...payments)).toBeGreaterThan(0);
        // No surprise at the end from rounding.
        expect(payments.at(-1)).toBeLessThanOrEqual(payment * 1.02 + 0.01);
      }
    }
  }
});

it("needs no loan when it is paid in full", () => {
  const loan = solve({ down: 30000, apr: null, months: null });
  expect(loan).toMatchObject({ borrowed: 0, interest: 0, payments: [] });
});

describe("says what is wrong", () => {
  const problem = (over: Partial<LoanInput>) => solveLoan(input(over)).problem;

  it("asks for what is missing", () => {
    expect(problem({ apr: null })).toEqual({ kind: "missing", fields: ["apr", "payment"] });
  });

  it("flags a payment that only covers the interest", () => {
    // 7% of 30,000 is 2,100 a year, so 175 a month.
    const flagged = { kind: "never_paid_off", monthlyInterest: 175 };
    expect(problem({ months: null, payment: 175 })).toEqual(flagged);
    expect(problem({ payment: 100 })).toEqual(flagged);
    expect(solve({ months: null, payment: 215 }).payments.length).toBeLessThanOrEqual(480);
    expect(problem({ months: null, payment: 175.5 })).toEqual({ kind: "too_long" });
  });

  it("flags numbers that contradict each other, and says what would fit", () => {
    expect(problem({ payment: 450 })).toEqual({
      kind: "conflict",
      payment: 594.04,
      months: 85,
      apr: null,
    });
    expect(problem({ payment: 650 })).toMatchObject({ kind: "conflict", months: 54, apr: 10.85 });
  });

  it("accepts a payment rounded to the dollar", () => {
    expect(solve({ payment: 594 }).payments).toHaveLength(60);
    expect(solve({ payment: 595 }).payments).toHaveLength(60);
  });

  it("flags a payment that is close, but leaves a huge last one", () => {
    const house = { price: 300000, months: 360 };
    expect(problem({ ...house, payment: 1986 })).toMatchObject({ kind: "conflict", payment: 1995.91 });
    expect(solve({ ...house, payment: 1995 }).payments.at(-1)).toBe(3102.44);
  });

  it("flags payments that don't add up to the loan, or add up to too much", () => {
    expect(problem({ apr: null, payment: 400 })).toEqual({
      kind: "payments_too_small",
      total: 24000,
      borrowed: 30000,
    });
    expect(problem({ down: null, payment: 900 })).toMatchObject({ kind: "payments_too_large" });
  });

  it.each<[Partial<LoanInput>, string]>([
    [{ price: 0 }, "price"],
    [{ price: -5 }, "price"],
    [{ price: 1e12 }, "price"],
    [{ price: Number.NaN }, "price"],
    [{ price: Number.POSITIVE_INFINITY }, "price"],
    [{ down: -1 }, "down"],
    [{ down: 30001 }, "down"],
    [{ apr: -1 }, "apr"],
    [{ apr: 101 }, "apr"],
    [{ months: 0 }, "months"],
    [{ months: 12.5 }, "months"],
    [{ months: 481 }, "months"],
    [{ months: null, payment: 0 }, "payment"],
    [{ price: null, payment: 9_999_999, months: 480 }, "price"],
  ])("rejects %o", (over, field) => {
    expect(problem(over)).toMatchObject({ kind: "invalid", field });
  });
});
