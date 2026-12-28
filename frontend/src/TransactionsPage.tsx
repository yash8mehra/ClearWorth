import { useState } from "react";

import type { Connections } from "./api";
import { ConnectBank } from "./ConnectBank";
import { ConnectionPanel } from "./ConnectionPanel";
import { Transactions } from "./Transactions";

export function TransactionsPage({ provider, connections }: Connections) {
  const [accountId, setAccountId] = useState<string | null>(null);
  const accounts = connections.flatMap((connection) => connection.accounts);
  // Disconnecting a bank can remove the account that was selected.
  const selected = accounts.find((account) => account.id === accountId) ?? null;

  return (
    <main>
      <title>Transactions | ClearWorth</title>
      <div className="band">
        <div className="band-inner">
          <h1>Transactions</h1>
        </div>
      </div>
      <div className="page home">
      <aside className="card accounts" aria-label="Accounts">
        <button
          className="account account-all"
          aria-pressed={selected === null}
          onClick={() => setAccountId(null)}
        >
          All accounts
        </button>
        {connections.map((connection) => (
          <ConnectionPanel
            key={connection.id}
            connection={connection}
            selectedId={selected?.id ?? null}
            onSelect={setAccountId}
          />
        ))}
        {/* A second demo bank would only repeat the first one's merchants. */}
        {provider === "plaid" && <ConnectBank provider={provider} secondary />}
      </aside>
      <Transactions
        account={selected}
        syncing={connections.some((connection) => connection.status === "syncing")}
      />
      </div>
    </main>
  );
}
