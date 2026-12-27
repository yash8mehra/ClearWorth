import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";

import type { Budget, Connection, Recurring, Summary, Transaction } from "./api";
import { App } from "./App";

const checking = {
  id: "acc",
  name: "Everyday Checking",
  mask: "4821",
  type: "depository",
  subtype: "checking",
  current_balance: "3184.27",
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
  pending: false,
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

/** A small stand-in for the API that remembers the login and the connected bank. */
function fakeApi({
  loggedIn = false,
  connected = false,
  provider = "demo",
  status = "ok" as Connection["status"],
} = {}) {
  let user = loggedIn ? { email: "ana@example.com" } : null;
  const bank: Connection = {
    id: "bank",
    institution_name: "Demo Bank",
    status,
    last_synced_at: "2026-01-02T12:00:00Z",
    accounts: [checking],
  };
  const connections = connected ? [bank] : [];
  let budgets: Budget[] = [{ category: "FOOD_AND_DRINK", limit: "400.00" }];
  const calls: string[] = [];
  const reply = (code: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status: code });

  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = url.split("?")[0]!;
    calls.push(`${init.method} ${url}`);
    switch (`${init.method} ${path}`) {
      case "GET /api/auth/me":
        return user ? reply(200, user) : reply(401, { detail: "Log in to continue." });
      case "POST /api/auth/login":
        return reply(401, { detail: "That email and password don't match." });
      case "POST /api/auth/signup":
        user = { email: JSON.parse(String(init.body)).email };
        return reply(201, user);
      case "GET /api/connections":
        return reply(200, { provider, connections });
      case "POST /api/connections/link-token":
        return reply(200, { link_token: "demo" });
      case "POST /api/connections":
        connections.push(bank);
        return reply(201, { id: "bank" });
      case "GET /api/transactions":
        return reply(200, { transactions: [pay], next_date: null, next_id: null });
      case "GET /api/reports/summary":
        return reply(200, summary);
      case "GET /api/reports/recurring":
        return reply(200, recurring);
      case "GET /api/budgets":
        return reply(200, { budgets, categories: ["FOOD_AND_DRINK", "TRAVEL"] });
      case "PUT /api/budgets/TRAVEL":
        budgets = [...budgets, { category: "TRAVEL", limit: JSON.parse(String(init.body)).limit }];
        return reply(204);
      case "DELETE /api/budgets/FOOD_AND_DRINK":
        budgets = [];
        return reply(204);
      default:
        throw new Error(`Unexpected request: ${init.method} ${url}`);
    }
  });
  return calls;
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
  await user.click(await screen.findByRole("button", { name: "Connect the demo bank" }));

  await user.click(await screen.findByRole("link", { name: "Transactions" }));

  // Look inside the real ledger, because the screen before it shows a sample one.
  const ledger = within(await screen.findByRole("region", { name: "Transactions" }));
  expect(await ledger.findByText("Lakeside Studio Payroll")).toBeVisible();
  expect(ledger.getByText("+$1,840.00")).toBeVisible();
  expect(screen.getByText("$3,184.27")).toBeVisible();
});

it("explains a failed login", async () => {
  fakeApi();
  const user = open("/");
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

it("says what to do when the bank sign-in has expired", async () => {
  fakeApi({ loggedIn: true, connected: true, status: "needs_reconnect" });
  const user = open("/");
  await user.click(await screen.findByRole("link", { name: "Check Demo Bank" }));
  expect(await screen.findByText(/Sign-in expired/)).toBeVisible();
});

it("hides the second bank button in demo mode, and shows it with Plaid", async () => {
  fakeApi({ loggedIn: true, connected: true });
  open("/transactions");
  await screen.findByRole("button", { name: /Everyday Checking/ });
  expect(screen.queryByRole("button", { name: "Connect another bank" })).toBeNull();

  cleanup();
  fakeApi({ loggedIn: true, connected: true, provider: "plaid" });
  open("/transactions");
  expect(await screen.findByRole("button", { name: "Connect another bank" })).toBeVisible();
});

const region = async (name: string) => within(await screen.findByRole("region", { name }));

it("shows the latest month, and any earlier month you pick", async () => {
  fakeApi({ loggedIn: true, connected: true });
  const user = open("/");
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

it("adds and removes budgets, and says when one is over", async () => {
  fakeApi({ loggedIn: true, connected: true });
  const user = open("/");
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
  open("/");
  const bills = await region("Recurring bills");
  expect(await bills.findByText("Streamly")).toBeVisible();
  expect(bills.getByText("Was $15.99")).toBeVisible();
  expect(bills.getByText(/Next Feb 5$/)).toBeVisible();
});
