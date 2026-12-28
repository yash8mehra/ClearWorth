/** Turns what is typed on the What if page into numbers for the math, and the results into
 * words. No React and no network, so it can be tested by itself. */

import type { Balances, Goal, SavedAssumptions, SavedChange, Scenario, ScenarioInput } from "./api";
import { money, shortMonth } from "./format";
import {
  HIGHEST_APR,
  type Loan,
  LOAN_FIELDS,
  type LoanField,
  type LoanInput,
  type LoanProblem,
  MOST_MONEY,
  MOST_MONTHS,
  solveLoan,
} from "./loan";
import {
  addMonths,
  type Assumptions,
  type Change,
  type MonthlyEffect,
  type Projection,
  stepOf,
  type Usual,
  usualMonth,
} from "./whatif";

/** Drafts hold text exactly as it was typed, so a half-finished number is never lost. */
type DraftCommon = { key: number; name: string; start: string };
export type DraftLoan = DraftCommon & { kind: "loan"; running: string } & Record<LoanField, string>;
export type DraftIncome = DraftCommon & { kind: "income"; before: string; after: string };
export type DraftMoney = DraftCommon & {
  kind: "money";
  direction: "in" | "out";
  amount: string;
  repeat: "once" | "month" | "year";
  end: string;
};
export type DraftChange = DraftLoan | DraftIncome | DraftMoney;
export type DraftAssumptions = Record<keyof SavedAssumptions, string>;
/** Without an id, it hasn't been saved yet. */
export type DraftScenario = { id: string | null; name: string; changes: DraftChange[] };

export const EMPTY_SCENARIO: DraftScenario = { id: null, name: "", changes: [] };

let lastKey = 0;
const nextKey = () => ++lastKey;

export function newChange(kind: Change["kind"], today: string, income: number | null): DraftChange {
  const common = { key: nextKey(), start: today };
  if (kind === "loan") {
    const numbers = { price: "", down: "0", apr: "", months: "", payment: "", running: "0" };
    return { ...common, kind, name: "Car", ...numbers };
  }
  if (kind === "income") {
    return { ...common, kind, name: "New job", before: income?.toFixed(2) ?? "", after: "" };
  }
  const usual = { direction: "out", repeat: "month" } as const;
  return { ...common, kind, name: "New cost", ...usual, amount: "", end: "" };
}

export function draftOf(scenario: Scenario): DraftScenario {
  return {
    id: scenario.id,
    name: scenario.name,
    changes: scenario.changes.map((change): DraftChange => {
      const key = nextKey();
      if (change.kind === "income") return { ...change, key };
      if (change.kind === "money") return { ...change, key, end: change.end ?? "" };
      return {
        ...change,
        key,
        price: change.price ?? "",
        down: change.down ?? "",
        apr: change.apr ?? "",
        months: change.months?.toString() ?? "",
        payment: change.payment ?? "",
      };
    }),
  };
}

export function draftAssumptions(saved: SavedAssumptions): DraftAssumptions {
  const rate = (value: string) => String(Number(value));
  return {
    balance: saved.balance ?? "",
    income: saved.income ?? "",
    spending: saved.spending ?? "",
    other: saved.other ?? "",
    savings_rate: rate(saved.savings_rate),
    income_growth: rate(saved.income_growth),
    spending_growth: rate(saved.spending_growth),
  };
}

/** Two drafts are the same when they say the same, whatever their keys. */
export function sameDraft(a: DraftScenario, b: DraftScenario): boolean {
  const text = (draft: DraftScenario) =>
    JSON.stringify([
      draft.name,
      draft.changes.map((change) => Object.entries({ ...change, key: 0 }).sort()),
    ]);
  return text(a) === text(b);
}

/** Plain digits, or commas in the places where thousands go. "30,5" is refused, because it
 * could mean two things. */
const NUMBER = /^-?(\d{1,3}(,\d{3})+(\.\d*)?|\d+(\.\d*)?|\.\d+)$/;

/** Null when nothing is typed, and NaN when it isn't a number. */
export function readNumber(text: string): number | null {
  const trimmed = text.replace(/[$%\s]/g, "");
  if (!trimmed) return null;
  return NUMBER.test(trimmed) ? Number(trimmed.replaceAll(",", "")) + 0 : NaN;
}

const plain = (text: string) => String(readNumber(text));
const decimals = (text: string) => text.replace(/[$%\s]/g, "").split(".")[1]?.length ?? 0;

