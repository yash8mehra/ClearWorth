import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";

import { type Account, api, BANK_DATA, type TransactionPage } from "./api";
import { Ledger } from "./Ledger";

export function Transactions({ account, syncing }: { account: Account | null; syncing: boolean }) {
  const [typed, setTyped] = useState("");
  const search = useDeferredValue(typed.trim());
  const accountId = account?.id ?? null;

  const query = useInfiniteQuery({
    queryKey: [BANK_DATA, "transactions", accountId, search],
    queryFn: ({ pageParam }) => api.transactions({ accountId, search }, pageParam),
    initialPageParam: undefined as TransactionPage | undefined,
    getNextPageParam: (page) => (page.next_id ? page : undefined),
    placeholderData: keepPreviousData,
  });

  const transactions = query.data?.pages.flatMap((page) => page.transactions) ?? [];

  return (
    <section className="ledger" aria-label="Transactions">
      <div className="ledger-head">
        <h1>{account ? account.name : "Transactions"}</h1>
        <input
          type="search"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder="Search by name"
          aria-label="Search transactions by name"
          maxLength={100}
        />
      </div>

      {transactions.length > 0 && <Ledger transactions={transactions} showAccount={!account} />}

      {query.error && (
        <p className="error" role="alert">
          {query.error.message}
        </p>
      )}
      {query.isSuccess && transactions.length === 0 && (
        <p className="ledger-empty">
          {search
            ? `No transactions match "${search}".`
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
