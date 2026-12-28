import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useState } from "react";

import { type Account, api, BANK_DATA, type BalancePoint, type Forecast } from "./api";
import { type Flow, flows } from "./chart";
import { FlowBars } from "./FlowBars";
import { money, monthName, roundMoney, shortDate, shortMonth } from "./format";
import { useWidth } from "./useWidth";
import { type Level, Water } from "./Water";

const RANGES = [
  { name: "1M", label: "1 month", days: 31 },
  { name: "3M", label: "3 months", days: 92 },
  { name: "6M", label: "6 months", days: 183 },
  { name: "1Y", label: "1 year", days: 366 },
  { name: "All", label: "All", days: Infinity },
];

const net = (point: BalancePoint) => Number(point.cash) - Number(point.owed);

type Props = { accounts: Account[]; syncing: boolean; forecast: Forecast | undefined };

export function BalanceGraph({ accounts, syncing, forecast }: Props) {
  const [measure, setMeasure] = useState<"balance" | "flow">("balance");
  const [range, setRange] = useState("6M");
  const [accountId, setAccountId] = useState<string | null>(null);
  // Disconnecting a bank can remove the account that was picked.
  const account = accounts.find((item) => item.id === accountId) ?? null;
  const balances = useQuery({
    queryKey: [BANK_DATA, "balances", account?.id ?? null],
    queryFn: () => api.balances(account?.id ?? null),
    placeholderData: keepPreviousData,
  });

  const data = balances.data;
  const all = data?.points ?? [];
  const days = RANGES.find((item) => item.name === range)!.days;
  const points = all.slice(-days);
  // Loans and accounts in another currency have no balance to draw.
  const pickable = accounts.filter((item) => item.type === "depository" || item.type === "credit");
  const missing = data?.left_out.filter((item) => item.reason !== "type") ?? [];
  const drawn = (account ? [account] : pickable).some(
    ({ name, mask }) => !missing.some((item) => item.name === name && item.mask === mask),
  );
  const last = all.at(-1);
  const first = points[0];
  const owesOnly = account?.type === "credit";
  const show = (value: number) => money(value, data?.currency ?? null);

  let body: ReactNode;
  if (balances.isPending) {
    body = <Message loading>Working out your balance for every day…</Message>;
  } else if (balances.error && !data) {
    body = (
      <Message>
        <span role="alert">{balances.error.message}</span>
        <button className="button button-dark" onClick={() => balances.refetch()}>
          Try again
        </button>
      </Message>
    );
  } else if (all.length === 0) {
    body = (
      <Message loading={syncing}>
        {syncing
          ? "Getting your transactions from the bank. This can take a minute."
          : "There are no transactions yet, so there is nothing to draw. New ones appear here after the bank reports them."}
      </Message>
    );
  } else if (measure === "balance" && !drawn) {
    body = (
      <Message>
        {account
          ? `The transactions for ${account.name} don't add up to its balance, so its past would be a guess.`
          : "None of your accounts have transactions that add up to their balance, so its past would be a guess."}
      </Message>
    );
  } else if (measure === "balance") {
    // Predictions are for all accounts together.
    const ahead = account ? [] : (forecast?.balance ?? []);
    body = (
      <BalancePlot
        key={`${range} ${account?.id}`}
        points={points}
        ahead={ahead}
        currency={data!.currency}
        owesOnly={owesOnly}
      />
    );
  } else {
    body = (
      <FlowPlot
        key={`${range} ${account?.id}`}
        points={points}
        by={days > 100 ? "month" : "week"}
        currency={data!.currency}
      />
    );
  }

  const change = first && last ? net(last) - net(first) : 0;
  const totals = points.reduce(
    (sum, point) => [sum[0]! + Number(point.income), sum[1]! + Number(point.spending)],
    [0, 0],
  );

  return (
    <section className="graph" aria-labelledby="graph-heading">
      <div className="graph-head">
        <div>
          <h1 id="graph-heading">
            {measure === "flow"
              ? "Income and spending"
              : owesOnly
                ? `Owed on ${account.name}`
                : account
                  ? account.name
                  : "Balance"}
          </h1>
          {last && measure === "balance" && drawn && (
            <>
              <p className="big-figure">{show(owesOnly ? Number(last.owed) : net(last))}</p>
              <p className="on-dark">
                {!account && Number(last.owed) !== 0
                  ? `${show(Number(last.cash))} in the bank, minus ${show(Number(last.owed))} owed on cards. `
                  : ""}
                {change === 0
                  ? "No change"
                  : `${change > 0 !== owesOnly ? "Up" : "Down"} ${show(Math.abs(change))}`}{" "}
                since {shortDate(first!.date)}
              </p>
            </>
          )}
          {last && measure === "flow" && (
            <>
              <p className="big-figure">
                {show(totals[0]! - totals[1]!)} <small>left over</small>
              </p>
              <p className="on-dark graph-key">
                <span className="key-in">{show(totals[0]!)} in</span>
                <span className="key-out">{show(totals[1]!)} out</span>
                <span>since {shortDate(first!.date)}</span>
              </p>
            </>
          )}
        </div>
        <div className="graph-controls">
          <div className="switch" role="group" aria-label="What to show">
            <button aria-pressed={measure === "balance"} onClick={() => setMeasure("balance")}>
              Balance
            </button>
            <button aria-pressed={measure === "flow"} onClick={() => setMeasure("flow")}>
              In and out
            </button>
          </div>
          <div className="switch" role="group" aria-label="Time range">
            {RANGES.map((item, n) => (
              <button
                key={item.name}
                aria-pressed={range === item.name}
                aria-label={item.days === Infinity ? item.name : `${item.name}, ${item.label}`}
                // A range longer than the history would draw the same graph as "All".
                disabled={item.days !== Infinity && n > 0 && RANGES[n - 1]!.days >= all.length}
                onClick={() => setRange(item.name)}
              >
                {item.name}
              </button>
            ))}
          </div>
          {pickable.length > 1 && (
            <select
              aria-label="Account"
              value={account?.id ?? ""}
              onChange={(event) => setAccountId(event.target.value || null)}
            >
              <option value="">All accounts</option>
              {pickable.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} {item.mask}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className={balances.isPlaceholderData ? "graph-body graph-stale" : "graph-body"}>
        {body}
      </div>

      {data && all.length > 0 && (
        <div className="graph-notes">
          {measure === "balance" && drawn && points.length > 1 && (
            <p>Past balances are worked back from today's using your transactions.</p>
          )}
          {measure === "balance" && !account && missing.length > 0 && drawn && (
            <p>
              Not in this graph:{" "}
              {missing.map((item) => `${item.name} (${reasonText[item.reason]})`).join(", ")}.
            </p>
          )}
          {data.starts_with && range === "All" && (
            <p>
              Starts on {shortDate(all[0]!.date)}, where the history from {data.starts_with} begins.
            </p>
          )}
          <MonthTable points={points} currency={data.currency} balance={drawn} />
        </div>
      )}
    </section>
  );
}

const reasonText = {
  history: "its transactions don't add up to its balance",
  currency: "in another currency",
  type: "not a bank account or card",
};

function Message({ children, loading = false }: { children: ReactNode; loading?: boolean }) {
  return (
    <div className={loading ? "graph-message graph-message-loading" : "graph-message"}>
      <p>{children}</p>
    </div>
  );
}

/** Pointer and arrow keys both pick a step on a graph. The arrow keys start from `start`. */
export function usePicker(count: number, start: number, stepAt: (x: number) => number) {
  const [active, setActive] = useState<number | null>(null);
  const clamp = (step: number) => Math.min(count - 1, Math.max(0, step));
  return {
    active: active === null ? null : clamp(active),
    events: {
      onPointerMove: (event: PointerEvent<HTMLElement>) =>
        setActive(clamp(stepAt(event.clientX - event.currentTarget.getBoundingClientRect().left))),
      onPointerDown: (event: PointerEvent<HTMLElement>) =>
        setActive(clamp(stepAt(event.clientX - event.currentTarget.getBoundingClientRect().left))),
      onPointerLeave: (event: PointerEvent<HTMLElement>) => {
        // A tap should leave its details open.
        if (event.pointerType === "mouse") setActive(null);
      },
      onBlur: () => setActive(null),
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const jump = { ArrowLeft: -1, ArrowRight: 1, PageDown: -30, PageUp: 30 }[event.key];
        if (jump) setActive(clamp((active ?? start) + jump));
        else if (event.key === "Home") setActive(0);
        else if (event.key === "End") setActive(count - 1);
        else if (event.key === "Escape") return setActive(null);
        else return;
        event.preventDefault();
      },
    },
  };
}

/** Lines the graph up with the page's text, while its water runs to the edge of the screen. */
export function gutter(width: number): number {
  const edge = width < 640 ? 20 : Math.max(32, (width - 1200) / 2);
  return edge + (width < 640 ? 44 : 60);
}

/** About one label for every 90 pixels, placed on the first day of a month where possible. */
function dateLabels(dates: string[], width: number): { step: number; text: string }[] {
  const starts = dates.flatMap((date, step) => (date.endsWith("-01") ? [step] : []));
  const room = Math.max(2, Math.floor(width / 90));
  const every = Math.ceil(starts.length / room);
  if (starts.length >= 3) {
    return starts
      .filter((_, n) => n % every === 0)
      .map((step) => ({
        step,
        text: shortMonth(dates[step]!, dates[step]!.slice(5, 7) === "01"),
      }));
  }
  const gap = Math.ceil(dates.length / room);
  return dates.flatMap((date, step) => (step % gap === 0 ? [{ step, text: shortDate(date) }] : []));
}

type PlotProps = { points: BalancePoint[]; currency: string | null };

function BalancePlot({
  points,
  ahead,
  currency,
  owesOnly,
}: PlotProps & { ahead: Forecast["balance"]; owesOnly: boolean }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const left = gutter(width);
  const height = width < 640 ? 260 : 360;
  const levels: Level[] = [
    ...points.map((point) => ({ value: owesOnly ? Number(point.owed) : net(point) })),
    ...ahead.map(({ range }) => ({
      value: Number(range.amount),
      low: Number(range.low),
      high: Number(range.high),
    })),
  ];
  const dates = [...points, ...ahead].map((item) => item.date);
  const { active, events } = usePicker(levels.length, points.length - 1, (x) =>
    Math.round(((x - left) / (width - left)) * (levels.length - 1)),
  );
  const point = active === null ? undefined : points[active];
  const predicted = active === null ? undefined : ahead[active - points.length];
  const show = (value: number | string) => money(Number(value), currency);
  const text = point
    ? `${shortDate(point.date)}: ${show(levels[active!]!.value)}`
    : predicted
      ? `${shortDate(predicted.date)}, predicted: about ${roundMoney(Number(predicted.range.amount), currency)}, between ${roundMoney(Number(predicted.range.low), currency)} and ${roundMoney(Number(predicted.range.high), currency)}`
      : `From ${show(levels[0]!.value)} on ${shortDate(dates[0]!)} to ${show(levels[points.length - 1]!.value)} today`;

  return (
    <div
      className="plot"
      ref={ref}
      tabIndex={0}
      role="slider"
      aria-label="Balance by day"
      aria-valuemin={0}
      aria-valuemax={levels.length - 1}
      aria-valuenow={active ?? points.length - 1}
      aria-valuetext={text}
      {...events}
    >
      <Water
        levels={levels}
        known={points.length}
        width={width}
        height={height}
        left={left}
        label={(value) => roundMoney(value, currency, true)}
        active={active}
        dates={dateLabels(dates, width - left)}
      />
      {active !== null && (
        <Details x={left + ((width - left) * active) / (levels.length - 1)} width={width}>
          {point && (
            <>
              <p>{shortDate(point.date)}</p>
              <strong>{show(levels[active]!.value)}</strong>
              <dl>
                {!owesOnly && Number(point.owed) !== 0 && (
                  <>
                    <dt>In the bank</dt>
                    <dd>{show(point.cash)}</dd>
                    <dt>Owed on cards</dt>
                    <dd>{show(point.owed)}</dd>
                  </>
                )}
                <dt className="key-in">Income that day</dt>
                <dd>{show(point.income)}</dd>
                <dt className="key-out">Spending that day</dt>
                <dd>{show(point.spending)}</dd>
              </dl>
            </>
          )}
          {predicted && (
            <>
              <p>{shortDate(predicted.date)}, predicted</p>
              <strong>About {roundMoney(Number(predicted.range.amount), currency)}</strong>
              <p>
                {roundMoney(Number(predicted.range.low), currency)} to{" "}
                {roundMoney(Number(predicted.range.high), currency)}
              </p>
            </>
          )}
        </Details>
      )}
    </div>
  );
}

function FlowPlot({ points, by, currency }: PlotProps & { by: "week" | "month" }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const left = gutter(width);
  const height = width < 640 ? 260 : 360;
  const items = flows(points, by);
  const band = (width - left - 24) / items.length;
  const { active, events } = usePicker(items.length, items.length - 1, (x) =>
    Math.floor((x - left) / band),
  );
  const show = (value: number) => money(value, currency);
  const name = (item: Flow) => {
    const whole = item.start.endsWith("-01");
    return by === "month" && whole
      ? monthName(item.start)
      : `${shortDate(item.start)} to ${shortDate(item.end)}`;
  };
  const every = Math.ceil(items.length / Math.max(2, Math.floor((width - left) / 64)));
  const picked = active === null ? undefined : items[active];
  const shown = picked ?? items.at(-1)!;

  return (
    <div
      className="plot"
      ref={ref}
      tabIndex={0}
      role="slider"
      aria-label={`Income and spending by ${by}`}
      aria-valuemin={0}
      aria-valuemax={items.length - 1}
      aria-valuenow={active ?? items.length - 1}
      aria-valuetext={`${name(shown)}: ${show(shown.income)} in, ${show(shown.spending)} out`}
      {...events}
    >
      <FlowBars
        flows={items}
        width={width}
        height={height}
        left={left}
        label={(value) => roundMoney(value, currency, true)}
        active={active}
        dates={items.flatMap((item, step) =>
          step % every === 0
            ? [{ step, text: by === "month" ? shortMonth(item.start) : shortDate(item.start) }]
            : [],
        )}
      />
      {picked && (
        <Details x={left + band * (active! + 0.5)} width={width}>
          <p>{name(picked)}</p>
          <strong>{show(picked.income - picked.spending)} left over</strong>
          <dl>
            <dt className="key-in">Income</dt>
            <dd>{show(picked.income)}</dd>
            <dt className="key-out">Spending</dt>
            <dd>{show(picked.spending)}</dd>
          </dl>
        </Details>
      )}
    </div>
  );
}

const DETAILS_WIDTH = 256;

export function Details({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  // Beside the pointer, on whichever side has room.
  const right = x + 16 + DETAILS_WIDTH > width - 8;
  const place = right ? Math.max(8, x - 16 - DETAILS_WIDTH) : x + 16;
  return (
    <div className="details" style={{ width: DETAILS_WIDTH, transform: `translateX(${place}px)` }}>
      {children}
    </div>
  );
}

/** The same numbers as the graph, for anyone who would rather read them. */
function MonthTable({ points, currency, balance }: PlotProps & { balance: boolean }) {
  const rows = flows(points, "month").toReversed();
  const byDate = new Map(points.map((point) => [point.date, net(point)]));
  return (
    <details className="graph-table">
      <summary>Show as a table</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Income</th>
            <th scope="col">Spending</th>
            {balance && <th scope="col">Balance at the end</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.start}>
              <th scope="row">{shortMonth(row.start, true)}</th>
              <td>{money(row.income, currency)}</td>
              <td>{money(row.spending, currency)}</td>
              {balance && <td>{money(byDate.get(row.end)!, currency)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
