import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api, BANK_DATA, type Connection } from "./api";
import { money } from "./format";
import { say } from "./Toasts";

type Props = {
  connection: Connection;
  selectedId: string | null;
  onSelect: (accountId: string) => void;
};

function statusText({ status, last_synced_at }: Connection): string {
  if (status === "syncing") return "Getting transactions…";
  if (status === "error") return "Couldn't update. Try refreshing.";
  if (status === "needs_reconnect") return "Sign-in expired. Disconnect, then connect again.";
  if (!last_synced_at) return "Not updated yet";
  const time = new Date(last_synced_at);
  return `Updated ${time.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`;
}

export function ConnectionPanel({ connection, selectedId, onSelect }: Props) {
  const queryClient = useQueryClient();
  const reload = () => queryClient.invalidateQueries({ queryKey: ["connections"] });
  const refresh = useMutation({
    mutationFn: () => api.refresh(connection.id),
    onSuccess: reload,
  });
  const disconnect = useMutation({
    mutationFn: () => api.disconnect(connection.id),
    onSuccess: async () => {
      await reload();
      await queryClient.invalidateQueries({ queryKey: [BANK_DATA] });
      say(`Disconnected ${bank} and deleted its transactions.`);
    },
  });
  const bank = connection.institution_name;
  const error = refresh.error ?? disconnect.error;
  const failed = connection.status === "error" || connection.status === "needs_reconnect";

  function onDisconnect() {
    if (window.confirm(`Disconnect ${bank}? Its accounts and transactions will be deleted.`)) {
      disconnect.mutate();
    }
  }

  return (
    <section className="bank">
      <h2>{bank}</h2>
      <p className={failed ? "hint error" : "hint"} role="status">
        {statusText(connection)}
      </p>
      {connection.accounts.map((account) => (
        <button
          key={account.id}
          className="account"
          aria-pressed={account.id === selectedId}
          onClick={() => onSelect(account.id)}
        >
          <span>
            {account.name}{" "}
            {account.mask && <span className="account-mask">ending {account.mask}</span>}
          </span>
          {account.current_balance !== null && (
            <span className="account-balance">
              {money(Number(account.current_balance), account.currency)}
              {account.type === "credit" && " owed"}
            </span>
          )}
        </button>
      ))}
      <div className="bank-actions">
        <button
          className="link-button"
          disabled={connection.status === "syncing" || refresh.isPending}
          onClick={() => refresh.mutate()}
          aria-label={`Refresh ${bank}`}
        >
          Refresh
        </button>
        <button
          className="link-button"
          disabled={disconnect.isPending}
          onClick={onDisconnect}
          aria-label={`Disconnect ${bank}`}
        >
          Disconnect
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}
