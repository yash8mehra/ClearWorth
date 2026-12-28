import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PlaidLinkOnSuccessMetadata, PlaidLinkOptions } from "react-plaid-link";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

import type {
  Account,
  Balances,
  Budget,
  Connection,
  Forecast,
  Goal,
  ImportInput,
  ImportResult,
  Recurring,
  Scenario,
  Summary,
  Tip,
  ToCheck,
  Transaction,
  Upcoming,
} from "./api";
import { App } from "./App";
// The app loads this after logging in. Loading it here keeps that wait out of the first test.
import "./HomePage";
import "./LandingPage";

// Plaid's sign-in window, for someone who picks a bank right away.
vi.mock("react-plaid-link", () => ({
  usePlaidLink: ({ onSuccess }: PlaidLinkOptions) => ({
    ready: true,
    open: () =>
      onSuccess("public", { institution: { name: "Sample Bank" } } as PlaidLinkOnSuccessMetadata),
  }),
}));

const checking = {
  id: "acc",
  name: "Everyday Checking",
  bank_name: "Everyday Checking",
  purpose: "personal" as const,
  institution: null,
  mask: "4821",
  type: "depository",
  subtype: "checking",
  current_balance: "3184.27",
  balance_date: null,
  transactions: 1,
  first_date: "2026-01-02",
  last_date: "2026-01-02",
  currency: "USD",
};
const pay: Transaction = {
  id: "t1",
  account_id: "acc",
  account_name: "Everyday Checking",
  date: "2026-01-02",
  name: "Lakeside Studio Payroll",
  amount: "-1840.00",
  currency: "USD",
  category: "INCOME",
  bank_category: "INCOME",
  pending: false,
  kind: "income",
  description: null,
  paid_from: null,
  match: null,
};

const month = (name: string, income: string, spending: string, food: string) => ({
  month: name,
  income,
  spending,
  categories: [
    { category: "RENT_AND_UTILITIES", amount: "900.00" },
    { category: "FOOD_AND_DRINK", amount: food },
  ],
  not_counted_in: "0.00",
  not_counted_out: name === "2026-01-01" ? "75.00" : "0.00",
  to_savings: "75.00",
  accounts: [
    {
      account_id: "acc",
      income,
      spending,
      not_counted_in: "0.00",
      not_counted_out: name === "2026-01-01" ? "75.00" : "0.00",
    },
  ],
});
const summary: Summary = {
  currency: "USD",
  other_currency_count: 0,
  history_start: "2025-12-09",
  months: [
    month("2025-12-01", "1000.00", "1100.00", "200.00"),
    month("2026-01-01", "1840.00", "1320.50", "420.50"),
  ],
};
const recurring: Recurring = {
  currency: "USD",
  monthly_total: "17.99",
  items: [
    {
      name: "Streamly",
      category: "ENTERTAINMENT",
      amount: "17.99",
      previous_amount: "15.99",
      varies: false,
      every: "month",
      last_date: "2026-01-05",
      next_date: "2999-02-05",
      monthly_cost: "17.99",
    },
  ],
};

const balances: Balances = {
  currency: "USD",
  points: Array.from({ length: 40 }, (_, n) => ({
    date: new Date(Date.UTC(2025, 11, 1 + n)).toISOString().slice(0, 10),
    cash: String(1000 + n * 10),
    owed: "100.00",
    income: n === 39 ? "40.00" : "0.00",
    spending: n === 39 ? "30.00" : "0.00",
  })),
  left_out: [{ account_id: "old", name: "Old Savings", mask: "1111", balance: "5.00", reason: "history" }],
  starts_with: null,
};
const importResult: ImportResult = {
  institution: null,
  first_date: "2026-01-01",
  last_date: "2026-02-01",
  added: 0,
  already_here: 2,
  changed: 0,
  removed: 0,
  flipped: false,
  day_first: null,
  dates_unclear: false,
  left_out: [],
  currency: "USD",
  money_in: "0.00",
  money_out: "0.00",
  balance: null,
  balance_date: null,
  transfers: 0,
  duplicates: 0,
  to_check: 0,
  same_as: null,
};
const range = (amount: number) => ({
  amount: `${amount}.00`,
  low: `${amount - 100}.00`,
  high: `${amount + 100}.00`,
});
const forecast: Forecast = {
  currency: "USD",
  full_months: 8,
  months_needed: 7,
  history_start: "2025-05-01",
  starts_with: null,
  spent_so_far: "600.00",
  month_end: range(1500),
  past_month_ends: [{ month: "2025-12-01", predicted: "1050.00", actual: "1100.00" }],
  months: ["2026-02-01", "2026-03-01", "2026-04-01"].map((name) => ({
    month: name,
    range: range(1400),
    bills: "900.00",
    tested: 2,
  })),
  past_months: [
    { month: "2025-11-01", predicted: "1000.00", actual: "1200.00" },
    { month: "2025-12-01", predicted: "1200.00", actual: "1100.00" },
  ],
  balance: [{ date: "2026-01-10", range: range(1300) }],
  balance_typical_error: "80.00",
};
const upcoming: Upcoming = {
  currency: "USD",
  days: 30,
  bills: [
    {
      date: "2999-02-01",
      name: "Maple Street Apartments",
      category: "RENT_AND_UTILITIES",
      amount: "1250.00",
      varies: false,
      from_checking: true,
    },
  ],
  payday: { date: "2999-02-15", name: "Lakeside Studio Payroll", amount: "1840.00" },
  checking: "3184.27",
  bills_before_payday: "1250.00",
  card_payments: [{ date: "2999-02-03", name: "Rewards Card", amount: "400.00" }],
  owed_on_cards: "470.00",
  left_until_payday: "1534.27",
};
const tips: Tip[] = [
  {
    kind: "price_rise",
    category: "ENTERTAINMENT",
    name: "Streamly",
    date: "2026-01-05",
    amount: "17.99",
    compared_with: "15.99",
    difference: "24.00",
    based_on: 9,
  },
];

