import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";

import type { Connection, Transaction } from "./api";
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

/** A small stand-in for the API that remembers the login and the connected bank. */
function fakeApi({ loggedIn = false, status = "ok" as Connection["status"] } = {}) {
  let user = loggedIn ? { email: "ana@example.com" } : null;
  const connections: Connection[] = [];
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
        return reply(200, { provider: "demo", connections });
      case "POST /api/connections/link-token":
        return reply(200, { link_token: "demo" });
      case "POST /api/connections":
        connections.push({
          id: "bank",
          institution_name: "Demo Bank",
          status,
          last_synced_at: "2026-01-02T12:00:00Z",
          accounts: [checking],
        });
        return reply(201, { id: "bank" });
      case "GET /api/transactions":
        return reply(200, { transactions: [pay], next_date: null, next_id: null });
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
  const calls = fakeApi({ loggedIn: true });
  const user = open("/");
  await user.click(await screen.findByRole("button", { name: "Connect the demo bank" }));
  await user.click(await screen.findByRole("button", { name: /Everyday Checking/ }));
  await vi.waitFor(() => expect(calls).toContain("GET /api/transactions?account_id=acc"));
});

it("says what to do when the bank sign-in has expired", async () => {
  fakeApi({ loggedIn: true, status: "needs_reconnect" });
  const user = open("/");
  await user.click(await screen.findByRole("button", { name: "Connect the demo bank" }));
  expect(await screen.findByText(/Sign-in expired/)).toBeVisible();
});
