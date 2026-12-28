/** Works out a loan from whichever numbers are known. No React and no network, so it can be
 * tested by itself. */

export type LoanField = "price" | "down" | "apr" | "months" | "payment";
/** Null is a number that hasn't been given. The APR is in percent. */
export type LoanInput = Record<LoanField, number | null>;

export type Loan = Record<LoanField, number> & {
  /** The price minus the down payment. */
  borrowed: number;
  /** What is paid each month, in order. The last one settles the cents left by rounding. */
  payments: number[];
  interest: number;
  /** The number that was worked out from the others. */
  solved: LoanField | null;
};

export type LoanProblem =
  | { kind: "missing"; fields: LoanField[] }
  | { kind: "invalid"; field: LoanField; message: string }
  /** The payment doesn't cover the first month's interest, so the debt never shrinks. */
  | { kind: "never_paid_off"; monthlyInterest: number }
  | { kind: "too_long" }
  /** All the payments together come to less than what was borrowed. */
  | { kind: "payments_too_small"; total: number; borrowed: number }
  /** The payments would pay off more than the price. */
  | { kind: "payments_too_large"; borrowed: number; price: number }
  /** Every number was given, but they can't all be right. Null where nothing would fit. */
  | { kind: "conflict"; payment: number; months: number | null; apr: number | null };

export type LoanResult = { loan: Loan; problem?: undefined } | { problem: LoanProblem; loan?: undefined };

export const MOST_MONEY = 9_999_999.99;
export const MOST_MONTHS = 480;
export const HIGHEST_APR = 100;

export const LOAN_FIELDS: LoanField[] = ["price", "down", "apr", "months", "payment"];

/** Rounds to the cent. Adding 0 turns -0 into 0, which would print as "-$0.00". */
export const cents = (value: number) => Math.round(value * 100) / 100 + 0;
const rate = (apr: number) => apr / 1200;

/** The most that `payment` can pay off in `months`. */
function borrowable(payment: number, apr: number, months: number): number {
  const r = rate(apr);
  // expm1 and log1p stay exact for rates close to zero.
  return r === 0 ? payment * months : (payment * -Math.expm1(-months * Math.log1p(r))) / r;
}

export function monthlyPayment(borrowed: number, apr: number, months: number): number {
  const payment = cents(borrowed / borrowable(1, apr, months));
  // Over a long, expensive loan, a payment rounded down by part of a cent can leave thousands
  // for the last month.
  const last = schedule(borrowed, apr, months, payment).at(-1)!;
  return last > payment * 1.02 ? cents(payment + 0.01) : payment;
}

function monthsNeeded(borrowed: number, apr: number, payment: number): number {
  const r = rate(apr);
  const exact =
    r === 0 ? borrowed / payment : -Math.log1p((-borrowed * r) / payment) / Math.log1p(r);
  // A payment rounded to the cent misses the real term by a sliver, which isn't another month.
  const nearest = Math.round(exact);
  return Math.max(1, Math.abs(exact - nearest) < 0.02 ? nearest : Math.ceil(exact));
}

