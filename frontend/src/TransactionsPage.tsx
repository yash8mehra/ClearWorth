import { Link } from "react-router";

import type { Connections } from "./api";
import { ConnectBank } from "./ConnectBank";
import { AccountButton, ConnectionPanel } from "./ConnectionPanel";
import { useScope } from "./scope";
import { Transactions } from "./Transactions";

export function TransactionsPage({ provider, connections, own_accounts }: Connections) {
  const { accounts, account, picked, pick } = useScope();
  const groups = accounts.some(({ purpose }) => purpose === "business")
    ? [
        { value: "personal", name: "Personal accounts" },
        { value: "business", name: "Business accounts" },
      ]
    : [];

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
          {[{ value: "", name: "All accounts" }, ...groups].map(({ value, name }) => (
            <button
              key={name}
              className="account account-all"
              aria-pressed={picked === value}
              onClick={() => pick(value)}
            >
              {name}
            </button>
          ))}
          {own_accounts.length > 0 && (
            <section className="bank">
              <h2>Added by you</h2>
              {own_accounts.map((item) => (
                <AccountButton
                  key={item.id}
                  account={item}
                  selected={item.id === picked}
                  onSelect={pick}
                />
              ))}
              <div className="bank-actions">
                <Link to="/accounts">Add a file or an account</Link>
              </div>
            </section>
          )}
          {connections.map((connection) => (
            <ConnectionPanel
              key={connection.id}
              connection={connection}
              selectedId={account?.id ?? null}
              onSelect={pick}
            />
          ))}
          {/* A second demo bank would only repeat the first one's merchants. */}
          {provider === "plaid" && (
            <ConnectBank provider={provider} secondary={connections.length > 0} />
          )}
        </aside>
        <Transactions
          syncing={connections.some((connection) => connection.status === "syncing")}
        />
      </div>
    </main>
  );
}
