import { isoDate, lastDayOf } from "./format";

export type User = { email: string; demo: boolean };

export type Account = {
  id: string;
  name: string;
  mask: string | null;
  type: string;
  subtype: string | null;
  current_balance: string | null;
  currency: string | null;
};

export type ConnectionStatus = "syncing" | "ok" | "needs_reconnect" | "error";

export type Connection = {
  id: string;
  institution_name: string;
  status: ConnectionStatus;
  last_synced_at: string | null;
  accounts: Account[];
};

export type Connections = { provider: "plaid" | "demo"; connections: Connection[] };

export type Transaction = {
  id: string;
  account_id: string;
  account_name: string;
  date: string;
  name: string;
  /** A decimal string. Positive is money out, negative is money in. */
  amount: string;
  currency: string | null;
  /** The user's own category if they picked one, and the bank's otherwise. */
  category: string | null;
  bank_category: string | null;
  pending: boolean;
};

export type TransactionPage = {
  transactions: Transaction[];
  next_date: string | null;
  next_id: string | null;
};

export type MonthSummary = {
  /** The first day of the month. */
  month: string;
  income: string;
  spending: string;
  /** Largest first. An amount is below zero when refunds were larger than purchases. */
  categories: { category: string; amount: string }[];
  not_counted_in: string;
  not_counted_out: string;
  /** What went into savings accounts, minus what came out. Null without such an account. */
  to_savings: string | null;
};

export type Summary = {
  currency: string | null;
  other_currency_count: number;
  /** The first saved transaction, which can be older than the months shown. */
  history_start: string | null;
  /** Oldest first, with no gaps. */
  months: MonthSummary[];
};

export type RecurringItem = {
  name: string;
  category: string;
  amount: string;
  previous_amount: string | null;
  varies: boolean;
  every: string;
  last_date: string;
  next_date: string;
  monthly_cost: string;
};

export type Recurring = { currency: string | null; monthly_total: string; items: RecurringItem[] };

export type BalancePoint = {
  date: string;
  /** Money in bank accounts, and money owed on cards. */
  cash: string;
  owed: string;
  income: string;
  spending: string;
};

export type LeftOut = {
  name: string;
  mask: string | null;
  balance: string | null;
  reason: "type" | "currency" | "history";
};

export type Balances = {
  currency: string | null;
  /** Oldest first, one for each day. */
  points: BalancePoint[];
  left_out: LeftOut[];
  starts_with: string | null;
};

/** A prediction, with the range that most past misses fell in. */
export type Range = { amount: string; low: string; high: string };
export type PastPrediction = { month: string; predicted: string; actual: string };

export type Forecast = {
  currency: string | null;
  full_months: number;
  months_needed: number;
  history_start: string | null;
  starts_with: string | null;
  /** Null and empty until there is enough history. */
  /** Spent this month until now, and what it is likely to reach. */
  spent_so_far: string | null;
  month_end: Range | null;
  past_month_ends: PastPrediction[];
  /** `tested` is how many past predictions the range comes from. */
  months: { month: string; range: Range; bills: string; tested: number }[];
  past_months: PastPrediction[];
  balance: { date: string; range: Range }[];
  balance_typical_error: string | null;
};

export type BillDue = {
  date: string;
  name: string;
  category: string;
  amount: string;
  varies: boolean;
  from_checking: boolean;
};

export type Upcoming = {
  currency: string | null;
  days: number;
  bills: BillDue[];
  payday: { date: string; name: string; amount: string } | null;
  checking: string | null;
  bills_before_payday: string;
  /** Regular payments before payday, each as if it paid off what is owed on the card now. */
  card_payments: { date: string; name: string; amount: string }[];
  owed_on_cards: string;
  left_until_payday: string | null;
};

export type Tip = {
  kind: "price_rise" | "over_budget" | "above_usual" | "large_charge";
  category: string;
  name: string | null;
  date: string | null;
  amount: string;
  compared_with: string;
  difference: string;
  based_on: number;
};

export type TransactionFilter = {
  accountId: string | null;
  search: string;
  category: string | null;
  /** The first day of a month, to show only that month. */
  month: string | null;
};

export type Budget = { category: string; limit: string };

export type Goal = {
  id: string;
  name: string;
  target: string;
  saved: string;
  /** What is still missing. Zero once the goal is reached. */
  left: string;
  reached: boolean;
  /** Null without a date, once the date has passed, and once the goal is reached. */
  monthly_needed: string | null;
  currency: string | null;
  target_date: string | null;
  /** The account whose balance is the amount saved. Null when it is kept by hand. */
  account: { id: string; name: string; mask: string | null } | null;
};

export type GoalAccount = {
  id: string;
  name: string;
  mask: string | null;
  subtype: string | null;
  balance: string;
  currency: string | null;
  /** The goal that already follows this account. */
  goal_id: string | null;
};

export type Goals = { goals: Goal[]; accounts: GoalAccount[] };

export type GoalInput = {
  name: string;
  target: string;
  /** Left out when an account is followed. */
  saved?: string;
  account_id: string | null;
  target_date: string | null;
};

type SavedCommon = { name: string; start: string };
/** Amounts are decimal strings, and null is the number that the loan math works out. */
export type SavedChange =
  | (SavedCommon & {
      kind: "loan";
      price: string | null;
      down: string | null;
      apr: string | null;
      months: number | null;
      payment: string | null;
      running: string;
    })
  | (SavedCommon & { kind: "income"; before: string; after: string })
  | (SavedCommon & {
      kind: "money";
      direction: "in" | "out";
      amount: string;
      repeat: "once" | "month" | "year";
      end: string | null;
    });

