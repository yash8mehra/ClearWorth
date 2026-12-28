import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router";

import { api, BANK_DATA, type Connection, type MonthSummary, type Summary } from "./api";
import { Budgets } from "./Budgets";
import { category, money, monthName, shortDate, thisMonth } from "./format";
import { CategoryIcon, ICON } from "./icons";
import { MonthTrend } from "./MonthTrend";
import { BrokenBanks } from "./Overview";
import { RecurringBills } from "./RecurringBills";
import { SpendingPace } from "./SpendingPace";

export function SpendingPage({ connections }: { connections: Connection[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const summary = useQuery({ queryKey: [BANK_DATA, "summary"], queryFn: api.summary });

  const data = summary.data;
  const month = data?.months.find((item) => item.month === picked) ?? data?.months.at(-1);
  const syncing = connections.some((connection) => connection.status === "syncing");

  return (
    <main>
      <title>Spending | ClearWorth</title>
      {data && month ? (
        <Totals summary={data} month={month} onPick={setPicked} />
      ) : (
        <div className="band">
          <div className="band-inner">
            <h1>Spending</h1>
          </div>
        </div>
      )}
      <div className="page">
      <BrokenBanks connections={connections} />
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
            : "No transactions in the last 12 months. New ones appear here after the bank reports them."}
        </p>
      )}
      {data && month && (
        <div className="spending">
          <div className="stack">
            <Categories month={month} currency={data.currency} />
            <MonthTrend summary={data} selected={month.month} onSelect={setPicked} />
          </div>
          <div className="stack">
            <Budgets month={month} currency={data.currency} />
            <RecurringBills />
          </div>
        </div>
      )}
      </div>
    </main>
  );
}

type TotalsProps = { summary: Summary; month: MonthSummary; onPick: (month: string) => void };

function Totals({ summary, month, onPick }: TotalsProps) {
  const { currency } = summary;
  const show = (amount: string) => money(Number(amount), currency);
  const index = summary.months.indexOf(month);
  const earlier = summary.months[index - 1];
  const later = summary.months[index + 1];
  const uncounted = [
    Number(month.not_counted_out) > 0 && `${show(month.not_counted_out)} out`,
    Number(month.not_counted_in) > 0 && `${show(month.not_counted_in)} in`,
  ].filter(Boolean);

  return (
    <section className="band" aria-labelledby="month-heading">
      <div className="band-inner band-split">
      <div>
      <div className="band-head">
        <h1 id="month-heading">{monthName(month.month)}</h1>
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
      </div>
      <dl className="figures">
        <div className="figure-main">
          <dt>Spending</dt>
          <dd>{show(month.spending)}</dd>
        </div>
        <div>
          <dt>Income</dt>
          <dd className="money-in">{show(month.income)}</dd>
        </div>
        <div>
          <dt>Left over</dt>
          <dd>{money(Number(month.income) - Number(month.spending), currency)}</dd>
        </div>
      </dl>
      {month.month === thisMonth() && <p className="hint">So far this month.</p>}
      {uncounted.length > 0 && (
        <p className="hint">
          Transfers, cash withdrawals and card payments aren't counted: {uncounted.join(", ")}.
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
      </div>
      <SpendingPace month={month} currency={currency} />
      </div>
    </section>
  );
}

function Categories({ month, currency }: { month: MonthSummary; currency: string | null }) {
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
                to={`/transactions?${new URLSearchParams({ category: item.category, month: month.month })}`}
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
