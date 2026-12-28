import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Download, X } from "lucide-react";
import { useDeferredValue } from "react";
import { useSearchParams } from "react-router";

import {
  type Account,
  api,
  BANK_DATA,
  type TransactionFilter,
  type TransactionPage,
} from "./api";
import { category, monthName } from "./format";
import { ICON } from "./icons";
import { Ledger } from "./Ledger";

export function Transactions({ account, syncing }: { account: Account | null; syncing: boolean }) {
  // The address holds the filters, so other pages can link to a filtered list.
  const [address, setAddress] = useSearchParams();
  const typed = address.get("search") ?? "";
  const month = address.get("month");
  const filter: TransactionFilter = {
    accountId: account?.id ?? null,
    search: useDeferredValue(typed.trim()),
    category: address.get("category"),
    month: month && /^\d{4}-\d\d-01$/.test(month) ? month : null,
  };
  function change(name: "search" | "category" | "month", value: string) {
    setAddress(
      (before) => {
        const after = new URLSearchParams(before);
        if (value) after.set(name, value);
        else after.delete(name);
        return after;
      },
      { replace: true },
    );
  }

  const query = useInfiniteQuery({
    queryKey: [BANK_DATA, "transactions", filter],
    queryFn: ({ pageParam }) => api.transactions(filter, pageParam),
    initialPageParam: undefined as TransactionPage | undefined,
    getNextPageParam: (page) => (page.next_id ? page : undefined),
    placeholderData: keepPreviousData,
  });

  const transactions = query.data?.pages.flatMap((page) => page.transactions) ?? [];
  const chips = [
    filter.category && { name: "category" as const, text: category(filter.category) },
    filter.month && { name: "month" as const, text: monthName(filter.month) },
  ].filter((chip) => !!chip);

  return (
    <section className="card ledger" aria-label="Transactions">
      <div className="ledger-head">
        <h2>{account ? account.name : "All accounts"}</h2>
        <input
          type="search"
          value={typed}
          onChange={(event) => change("search", event.target.value)}
          placeholder="Search by name"
          aria-label="Search transactions by name"
          maxLength={100}
        />
        {transactions.length > 0 && (
          <a className="button button-secondary" href={api.exportUrl(filter)} download>
            <Download {...ICON} /> Download CSV
          </a>
        )}
      </div>
      {chips.length > 0 && (
        <p className="chips">
          {chips.map((chip) => (
            <button key={chip.name} className="chip" onClick={() => change(chip.name, "")}>
              {chip.text} <X {...ICON} size={14} />
              <span className="sr-only">Remove this filter</span>
            </button>
          ))}
        </p>
      )}

      {transactions.length > 0 && (
        <div className={query.isPlaceholderData ? "graph-stale" : undefined}>
          <Ledger transactions={transactions} showAccount={!account} editable />
        </div>
      )}

      {query.isPending && <p className="ledger-empty">Loading your transactions…</p>}
      {query.error && (
        <p className="error" role="alert">
          {query.error.message}
        </p>
      )}
      {query.isSuccess && transactions.length === 0 && (
        <p className="ledger-empty">
          {filter.search
            ? `No transactions match "${filter.search}".`
            : chips.length > 0
              ? "No transactions match these filters."
              : syncing
                ? "Getting your transactions from the bank. This can take a minute."
                : "No transactions yet. New ones appear here after the bank reports them."}
        </p>
      )}
      {query.hasNextPage && (
        <button
          className="button button-secondary"
          disabled={query.isFetchingNextPage}
          onClick={() => query.fetchNextPage()}
        >
          Show older transactions
        </button>
      )}
    </section>
  );
}
