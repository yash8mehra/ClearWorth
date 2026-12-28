import { useQuery } from "@tanstack/react-query";

import { api, BANK_DATA, type BalancePoint, type MonthSummary } from "./api";
import { Details, usePicker } from "./BalanceGraph";
import { runningTotals, usualTotals } from "./chart";
import { money, monthName, roundMoney, shortDate, thisMonth } from "./format";
import { useScope } from "./scope";
import { useWidth } from "./useWidth";
import { Water } from "./Water";

const LEFT = 60;
const HEIGHT = 264;

type Props = { month: MonthSummary; currency: string | null };

/** How spending added up over the month, next to how it usually does. */
export function SpendingPace({ month, currency }: Props) {
  const { scope } = useScope();
  const balances = useQuery({
    queryKey: [BANK_DATA, "balances", scope],
    queryFn: () => api.balances(scope),
  });
  const points = balances.data?.points ?? [];
  // A month the history only partly covers would start from the wrong place.
  if (!points[0] || points[0].date > month.month) return null;
  return <Pace key={month.month} points={points} month={month.month} currency={currency} />;
}

type PaceProps = { points: BalancePoint[]; month: string; currency: string | null };

function Pace({ points, month, currency }: PaceProps) {
  const [ref, width] = useWidth<HTMLDivElement>(640);
  const { totals, days } = runningTotals(points, month);
  const { usual, months } = usualTotals(points, month);
  const { active, events } = usePicker(days, totals.length - 1, (x) =>
    Math.round(((x - LEFT) / (width - LEFT)) * (days - 1)),
  );
  if (totals.length === 0) return null;

  const show = (value: number) => money(value, currency);
  const date = (step: number) => `${month.slice(0, 8)}${String(step + 1).padStart(2, "0")}`;
  const step = active ?? totals.length - 1;
  const total = totals[step];
  const normal = usual[step];
  const difference = total !== undefined && normal !== undefined ? total - normal : null;
  const compared =
    difference === null
      ? ""
      : Math.abs(difference) < 1
        ? "The same as usual"
        : `${roundMoney(Math.abs(difference), currency)} ${difference > 0 ? "more" : "less"} than usual`;

  return (
    <div className="pace-graph">
      <p className="on-dark">
        {months > 0 && difference !== null ? (
          <>
            <b>{compared}</b> by {shortDate(date(step))}
          </>
        ) : total !== undefined ? (
          `${show(total)} by ${shortDate(date(step))}`
        ) : (
          `Usually ${show(normal ?? 0)} by ${shortDate(date(step))}`
        )}
      </p>
      <div
        className="plot"
        ref={ref}
        tabIndex={0}
        role="slider"
        aria-label={`Spending so far on each day of ${monthName(month)}`}
        aria-valuemin={1}
        aria-valuemax={days}
        aria-valuenow={step + 1}
        aria-valuetext={`${shortDate(date(step))}: ${total === undefined ? "not here yet" : `${show(total)} spent`}${normal === undefined ? "" : `, usually ${show(normal)}`}`}
        {...events}
      >
        <Water
          levels={totals.map((value) => ({ value }))}
          known={totals.length}
          steps={days}
          usual={usual}
          buoy={month === thisMonth()}
          width={width}
          height={HEIGHT}
          left={LEFT}
          label={(value) => roundMoney(value, currency, true)}
          active={active}
          dates={[0, 7, 14, 21, 28]
            .filter((day) => day < days)
            .map((day) => ({ step: day, text: shortDate(date(day)) }))}
        />
        {active !== null && (
          <Details x={LEFT + ((width - LEFT) * active) / (days - 1)} width={width}>
            <p>{shortDate(date(active))}</p>
            <strong>{total === undefined ? "Not here yet" : show(total)}</strong>
            {normal !== undefined && <p>Usually {show(normal)} by this day</p>}
          </Details>
        )}
      </div>
      <p className="bars-key hint" aria-hidden="true">
        <span className="swatch swatch-spent">
          {month === thisMonth() ? "Spent so far" : "Spent"}
        </span>
        {months > 0 && (
          <span className="swatch swatch-usual">
            Average of the {months} {months === 1 ? "month" : "months"} before
          </span>
        )}
      </p>
    </div>
  );
}
