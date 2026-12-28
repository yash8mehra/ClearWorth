import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChartColumn, House, List, LogOut, TrendingUp } from "lucide-react";
import { useEffect } from "react";
import { Navigate, NavLink, Route, Routes } from "react-router";

import { api, BANK_DATA, type User } from "./api";
import { ConnectBank } from "./ConnectBank";
import { ForecastPage } from "./ForecastPage";
import { ICON } from "./icons";
import { LedgerPreview } from "./LedgerPreview";
import { Logo } from "./Logo";
import { Overview } from "./Overview";
import { SpendingPage } from "./SpendingPage";
import { TransactionsPage } from "./TransactionsPage";

const PAGES = [
  { to: "/", name: "Overview", Icon: House },
  { to: "/spending", name: "Spending", Icon: ChartColumn },
  { to: "/forecast", name: "Forecast", Icon: TrendingUp },
  { to: "/transactions", name: "Transactions", Icon: List },
];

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
        {connected && (
          <nav aria-label="Pages">
            {PAGES.map(({ to, name, Icon }) => (
              <NavLink key={to} to={to} end viewTransition>
                <Icon {...ICON} />
                {name}
              </NavLink>
            ))}
          </nav>
        )}
        <p className="top-bar-email">{user.demo ? "Demo account" : user.email}</p>
        <button className="log-out" onClick={() => logOut.mutate()}>
          <LogOut {...ICON} /> Log out
        </button>
      </header>

      {connections.isPending && <p className="page-message">Loading your accounts…</p>}
      {connections.error && !data && (
        <p className="page-message error" role="alert">
          {connections.error.message}
        </p>
      )}

      {data?.connections.length === 0 && (
        <main className="welcome">
          <div className="welcome-text">
            <h1>Connect a bank to see your transactions</h1>
            <p>
              {data.provider === "demo"
                ? "This copy of ClearWorth uses a demo bank with made-up transactions."
                : "You'll sign in through Plaid. ClearWorth never sees your bank password, and can't move money."}
            </p>
            <ConnectBank provider={data.provider} />
          </div>
          <div className="card">
            <LedgerPreview />
          </div>
        </main>
      )}

      {connected && (
        <Routes>
          <Route path="/" element={<Overview connections={data.connections} />} />
          <Route path="/spending" element={<SpendingPage connections={data.connections} />} />
          <Route path="/forecast" element={<ForecastPage />} />
          <Route path="/transactions" element={<TransactionsPage {...data} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
    </>
  );
}
