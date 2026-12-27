import { isoDate } from "./format";

export type User = { email: string };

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
  category: string | null;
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
};

export type Summary = {
  currency: string | null;
  other_currency_count: number;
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

export type Budget = { category: string; limit: string };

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

export const api = {
  me: () => request<User>("GET", "/auth/me"),
  signUp: (email: string, password: string) =>
    request<User>("POST", "/auth/signup", { email, password }),
  logIn: (email: string, password: string) =>
    request<User>("POST", "/auth/login", { email, password }),
  logOut: () => request<void>("POST", "/auth/logout"),

  connections: () => request<Connections>("GET", "/connections"),
  linkToken: () => request<{ link_token: string }>("POST", "/connections/link-token"),
  connect: (public_token: string, institution_name: string) =>
    request<{ id: string }>("POST", "/connections", { public_token, institution_name }),
  refresh: (id: string) => request<void>("POST", `/connections/${id}/sync`),
  disconnect: (id: string) => request<void>("DELETE", `/connections/${id}`),

  transactions: (filter: { accountId: string | null; search: string }, after?: TransactionPage) => {
    const query = new URLSearchParams();
    if (filter.accountId) query.set("account_id", filter.accountId);
    if (filter.search) query.set("search", filter.search);
    if (after?.next_date && after.next_id) {
      query.set("before_date", after.next_date);
      query.set("before_id", after.next_id);
    }
    return request<TransactionPage>("GET", `/transactions?${query}`);
  },

  // The visitor's own date decides which month is the current one.
  summary: () => request<Summary>("GET", `/reports/summary?today=${isoDate(new Date())}`),
  recurring: () => request<Recurring>("GET", `/reports/recurring?today=${isoDate(new Date())}`),

  budgets: () => request<{ budgets: Budget[]; categories: string[] }>("GET", "/budgets"),
  setBudget: (category: string, limit: string) =>
    request<void>("PUT", `/budgets/${category}`, { limit }),
  removeBudget: (category: string) => request<void>("DELETE", `/budgets/${category}`),
};
