import { useEffect } from "react";
import { usePlaidLink } from "react-plaid-link";

/** Opens Plaid's own sign-in window as soon as it has loaded. */
export function PlaidWindow(props: {
  linkToken: string;
  /** The public token is only of use for a new connection. */
  onSuccess: (publicToken: string | null, bank: string) => void;
  onClose: () => void;
}) {
  const { open, ready } = usePlaidLink({
    token: props.linkToken,
    onSuccess: (publicToken, metadata) => {
      props.onSuccess(publicToken, metadata.institution?.name ?? "Bank");
      props.onClose();
    },
    onExit: props.onClose,
  });
  useEffect(() => {
    if (ready) open();
  }, [ready, open]);
  return null;
}
