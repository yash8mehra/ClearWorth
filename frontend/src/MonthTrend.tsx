import type { Summary } from "./api";
import { money, monthName, shortDate } from "./format";

type Props = { summary: Summary; selected: string; onSelect: (month: string) => void };

/** Income against spending, drawn like the ledger: out to the left, in to the right. */
export function MonthTrend({ summary, selected, onSelect }: Props) {
  const { months, currency, history_start } = summary;
  const largest = Math.max(
    0,
    ...months.flatMap((item) => [Number(item.income), Number(item.spending)]),
  );
  // Every bar shares one scale, so months can be compared by eye.
  const width = (amount: number) => `${largest ? (Math.max(0, amount) / largest) * 100 : 0}%`;
  const startsLate = history_start && !history_start.endsWith("-01");

  return (
    <section className="trend" aria-labelledby="trend-heading">
      <h2 id="trend-heading">Month by month</h2>
      <div className="trend-lines">
        <p className="trend-key hint" aria-hidden="true">
          <span>Spending</span>
          <span>Income</span>
        </p>
        <ul>
          {months.toReversed().map((item) => {
            const income = Number(item.income);
            const spending = Number(item.spending);
            return (
              <li key={item.month}>
                <button
                  className="trend-row"
                  aria-pressed={item.month === selected}
                  onClick={() => onSelect(item.month)}
                >
                  <span className="trend-month">{monthName(item.month)}</span>
                  <span className="trend-out">
                    <span className="sr-only">Spending </span>
                    {money(spending, currency)}
                  </span>
                  <span className="trend-bars" aria-hidden="true">
                    <span>
                      <span className="trend-bar-out" style={{ width: width(spending) }} />
                    </span>
                    <span>
                      <span className="trend-bar-in" style={{ width: width(income) }} />
                    </span>
                  </span>
                  <span className="trend-in money-in">
                    <span className="sr-only">Income </span>
                    {money(income, currency)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {startsLate && (
        <p className="hint">
          The first month is partial, because your transactions start on {shortDate(history_start)}.
        </p>
      )}
    </section>
  );
}