/** What is wrong with an amount, or undefined. Nothing typed isn't wrong yet. */
function amountProblem(text: string, low = 0, high = MOST_MONEY, places = 2): string | undefined {
  const value = readNumber(text);
  if (value === null) return undefined;
  if (Number.isNaN(value)) return "Enter a number, such as 1250 or 1,250.50.";
  if (decimals(text) > places) return `Use at most ${places} decimals.`;
  if (value < low) return low === 0 ? "Enter 0 or more." : `Enter ${low} or more.`;
  if (value > high) return `Enter ${high.toLocaleString("en-US")} or less.`;
  return undefined;
}

export type ReadChange = {
  /** Ready for the math. Missing while something is empty or wrong. */
  change?: Change;
  loan?: Loan;
  /** What is wrong, by field. */
  problems: Record<string, string>;
  /** About the change as a whole. `wrong` is false when it only isn't finished. */
  message?: { text: string; wrong: boolean };
  /** The payment that would fit, when the typed one contradicts the rest. */
  fittingPayment?: number;
};

const FIELD_NAMES: Record<LoanField, string> = {
  price: "price",
  down: "down payment",
  apr: "APR",
  months: "term",
  payment: "monthly payment",
};

const list = (words: string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

function loanMessage(problem: LoanProblem, typed: LoanInput, currency: string | null) {
  const show = (value: number) => money(value, currency);
  const wrong = (text: string) => ({ text, wrong: true });
  switch (problem.kind) {
    case "missing":
      return {
        text: `Fill in all but one of these: ${list(problem.fields.map((field) => FIELD_NAMES[field]))}. The last one is worked out for you.`,
        wrong: false,
      };
    case "invalid":
      return undefined;
    case "never_paid_off":
      return wrong(
        `A payment of ${show(typed.payment!)} would never pay this loan off. The interest alone is ${show(problem.monthlyInterest)} in the first month.`,
      );
    case "too_long":
      return wrong("At this payment, the loan would take more than 40 years to pay off.");
    case "payments_too_small":
      return wrong(
        `All the payments together come to ${show(problem.total)}, which is less than the ${show(problem.borrowed)} you would borrow. Raise the payment or the term.`,
      );
    case "payments_too_large":
      return wrong(
        `These payments would pay off a loan of ${show(problem.borrowed)}, which is more than the price of ${show(problem.price)}.`,
      );
    case "conflict": {
      const fits = [
        problem.months !== null && `take ${months(problem.months)}`,
        problem.apr !== null && `mean an APR of ${problem.apr}%`,
      ].filter((text) => text !== false);
      return wrong(
        `These numbers contradict each other. With this APR and term, the payment would be ${show(problem.payment)}.` +
          (fits.length > 0
            ? ` Paying ${show(typed.payment!)} instead would ${fits.join(" or ")}.`
            : ""),
      );
    }
  }
}

/** "72 months (6 years)" */
export function months(count: number): string {
  const text = count === 1 ? "1 month" : `${count} months`;
  if (count < 12 || count % 12) return text;
  return `${text} (${count === 12 ? "1 year" : `${count / 12} years`})`;
}

export const EARLIEST = "2000-01-01";
export const LATEST = "2199-12-31";

export function readChange(draft: DraftChange, currency: string | null): ReadChange {
  const problems: Record<string, string> = {};
  const check = (field: string, problem: string | undefined) => {
    if (problem) problems[field] = problem;
  };
  const name = draft.name.trim();
  if (!name) check("name", "Give it a name.");
  // A date is empty until all of it is typed.
  if (!draft.start) check("start", "Pick a date.");
  else if (draft.start < EARLIEST || draft.start > LATEST) {
    check("start", "Pick a date between 2000 and 2199.");
  }
  const common = { name, start: draft.start };
  const unfinished = (text: string): ReadChange => ({ problems, message: { text, wrong: false } });
  const broken = () => Object.keys(problems).length > 0;

  if (draft.kind === "income") {
    check("before", amountProblem(draft.before));
    check("after", amountProblem(draft.after));
    const [before, after] = [readNumber(draft.before), readNumber(draft.after)];
    if (broken()) return { problems };
    if (before === null || after === null) {
      return unfinished("Fill in what you take home in a month, before and after.");
    }
    return { problems, change: { ...common, kind: "income", before, after } };
  }

  if (draft.kind === "money") {
    check("amount", amountProblem(draft.amount));
    const amount = readNumber(draft.amount);
    if (amount === 0) check("amount", "Enter an amount above 0.");
    const end = draft.repeat === "once" ? null : draft.end || null;
    if (end && draft.start && end < draft.start) check("end", "This is before it starts.");
    else if (end && end > LATEST) check("end", "Pick a date before 2200.");
    if (broken()) return { problems };
    if (amount === null) return unfinished("Fill in the amount.");
    const { direction, repeat } = draft;
    return { problems, change: { ...common, kind: "money", direction, repeat, amount, end } };
  }

  check("price", amountProblem(draft.price));
  check("down", amountProblem(draft.down));
  check("apr", amountProblem(draft.apr, 0, HIGHEST_APR, 3));
  check("payment", amountProblem(draft.payment));
  check("running", amountProblem(draft.running));
  const term = readNumber(draft.months);
  if (term !== null && !(Number.isInteger(term) && term >= 1 && term <= MOST_MONTHS)) {
    check("months", `Enter whole months, from 1 to ${MOST_MONTHS}.`);
  }
  if (broken()) return { problems };
  const typed = Object.fromEntries(
    LOAN_FIELDS.map((field) => [field, readNumber(draft[field])]),
  ) as LoanInput;
  const { loan, problem } = solveLoan(typed);
  if (problem) {
    if (problem.kind === "invalid") check(problem.field, problem.message);
    return {
      problems,
      message: loanMessage(problem, typed, currency),
      fittingPayment: problem.kind === "conflict" ? problem.payment : undefined,
    };
  }
  const running = readNumber(draft.running) ?? 0;
  return { problems, loan, change: { ...common, kind: "loan", ...typed, running } };
}

/** The form the server keeps. Only for changes that `readChange` found nothing wrong with. */
export function inputOf(draft: DraftScenario): ScenarioInput {
  const optional = (text: string) => (readNumber(text) === null ? null : plain(text));
  return {
    name: draft.name.trim(),
    changes: draft.changes.map((change): SavedChange => {
      const common = { name: change.name.trim(), start: change.start };
      if (change.kind === "income") {
        const { kind, before, after } = change;
        return { ...common, kind, before: plain(before), after: plain(after) };
      }
      if (change.kind === "money") {
        const { kind, direction, repeat } = change;
        const end = repeat === "once" ? null : change.end || null;
        return { ...common, kind, direction, repeat, amount: plain(change.amount), end };
      }
      return {
        ...common,
        kind: "loan",
        price: optional(change.price),
        down: optional(change.down),
        apr: optional(change.apr),
        months: readNumber(change.months),
        payment: optional(change.payment),
        running: optional(change.running) ?? "0",
      };
    }),
  };
}

export type BankFacts = { balance: number | null; usual: Usual | null };

/** What the bank data says about today's balance and an ordinary month. */
export function bankFacts(balances: Balances, today: string): BankFacts {
  const usual = usualMonth(balances.points, today);
  // Without an account that has a balance, every day is zero, which isn't a real balance.
  const last = balances.points.findLast(() => true);
  const known = balances.points.some(({ cash, owed }) => Number(cash) !== 0 || Number(owed) !== 0);
  if (!last || !known) return { balance: null, usual: usual && { ...usual, other: 0 } };
  return { balance: Math.round((Number(last.cash) - Number(last.owed)) * 100) / 100, usual };
}

export type ReadAssumptions = {
  values?: Assumptions;
  problems: Partial<Record<keyof DraftAssumptions, string>>;
  /** Amounts that neither the bank nor the visitor has given. */
  missing: string[];
};

export function readAssumptions(draft: DraftAssumptions, bank: BankFacts): ReadAssumptions {
  const checks: Record<keyof DraftAssumptions, string | undefined> = {
    balance: amountProblem(draft.balance, -MOST_MONEY),
    income: amountProblem(draft.income),
    spending: amountProblem(draft.spending),
    other: amountProblem(draft.other, -MOST_MONEY),
    savings_rate: amountProblem(draft.savings_rate, 0, 100, 3),
    income_growth: amountProblem(draft.income_growth, -50, 50, 3),
    spending_growth: amountProblem(draft.spending_growth, -50, 50, 3),
  };
  const problems = Object.fromEntries(Object.entries(checks).filter(([, problem]) => problem));
  const balance = readNumber(draft.balance) ?? bank.balance;
  const income = readNumber(draft.income) ?? bank.usual?.income ?? null;
  const spending = readNumber(draft.spending) ?? bank.usual?.spending ?? null;
  const missing = [
    balance === null && "balance",
    income === null && "monthly income",
    spending === null && "monthly spending",
  ].filter((name) => name !== false);
  if (Object.keys(problems).length > 0 || balance === null || income === null || spending === null) {
    return { problems, missing };
  }
  return {
    problems,
    missing,
    values: {
      balance,
      income,
      spending,
      other: readNumber(draft.other) ?? bank.usual?.other ?? 0,
      savingsRate: readNumber(draft.savings_rate) ?? 0,
      incomeGrowth: readNumber(draft.income_growth) ?? 0,
      spendingGrowth: readNumber(draft.spending_growth) ?? 0,
    },
  };
}

export function assumptionsInput(draft: DraftAssumptions): SavedAssumptions {
  const optional = (text: string) => (readNumber(text) === null ? null : plain(text));
  return {
    balance: optional(draft.balance),
    income: optional(draft.income),
    spending: optional(draft.spending),
    other: optional(draft.other),
    savings_rate: optional(draft.savings_rate) ?? "0",
    income_growth: optional(draft.income_growth) ?? "0",
    spending_growth: optional(draft.spending_growth) ?? "0",
  };
}

/** The last day of the step in which each open goal could be reached, or null when that isn't
 * within the projection. Assumes that everything left over from today on goes to the goals, one
 * after the other in the order given. */
export function goalDates(goals: Goal[], start: number, { steps }: Projection): (string | null)[] {
  let needed = 0;
  return goals.map((goal) => {
    needed += Math.round(Number(goal.left) * 100);
    const step = steps.find(({ balance }) => Math.round((balance - start) * 100) >= needed);
    return step?.date ?? null;
  });
}

/** Whether a goal is reached by the date picked for it. Unknown when the projection ends before
 * that date without reaching it. */
export function goalTiming(
  picked: string,
  reached: string | null,
  { steps }: Projection,
): "in_time" | "late" | "unknown" {
  if (reached !== null) return reached > picked ? "late" : "in_time";
  return picked > steps.at(-1)!.date ? "unknown" : "late";
}

/** When a loan is paid off, counted from its start or from today if that has passed. */
export function paidOff(start: string, loan: Loan, today: string): string {
  return addMonths(start < today ? today : start, loan.payments.length);
}

export type Results = {
  today: string;
  current: Projection;
  whatIf: Projection;
  effect: MonthlyEffect | null;
  loans: { name: string; start: string; loan: Loan }[];
};

/** The results in a few plain sentences. The first one is the headline. */
export function describe(results: Results, currency: string | null, years: string): string[] {
  const { today, current, whatIf, effect, loans } = results;
  const show = (value: number) => money(Math.abs(value), currency);
  const month = (date: string) => shortMonth(date, true);
  const end = whatIf.steps.at(-1)!;
  const difference = Math.round((end.balance - current.steps.at(-1)!.balance) * 100) / 100;
  const lines: string[] = [];

  if (effect && effect.amount !== 0) {
    lines.push(`You'd have ${show(effect.amount)} ${effect.amount < 0 ? "less" : "more"} per month`);
  } else if (difference !== 0) {
    lines.push(`You'd have ${show(difference)} ${difference < 0 ? "less" : "more"} after ${years}`);
  } else {
    lines.push("Nothing would change in the time shown");
  }

  if (effect && effect.amount !== 0 && effect.step > 0) {
    lines.push(`That is for an ordinary month, from ${month(addMonths(today, effect.step))} on.`);
  }
  const signed = (value: number) => money(value, currency);
  lines.push(
    difference === 0
      ? `Your balance after ${years} would be ${signed(end.balance)} either way.`
      : `Your balance after ${years} would be ${signed(end.balance)}, instead of ${signed(current.steps.at(-1)!.balance)}.`,
  );

  const [now, then] = [current.firstNegative, whatIf.firstNegative];
  if (then !== null) {
    const date = month(whatIf.steps[then]!.date);
    if (now === null) lines.push(`You'd run out of money: the balance drops below zero by ${date}.`);
    else if (now === then) lines.push(`The balance drops below zero by ${date} on both paths.`);
    else {
      lines.push(
        `The balance drops below zero by ${date}, instead of by ${month(current.steps[now]!.date)}.`,
      );
    }
  } else if (now !== null) {
    lines.push(
      `The balance stays above zero. On your current path it drops below by ${month(current.steps[now]!.date)}.`,
    );
  }

  for (const { name, start, loan } of loans) {
    if (loan.borrowed === 0) continue;
    lines.push(
      `${name}: ${show(loan.interest)} of interest in total, paid off in ${month(paidOff(start, loan, today))}.`,
    );
  }
  return lines;
}

/** Things worth knowing about when a change starts. */
export function startNote(start: string, today: string, months: number): string | null {
  if (!start) return null;
  if (start < today) return "This date has passed, so it counts from today.";
  if (stepOf(start, today) >= months) return "This starts after the time shown in the graph.";
  return null;
}
