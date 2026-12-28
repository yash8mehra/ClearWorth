import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChartColumn, House, List, LogOut, Split, Target, TrendingUp } from "lucide-react";
import { useEffect } from "react";
import { Link, Navigate, NavLink, Route, Routes } from "react-router";

import { AccountPage } from "./AccountPage";
import { api, BANK_DATA, type Connections, type User } from "./api";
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
import { APP_PATHS } from "./site";
import { SpendingPage } from "./SpendingPage";
import { TransactionsPage } from "./TransactionsPage";
import { WhatIfPage } from "./WhatIfPage";

const PAGES = [
  { to: "/", name: "Overview", Icon: House, always: true },
  { to: "/spending", name: "Spending", Icon: ChartColumn },
  { to: "/forecast", name: "Forecast", Icon: TrendingUp },
  { to: "/what-if", name: "What if", Icon: Split, always: true },
  { to: "/goals", name: "Goals", Icon: Target, always: true },
  { to: "/transactions", name: "Transactions", Icon: List },
];

const LOGGED_IN_ALREADY = ["/login", "/signup"].map((path) => (
  <Route key={path} path={path} element={<Navigate to="/" replace />} />
));

export function HomePage({ user }: { user: User }) {
  const queryClient = useQueryClient();

  const connections = useQuery({
    queryKey: ["connections"],
    queryFn: api.connections,
    // Watch closely while a sync runs, and otherwise leave the server alone.
    refetchInterval: ({ state }) =>
      state.data?.connections.some((connection) => connection.status === "syncing") ? 1500 : false,
  });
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
  const connected = data && data.connections.length > 0;

  return (
    <>
      <header className="top-bar">
        <Logo />
        {data && (
          <nav aria-label="Pages">
            {PAGES.filter((page) => connected || page.always).map(({ to, name, Icon }) => (
              <NavLink key={to} to={to} end viewTransition>
                <Icon {...ICON} />
                {name}
              </NavLink>
            ))}
          </nav>
        )}
        <Link className="top-bar-email" to="/account">
          {user.demo ? "Demo account" : user.email}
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

      {data && !connected && (
        <Routes>
          <Route path="/" element={<Welcome provider={data.provider} />} />
          {/* Goals and plans can be kept by hand, so they don't need a bank. */}
          <Route path="/goals" element={<GoalsPage />} />
          <Route path="/what-if" element={<WhatIfPage connections={[]} />} />
          <Route path="/account" element={<AccountPage user={user} />} />
          {APP_PATHS.map((path) => (
            <Route key={path} path={path} element={<Navigate to="/" replace />} />
          ))}
          {LOGGED_IN_ALREADY}
          <Route path="*" element={<NotFound />} />
        </Routes>
      )}

      {connected && (
        <Routes>
          <Route path="/" element={<Overview connections={data.connections} />} />
          <Route path="/spending" element={<SpendingPage connections={data.connections} />} />
          <Route path="/forecast" element={<ForecastPage />} />
          <Route path="/what-if" element={<WhatIfPage connections={data.connections} />} />
          <Route path="/goals" element={<GoalsPage />} />
          <Route path="/account" element={<AccountPage user={user} />} />
          <Route path="/transactions" element={<TransactionsPage {...data} />} />
          {LOGGED_IN_ALREADY}
          <Route path="*" element={<NotFound />} />
        </Routes>
      )}
      <Footer loggedIn />
    </>
  );
}

function Welcome({ provider }: { provider: Connections["provider"] }) {
  const goals = useGoals();
  return (
    <main className="welcome">
      <title>ClearWorth</title>
      <div className="welcome-text">
        <h1>Connect a bank to see your transactions</h1>
        <p>
          {provider === "demo"
            ? "This copy of ClearWorth uses a demo bank with made-up transactions."
            : "You'll sign in through Plaid. ClearWorth never sees your bank password, and can't move money."}
        </p>
        <ConnectBank provider={provider} />
      </div>
      <div className="card">
        {goals.data && goals.data.goals.length > 0 ? <GoalsGlance /> : <LedgerPreview />}
      </div>
    </main>
  );
}
