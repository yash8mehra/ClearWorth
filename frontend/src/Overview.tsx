import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { Link } from "react-router";

import { api, BANK_DATA, type Connection, type Forecast, type Summary } from "./api";
import { BalanceGraph } from "./BalanceGraph";
import { ForecastBars } from "./ForecastBars";
import { money, monthName, roundMoney, thisMonth } from "./format";
import { NotEnoughHistory } from "./NotEnoughHistory";
import { Tips } from "./Tips";
import { UpcomingBills } from "./UpcomingBills";

export function useForecast() {
  return useQuery({ queryKey: [BANK_DATA, "forecast"], queryFn: api.forecast });
}

export function Overview({ connections }: { connections: Connection[] }) {
  const summary = useQuery({ queryKey: [BANK_DATA, "summary"], queryFn: api.summary });
  const forecast = useForecast();
  const syncing = connections.some((connection) => connection.status === "syncing");

  return (
    <main>
      <title>Overview | ClearWorth</title>
      <BalanceGraph
        accounts={connections.flatMap((connection) => connection.accounts)}
        syncing={syncing}
        forecast={forecast.data}
      />
      <div className="page">
        <BrokenBanks connections={connections} />
        <div className="overview">
          <div className="stack">
            <ThisMonth summary={summary.data} forecast={forecast.data} />
            <NextMonths forecast={forecast.data} error={forecast.error} />
          </div>
          <div className="stack">
            <UpcomingBills />
          </div>
        </div>
        <Tips />
      </div>
    </main>
  );
}

export function BrokenBanks({ connections }: { connections: Connection[] }) {
  return connections
    .filter(({ status }) => status === "error" || status === "needs_reconnect")
    .map(({ id, institution_name }) => (
      <p key={id} className="notice">
        {institution_name} isn't updating, so these numbers may be out of date.{" "}
        <Link to="/transactions">Check {institution_name}</Link>
      </p>
    ));
}

type MonthProps = { summary: Summary | undefined; forecast: Forecast | undefined };

function ThisMonth({ summary, forecast }: MonthProps) {
  const month = summary?.months.find((item) => item.month === thisMonth());
  const currency = summary?.currency ?? null;
  const spent = Number(month?.spending ?? 0);
  const income = Number(month?.income ?? 0);
  const expected = forecast?.month_end;
  const high = Number(expected?.high ?? spent);
  // Everything on the bar shares one scale, from nothing to the most that is likely.
  const most = Math.max(spent, high, 1) * 1.04;
  const share = (value: number) => `${(Math.max(0, value) / most) * 100}%`;

  return (
    <section className="card" aria-labelledby="this-month">
      <div className="card-head">
        <h2 id="this-month">{monthName(thisMonth())} so far</h2>
        <Link to="/spending">See spending</Link>
      </div>
      <dl className="figures">
        <div>
          <dt>Spending</dt>
          <dd>{money(spent, currency)}</dd>
        </div>
        <div>
          <dt>Income</dt>
          <dd className="money-in">{money(income, currency)}</dd>
        </div>
        <div>
          <dt>Left over</dt>
          <dd>{money(income - spent, currency)}</dd>
        </div>
      </dl>
      {expected && (
        <>
          <div
            className="pace"
            aria-hidden="true"
            style={
              {
                "--spent": share(spent),
                "--low": share(Number(expected.low)),
                "--high": share(high),
                "--expected": share(Number(expected.amount)),
              } as CSSProperties
            }
          >
            <span className="pace-spent" />
            <span className="pace-range" />
            <span className="pace-mark" />
          </div>
          <p className="hint">
            {Number(expected.low) === high
              ? `Heading for ${money(high, currency)} by the end of the month.`
              : `Heading for about ${roundMoney(Number(expected.amount), currency)} by the end of the month, between ${roundMoney(Number(expected.low), currency)} and ${roundMoney(high, currency)}.`}
          </p>
        </>
      )}
    </section>
  );
}

function NextMonths({ forecast, error }: { forecast: Forecast | undefined; error: Error | null }) {
  return (
    <section className="card" aria-labelledby="next-months">
      <div className="card-head">
        <h2 id="next-months">Spending in the next 3 months</h2>
        {forecast && forecast.months.length > 0 && <Link to="/forecast">How it's worked out</Link>}
      </div>
      {!forecast && !error && <p className="hint">Comparing your past months…</p>}
      {error && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
      {forecast &&
        (forecast.months.length > 0 ? (
          <ForecastBars forecast={forecast} past={6} />
        ) : (
          <NotEnoughHistory forecast={forecast} />
        ))}
    </section>
  );
}
