import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { usePlaidLink } from "react-plaid-link";

import { api } from "./api";
import { say } from "./Toasts";

export function ConnectBank({ secondary = false }: { secondary?: boolean }) {
  const queryClient = useQueryClient();
  const connect = useMutation({
    mutationFn: ({ publicToken, bank }: { publicToken: string; bank: string }) =>
      api.connect(publicToken, bank),
    onSuccess: async (_, { bank }) => {
      await queryClient.invalidateQueries({ queryKey: ["connections"] });
      say(`Connected ${bank}.`);
    },
  });
  const start = useMutation({ mutationFn: api.linkToken });
  const linkToken = start.data?.link_token;
  const error = start.error ?? connect.error;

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
        {secondary ? "Connect another bank" : "Connect a bank"}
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
