import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api, type User } from "./api";
import { ConnectBank } from "./ConnectBank";
import { ConnectionPanel } from "./ConnectionPanel";
import { LedgerPreview } from "./LedgerPreview";
import { Transactions } from "./Transactions";

export function HomePage({ user }: { user: User }) {
  const queryClient = useQueryClient();
  const [accountId, setAccountId] = useState<string | null>(null);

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

  // Reload transactions whenever a sync saves something new.
  const lastSynced = connections.data?.connections.map((c) => c.last_synced_at).join();
  useEffect(() => {
    if (lastSynced) void queryClient.invalidateQueries({ queryKey: ["transactions"] });
  }, [lastSynced, queryClient]);

  const data = connections.data;
  const accounts = data?.connections.flatMap((connection) => connection.accounts) ?? [];
  // Disconnecting a bank can remove the account that was selected.
  const selected = accounts.find((account) => account.id === accountId) ?? null;

  return (
    <>
      <header className="top-bar">
        <p className="wordmark">ClearWorth</p>
        <p className="top-bar-email">{user.email}</p>
        <button className="link-button" onClick={() => logOut.mutate()}>
          Log out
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
          <LedgerPreview />
        </main>
      )}

      {data && data.connections.length > 0 && (
        <main className="home">
          <aside className="accounts" aria-label="Accounts">
            <button
              className="account account-all"
              aria-pressed={selected === null}
              onClick={() => setAccountId(null)}
            >
              All accounts
            </button>
            {data.connections.map((connection) => (
              <ConnectionPanel
                key={connection.id}
                connection={connection}
                selectedId={selected?.id ?? null}
                onSelect={setAccountId}
              />
            ))}
            <ConnectBank provider={data.provider} secondary />
          </aside>
          <Transactions
            account={selected}
            syncing={data.connections.some((connection) => connection.status === "syncing")}
          />
        </main>
      )}
    </>
  );
}
