import { useMutation, useQueryClient } from "@tanstack/react-query";

import { type Account, api, BANK_DATA, type Connection } from "./api";
import { money } from "./format";
import { PlaidWindow } from "./PlaidWindow";
import { say } from "./Toasts";

type Props = {
  connection: Connection;
  selectedId: string | null;
  onSelect: (accountId: string) => void;
};

export function bankStatus({ status, last_synced_at }: Connection): string {
  if (status === "syncing") return "Getting transactions…";
  if (status === "error") return "Couldn't update. Try refreshing.";
  if (status === "needs_reconnect") return "Sign-in expired. Sign in again to keep it up to date.";
  if (status === "retired") return "Test data that no longer updates. Disconnect to delete it.";
  if (!last_synced_at) return "Not updated yet";
  const time = new Date(last_synced_at);
  return `Updated ${time.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`;
}

export function ConnectionPanel({ connection, selectedId, onSelect }: Props) {
  const failed = connection.status === "error" || connection.status === "needs_reconnect";
  return (
    <section className="bank">
      <h2>{connection.institution_name}</h2>
      <p className={failed ? "hint error" : "hint"} role="status">
        {bankStatus(connection)}
      </p>
      {connection.accounts.map((account) => (
        <AccountButton
          key={account.id}
          account={account}
          selected={account.id === selectedId}
          onSelect={onSelect}
        />
      ))}
      <BankActions connection={connection} />
    </section>
  );
}

type ButtonProps = {
  account: Account;
  selected: boolean;
  onSelect: (accountId: string) => void;
};

export function AccountButton({ account, selected, onSelect }: ButtonProps) {
  return (
    <button className="account" aria-pressed={selected} onClick={() => onSelect(account.id)}>
      <span>
        {account.name}{" "}
        {account.mask && <span className="account-mask">ending {account.mask}</span>}
        {account.purpose === "business" && <span className="tag">Business</span>}
      </span>
      {account.current_balance !== null && (
        <span className="account-balance">
          {money(Number(account.current_balance), account.currency)}
          {account.type === "credit" && " owed"}
        </span>
      )}
    </button>
  );
}

/** Refreshes a bank, signs in to it again, or disconnects it. */
export function BankActions({ connection }: { connection: Connection }) {
  const queryClient = useQueryClient();
  const reload = () => queryClient.invalidateQueries({ queryKey: ["connections"] });
  const refresh = useMutation({
    mutationFn: () => api.refresh(connection.id),
    onSuccess: reload,
  });
  const signIn = useMutation({ mutationFn: () => api.repairToken(connection.id) });
  const linkToken = signIn.data?.link_token;
  const disconnect = useMutation({
    mutationFn: () => api.disconnect(connection.id),
    onSuccess: async () => {
      await reload();
      await queryClient.invalidateQueries({ queryKey: [BANK_DATA] });
      say(`Disconnected ${bank} and deleted its transactions.`);
    },
  });
  const bank = connection.institution_name;
  const error = signIn.error ?? refresh.error ?? disconnect.error;

  function onDisconnect() {
    if (window.confirm(`Disconnect ${bank}? Its accounts and transactions will be deleted.`)) {
      disconnect.mutate();
    }
  }

  return (
    <>
      <div className="bank-actions">
        {connection.status === "needs_reconnect" && (
          <button
            className="link-button"
            disabled={signIn.isPending || refresh.isPending || linkToken !== undefined}
            onClick={() => signIn.mutate()}
            aria-label={`Sign in to ${bank} again`}
          >
            Sign in again
          </button>
        )}
        {connection.status !== "retired" && (
          <button
            className="link-button"
            disabled={connection.status === "syncing" || refresh.isPending}
            onClick={() => refresh.mutate()}
            aria-label={`Refresh ${bank}`}
          >
            Refresh
          </button>
        )}
        <button
          className="link-button"
          disabled={disconnect.isPending}
          onClick={onDisconnect}
          aria-label={`Disconnect ${bank}`}
        >
          Disconnect
        </button>
      </div>
      {linkToken && (
        <PlaidWindow
          linkToken={linkToken}
          onSuccess={() => refresh.mutate()}
          onClose={signIn.reset}
        />
      )}
      {error && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
    </>
  );
}