/** Null when even the highest rate allowed would need a smaller payment. */
function findApr(borrowed: number, months: number, payment: number): number | null {
  if (borrowable(payment, HIGHEST_APR, months) > borrowed) return null;
  let low = 0;
  let high = HIGHEST_APR;
  // Each pass halves the gap, so this ends far below a hundredth of a percent.
  for (let pass = 0; pass < 60; pass++) {
    const middle = (low + high) / 2;
    if (borrowable(payment, middle, months) > borrowed) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

function schedule(borrowed: number, apr: number, months: number, payment: number): number[] {
  // Whole cents, the way a lender counts, so nothing drifts over 40 years.
  let left = Math.round(borrowed * 100);
  const usual = Math.round(payment * 100);
  const paid: number[] = [];
  while (left > 0) {
    const owed = left + Math.round(left * rate(apr));
    const now = paid.length === months - 1 ? owed : Math.min(owed, usual);
    paid.push(now / 100);
    left = owed - now;
  }
  return paid;
}

const RULES: Record<LoanField, [low: number, high: number, message: string]> = {
  price: [0.01, MOST_MONEY, "Enter a price between $0.01 and $9,999,999.99."],
  down: [0, MOST_MONEY, "Enter a down payment of 0 or more."],
  apr: [0, HIGHEST_APR, "Enter an APR between 0% and 100%."],
  months: [1, MOST_MONTHS, "Enter a term between 1 month and 40 years, in whole months."],
  payment: [0.01, MOST_MONEY, "Enter a monthly payment above 0."],
};

export function solveLoan(input: LoanInput): LoanResult {
  for (const field of LOAN_FIELDS) {
    const value = input[field];
    const [low, high, message] = RULES[field];
    const whole = field !== "months" || Number.isInteger(value);
    if (value !== null && !(value >= low && value <= high && whole)) {
      return { problem: { kind: "invalid", field, message } };
    }
  }
  const { price, down } = input;
  if (price !== null && down !== null && down > price) {
    const message = "The down payment is more than the price.";
    return { problem: { kind: "invalid", field: "down", message } };
  }
  if (price !== null && price === down) {
    // Paid in full, so there is nothing to borrow and the other numbers don't matter.
    const none = { apr: 0, months: 0, payment: 0, borrowed: 0, payments: [], interest: 0 };
    return { loan: { price, down, ...none, solved: null } };
  }
  const missing = LOAN_FIELDS.filter((field) => input[field] === null);
  if (missing.length > 1) return { problem: { kind: "missing", fields: missing } };
  const solved = missing[0] ?? null;

  if (solved === "price" || solved === "down") {
    const borrowed = cents(borrowable(input.payment!, input.apr!, input.months!));
    if (solved === "down" && borrowed > price!) {
      // A payment rounded up to the cent can overshoot by a few cents without being wrong.
      if (borrowed - price! > 0.01 * input.months!) {
        return { problem: { kind: "payments_too_large", borrowed, price: price! } };
      }
      return finish(input, price!, solved, { down: 0 });
    }
    if (solved === "price" && borrowed + down! > MOST_MONEY) {
      return { problem: { kind: "invalid", field: "price", message: RULES.price[2] } };
    }
    return finish(
      input,
      borrowed,
      solved,
      solved === "price" ? { price: cents(borrowed + down!) } : { down: cents(price! - borrowed) },
    );
  }

  const borrowed = cents(price! - down!);
  if (solved === "payment") {
    const payment = monthlyPayment(borrowed, input.apr!, input.months!);
    return finish(input, borrowed, solved, { payment });
  }
  const payment = input.payment!;
  if (solved === "apr") {
    const total = cents(payment * input.months!);
    // Half a cent of rounding in each payment.
    if (total < borrowed - 0.005 * input.months! - 0.001) {
      return { problem: { kind: "payments_too_small", total, borrowed } };
    }
    const apr = total <= borrowed ? 0 : findApr(borrowed, input.months!, payment);
    if (apr === null) {
      const message = "These numbers would need an APR above 100%.";
      return { problem: { kind: "invalid", field: "apr", message } };
    }
    return finish(input, borrowed, solved, { apr });
  }

  const monthlyInterest = cents(borrowed * rate(input.apr!));
  if (payment <= monthlyInterest) return { problem: { kind: "never_paid_off", monthlyInterest } };
  const months = monthsNeeded(borrowed, input.apr!, payment);
  if (solved === "months") {
    if (months > MOST_MONTHS) return { problem: { kind: "too_long" } };
    return finish(input, borrowed, solved, { months });
  }

  const expected = monthlyPayment(borrowed, input.apr!, input.months!);
  // Over a long loan, a payment that is a little too low adds up to thousands at the end.
  const last = schedule(borrowed, input.apr!, input.months!, payment).at(-1)!;
  // People round a payment to the dollar, and lenders round in their own ways.
  if (Math.abs(payment - expected) > Math.max(1, expected * 0.005) || last > payment * 2) {
    const enough = payment * input.months! >= borrowed;
    const apr = enough ? findApr(borrowed, input.months!, payment) : null;
    return {
      problem: {
        kind: "conflict",
        payment: expected,
        months: months > MOST_MONTHS ? null : months,
        apr: apr === null ? null : cents(apr),
      },
    };
  }
  return finish(input, borrowed, null, {});
}

function finish(
  input: LoanInput,
  borrowed: number,
  solved: LoanField | null,
  found: Partial<Record<LoanField, number>>,
): LoanResult {
  const known = { ...input, ...found } as Record<LoanField, number>;
  const payments = schedule(borrowed, known.apr, known.months, known.payment);
  return {
    loan: {
      ...known,
      apr: cents(known.apr),
      months: payments.length,
      borrowed,
      payments,
      interest: cents(payments.reduce((sum, value) => sum + value, 0) - borrowed),
      solved,
    },
  };
}