const trip: Goal = {
  id: "trip",
  name: "Summer trip",
  target: "2400.00",
  saved: "950.00",
  left: "1450.00",
  reached: false,
  monthly_needed: "290.00",
  currency: "USD",
  target_date: "2199-06-01",
  account: null,
};
const laptop: Goal = {
  ...trip,
  id: "laptop",
  name: "New laptop",
  target: "1200.00",
  saved: "1250.00",
  left: "0.00",
  reached: true,
  monthly_needed: null,
  target_date: null,
};
const savings = {
  id: "sav",
  name: "Rainy Day Savings",
  mask: "9054",
  subtype: "savings",
  balance: "4200.00",
  currency: "USD",
  goal_id: null,
};

/** A small stand-in for the API that remembers the login and the connected bank. */
function fakeApi({
  loggedIn = false,
  connected = false,
  canConnect = true,
  status = "ok" as Connection["status"],
  historyStart = "2025-12-09",
  prediction = forecast,
  report = summary,
  goals = [] as Goal[],
  scenarios = [] as Scenario[],
  ownAccounts = [] as Account[],
  toCheck = { matches: [], unpaired: [], same_accounts: [] } as ToCheck,
  balanceReport = balances,
  imported = {} as Partial<ImportResult>,
  emailVerified = null as boolean | null,
} = {}) {
  let user = loggedIn ? { email: "ana@example.com", email_verified: emailVerified } : null;
  const bank: Connection = {
    id: "bank",
    institution_name: "Sample Bank",
    status,
    last_synced_at: "2026-01-02T12:00:00Z",
    accounts: [checking],
  };
  const connections = connected ? [bank] : [];
  let budgets: Budget[] = [{ category: "FOOD_AND_DRINK", limit: "400.00" }];
  let assumptions = {
    balance: null,
    income: null,
    spending: null,
    other: null,
    savings_rate: "0",
    income_growth: "0",
    spending_growth: "0",
  };
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const reply = (code: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status: code });

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.split("?")[0]!;
    // Every page adds to its own count, which is beside the point of these tests.
    if (path === "/api/visits") return reply(204);
    calls.push(`${init.method} ${url}`);
    switch (`${init.method} ${path}`) {
      case "GET /api/auth/me":
        return reply(200, user);
      case "POST /api/auth/login":
        return reply(401, { detail: "That email and password don't match." });
      case "POST /api/auth/signup":
        // Null stands for a copy that sends no email, where signing up also logs in.
        if (emailVerified !== null) return reply(202, null);
        user = { email: JSON.parse(String(init.body)).email, email_verified: null };
        return reply(201, user);
      case "POST /api/auth/confirm":
      case "POST /api/auth/reset": {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        if (body.token !== "good") return reply(400, { detail: "This link has run out." });
        if (path.endsWith("reset")) user = null;
        else if (user) user = { ...user, email_verified: true };
        return reply(204);
      }
      case "POST /api/auth/forgot":
      case "POST /api/account/verify-email":
        return reply(202, null);
      case "POST /api/account/password": {
        const body = JSON.parse(String(init.body));
        return body.current_password === "correct horse battery"
          ? reply(204)
          : reply(403, { detail: "Your current password isn't right. Nothing was changed." });
      }
      case "POST /api/account/delete": {
        const { password } = JSON.parse(String(init.body));
        if (password !== "correct horse battery") {
          return reply(403, { detail: "That password isn't right. Nothing was deleted." });
        }
        user = null;
        return reply(204);
      }
      case "GET /api/connections":
        return reply(200, { can_connect: canConnect, connections, own_accounts: ownAccounts });
      case "POST /api/connections/link-token":
        return reply(200, { link_token: "link" });
      case "POST /api/connections/bank/link-token":
        return reply(200, { link_token: "repair" });
      case "POST /api/connections/bank/sync":
        bank.status = "ok";
        return reply(202);
      case "POST /api/connections":
        connections.push(bank);
        return reply(201, { id: "bank" });
      case "GET /api/transactions":
        return reply(200, {
          transactions: [pay],
          sums: [{ currency: "USD", count: 1, money_in: "1840.00", money_out: "0.00" }],
          next_date: null,
          next_id: null,
        });
      case "POST /api/accounts/studio/import": {
        const body = JSON.parse(String(init.body)) as ImportInput;
        bodies.push(body);
        return reply(200, {
          ...importResult,
          flipped: body.flip ?? false,
          day_first: body.day_first ?? false,
          ...imported,
        });
      }
      case "GET /api/matches":
        return reply(200, toCheck);
      case "GET /api/reports/summary":
        return reply(200, { ...report, history_start: historyStart });
      case "GET /api/reports/recurring":
        return reply(200, recurring);
      case "GET /api/reports/balances":
        return reply(200, balanceReport);
      case "GET /api/reports/forecast":
        return reply(200, prediction);
      case "GET /api/reports/upcoming":
        return reply(200, upcoming);
      case "GET /api/reports/tips":
        return reply(200, { currency: "USD", tips });
      case "GET /api/transactions/categories":
        return reply(200, { categories: ["FOOD_AND_DRINK", "INCOME", "TRANSFER"] });
      case "PUT /api/transactions/t1/category":
        bodies.push(JSON.parse(String(init.body)));
        return reply(200, { changed: 1 });
      case "GET /api/goals":
        return reply(200, { goals, accounts: [savings] });
      case "POST /api/goals": {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        goals = [...goals, { ...trip, ...body, id: "new" }];
        return reply(201, goals.at(-1));
      }
      case "PUT /api/goals/trip":
        return reply(409, { detail: "Another goal already follows that account." });
      case "DELETE /api/goals/trip":
        goals = goals.filter((goal) => goal.id !== "trip");
        return reply(204);
      case "GET /api/what-if":
        return reply(200, { scenarios, assumptions });
      case "PUT /api/what-if/assumptions":
        assumptions = JSON.parse(String(init.body));
        bodies.push(assumptions);
        return reply(204);
      case "POST /api/what-if/scenarios": {
        const body = JSON.parse(String(init.body));
        bodies.push(body);
        scenarios = [...scenarios, { ...body, id: `s${scenarios.length}` }];
        return reply(201, scenarios.at(-1));
      }
      case "DELETE /api/what-if/scenarios/s0":
        scenarios = scenarios.slice(1);
        return reply(204);
      case "GET /api/budgets":
        return reply(200, { budgets, categories: ["FOOD_AND_DRINK", "TRAVEL"] });
      case "PUT /api/budgets/TRAVEL":
        budgets = [...budgets, { category: "TRAVEL", limit: JSON.parse(String(init.body)).limit }];
        return reply(204);
      case "PUT /api/budgets/FOOD_AND_DRINK":
        budgets = [{ category: "FOOD_AND_DRINK", limit: JSON.parse(String(init.body)).limit }];
        return reply(204);
      case "DELETE /api/budgets/FOOD_AND_DRINK":
        budgets = [];
        return reply(204);
      default:
        throw new Error(`Unexpected request: ${init.method} ${url}`);
    }
  });
  return Object.assign(calls, { bodies });
}

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it("goes from sign-up to seeing transactions", async () => {
  fakeApi();
  const user = open("/signup");
  await user.type(await screen.findByLabelText("Email"), "ana@example.com");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  await user.click(await screen.findByRole("button", { name: "Connect a bank" }));

  await user.click(await screen.findByRole("link", { name: "Transactions" }));

  // Look inside the real ledger, because the screen before it shows a sample one.
  const ledger = within(await screen.findByRole("region", { name: "Transactions" }));
  expect(await ledger.findByText("Lakeside Studio Payroll")).toBeVisible();
  expect(ledger.getByText("+$1,840.00")).toBeVisible();
  expect(screen.getByText("$3,184.27")).toBeVisible();
});

