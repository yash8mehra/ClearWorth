import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";

import { type Account, api, type Connections, type Purpose, type Scope } from "./api";

export const ALL: Scope = { accountId: null, purpose: null };

/** An account, with the bank or app it is at. */
export type KnownAccount = Account & { place: string };

export function allAccounts({
  connections,
  own_accounts,
}: Pick<Connections, "connections" | "own_accounts">): KnownAccount[] {
  return [
    ...connections.flatMap((bank) =>
      bank.accounts.map((account) => ({ ...account, place: bank.institution_name })),
    ),
    ...own_accounts.map((account) => ({ ...account, place: account.institution ?? "" })),
  ];
}

export function useConnections() {
  return useQuery({
    queryKey: ["connections"],
    queryFn: api.connections,
    // Watch closely while a sync runs, and otherwise leave the server alone.
    refetchInterval: ({ state }) =>
      state.data?.connections.some((connection) => connection.status === "syncing") ? 1500 : false,
  });
}

/** Loans and investments are listed, but money in them isn't counted as income or spending. */
export const counts = ({ type }: Account) => type === "depository" || type === "credit";

export function inScope(account: Account, scope: Scope): boolean {
  return (
    (!scope.accountId || account.id === scope.accountId) &&
    (!scope.purpose || account.purpose === scope.purpose)
  );
}

/** "A, B and C" */
export function list(names: string[]): string {
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Which accounts the page is about. The address holds it, so it survives a reload, a link and a
 *  move to another page. */
export function useScope() {
  const [address, setAddress] = useSearchParams();
  const { data } = useConnections();
  const accounts = data ? allAccounts(data) : [];
  const wanted = address.get("accounts") ?? "";

  let scope = ALL;
  if (wanted === "personal" || wanted === "business") {
    if (accounts.some(({ purpose }) => purpose === wanted)) {
      scope = { accountId: null, purpose: wanted satisfies Purpose };
    }
    // An account that was removed can still be in an old link.
  } else if (accounts.some(({ id }) => id === wanted)) {
    scope = { accountId: wanted, purpose: null };
  }
  const picked = scope.accountId ?? scope.purpose ?? "";
  const account = accounts.find(({ id }) => id === scope.accountId) ?? null;

  return {
    scope,
    picked,
    accounts,
    account,
    pick(value: string) {
      setAddress(
        (before) => {
          const after = new URLSearchParams(before);
          if (value) after.set("accounts", value);
          else after.delete("accounts");
          return after;
        },
        { replace: true },
      );
    },
    /** An address in the app that stays with the same accounts. A loan only has transactions to
     *  look at, so the pages with totals go back to all accounts. */
    link(path: string, values: Record<string, string> = {}): string {
      const query = new URLSearchParams(values);
      const stays = path === "/transactions" || !account || counts(account);
      if (picked && stays && !query.has("accounts")) query.set("accounts", picked);
      return query.size > 0 ? `${path}?${query}` : path;
    },
  };
}
