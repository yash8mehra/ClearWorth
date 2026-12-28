import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChartColumn, House, Landmark, List, LogOut, Split, Target, TrendingUp } from "lucide-react";
import { useEffect } from "react";
import { Link, Navigate, NavLink, Route, Routes } from "react-router";

import { AccountPage } from "./AccountPage";
import { AccountsPage } from "./AccountsPage";
import { api, BANK_DATA, type User } from "./api";
import { ConnectBank } from "./ConnectBank";
import { Footer } from "./Footer";
import { ForecastPage } from "./ForecastPage";
import { GoalsGlance } from "./GoalsGlance";
import { GoalsPage, useGoals } from "./GoalsPage";
import { ICON } from "./icons";
import { LedgerPreview } from "./LedgerPreview";
import { Logo } from "./Logo";
import { NotFound } from "./NotFound";
import { Overview } from "./Overview";
import { useConnections, useScope } from "./scope";
import { APP_PATHS } from "./site";
import { SpendingPage } from "./SpendingPage";
import { TransactionsPage } from "./TransactionsPage";
import { WhatIfPage } from "./WhatIfPage";

const PAGES = [
  { to: "/", name: "Overview", Icon: House, always: true, scoped: true },
  { to: "/spending", name: "Spending", Icon: ChartColumn, scoped: true },
  { to: "/forecast", name: "Forecast", Icon: TrendingUp, scoped: true },
  { to: "/what-if", name: "What if", Icon: Split, always: true },
  { to: "/goals", name: "Goals", Icon: Target, always: true },
  { to: "/transactions", name: "Transactions", Icon: List, scoped: true },
  { to: "/accounts", name: "Accounts", Icon: Landmark, always: true, wide: true },
];

const LOGGED_IN_ALREADY = ["/login", "/signup"].map((path) => (
  <Route key={path} path={path} element={<Navigate to="/" replace />} />
));

export function HomePage({ user }: { user: User }) {
  const queryClient = useQueryClient();

  const connections = useConnections();
  // Going to another page keeps looking at the same accounts.
  const { link } = useScope();
  const logOut = useMutation({
    mutationFn: api.logOut,
    onSuccess: () => {
      // Drop everything cached, so the next person on this browser sees none of it.
      queryClient.clear();
      window.location.assign("/login");
    },
  });

  // Reload transactions and reports whenever a sync saves something new.
  const lastSynced = connections.data?.connections.map((c) => c.last_synced_at).join();
  useEffect(() => {
    if (lastSynced) void queryClient.invalidateQueries({ queryKey: [BANK_DATA] });
  }, [lastSynced, queryClient]);

  const data = connections.data;
  const connected = data && data.connections.length + data.own_accounts.length > 0;

  return (
    <>
      <header className="top-bar">
        <Logo />
        {data && (
          <nav aria-label="Pages">
            {PAGES.filter((page) => connected || page.always).map(({ to, name, Icon, scoped, wide }) => (
              <NavLink key={to} to={scoped ? link(to) : to} className={wide ? "wide-only" : undefined} end viewTransition>
                <Icon {...ICON} />
                {name}
              </NavLink>
            ))}
          </nav>
        )}
        {/* On a phone the bar at the bottom has no room for one more page. */}
        <NavLink className="top-bar-accounts" to="/accounts">
          Accounts
        </NavLink>
        <Link className="top-bar-email" to="/account">
          {user.email}
        </Link>
        <button className="log-out" onClick={() => logOut.mutate()}>
          <LogOut {...ICON} /> Log out
        </button>
      </header>

      {logOut.error && (
        <p className="page-message error" role="alert">
          {logOut.error.message}
        </p>
      )}
      {connections.isPending && <p className="page-message">Loading your accounts…</p>}
      {connections.error && !data && (
        <p className="page-message error" role="alert">
          {connections.error.message}
        </p>
      )}

      {data && (
        // One set of routes, so that adding a first account doesn't start its page over.
        <Routes>
          <Route
            path="/"
            element={
              connected ? (
                <Overview connections={data.connections} />
              ) : (
                <Welcome canConnect={data.can_connect} />
              )
            }
          />
          {/* Goals, plans and accounts can be started by hand, so they don't need a bank. */}
          <Route path="/accounts" element={<AccountsPage {...data} />} />
          <Route path="/what-if" element={<WhatIfPage connections={data.connections} />} />
          <Route path="/goals" element={<GoalsPage />} />
          <Route path="/account" element={<AccountPage user={user} />} />
          {connected && (
            <>
              <Route path="/spending" element={<SpendingPage connections={data.connections} />} />
              <Route path="/forecast" element={<ForecastPage />} />
              <Route path="/transactions" element={<TransactionsPage {...data} />} />
            </>
          )}
          {!connected &&
            APP_PATHS.map((path) => (
              <Route key={path} path={path} element={<Navigate to="/" replace />} />
            ))}
          {LOGGED_IN_ALREADY}
          <Route path="*" element={<NotFound />} />
        </Routes>
      )}
      <Footer loggedIn />
    </>
  );
}

function Welcome({ canConnect }: { canConnect: boolean }) {
  const goals = useGoals();
  return (
    <main className="welcome">
      <title>ClearWorth</title>
      <div className="welcome-text">
        {canConnect ? (
          <>
            <h1>Connect a bank to see your transactions</h1>
            <p>
              You'll sign in through Plaid. ClearWorth never sees your bank password, and can't move
              money.
            </p>
            <ConnectBank />
            <p>
              Money at a bank, PayPal and Cash App? <Link to="/accounts">Add each account</Link> with
              a file you download from it, and see them together.
            </p>
          </>
        ) : (
          <>
            <h1>Add an account to see your transactions</h1>
            <p>
              Money at a bank, PayPal and Cash App? Add each account with a file you download from
              it, and see them together. No bank password needed.
            </p>
            <Link className="button" to="/accounts">
              Add an account
            </Link>
          </>
        )}
      </div>
      <div className="card">
        {goals.data && goals.data.goals.length > 0 ? <GoalsGlance /> : <LedgerPreview />}
      </div>
    </main>
  );
}
