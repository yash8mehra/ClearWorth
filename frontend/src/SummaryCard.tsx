import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useState } from "react";
import { Link } from "react-router";

import { api, BANK_DATA, type Forecast, type MonthSummary, type Summary } from "./api";
import { category, money, monthBefore, monthName, roundMoney, shortDate, thisMonth } from "./format";
import { addUp } from "./goals";
import { GoalsGlance } from "./GoalsGlance";
import { useScope } from "./scope";
import { inWords } from "./summary";

const PERIODS = [
  { id: "this", name: "This month" },
  { id: "last", name: "Last month" },
  { id: "all", name: "12 months" },
] as const;
type Period = (typeof PERIODS)[number]["id"];

const CATEGORIES_SHOWN = 3;

/** What was spent, what was saved, and how the goals are going. It adds up the same months as
 *  the Spending page, so the two always agree. */
export function SummaryCard({
  forecast,
  syncing,
}: {
  forecast: Forecast | undefined;
  syncing: boolean;
}) {
  const { scope } = useScope();
  const query = useQuery({
    queryKey: [BANK_DATA, "summary", scope],
    queryFn: () => api.summary(scope),
  });
  const [period, setPeriod] = useState<Period>("this");
  const data = query.data;

  return (
    <section className="card summary" aria-labelledby="summary-heading">
      <div className="card-head">
        <h2 id="summary-heading">Summary</h2>
        {data && data.months.length > 0 && (
          <div className="switch switch-light" role="group" aria-label="Period">
            {PERIODS.map(({ id, name }) => (
              <button key={id} aria-pressed={id === period} onClick={() => setPeriod(id)}>
                {name}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="summary-parts">
        <div>
          {query.isPending && <p className="hint">Adding up your transactions…</p>}
          {query.error && !data && (
            <p className="error" role="alert">
              {query.error.message}
            </p>
          )}
          {data?.months.length === 0 && (
            <p>
              {syncing
                ? "Getting your transactions from the bank. This can take a minute."
                : "No transactions in the last 12 months. Your spending and saving show up here once your bank reports some, or you add a file on the Accounts page."}
            </p>
          )}
          {data && data.months.length > 0 && (
            <Money
              summary={data}
              period={period}
              monthEnd={period === "this" ? forecast?.month_end : null}
            />
          )}
        </div>
        <GoalsGlance />
      </div>
    </section>
  );
}

function monthsIn(summary: Summary, period: Period): MonthSummary[] {
  if (period === "all") return summary.months;
  const wanted = period === "this" ? thisMonth() : monthBefore(thisMonth());
  return summary.months.filter((item) => item.month === wanted);
}

type MoneyProps = {
  summary: Summary;
  period: Period;
  monthEnd: Forecast["month_end"] | undefined;
};

function Money({ summary, period, monthEnd }: MoneyProps) {
  const { currency, history_start } = summary;
  const { link } = useScope();
  const months = monthsIn(summary, period);
  const first = months[0];
  const last = months.at(-1);
  if (!first || !last) {
    const missing = period === "this" ? thisMonth() : monthBefore(thisMonth());
    return (
      <p>
        Nothing to add up for {monthName(missing)}.
        {history_start &&
          history_start > missing &&
          ` Your transactions start on ${shortDate(history_start)}.`}
      </p>
    );
  }

  // Every amount leads to the transactions that it adds up.
  const listed = (values: Record<string, string>) =>
    link("/transactions", {
      ...values,
      month: first.month,
      ...(first === last ? {} : { until: last.month }),
    });
  const show = (amount: number) => money(amount, currency);
  const spent = addUp(months.map((item) => item.spending));
  const income = addUp(months.map((item) => item.income));
  const saved = addUp([String(income), String(-spent)]);
  const partial = history_start !== null && history_start > first.month;

  return (
    <>
      <p className="hint">
        {first === last
          ? `${monthName(first.month)}${period === "this" ? " so far" : ""}`
          : `${monthName(first.month)} to ${monthName(last.month)}`}
        {partial && `. Your transactions start on ${shortDate(history_start)}.`}
      </p>
      <dl className="figures">
        <div>
          <dt>Spent</dt>
          <dd>
            <Link to={listed({ kind: "spending" })}>{show(spent)}</Link>
          </dd>
        </div>
        <div>
          <dt>Income</dt>
          <dd className="money-in">
            <Link to={listed({ kind: "income" })}>{show(income)}</Link>
          </dd>
        </div>
        <div>
          <dt>Saved</dt>
          <dd>{show(saved)}</dd>
        </div>
      </dl>
      <p>
        {inWords(spent, income, show)} {toSavings(months, show)}
      </p>
      <p className="hint">
        Saved is income minus spending, the same as Left over on the{" "}
        <Link to={link("/spending")}>Spending page</Link>.
      </p>
      {monthEnd && <MonthEnd spent={spent} range={monthEnd} currency={currency} />}
      <WhereItWent months={months} listed={listed} show={show} />
      {summary.other_currency_count > 0 && (
        <p className="hint">
          {`In ${currency ?? "the main currency"} only. Transactions in other currencies aren't included.`}
        </p>
      )}
    </>
  );
}

function toSavings(months: MonthSummary[], show: (amount: number) => string): string {
  const known = months.map((item) => item.to_savings).filter((amount) => amount !== null);
  if (known.length === 0) return "";
  const moved = addUp(known);
  if (moved === 0) return "Your savings accounts stayed the same.";
  return moved > 0
    ? `${show(moved)} went into your savings accounts.`
    : `${show(-moved)} came out of your savings accounts.`;
}

type MonthEndProps = {
  spent: number;
  range: NonNullable<Forecast["month_end"]>;
  currency: string | null;
};

/** Where this month's spending is heading. */
function MonthEnd({ spent, range, currency }: MonthEndProps) {
  const [low, expected, high] = [Number(range.low), Number(range.amount), Number(range.high)];
  // Everything on the bar shares one scale, from nothing to the most that is likely.
  const most = Math.max(spent, high, 1) * 1.04;
  const share = (value: number) => `${(Math.max(0, value) / most) * 100}%`;
  const style = {
    "--spent": share(spent),
    "--low": share(low),
    "--high": share(high),
    "--expected": share(expected),
  } as CSSProperties;
  return (
    <>
      <div className="pace" aria-hidden="true" style={style}>
        <span className="pace-spent" />
        <span className="pace-range" />
        <span className="pace-mark" />
      </div>
      <p className="hint">
        {low === high
          ? `Heading for ${money(high, currency)} spent by the end of the month.`
          : `Heading for about ${roundMoney(expected, currency)} spent by the end of the month, between ${roundMoney(low, currency)} and ${roundMoney(high, currency)}.`}
      </p>
    </>
  );
}

type WhereProps = {
  months: MonthSummary[];
  listed: (values: Record<string, string>) => string;
  show: (amount: number) => string;
};

function WhereItWent({ months, listed, show }: WhereProps) {
  const amounts = new Map<string, string[]>();
  for (const item of months.flatMap((month) => month.categories)) {
    amounts.set(item.category, [...(amounts.get(item.category) ?? []), item.amount]);
  }
  const totals = [...amounts]
    .map(([name, parts]) => ({ name, amount: addUp(parts) }))
    .sort((a, b) => b.amount - a.amount);
  const shown = totals.filter(({ amount }) => amount > 0).slice(0, CATEGORIES_SHOWN);
  if (shown.length === 0) return null;
  const others = totals.slice(shown.length);
  const rest = addUp(others.map(({ amount }) => String(amount)));

  return (
    <div className="summary-where">
      <h3>Where it went</h3>
      <ul className="rows">
        {shown.map(({ name, amount }) => (
          <li key={name}>
            <Link to={listed({ category: name })}>{category(name)}</Link>
            <span className="amount">{show(amount)}</span>
          </li>
        ))}
        {others.length > 0 && (
          <li>
            <span>
              {others.length} other {others.length === 1 ? "category" : "categories"}
            </span>
            <span className="amount">{show(rest)}</span>
          </li>
        )}
      </ul>
    </div>
  );
}
