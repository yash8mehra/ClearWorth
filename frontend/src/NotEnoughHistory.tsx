import type { Forecast } from "./api";
import { shortDate } from "./format";

/** Says what is missing, instead of showing numbers with nothing behind them. */
export function NotEnoughHistory({ forecast }: { forecast: Forecast }) {
  const { full_months, months_needed, history_start, starts_with } = forecast;
  const missing = months_needed - full_months;
  return (
    <div className="not-enough">
      <p>
        {missing === 1
          ? "One more full month is needed before spending can be predicted."
          : `${missing} more full months are needed before spending can be predicted.`}
      </p>
      <span className="month-dots" aria-hidden="true">
        {Array.from({ length: months_needed }, (_, n) => (
          <span key={n} className={n < full_months ? "month-dot month-dot-full" : "month-dot"} />
        ))}
      </span>
      <p className="hint">
        {full_months} of {months_needed} so far.
        {history_start &&
          (starts_with
            ? ` ${starts_with} has the shortest history, from ${shortDate(history_start)}.`
            : ` Your transactions start on ${shortDate(history_start)}.`)}{" "}
        With less, there is no way to test how far off a prediction would be.
      </p>
    </div>
  );
}
