import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { api, BANK_DATA, type Connection, type Forecast } from "./api";
import { BalanceGraph } from "./BalanceGraph";
import { ForecastBars } from "./ForecastBars";
import { ToCheckNotice } from "./MatchReview";
import { NotEnoughHistory } from "./NotEnoughHistory";
import { useScope } from "./scope";
import { Included } from "./ScopeBar";
import { SummaryCard } from "./SummaryCard";
import { Tips } from "./Tips";
import { UpcomingBills } from "./UpcomingBills";

export function useForecast() {
  const { scope } = useScope();
  return useQuery({
    queryKey: [BANK_DATA, "forecast", scope],
    queryFn: () => api.forecast(scope),
  });
}

export function Overview({ connections }: { connections: Connection[] }) {
  const forecast = useForecast();
  const syncing = connections.some((connection) => connection.status === "syncing");

  return (
    <main>
      <title>Overview | ClearWorth</title>
      <BalanceGraph
        syncing={syncing}
        forecast={forecast.data}
      />
      <div className="page">
        <Included />
        <BrokenBanks connections={connections} />
        <ToCheckNotice />
        <SummaryCard forecast={forecast.data} syncing={syncing} />
        <div className="overview">
          <div className="stack">
            <NextMonths forecast={forecast.data} error={forecast.error} />
            <Tips />
          </div>
          <div className="stack">
            <UpcomingBills />
          </div>
        </div>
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

function NextMonths({ forecast, error }: { forecast: Forecast | undefined; error: Error | null }) {
  const { link } = useScope();
  return (
    <section className="card" aria-labelledby="next-months">
      <div className="card-head">
        <h2 id="next-months">Spending in the next 3 months</h2>
        {forecast && forecast.months.length > 0 && <Link to={link("/forecast")}>How it's worked out</Link>}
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
