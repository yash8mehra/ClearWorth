import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router";

import { api, BANK_DATA, type Connection, type MonthSummary, type Summary } from "./api";
import { AccountTotals } from "./AccountTotals";
import { Budgets } from "./Budgets";
import { category, money, monthName, shortDate, thisMonth } from "./format";
import { CategoryIcon, ICON } from "./icons";
import { ToCheckNotice } from "./MatchReview";
import { MonthTrend } from "./MonthTrend";
import { BrokenBanks } from "./Overview";
import { RecurringBills } from "./RecurringBills";
import { ALL, useScope } from "./scope";
import { ScopeBar } from "./ScopeBar";
import { SpendingPace } from "./SpendingPace";

export function SpendingPage({ connections }: { connections: Connection[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { scope } = useScope();
  const summary = useQuery({
    queryKey: [BANK_DATA, "summary", scope],
    queryFn: () => api.summary(scope),
  });
  // A budget is for everything someone spends, whichever accounts the page is about.
  const everything = useQuery({
    queryKey: [BANK_DATA, "summary", ALL],
    queryFn: () => api.summary(ALL),
  }).data;

  const data = summary.data;
  const month = data?.months.find((item) => item.month === picked) ?? data?.months.at(-1);
  const whole = everything?.months.find((item) => item.month === month?.month);
  const syncing = connections.some((connection) => connection.status === "syncing");

  return (
    <main>
      <title>Spending | ClearWorth</title>
      <Totals summary={data} month={month} onPick={setPicked} />
      <div className="page">
        <BrokenBanks connections={connections} />
        <ToCheckNotice />
        {summary.isPending && <p className="card">Adding up your transactions…</p>}
        {summary.error && (
          <p className="card error" role="alert">
            {summary.error.message}
          </p>
        )}
        {data && !month && (
          <p className="card">
            {syncing
              ? "Getting your transactions from the bank. This can take a minute."
              : "No transactions in the last 12 months. They appear here once your bank reports some, or you add a file on the Accounts page."}
          </p>
        )}
        {data && month && (
          <div className="spending">
            <div className="stack">
              <Categories month={month} currency={data.currency} />
              <AccountTotals month={month} currency={data.currency} />
              <MonthTrend summary={data} selected={month.month} onSelect={setPicked} />
            </div>
            <div className="stack">
              {whole && (
                <Budgets month={whole} currency={everything!.currency} partly={scope !== ALL} />
              )}
              <RecurringBills />
            </div>
          </div>
        )}
      </div>
    </main>
  );
}

type TotalsProps = {
  summary: Summary | undefined;
  month: MonthSummary | undefined;
  onPick: (month: string) => void;
};

/** The account picker stays in place while other accounts load, so the keyboard doesn't lose it. */
function Totals({ summary, month, onPick }: TotalsProps) {
  const index = summary && month ? summary.months.indexOf(month) : 0;
  const earlier = summary?.months[index - 1];
  const later = summary?.months[index + 1];

  return (
    <section className="band" aria-labelledby="month-heading">
      <div className="band-inner band-split">
        <div>
          <div className="band-head">
            <h1 id="month-heading">{month ? monthName(month.month) : "Spending"}</h1>
            {month && (
              <div className="month-steps">
                <button
                  className="round-button"
                  aria-label="Previous month"
                  disabled={!earlier}
                  onClick={() => earlier && onPick(earlier.month)}
                >
                  <ChevronLeft {...ICON} />
                </button>
                <button
                  className="round-button"
                  aria-label="Next month"
                  disabled={!later}
                  onClick={() => later && onPick(later.month)}
                >
                  <ChevronRight {...ICON} />
                </button>
              </div>
            )}
          </div>
          <ScopeBar />
          {summary && month && <Figures summary={summary} month={month} />}
        </div>
        {summary && month && <SpendingPace month={month} currency={summary.currency} />}
      </div>
    </section>
  );
}

function Figures({ summary, month }: { summary: Summary; month: MonthSummary }) {
  const { currency } = summary;
  const { link } = useScope();
  const list = (kind: string) => link("/transactions", { kind, month: month.month });
  const show = (amount: string) => money(Number(amount), currency);
  const uncounted = [
    Number(month.not_counted_out) > 0 && `${show(month.not_counted_out)} out`,
    Number(month.not_counted_in) > 0 && `${show(month.not_counted_in)} in`,
  ].filter(Boolean);

  return (
    <>
      <dl className="figures">
        <div className="figure-main">
          <dt>Spending</dt>
          <dd>
            <Link to={list("spending")}>{show(month.spending)}</Link>
          </dd>
        </div>
        <div>
          <dt>Income</dt>
          <dd className="money-in">
            <Link to={list("income")}>{show(month.income)}</Link>
          </dd>
        </div>
        <div>
          <dt>Left over</dt>
          <dd>{money(Number(month.income) - Number(month.spending), currency)}</dd>
        </div>
      </dl>
      {month.month === thisMonth() && <p className="hint">So far this month.</p>}
      {uncounted.length > 0 && (
        <p className="hint">
          Transfers, duplicates, cash withdrawals and card payments aren't counted:{" "}
          {uncounted.join(", ")}. <Link to={list("not_counted")}>See them</Link>
        </p>
      )}
      {summary.other_currency_count > 0 && (
        <p className="hint">
          {`Totals are in ${currency ?? "the main currency"}. Transactions left out because they're in another currency: ${summary.other_currency_count}.`}
        </p>
      )}
      {summary.history_start && month.month.slice(0, 7) === summary.history_start.slice(0, 7) && (
        <p className="hint">Your transactions start on {shortDate(summary.history_start)}.</p>
      )}
    </>
  );
}

function Categories({ month, currency }: { month: MonthSummary; currency: string | null }) {
  const { link } = useScope();
  const largest = Math.max(0, ...month.categories.map((item) => Number(item.amount)));
  return (
    <section className="card" aria-labelledby="categories-heading">
      <h2 id="categories-heading">Spending by category</h2>
      {month.categories.length === 0 && <p className="hint">No spending in this month.</p>}
      <ul className="rows">
        {month.categories.map((item) => {
          const amount = Number(item.amount);
          // Refunds can push a category below zero, which has no length to draw.
          const width = largest > 0 ? (Math.max(0, amount) / largest) * 100 : 0;
          return (
            <li key={item.category}>
              <Link
                className="category-row"
                to={link("/transactions", { category: item.category, month: month.month })}
              >
                <CategoryIcon name={item.category} />
                <span className="row-title">{category(item.category)}</span>
                <span className="amount">{money(amount, currency)}</span>
                <span className="track" aria-hidden="true">
                  <span style={{ width: `${width}%` }} />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