it("explains a failed login", async () => {
  fakeApi();
  const user = open("/login");
  await user.type(await screen.findByLabelText("Email"), "ana@example.com");
  await user.type(screen.getByLabelText("Password"), "wrong");
  await user.click(screen.getByRole("button", { name: "Log in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "That email and password don't match.",
  );
});

it("filters by account", async () => {
  const calls = fakeApi({ loggedIn: true, connected: true });
  const user = open("/transactions");
  await user.click(await screen.findByRole("button", { name: /Everyday Checking/ }));
  await vi.waitFor(() => expect(calls).toContain("GET /api/transactions?account_id=acc"));
});

it("signs in again on the same connection when the bank sign-in has expired", async () => {
  const calls = fakeApi({ loggedIn: true, connected: true, status: "needs_reconnect" });
  const user = open("/");
  await user.click(await screen.findByRole("link", { name: "Check Sample Bank" }));
  expect(await screen.findByText(/Sign-in expired/)).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Sign in to Sample Bank again" }));
  expect(await screen.findByText(/^Updated /)).toBeVisible();
  expect(screen.queryByRole("button", { name: "Sign in to Sample Bank again" })).toBeNull();
  expect(calls).toContain("POST /api/connections/bank/sync");
  // That would be a new connection, and Plaid only gives out a few.
  expect(calls).not.toContain("POST /api/connections");
});

it("says that old test data no longer updates, and only offers to disconnect it", async () => {
  fakeApi({ loggedIn: true, connected: true, status: "retired" });
  open("/transactions");
  expect(await screen.findByText(/Test data that no longer updates/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Disconnect Sample Bank" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Refresh Sample Bank" })).toBeNull();
});

it("only offers to connect a bank when that can work", async () => {
  fakeApi({ loggedIn: true, connected: true });
  open("/transactions");
  expect(await screen.findByRole("button", { name: "Connect another bank" })).toBeVisible();

  cleanup();
  fakeApi({ loggedIn: true, connected: true, canConnect: false });
  open("/transactions");
  await screen.findByRole("button", { name: /Everyday Checking/ });
  expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
});

it("sends a new user to their files when no bank can be connected", async () => {
  fakeApi({ loggedIn: true, canConnect: false });
  const user = open("/");
  await user.click(await screen.findByRole("link", { name: "Add an account" }));
  expect(await screen.findByRole("region", { name: "Add an account" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Connect/ })).toBeNull();
});

const region = async (name: string) => within(await screen.findByRole("region", { name }));

it("shows the latest month, and any earlier month you pick", async () => {
  fakeApi({ loggedIn: true, connected: true });
  const user = open("/spending");
  const totals = await region("January 2026");
  expect(totals.getByText("$1,840.00")).toBeVisible();
  expect(totals.getByText("$1,320.50")).toBeVisible();
  expect(totals.getByText("$519.50")).toBeVisible();
  expect(totals.getByText(/\$75\.00 out/)).toBeVisible();
  expect((await region("Spending by category")).getByText("$420.50")).toBeVisible();

  await user.click((await region("Month by month")).getByRole("button", { name: /December 2025/ }));
  expect((await region("December 2025")).getByText("-$100.00")).toBeVisible();
  expect((await region("Spending by category")).getByText("$200.00")).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Next month" }));
  expect(await screen.findByRole("region", { name: "January 2026" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Next month" })).toBeDisabled();
});

it("says the first month is partial only when the history starts in it", async () => {
  fakeApi({ loggedIn: true, connected: true });
  open("/spending");
  expect(await screen.findByText(/first month is partial/)).toBeVisible();

  cleanup();
  fakeApi({ loggedIn: true, connected: true, historyStart: "2024-06-03" });
  open("/spending");
  await region("Month by month");
  expect(screen.queryByText(/first month is partial/)).toBeNull();
});

it("adds and removes budgets, and says when one is over", async () => {
  fakeApi({ loggedIn: true, connected: true });
  const user = open("/spending");
  const budgets = await region("Budgets");
  expect(await budgets.findByText("$20.50 over")).toBeVisible();

  await user.selectOptions(budgets.getByLabelText("Category"), "TRAVEL");
  await user.type(budgets.getByLabelText("Monthly limit"), "250");
  await user.click(budgets.getByRole("button", { name: "Add budget" }));
  expect(await budgets.findByText("$250.00 left")).toBeVisible();

  await user.click(budgets.getByRole("button", { name: "Remove Food and drink budget" }));
  await vi.waitFor(() => expect(budgets.queryByText("$20.50 over")).toBeNull());
});

it("lists recurring bills with price changes and the next date", async () => {
  fakeApi({ loggedIn: true, connected: true });
  open("/spending");
  const bills = await region("Recurring bills");
  expect(await bills.findByText("Streamly")).toBeVisible();
  expect(bills.getByText("Was $15.99")).toBeVisible();
  expect(bills.getByText(/Next Feb 5$/)).toBeVisible();
});

it("shows today's balance, and any other day with the arrow keys", async () => {
  fakeApi({ loggedIn: true, connected: true });
  const user = open("/");
  const graph = await region("Balance");
  // 1,390 in the bank, minus 100 owed on cards.
  expect(await graph.findByText("$1,290.00", { selector: "p" })).toBeVisible();
  expect(graph.getByText(/Not in this graph: Old Savings/)).toBeVisible();

  graph.getByRole("slider").focus();
  await user.keyboard("{ArrowLeft}");
  expect(graph.getByText("Jan 8")).toBeVisible();
  expect(graph.getByText("$1,280.00")).toBeVisible();
  await user.keyboard("{End}");
  expect(graph.getByText("About $1,300")).toBeVisible();
  expect(graph.getByText("$1,200 to $1,400")).toBeVisible();

  await user.click(graph.getByRole("button", { name: "In and out" }));
  expect((await region("Income and spending")).getByText("$40.00 in")).toBeVisible();
});

it("shows what is left until payday and tips with their numbers", async () => {
  fakeApi({ loggedIn: true, connected: true });
  open("/");
  expect(await (await region("Until payday")).findByText("$1,534.27")).toBeVisible();
  const until = await region("Until payday");
  expect(until.getByText("Rewards Card payment")).toBeVisible();
  expect(until.getByText("About $400.00")).toBeVisible();
  expect(until.getByText(/^Counts the \$400\.00 owed on Rewards Card as paid in full/)).toBeVisible();
  expect(until.getByText(/^Another \$70\.00 owed on cards isn't counted/)).toBeVisible();
  const look = await region("Worth a look");
  expect(await look.findByRole("link", { name: "Streamly went up" })).toBeVisible();
  expect(look.getByText("$15.99")).toBeVisible();
  expect(look.getByText(/\$24\.00 more a year/)).toBeVisible();
});

it("shows predictions as ranges, with how far off past ones were", async () => {
  fakeApi({ loggedIn: true, connected: true });
  open("/forecast");
  expect(await screen.findByText("$1,300 to $1,500", { selector: ".big-figure" })).toBeVisible();
  // Off by 200 and 100, so 150 on average, out of 1,150 spent.
  expect((await region("How close it has been")).getByText("$150 (13%)")).toBeVisible();
  // Two tests are too few to speak of 8 in 10.
  expect(screen.getByText(/as wide as the largest miss in 2 past predictions/)).toBeVisible();
  expect(
    screen.getByRole("img", {
      name: "January 2026: $600 so far, likely to end at about $1,500, between $1,400 and $1,600",
    }),
  ).toBeInTheDocument();
});

it("says what is missing instead of predicting from too little history", async () => {
  const short = { ...forecast, full_months: 5, month_end: null, months: [], balance: [] };
  fakeApi({ loggedIn: true, connected: true, prediction: short });
  open("/forecast");
  expect(await screen.findByText(/^2 more full months are needed/)).toBeVisible();
  expect(screen.queryByText(/most likely about/)).toBeNull();
});

it("opens a category's transactions for the month on screen", async () => {
  const calls = fakeApi({ loggedIn: true, connected: true });
  const user = open("/spending");
  const categories = await region("Spending by category");
  await user.click(categories.getByRole("link", { name: /Food and drink/ }));
  await vi.waitFor(() =>
    expect(calls).toContain(
      "GET /api/transactions?category=FOOD_AND_DRINK&first_date=2026-01-01&last_date=2026-01-31",
    ),
  );
  await user.click(screen.getByRole("button", { name: /January 2026/ }));
  await vi.waitFor(() => expect(calls).toContain("GET /api/transactions?category=FOOD_AND_DRINK"));
});

it("changes the category of everything from one merchant", async () => {
  const calls = fakeApi({ loggedIn: true, connected: true });
  const user = open("/transactions");
  await user.click(await screen.findByRole("button", { name: /change the category of Lakeside/ }));
  await user.selectOptions(await screen.findByLabelText(/^Category for/), "TRANSFER");
  await user.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() =>
    expect(calls.bodies).toEqual([{ category: "TRANSFER", whole_merchant: true }]),
  );
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
});

afterEach(() => vi.useRealTimers());

/** Only the date is made up, so that timers keep working. */
function pretendToday(date: string) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${date}T12:00:00`) });
}

it("sums up each period from the same months as the Spending page", async () => {
  pretendToday("2026-01-20");
  fakeApi({ loggedIn: true, connected: true, goals: [trip, laptop] });
  const user = open("/");
  const card = await region("Summary");
  expect(await card.findByText("January 2026 so far")).toBeVisible();
  expect(card.getByText("$1,320.50")).toBeVisible();
  expect(card.getByText("$519.50")).toBeVisible();
  expect(card.getByText(/You kept 28% of your income\. \$75\.00 went into/)).toBeVisible();
  expect(card.getByText(/^Heading for about \$1,500 spent/)).toBeVisible();

  await user.click(card.getByRole("button", { name: "Last month" }));
  expect(card.getByText(/^December 2025\. Your transactions start on Dec 9/)).toBeVisible();
  expect(card.getByText(/You spent \$100\.00 more than came in/)).toBeVisible();
  expect(card.getByText("-$100.00")).toBeVisible();
  // A prediction is only about the month that is still going on.
  expect(card.queryByText(/^Heading for/)).toBeNull();

  await user.click(card.getByRole("button", { name: "12 months" }));
  expect(card.getByText("$2,420.50")).toBeVisible();
  expect(card.getByText("$419.50")).toBeVisible();
  expect(card.getByText("$620.50")).toBeVisible();
  expect(card.getByRole("link", { name: "Food and drink" })).toHaveAttribute(
    "href",
    "/transactions?category=FOOD_AND_DRINK&month=2025-12-01&until=2026-01-01",
  );

  expect(card.getByText("1 of 2 reached.")).toBeVisible();
  expect(card.getByText("39%")).toBeVisible();
  expect(card.getByText("$950.00 of $2,400.00")).toBeVisible();
});

it("reads well in the summary without transactions or goals", async () => {
  fakeApi({ loggedIn: true, connected: true, report: { ...summary, currency: null, months: [] } });
  open("/");
  const card = await region("Summary");
  expect(await card.findByText(/^No transactions in the last 12 months/)).toBeVisible();
  expect(card.queryByRole("button", { name: "Last month" })).toBeNull();
  expect(await card.findByRole("link", { name: "Add a goal" })).toBeVisible();
});

it("says when a period has nothing in it", async () => {
  pretendToday("2026-01-20");
  const report = { ...summary, months: [summary.months[1]!] };
  fakeApi({ loggedIn: true, connected: true, report, historyStart: "2026-01-02" });
  const user = open("/");
  const card = await region("Summary");
  await user.click(await card.findByRole("button", { name: "Last month" }));
  expect(card.getByText(/^Nothing to add up for December 2025\. Your.* start on Jan 2\.$/)).toBeVisible();
});

it("adds a goal that follows an account, without asking for the amount saved", async () => {
  const calls = fakeApi({ loggedIn: true, connected: true });
  const user = open("/goals");
  expect(await screen.findByText("What are you saving for?")).toBeVisible();
  const form = await region("Add a goal");
  await user.type(form.getByLabelText("Name"), "Rainy day");
  await user.type(form.getByLabelText("Target amount"), "9000");
  await user.selectOptions(form.getByLabelText("Amount saved"), "sav");
  expect(form.queryByLabelText("Saved so far")).toBeNull();
  await user.click(form.getByRole("button", { name: "Add goal" }));
  expect(await form.findByText("Added Rainy day.")).toBeVisible();
  expect(calls.bodies).toEqual([
    { name: "Rainy day", target: "9000", account_id: "sav", target_date: null },
  ]);
  expect(screen.queryByText("What are you saving for?")).toBeNull();
  expect(form.getByLabelText("Name")).toHaveValue("");
});

it("shows progress, a reached goal, a failed change, and deletes only after asking", async () => {
  fakeApi({ loggedIn: true, connected: true, goals: [trip, laptop] });
  const user = open("/goals");
  const card = await region("Summer trip");
  expect(card.getByText(/^\$1,450\.00 to go\. That is \$290\.00 a month until Jun 1, 2199\.$/)).toBeVisible();
  const done = await region("New laptop");
  expect(done.getByText("Reached")).toBeVisible();
  expect(done.getByText("You have $50.00 more than you needed.")).toBeVisible();

  await user.click(card.getByRole("button", { name: "Change Summer trip" }));
  const form = await region("Change Summer trip");
  expect(form.getByLabelText("Saved so far")).toHaveValue(950);
  await user.click(form.getByRole("button", { name: "Save" }));
  expect(await form.findByRole("alert")).toHaveTextContent("Another goal already follows");
  await user.click(form.getByRole("button", { name: "Cancel" }));

  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  await user.click(await screen.findByRole("button", { name: "Delete Summer trip" }));
  expect(confirm).toHaveBeenCalled();
  expect(screen.getByRole("region", { name: "Summer trip" })).toBeVisible();
  confirm.mockReturnValue(true);
  await user.click(screen.getByRole("button", { name: "Delete Summer trip" }));
  await vi.waitFor(() => expect(screen.queryByRole("region", { name: "Summer trip" })).toBeNull());
});

it("keeps goals in reach without a bank", async () => {
  fakeApi({ loggedIn: true, goals: [trip] });
  const user = open("/");
  expect(await screen.findByText("$950.00 of $2,400.00")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Spending" })).toBeNull();
  await user.click(screen.getByRole("link", { name: "Goals" }));
  expect(await region("Summer trip")).toBeTruthy();
});

it("asks for what the bank data can't say, then plans a purchase with a loan", async () => {
  // The balances only cover one full month, which is too short for an average.
  const calls = fakeApi({ loggedIn: true, connected: true, goals: [trip] });
  const user = open("/what-if");
  expect(await screen.findByText(/work out your monthly income and monthly spending/)).toBeVisible();
  const label = (name: string) => screen.getByLabelText(name);
  await user.type(label("Income a month"), "3,000");
  await user.type(label("Spending a month"), "2500");
  // 1,290 today, and 500 left over in each of 36 months.
  expect(screen.getAllByText("$19,290.00")[0]).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Buy something with a loan" }));
  await user.type(label("Price"), "30,000");
  await user.type(label("APR, in %"), "7");
  expect(screen.getByText(/^Fill in all but one of these: term and monthly payment/)).toBeVisible();
  await user.type(label("Loan term, in months"), "60");
  expect(screen.getByText("Worked out: $594.04")).toBeVisible();
  expect(screen.getByText("You'd have $594.04 less per month")).toBeVisible();
  expect(screen.getByText(/^You'd run out of money/)).toBeVisible();

  await user.type(label("Monthly payment"), "100");
  expect(screen.getByText(/would never pay this loan off/)).toBeVisible();
  expect(screen.queryByText("You'd have $594.04 less per month")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save scenario" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Finish or remove the changes");
  await user.clear(label("Monthly payment"));
  await user.type(label("Name of this scenario"), "Car");
  await user.click(screen.getByRole("button", { name: "Save scenario" }));
  expect(await screen.findByText("Saved")).toBeVisible();
  expect(calls.bodies.at(-1)).toMatchObject({
    name: "Car",
    changes: [{ kind: "loan", price: "30000", down: "0", apr: "7", months: 60, payment: null }],
  });
  // Nothing but the scenario was sent anywhere.
  expect(calls.filter((call) => !call.startsWith("GET"))).toEqual([
    "POST /api/what-if/scenarios",
  ]);

  await user.click(screen.getByRole("button", { name: "Save assumptions" }));
  await vi.waitFor(() =>
    expect(calls.bodies.at(-1)).toMatchObject({ balance: null, income: "3000", spending: "2500" }),
  );
});

it("keeps an unsaved what-if while visiting another page, and compares saved ones", async () => {
  const job = { kind: "income", name: "New job", start: "2026-01-01" } as const;
  fakeApi({
    loggedIn: true,
    scenarios: [
      { id: "s0", name: "Less pay", changes: [{ ...job, before: "3000", after: "2700" }] },
      { id: "s1", name: "More pay", changes: [{ ...job, before: "3000", after: "3200" }] },
    ],
  });
  const user = open("/what-if");
  await user.type(await screen.findByLabelText("Balance today"), "1000");
  await user.type(screen.getByLabelText("Income a month"), "3000");
  await user.type(screen.getByLabelText("Spending a month"), "2500");
  const compare = within(screen.getByRole("region", { name: "Compare your scenarios" }));
  expect(compare.getByRole("row", { name: /Less pay -\$300.00 \$8,200 \$1,200 \$0/ })).toBeVisible();
  expect(compare.getByRole("row", { name: /More pay \+\$200.00 \$26,200 \$1,700 \$0/ })).toBeVisible();

  await user.click(compare.getByRole("button", { name: "Less pay" }));
  expect(screen.getByText("You'd have $300.00 less per month")).toBeVisible();
  await user.clear(screen.getByLabelText("Take-home pay a month after"));
  await user.type(screen.getByLabelText("Take-home pay a month after"), "2600");
  await user.click(screen.getByRole("link", { name: "Goals" }));
  await user.click(await screen.findByRole("link", { name: "What if" }));
  expect(await screen.findByText("You'd have $400.00 less per month")).toBeVisible();
  expect(screen.getByText("Not saved yet")).toBeVisible();

  // Opening another one asks first, because this one isn't saved.
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
  await user.selectOptions(screen.getByLabelText("Scenario"), "More pay");
  expect(screen.getByText("You'd have $400.00 less per month")).toBeVisible();
  await user.selectOptions(screen.getByLabelText("Scenario"), "More pay");
  expect(screen.getByText("You'd have $200.00 more per month")).toBeVisible();
  await user.selectOptions(screen.getByLabelText("Scenario"), "Less pay");
  await user.click(screen.getByRole("button", { name: "Delete" }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Less pay" })).toBeNull());
  expect(screen.getByText("Build a scenario")).toBeVisible();
  confirm.mockRestore();
});

it("says so when a page doesn't exist, logged in or not", async () => {
  fakeApi();
  open("/no-such-page");
  expect(await screen.findByText("This page drifted off")).toBeVisible();
  expect(screen.getByRole("link", { name: "Log in" })).toBeVisible();

  cleanup();
  fakeApi({ loggedIn: true, connected: true });
  open("/no-such-page");
  expect(await screen.findByText("This page drifted off")).toBeVisible();
  expect(screen.getByRole("link", { name: "Spending" })).toBeVisible();
});

it("sends a page that needs an account to the login", async () => {
  fakeApi();
  open("/spending");
  expect(await screen.findByRole("heading", { name: "Log in" })).toBeVisible();
});

it("opens the legal pages from the footer, and the logo leads home", async () => {
  fakeApi();
  const user = open("/login");
  const footer = within(await screen.findByRole("contentinfo"));
  expect(footer.getByText(`© ${new Date().getFullYear()} ClearWorth`)).toBeVisible();
  await user.click(footer.getByRole("link", { name: "Terms" }));
  expect(screen.getByRole("heading", { name: "Terms and conditions" })).toBeVisible();
  await user.click(screen.getByRole("link", { name: "Privacy" }));
  expect(screen.getByRole("heading", { name: "Privacy policy" })).toBeVisible();
  await user.click(screen.getByRole("link", { name: "ClearWorth" }));
  expect(await screen.findByRole("heading", { name: /^See how deep/ })).toBeVisible();
});

it("confirms a change that was saved", async () => {
  fakeApi({ loggedIn: true, connected: true });
  const user = open("/spending");
  const budgets = await region("Budgets");
  await user.click(await budgets.findByRole("button", { name: "Remove Food and drink budget" }));
  expect(await screen.findByText("Removed the Food and drink budget.")).toBeVisible();
});

it("brings a removed budget back with the same limit", async () => {
  fakeApi({ loggedIn: true, connected: true });
  const user = open("/spending");
  const budgets = await region("Budgets");
  await user.click(await budgets.findByRole("button", { name: "Remove Food and drink budget" }));
  await user.click(await screen.findByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Brought back the Food and drink budget.")).toBeVisible();
  expect(budgets.getByText("$420.50 of $400.00")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("says when a removed budget couldn't be brought back, and lets you try again", async () => {
  fakeApi({ loggedIn: true, connected: true });
  const user = open("/spending");
  const budgets = await region("Budgets");
  await user.click(await budgets.findByRole("button", { name: "Remove Food and drink budget" }));
  const undo = await screen.findByRole("button", { name: "Undo" });
  const working = globalThis.fetch;
  vi.stubGlobal("fetch", async () =>
    new Response(JSON.stringify({ detail: "The server is resting." }), { status: 500 }),
  );
  await user.click(undo);
  expect(await screen.findByText("That wasn't undone. The server is resting.")).toBeVisible();

  vi.stubGlobal("fetch", working);
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(await budgets.findByText("$420.50 of $400.00")).toBeVisible();
});

it("lets a visitor play with the lake", async () => {
  pretendToday("2027-01-10");
  fakeApi();
  const user = open("/");
  const buoy = await screen.findByRole("slider", { name: "Day to look at" });
  expect(buoy).toHaveAttribute("aria-valuetext", "Today, $2,400");
  expect(screen.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login");
  expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup");
  buoy.focus();
  await user.keyboard("{ArrowRight}");
  expect(buoy).toHaveAttribute("aria-valuenow", "1");
  expect(screen.getByText(/in six months/)).toBeVisible();

  fireEvent.change(screen.getByRole("slider", { name: /^Each paycheck/ }), { target: { value: 0 } });
  expect(screen.getByText(/^The lake runs dry on Feb 1/)).toBeVisible();
});

it("deletes an account only with the password and a second yes", async () => {
  const calls = fakeApi({ loggedIn: true, connected: true });
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  const user = open("/account");
  const password = await screen.findByLabelText("Your password");
  await user.type(password, "wrong");
  await user.click(screen.getByRole("button", { name: "Delete account" }));
  expect(calls).not.toContain("POST /api/account/delete");

  confirm.mockReturnValue(true);
  await user.click(screen.getByRole("button", { name: "Delete account" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was deleted.");
  await user.clear(password);
  await user.type(password, "correct horse battery");
  await user.click(screen.getByRole("button", { name: "Delete account" }));
  expect(await screen.findByText("Your account was deleted.")).toBeVisible();
  expect(await screen.findByRole("heading", { name: "Log in" })).toBeVisible();
});

const studio: Account = {
  ...checking,
  id: "studio",
  name: "Studio",
  bank_name: "Studio",
  purpose: "business",
  institution: "PayPal",
  mask: null,
  subtype: "wallet",
  current_balance: "394.37",
  balance_date: "2026-01-02",
};

it("counts one transaction as one", async () => {
  const dates = { first_date: "2026-01-02", last_date: "2026-01-02" };
  fakeApi({ loggedIn: true, ownAccounts: [{ ...studio, transactions: 1, ...dates }] });
  open("/accounts");
  expect(await screen.findByText(/1 transaction, /)).toBeVisible();
});

it("asks every report on the page about the accounts that were picked", async () => {
  const calls = fakeApi({ loggedIn: true, connected: true, ownAccounts: [studio] });
  const user = open("/spending");
  expect(await screen.findByText(/Counts Everyday Checking and Studio\./)).toBeVisible();
  await user.selectOptions(await screen.findByLabelText("Account"), "business");
  expect(await screen.findByText(/Counts Studio\./)).toBeVisible();
  for (const name of ["summary", "recurring", "balances"]) {
    expect(calls.some((call) => call.includes(`/${name}?`) && call.includes("purpose=business"))).toBe(
      true,
    );
  }
  expect(screen.getByText("Budgets always count all of your accounts.")).toBeVisible();
  const link = screen.getByRole("link", { name: "Transactions" });
  expect(link).toHaveAttribute("href", "/transactions?accounts=business");
});

it("ignores an account in the address that no longer exists", async () => {
  const calls = fakeApi({ loggedIn: true, connected: true, ownAccounts: [studio] });
  open("/transactions?accounts=gone");
  expect(await screen.findByText("Lakeside Studio Payroll")).toBeVisible();
  expect(calls.some((call) => call.includes("gone"))).toBe(false);
});

it("says on pages with totals that a possible duplicate needs an answer", async () => {
  const side = { ...pay, id: "t2", account_id: "studio", account_name: "Studio" };
  fakeApi({
    loggedIn: true,
    connected: true,
    ownAccounts: [studio],
    toCheck: {
      matches: [{ id: "m", kind: "duplicate", first: pay, second: side }],
      unpaired: [],
      same_accounts: [],
    },
  });
  const user = open("/spending");
  await user.click(await screen.findByRole("link", { name: "Check it" }));
  expect(await screen.findByText("Is this one purchase, listed twice?")).toBeVisible();
  expect(screen.getByRole("button", { name: "Yes, count it once" })).toBeEnabled();
});

it("says that one account seems to be here twice", async () => {
  fakeApi({
    loggedIn: true,
    connected: true,
    ownAccounts: [studio],
    toCheck: {
      matches: [],
      unpaired: [],
      same_accounts: [{ first_name: "Everyday Checking", second_name: "Studio" }],
    },
  });
  const user = open("/spending");
  expect(await screen.findByText(/One account seems to be here twice/)).toBeVisible();
  await user.click(screen.getByRole("link", { name: "Check it" }));
  expect(
    await screen.findByText(/Everyday Checking and Studio have most of the same transactions/),
  ).toBeVisible();
});

const mortgage: Account = { ...checking, id: "loan", name: "Mortgage", type: "loan", mask: null };

it("leaves a loan behind when going to a page with totals", async () => {
  fakeApi({ loggedIn: true, connected: true, ownAccounts: [studio, mortgage] });
  const user = open("/transactions?accounts=loan");
  await screen.findByText("Lakeside Studio Payroll");
  expect(screen.getByRole("link", { name: "Spending" })).toHaveAttribute("href", "/spending");
  await user.click(screen.getByRole("link", { name: "Spending" }));
  expect(await screen.findByLabelText("Account")).toHaveValue("");
});

it("names the loan that an old link is about", async () => {
  fakeApi({ loggedIn: true, connected: true, ownAccounts: [studio, mortgage] });
  open("/spending?accounts=loan");
  expect(await screen.findByLabelText("Account")).toHaveDisplayValue(/Mortgage/);
  expect(screen.getByText(/Mortgage isn't a bank account or card, so not counted/)).toBeVisible();
});

it("draws the balance of one of two accounts with the same name", async () => {
  const [filled, empty] = ["one", "two"].map((id) => ({ ...studio, id, name: "Same" }));
  fakeApi({
    loggedIn: true,
    ownAccounts: [filled!, empty!],
    balanceReport: {
      ...balances,
      left_out: [
        { account_id: "two", name: "Same", mask: null, balance: null, reason: "unknown" },
      ],
    },
  });
  open("/");
  expect(await screen.findByText(/Not in this graph: Same/)).toBeVisible();
  expect(screen.queryByText(/To see a balance here/)).toBeNull();
});

async function pickFile(imported: Partial<ImportResult>) {
  const calls = fakeApi({ loggedIn: true, ownAccounts: [studio], imported });
  const user = open("/accounts");
  await user.click(await screen.findByRole("button", { name: "Add a file to Studio" }));
  const file = new File(["Date,Name,Amount"], "march.csv", { type: "text/csv" });
  // jsdom's files can't be read as bytes.
  file.arrayBuffer = async () => new TextEncoder().encode("Date,Name,Amount").buffer;
  await user.upload(screen.getByLabelText("Pick a CSV file"), file);
  return { user, calls };
}

it("saves a file that only corrects what is here", async () => {
  const { user } = await pickFile({ changed: 1, removed: 1 });
  expect(await screen.findByText(/1 transaction already here, and corrected/)).toBeVisible();
  expect(screen.getByText(/1 transaction removed, because it failed/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Update 2 transactions" }));
  expect(await screen.findByText("Updated 2 transactions in Studio.")).toBeVisible();
});

it("has nothing to save when a file changes nothing", async () => {
  await pickFile({});
  expect(await screen.findByRole("button", { name: "Add 0 transactions" })).toBeDisabled();
  expect(screen.queryByLabelText(/start with the day/)).toBeNull();
});

it("asks about dates that fit both ways", async () => {
  const { user } = await pickFile({ added: 2, already_here: 0, dates_unclear: true });
  const box = await screen.findByLabelText(/start with the day/);
  expect(box).not.toBeChecked();
  await user.click(box);
  expect(await screen.findByLabelText(/start with the day/)).toBeChecked();
});

it("asks a new visitor to open the email when this copy sends one", async () => {
  fakeApi({ emailVerified: false });
  const user = open("/signup");
  await user.type(await screen.findByLabelText("Email"), "ana@example.com");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("heading", { name: "Check your email" })).toBeVisible();
  expect(screen.getByText("ana@example.com")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "try again" }));
  expect(screen.getByRole("button", { name: "Create account" })).toBeEnabled();
});

it("confirms an email only when asked to, then leads to the log in page", async () => {
  const calls = fakeApi({ emailVerified: false });
  const user = open("/confirm#good");
  const button = await screen.findByRole("button", { name: "Confirm" });
  expect(calls).not.toContain("POST /api/auth/confirm");
  await user.click(button);
  expect(await screen.findByText("Your email is confirmed. Now log in.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Log in" })).toBeVisible();
});

it("says when a link has run out or was cut off", async () => {
  fakeApi();
  const user = open("/confirm#old");
  await user.click(await screen.findByRole("button", { name: "Confirm" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("This link has run out.");
  cleanup();
  open("/reset");
  expect(await screen.findByRole("heading", { name: "This link isn't complete" })).toBeVisible();
});

it("gets a forgotten password replaced", async () => {
  fakeApi({ loggedIn: true });
  const user = open("/forgot");
  await user.type(await screen.findByLabelText("Email"), "ana@example.com");
  await user.click(screen.getByRole("button", { name: "Email me a link" }));
  // It doesn't say whether there is an account.
  expect(await screen.findByText(/has an account, we sent it a link/)).toHaveTextContent(/^If /);
  cleanup();

  const next = open("/reset#good");
  await next.type(await screen.findByLabelText("New password"), "a whole new password");
  await next.click(screen.getByRole("button", { name: "Save password" }));
  expect(await screen.findByText(/Log in with the new one/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Log in" })).toBeVisible();
});

it("changes the password, and keeps what was typed when the old one is wrong", async () => {
  fakeApi({ loggedIn: true });
  const user = open("/account");
  const current = await screen.findByLabelText("Current password");
  await user.type(current, "wrong");
  await user.type(screen.getByLabelText("New password"), "a whole new password");
  await user.click(screen.getByRole("button", { name: "Change password" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was changed.");
  expect(screen.getByLabelText("New password")).toHaveValue("a whole new password");
  await user.clear(current);
  await user.type(current, "correct horse battery");
  await user.click(screen.getByRole("button", { name: "Change password" }));
  expect(await screen.findByText("Your password was changed.")).toBeVisible();
  expect(current).toHaveValue("");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("only brings up verifying when this copy can send email", async () => {
  fakeApi({ loggedIn: true });
  open("/account");
  await screen.findByLabelText("Current password");
  expect(screen.queryByText(/verified/)).toBeNull();
  cleanup();

  fakeApi({ loggedIn: true, emailVerified: false });
  const user = open("/account");
  await user.click(await screen.findByRole("button", { name: "Email me a link" }));
  expect(await screen.findByText(/We sent you a link/)).toBeVisible();
  cleanup();

  fakeApi({ loggedIn: true, emailVerified: true });
  open("/account");
  expect(await screen.findByText("This email is verified.")).toBeVisible();
});
