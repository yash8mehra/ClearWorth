import { ForecastBars } from "./ForecastBars";
import type { Forecast, PastPrediction } from "./api";
import { money, monthName, roundMoney, shortDate } from "./format";
import { NotEnoughHistory } from "./NotEnoughHistory";
import { useForecast } from "./Overview";
import { ScopeBar } from "./ScopeBar";

export function ForecastPage() {
  const query = useForecast();
  const data = query.data;
  const first = data?.months[0];
  const show = (value: string) => roundMoney(Number(value), data?.currency ?? null);

  return (
    <main>
      <title>Forecast | ClearWorth</title>
      <div className="band">
        <div className={first ? "band-inner band-split" : "band-inner"}>
          <div>
            <h1>Forecast</h1>
            {first && data && (
              <>
                <p className="big-figure">
                  {first.range.low === first.range.high
                    ? show(first.range.amount)
                    : `${show(first.range.low)} to ${show(first.range.high)}`}
                </p>
                <p className="on-dark">
                  Likely spending in {monthName(first.month)}, and most likely about{" "}
                  {show(first.range.amount)}
                </p>
              </>
            )}
            <ScopeBar />
          </div>
          {first && data && <ForecastBars forecast={data} past={12} />}
        </div>
      </div>
      <div className="page">
        {query.isPending && <p className="card">Comparing your past months…</p>}
        {query.error && (
          <p className="card error" role="alert">
            {query.error.message}
          </p>
        )}
        {data && !first && (
          <section className="card" aria-label="Forecast">
            <NotEnoughHistory forecast={data} />
          </section>
        )}
        {data && first && (
          <div className="forecast">
            <div className="stack">
              <section className="card" aria-labelledby="months-heading">
                <h2 id="months-heading">The next 3 months</h2>
                <ul className="rows">
                  {data.months.map(({ month, range, bills }) => (
                    <li key={month} className="line-item line-item-plain">
                      <div>
                        <p className="row-title">{monthName(month)}</p>
                        <p className="hint">
                          {Number(bills) === 0
                            ? "No regular bills found, so all of it is an average"
                            : Number(bills) <= Number(range.amount)
                              ? `${show(bills)} of it is bills you already have`
                              : "Refunds bring it below your known bills"}
                        </p>
                      </div>
                      <p className="amount">
                        About {show(range.amount)}
                        <span className="hint">
                          {range.low === range.high
                            ? "Never off in past months"
                            : `${show(range.low)} to ${show(range.high)}`}
                        </span>
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="card card-tinted" aria-labelledby="method-heading">
                <h2 id="method-heading">How it's worked out</h2>
                <p>
                  Your known bills on the dates they're due, plus the average of everything else
                  over your last 6 full months. {rangeText(first.tested)}
                </p>
              </section>
            </div>
            <Accuracy forecast={data} />
          </div>
        )}
      </div>
    </main>
  );
}

/** With fewer than 5 tests, the 8 in 10 rule comes down to the largest miss. */
function rangeText(tested: number): string {
  return tested < 5
    ? `The range is as wide as the largest miss in ${tested} past ${tested === 1 ? "prediction" : "predictions"}, so it is still rough.`
    : `The range is as wide as 8 in 10 of ${tested} past predictions missed by.`;
}

function averageMiss(items: PastPrediction[]): { amount: number; share: number | null } {
  const missed = items.reduce(
    (sum, item) => sum + Math.abs(Number(item.actual) - Number(item.predicted)),
    0,
  );
  const spent = items.reduce((sum, item) => sum + Number(item.actual), 0);
  return { amount: missed / items.length, share: spent > 0 ? missed / spent : null };
}

function Accuracy({ forecast }: { forecast: Forecast }) {
  const { past_months, past_month_ends, balance, balance_typical_error, currency } = forecast;
  const month = averageMiss(past_months);
  const monthEnd = averageMiss(past_month_ends);
  const last = balance.at(-1);
  const percent = (share: number | null) =>
    share === null ? "" : ` (${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%)`;

  return (
    <section className="card" aria-labelledby="accuracy-heading">
      <h2 id="accuracy-heading">How close it has been</h2>
      <p className="hint">
        The same prediction, repeated for {past_months.length} past months with only what was known
        at the time.
      </p>
      <dl className="misses">
        <div>
          <dt>Next month's spending, off by</dt>
          <dd>
            {roundMoney(month.amount, currency)}
            {percent(month.share)}
          </dd>
        </div>
        <div>
          <dt>This month's total, from today's day of the month, off by</dt>
          <dd>
            {roundMoney(monthEnd.amount, currency)}
            {percent(monthEnd.share)}
          </dd>
        </div>
        {last && balance_typical_error !== null && (
          <div>
            <dt>Balance on {shortDate(last.date)}, off by</dt>
            <dd>{roundMoney(Number(balance_typical_error), currency)}</dd>
          </div>
        )}
      </dl>
      <details className="table-details">
        <summary>Show each month</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Predicted</th>
              <th scope="col">Spent</th>
              <th scope="col">Off by</th>
            </tr>
          </thead>
          <tbody>
            {past_months.toReversed().map((item) => (
              <tr key={item.month}>
                <th scope="row">{monthName(item.month)}</th>
                <td>{money(Number(item.predicted), currency)}</td>
                <td>{money(Number(item.actual), currency)}</td>
                <td>{money(Math.abs(Number(item.actual) - Number(item.predicted)), currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
