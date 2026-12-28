import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { usePlaidLink } from "react-plaid-link";

import { api, type Connections } from "./api";
import { say } from "./Toasts";

type Props = { provider: Connections["provider"]; secondary?: boolean };

export function ConnectBank({ provider, secondary = false }: Props) {
  const queryClient = useQueryClient();
  const connect = useMutation({
    mutationFn: ({ publicToken, bank }: { publicToken: string; bank: string }) =>
      api.connect(publicToken, bank),
    onSuccess: async (_, { bank }) => {
      await queryClient.invalidateQueries({ queryKey: ["connections"] });
      say(`Connected ${bank}.`);
    },
  });
  const start = useMutation({
    mutationFn: api.linkToken,
    onSuccess: ({ link_token }) => {
      // The demo bank has no sign-in window to show.
      if (provider === "demo") connect.mutate({ publicToken: link_token, bank: "Demo Bank" });
    },
  });
  const linkToken = provider === "plaid" ? start.data?.link_token : undefined;
  const error = start.error ?? connect.error;
  const firstBank = provider === "demo" ? "Connect the demo bank" : "Connect a bank";

  return (
    <div className="connect">
      <button
        className={secondary ? "button button-secondary" : "button"}
        disabled={start.isPending || connect.isPending || linkToken !== undefined}
        onClick={() => {
          connect.reset();
          start.mutate();
        }}
      >
        {secondary ? "Connect another bank" : firstBank}
      </button>
      {linkToken && (
        <PlaidWindow
          linkToken={linkToken}
          onSuccess={(publicToken, bank) => connect.mutate({ publicToken, bank })}
          onClose={start.reset}
        />
      )}
      {error && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
    </div>
  );
}

/** Opens Plaid's own sign-in window as soon as it has loaded. */
function PlaidWindow(props: {
  linkToken: string;
  onSuccess: (publicToken: string, bank: string) => void;
  onClose: () => void;
}) {
  const { open, ready } = usePlaidLink({
    token: props.linkToken,
    onSuccess: (publicToken, metadata) => {
      // Null only in Plaid flows that ClearWorth doesn't use.
      if (publicToken) props.onSuccess(publicToken, metadata.institution?.name ?? "Bank");
      props.onClose();
    },
    onExit: props.onClose,
  });
  useEffect(() => {
    if (ready) open();
  }, [ready, open]);
  return null;
}
