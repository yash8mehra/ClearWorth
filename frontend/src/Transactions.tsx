import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Download, X } from "lucide-react";
import { useDeferredValue } from "react";
import { useSearchParams } from "react-router";

import {
  api,
  BANK_DATA,
  type Kind,
  type TransactionFilter,
  type TransactionPage,
} from "./api";
import { category, money, monthName } from "./format";
import { ICON } from "./icons";
import { Ledger } from "./Ledger";
import { useScope } from "./scope";

const KINDS: Record<Kind, string> = {
  income: "Income",
  spending: "Spending",
  not_counted: "Not counted",
};
const FIRST_OF_MONTH = /^\d{4}-\d\d-01$/;

export function Transactions({ syncing }: { syncing: boolean }) {
  // The address holds the filters, so other pages can link to a filtered list.
  const [address, setAddress] = useSearchParams();
  const typed = address.get("search") ?? "";
  const { scope, account } = useScope();
  const day = (name: string) => {
    const value = address.get(name);
    return value && FIRST_OF_MONTH.test(value) ? value : null;
  };
  const kind = address.get("kind");
  const filter: TransactionFilter = {
    scope,
    search: useDeferredValue(typed.trim()),
    category: address.get("category"),
    kind: kind && kind in KINDS ? (kind as Kind) : null,
    month: day("month"),
    until: day("month") && day("until"),
  };
  function change(name: "search" | "category" | "kind" | "month", value: string) {
    setAddress(
      (before) => {
        const after = new URLSearchParams(before);
        if (value) after.set(name, value);
        else after.delete(name);
        if (name === "month") after.delete("until");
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
  const sums = query.data?.pages[0]?.sums ?? [];
  const chips = [
    filter.kind && { name: "kind" as const, text: KINDS[filter.kind] },
    filter.category && { name: "category" as const, text: category(filter.category) },
    filter.month && { name: "month" as const, text: filter.until
        ? `${monthName(filter.month)} to ${monthName(filter.until)}`
        : monthName(filter.month),
    },
  ].filter((chip) => !!chip);

  return (
    <section className="card ledger" aria-label="Transactions">
      <div className="ledger-head">
        <h2>
          {account
            ? account.name
            : scope.purpose
              ? `${scope.purpose === "business" ? "Business" : "Personal"} accounts`
              : "All accounts"}
        </h2>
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
          <ul className="ledger-sums" aria-label="Total">
            {sums.map((sum) => (
              <li key={sum.currency}>{sumText(sum, filter.kind)}</li>
            ))}
          </ul>
          <Ledger transactions={transactions} editable />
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
                : "No transactions yet. They appear here once your bank reports some, or you add a file on the Accounts page."}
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

/** What the list adds up to. For income and spending it is the same number as in the reports. */
function sumText(sum: TransactionPage["sums"][number], kind: Kind | null): string {
  const show = (value: number) => money(value, sum.currency);
  const [moneyIn, moneyOut] = [Number(sum.money_in), Number(sum.money_out)];
  const count = `${sum.count.toLocaleString("en-US")} transaction${sum.count === 1 ? "" : "s"}`;
  if (kind === "spending") {
    const refunds = moneyIn > 0 ? ` (${show(moneyOut)} minus ${show(moneyIn)} of refunds)` : "";
    return `${count}, ${show(moneyOut - moneyIn)} spent${refunds}`;
  }
  if (kind === "income") {
    const back = moneyOut > 0 ? ` (${show(moneyIn)} minus ${show(moneyOut)} paid back)` : "";
    return `${count}, ${show(moneyIn - moneyOut)} of income${back}`;
  }
  return `${count}, ${show(moneyIn)} in and ${show(moneyOut)} out`;
}