export type ScenarioInput = { name: string; changes: SavedChange[] };
export type Scenario = ScenarioInput & { id: string };

/** Null follows the bank data. The last three are yearly, in percent. */
export type SavedAssumptions = {
  balance: string | null;
  income: string | null;
  spending: string | null;
  other: string | null;
  savings_rate: string;
  income_growth: string;
  spending_growth: string;
};

export type WhatIf = { scenarios: Scenario[]; assumptions: SavedAssumptions };

/** Starts the cache key of everything worked out from transactions, so one call reloads it all. */
export const BANK_DATA = "bank-data";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError(0, "Can't reach ClearWorth. Check your connection and try again.");
  });
  const text = await response.text();
  if (!response.ok) throw new ApiError(response.status, errorMessage(text));
  return (text ? JSON.parse(text) : undefined) as T;
}

function errorMessage(text: string): string {
  try {
    const { detail } = JSON.parse(text) as { detail: unknown };
    if (typeof detail === "string") return detail;
    // FastAPI lists validation problems, each with its own message.
    if (Array.isArray(detail)) return detail.map((problem) => problem.msg).join(". ");
  } catch {
    // Not JSON, such as an error page from the proxy.
  }
  return "Something went wrong on our side. Try again in a moment.";
}

/** What the transaction list and the download are both narrowed to. */
function filterQuery(filter: TransactionFilter): URLSearchParams {
  const query = new URLSearchParams();
  if (filter.accountId) query.set("account_id", filter.accountId);
  if (filter.search) query.set("search", filter.search);
  if (filter.category) query.set("category", filter.category);
  if (filter.month) {
    query.set("first_date", filter.month);
    query.set("last_date", lastDayOf(filter.month));
  }
  return query;
}

/** The visitor's own date decides which month is the current one. */
const today = () => `today=${isoDate(new Date())}`;

export const api = {
  /** Adds one to a page's count for today. Nothing about the visitor is sent along. */
  countVisit: (page: string) => request<void>("POST", "/visits", { page }),

  /** Null when nobody is logged in. */
  me: () => request<User | null>("GET", "/auth/me"),
  tryDemo: () => request<User>("POST", "/auth/demo"),
  signUp: (email: string, password: string) =>
    request<User>("POST", "/auth/signup", { email, password }),
  logIn: (email: string, password: string) =>
    request<User>("POST", "/auth/login", { email, password }),
  logOut: () => request<void>("POST", "/auth/logout"),
  deleteAccount: (password: string) => request<void>("POST", "/account/delete", { password }),

  connections: () => request<Connections>("GET", "/connections"),
  linkToken: () => request<{ link_token: string }>("POST", "/connections/link-token"),
  connect: (public_token: string, institution_name: string) =>
    request<{ id: string }>("POST", "/connections", { public_token, institution_name }),
  refresh: (id: string) => request<void>("POST", `/connections/${id}/sync`),
  disconnect: (id: string) => request<void>("DELETE", `/connections/${id}`),

  transactions: (filter: TransactionFilter, after?: TransactionPage) => {
    const query = filterQuery(filter);
    if (after?.next_date && after.next_id) {
      query.set("before_date", after.next_date);
      query.set("before_id", after.next_id);
    }
    return request<TransactionPage>("GET", `/transactions?${query}`);
  },

  exportUrl: (filter: TransactionFilter) => `/api/transactions/export?${filterQuery(filter)}`,
  categories: () => request<{ categories: string[] }>("GET", "/transactions/categories"),
  setCategory: (id: string, category: string | null, whole_merchant: boolean) =>
    request<{ changed: number }>("PUT", `/transactions/${id}/category`, {
      category,
      whole_merchant,
    }),

  summary: () => request<Summary>("GET", `/reports/summary?${today()}`),
  recurring: () => request<Recurring>("GET", `/reports/recurring?${today()}`),
  balances: (accountId: string | null) =>
    request<Balances>(
      "GET",
      `/reports/balances?${today()}${accountId ? `&account_id=${accountId}` : ""}`,
    ),
  forecast: () => request<Forecast>("GET", `/reports/forecast?${today()}`),
  upcoming: () => request<Upcoming>("GET", `/reports/upcoming?${today()}`),
  tips: () => request<{ currency: string | null; tips: Tip[] }>("GET", `/reports/tips?${today()}`),

  budgets: () => request<{ budgets: Budget[]; categories: string[] }>("GET", "/budgets"),
  setBudget: (category: string, limit: string) =>
    request<void>("PUT", `/budgets/${category}`, { limit }),
  removeBudget: (category: string) => request<void>("DELETE", `/budgets/${category}`),

  goals: () => request<Goals>("GET", `/goals?${today()}`),
  addGoal: (goal: GoalInput) => request<Goal>("POST", `/goals?${today()}`, goal),
  changeGoal: (id: string, goal: GoalInput) =>
    request<Goal>("PUT", `/goals/${id}?${today()}`, goal),
  deleteGoal: (id: string) => request<void>("DELETE", `/goals/${id}`),

  whatIf: () => request<WhatIf>("GET", "/what-if"),
  setAssumptions: (assumptions: SavedAssumptions) =>
    request<void>("PUT", "/what-if/assumptions", assumptions),
  addScenario: (scenario: ScenarioInput) =>
    request<Scenario>("POST", "/what-if/scenarios", scenario),
  changeScenario: (id: string, scenario: ScenarioInput) =>
    request<Scenario>("PUT", `/what-if/scenarios/${id}`, scenario),
  deleteScenario: (id: string) => request<void>("DELETE", `/what-if/scenarios/${id}`),
};
