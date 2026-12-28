import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";

import { api, BANK_DATA, type Balances, type Connection, type Goal, type Scenario, type WhatIf } from "./api";
import { Details, gutter, usePicker } from "./BalanceGraph";
import { isoDate, money, roundMoney, shortDate, shortMonth } from "./format";
import { useGoals } from "./GoalsPage";
import { cents } from "./loan";
import { BrokenBanks } from "./Overview";
import {
  assumptionsInput,
  bankFacts,
  describe,
  draftAssumptions,
  type DraftAssumptions,
  type DraftChange,
  draftOf,
  type DraftScenario,
  EMPTY_SCENARIO,
  goalDates,
  goalTiming,
  inputOf,
  newChange,
  readAssumptions,
  readChange,
  type Results,
  sameDraft,
} from "./plan";
import { ALL } from "./scope";
import { useWidth } from "./useWidth";
import { Water } from "./Water";
import {
  type Assumptions,
  type Change,
  loanOf,
  monthlyEffect,
  pastMiss,
  type Projection,
  project,
} from "./whatif";
import { AssumptionFields, ChangeForm, NameField } from "./WhatIfFields";

const HORIZONS = [
  { name: "1Y", label: "1 year", months: 12 },
  { name: "3Y", label: "3 years", months: 36 },
  { name: "5Y", label: "5 years", months: 60 },
  { name: "10Y", label: "10 years", months: 120 },
];
const MOST_CHANGES = 20;

const SAVED = ["what-if"];
const DRAFT = ["what-if-draft"];
/** What is on screen but not saved yet. Null assumptions are the saved ones. */
type Draft = { scenario: DraftScenario; assumptions: DraftAssumptions | null };
const EMPTY: Draft = { scenario: EMPTY_SCENARIO, assumptions: null };

type SetDraft = (change: (draft: Draft) => Partial<Draft>) => void;

/** Copied to the other cached data, so it survives a visit to another page and is gone after
 * logging out. */
function useDraft(): [Draft, SetDraft] {
  const queryClient = useQueryClient();
  const kept = () => queryClient.getQueryData<Draft>(DRAFT) ?? EMPTY;
  const [draft, setDraft] = useState(kept);
  return [
    draft,
    (change) => {
      const next = { ...kept(), ...change(kept()) };
      queryClient.setQueryDefaults(DRAFT, { gcTime: Infinity, structuralSharing: false });
      queryClient.setQueryData(DRAFT, next);
      setDraft(next);
    },
  ];
}

export function WhatIfPage({ connections }: { connections: Connection[] }) {
  const balances = useQuery({
    queryKey: [BANK_DATA, "balances", ALL],
    queryFn: () => api.balances(ALL),
  });
  const saved = useQuery({ queryKey: SAVED, queryFn: api.whatIf });
  const error = (!balances.data && balances.error) || (!saved.data && saved.error);

  return (
    <main>
      <title>What if | ClearWorth</title>
      {balances.data && saved.data ? (
        <Planner balances={balances.data} saved={saved.data} connections={connections} />
      ) : (
        <>
          <div className="band">
            <div className="band-inner">
              <h1>What if</h1>
            </div>
          </div>
          <div className="page">
            {error ? (
              <p className="card error" role="alert">
                {error.message}
              </p>
            ) : (
              <p className="card">Working out where you are heading…</p>
            )}
          </div>
        </>
      )}
    </main>
  );
}

type PlannerProps = { balances: Balances; saved: WhatIf; connections: Connection[] };

function Planner({ balances, saved, connections }: PlannerProps) {
  const [draft, setDraft] = useDraft();
  const [horizon, setHorizon] = useState(HORIZONS[1]!);
  // Counts the scenarios opened, so that each one gets a fresh form without old messages.
  const [opened, setOpened] = useState(0);
  const today = isoDate(new Date());
  const { currency } = balances;
  const bank = useMemo(() => bankFacts(balances, today), [balances, today]);

  const { scenario } = draft;
  const savedAssumptions = draftAssumptions(saved.assumptions);
  const assumptions = draft.assumptions ?? savedAssumptions;
  const readBase = readAssumptions(assumptions, bank);
  const reads = scenario.changes.map((change) => readChange(change, currency));
  const ready = reads.flatMap(({ change }) => (change ? [change] : []));

  const original = saved.scenarios.find(({ id }) => id === scenario.id);
  const unsaved = !sameDraft(scenario, original ? draftOf(original) : EMPTY_SCENARIO);
  const assumptionsUnsaved =
    JSON.stringify(assumptions) !== JSON.stringify(savedAssumptions) && draft.assumptions !== null;
  useWarning(unsaved || assumptionsUnsaved);

  function open(next: DraftScenario) {
    const name = scenario.name.trim() || "this scenario";
    if (unsaved && !window.confirm(`Leave ${name} without saving what you changed?`)) return;
    setDraft(() => ({ scenario: next }));
    setOpened(opened + 1);
  }
  const openSaved = (id: string) => {
    const found = saved.scenarios.find((item) => item.id === id);
    open(found ? draftOf(found) : EMPTY_SCENARIO);
  };
  const setChanges = (changes: DraftChange[]) => setDraft(() => ({ scenario: { ...scenario, changes } }));

  const base = readBase.values;
  const results = base && work(base, ready, today, horizon.months);
  const left = scenario.changes.length - ready.length;
  // What the bank can't say gets asked for first. This doesn't depend on what is typed, because
  // a form that moves while someone types in it loses their place.
  const asks = bank.balance === null || bank.usual === null;
  const waiting = connections.some(({ status }) => status === "syncing");
  // Only accounts in the same currency could have been added.
  const missing = balances.left_out.filter(({ balance, reason }) => reason === "unknown" || Number(balance) !== 0);

  const assumptionsCard = (
    <AssumptionsCard
      draft={assumptions}
      bank={bank}
      currency={currency}
      read={readBase}
      unsaved={assumptionsUnsaved}
      onChange={(next) => setDraft(() => ({ assumptions: next }))}
      onSaved={(sent) =>
        setDraft((now) => (now.assumptions === sent ? { assumptions: null } : {}))
      }
    />
  );

  return (
    <>
      <section className="graph" aria-labelledby="what-if-heading">
        <div className="graph-head">
          <div>
            <h1 id="what-if-heading">What if</h1>
            <Headline
              results={results}
              missing={readBase.missing}
              waiting={waiting}
              empty={ready.length === 0}
              currency={currency}
              years={horizon.label}
            />
            {left > 0 && results && (
              <p className="on-dark">
                {left === 1 ? "1 change isn't" : `${left} changes aren't`} finished, so{" "}
                {left === 1 ? "it is" : "they are"} left out of these numbers.
              </p>
            )}
          </div>
          <div className="graph-controls">
            <div className="switch" role="group" aria-label="How far ahead">
              {HORIZONS.map((item) => (
                <button
                  key={item.name}
                  aria-pressed={item === horizon}
                  aria-label={item.label}
                  onClick={() => setHorizon(item)}
                >
                  {item.name}
                </button>
              ))}
            </div>
            {saved.scenarios.length > 0 && (
              <select
                aria-label="Scenario"
                value={original?.id ?? ""}
                onChange={(event) => openSaved(event.target.value)}
              >
                <option value="">New scenario</option>
                {saved.scenarios.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
        {results && (
          <>
            <div className="graph-body">
              <PathPlot
                key={horizon.name}
                results={results}
                start={base.balance}
                changed={ready.length > 0}
                currency={currency}
              />
            </div>
            <div className="graph-notes">
              <p className="bars-key" aria-hidden="true">
                <span className="swatch swatch-spent">
                  {ready.length > 0 ? "Balance with this what-if" : "Balance on your current path"}
                </span>
                {ready.length > 0 && (
                  <span className="swatch swatch-usual">Your current path</span>
                )}
              </p>
              {missing.length > 0 && (
                <p>Not in the balance: {missing.map(({ name }) => name).join(", ")}.</p>
              )}
              <PathTable results={results} currency={currency} />
            </div>
          </>
        )}
      </section>

      <div className="page">
        <BrokenBanks connections={connections} />
        <div className="forecast what-if">
          <div className="stack">
            {asks && assumptionsCard}
            <ScenarioCard
              key={opened}
              scenario={scenario}
              isSaved={original !== undefined}
              unsaved={unsaved}
              valid={ready.length === scenario.changes.length}
              onRename={(name) => setDraft(() => ({ scenario: { ...scenario, name } }))}
              onSaved={(sent, result) =>
                setDraft((now) => {
                  if (now.scenario.id !== sent.id) return {};
                  if (!result || now.scenario === sent) {
                    return { scenario: result ? draftOf(result) : EMPTY_SCENARIO };
                  }
                  // Whatever was typed while it was being saved stays, and still needs saving.
                  return { scenario: { ...now.scenario, id: result.id } };
                })
              }
            >
              {scenario.changes.map((change) => (
                <ChangeForm
                  key={change.key}
                  change={change}
                  today={today}
                  shown={horizon.months}
                  currency={currency}
                  onChange={(next) =>
                    setChanges(scenario.changes.map((item) => (item === change ? next : item)))
                  }
                  onRemove={() => setChanges(scenario.changes.filter((item) => item !== change))}
                />
              ))}
              <AddChange
                empty={scenario.changes.length === 0}
                full={scenario.changes.length >= MOST_CHANGES}
                onAdd={(kind) =>
                  setChanges([...scenario.changes, newChange(kind, today, base?.income ?? null)])
                }
              />
            </ScenarioCard>
            {!asks && assumptionsCard}
          </div>
          <div className="stack">
            {results && (
              <>
                {ready.length > 0 && (
                  <SideBySide results={results} currency={currency} horizon={horizon} />
                )}
                <GoalEffect
                  results={results}
                  start={base.balance}
                  currency={currency}
                  years={horizon.label}
                />
              </>
            )}
          </div>
        </div>
        {base && saved.scenarios.length > 0 && (
          <Compare
            base={base}
            saved={saved}
            draft={original ? scenario : null}
            unsaved={unsaved}
            today={today}
            horizon={horizon}
            currency={currency}
            onOpen={openSaved}
          />
        )}
        <section className="card" aria-labelledby="how-heading">
          <h2 id="how-heading">How it's worked out</h2>
          <HowItWorks balances={balances} today={today} horizon={horizon} currency={currency} />
        </section>
      </div>
    </>
  );
}

/** Asks before the browser closes or reloads the page with something unsaved on it. */
function useWarning(active: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => {
      // Logging out has already cleared the draft, and shouldn't be held up.
      if (queryClient.getQueryData(DRAFT)) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active, queryClient]);
}

function work(base: Assumptions, changes: Change[], today: string, months: number): Results {
  const loans = changes.flatMap((change) => {
    const loan = loanOf(change);
    return loan ? [{ name: change.name, start: change.start, loan }] : [];
  });
  return {
    loans,
    today,
    current: project(base, [], today, months),
    whatIf: project(base, changes, today, months),
    effect: monthlyEffect(changes, today, months, base.incomeGrowth),
  };
}

type HeadlineProps = {
  results: Results | undefined;
  missing: string[];
  waiting: boolean;
  empty: boolean;
  currency: string | null;
  years: string;
};

function Headline({ results, missing, waiting, empty, currency, years }: HeadlineProps) {
  if (!results) {
    return (
      <div className="what-if-summary">
        <p className="figure">First, where are you now?</p>
        <p className="on-dark">
          {waiting && "Your bank is still sending transactions. This can take a minute. "}
          {missing.length > 0
            ? `There isn't enough bank data to work out your ${missing.join(", ").replace(/, ([^,]*)$/, " and $1")}. Fill it in below, and nothing is guessed.`
            : "One of your assumptions needs another look below."}
        </p>
      </div>
    );
  }
  if (empty) {
    const end = results.current.steps.at(-1)!;
    return (
      <div className="what-if-summary">
        <p className="figure">{money(end.balance, currency)}</p>
        <p className="on-dark">
          That is where your balance is heading in {years}. Fill in a change below to see what it
          would do. Your real data stays as it is.
        </p>
      </div>
    );
  }
  const [first, ...rest] = describe(results, currency, years);
  return (
    <div className="what-if-summary" role="status">
      <p className="figure">{first}</p>
      {rest.map((text) => (
        <p key={text} className="on-dark">
          {text}
        </p>
      ))}
    </div>
  );
}

type PathPlotProps = {
  results: Results;
  start: number;
  changed: boolean;
  currency: string | null;
};

function PathPlot({ results, start, changed, currency }: PathPlotProps) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const left = gutter(width);
  const height = width < 640 ? 240 : 320;
  const { today, current, whatIf } = results;
  const balancesOf = ({ steps }: Projection) => [start, ...steps.map((step) => step.balance)];
  const [now, then] = [balancesOf(current), balancesOf(whatIf)];
  const dates = [today, ...whatIf.steps.map((step) => step.date)];
  const last = dates.length - 1;
  const { active, events } = usePicker(dates.length, last, (x) =>
    Math.round(((x - left) / (width - left)) * last),
  );
  const show = (value: number) => money(value, currency);
  const at = active ?? last;
  const every = Math.ceil(dates.length / Math.max(2, Math.floor((width - left) / 90)));

  return (
    <div
      className="plot"
      ref={ref}
      tabIndex={0}
      role="slider"
      aria-label="Balance by month"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={at}
      aria-valuetext={`${shortDate(dates[at]!)}: ${show(then[at]!)}${changed ? `, or ${show(now[at]!)} on your current path` : ""}`}
      {...events}
    >
      <Water
        levels={then.map((value) => ({ value }))}
        known={then.length}
        usual={changed ? now : []}
        buoy={false}
        width={width}
        height={height}
        left={left}
        label={(value) => roundMoney(value, currency, true)}
        active={active}
        dates={dates.flatMap((date, step) =>
          // The last label sits left of the edge, so it needs a full gap after it.
          step % every === 0 && (step === 0 || last - step >= every)
            ? [{ step, text: step ? shortMonth(date, true) : "Today" }]
            : [],
        )}
      />
      {active !== null && (
        <Details x={left + ((width - left) * active) / last} width={width}>
          <p>{shortDate(dates[active]!)}</p>
          <strong>{show(then[active]!)}</strong>
          {changed && (
            <dl>
              <dt>Current path</dt>
              <dd>{show(now[active]!)}</dd>
              <dt>Difference</dt>
              <dd>{signed(then[active]! - now[active]!, currency)}</dd>
            </dl>
          )}
        </Details>
      )}
    </div>
  );
}

/** With a plus or a minus, for differences. */
function signed(value: number, currency: string | null): string {
  const exact = cents(value);
  return exact > 0 ? `+${money(exact, currency)}` : money(exact, currency);
}

function PathTable({ results, currency }: { results: Results; currency: string | null }) {
  const show = (value: number) => money(value, currency);
  return (
    <details className="graph-table table-details">
      <summary>Show as a table</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">Month until</th>
            <th scope="col">Left over now</th>
            <th scope="col">What if</th>
            <th scope="col">Balance now</th>
            <th scope="col">What if</th>
          </tr>
        </thead>
        <tbody>
          {results.whatIf.steps.map((step, n) => (
            <tr key={step.date}>
              <th scope="row">{shortDate(step.date)}</th>
              <td>{show(results.current.steps[n]!.net)}</td>
              <td>{show(step.net)}</td>
              <td>{show(results.current.steps[n]!.balance)}</td>
              <td>{show(step.balance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

type Horizon = (typeof HORIZONS)[number];
type ResultProps = { results: Results; currency: string | null };

const lowest = ({ steps }: Projection) => Math.min(...steps.map((step) => step.balance));

function SideBySide({ results, currency, horizon }: ResultProps & { horizon: Horizon }) {
  const { current, whatIf, effect } = results;
  const month = current.steps[effect?.step ?? 0]!;
  const income = effect?.income ?? 0;
  const costs = effect?.costs ?? 0;
  const over = month.income - month.spending + month.other;
  const balanceAt = (label: string, months: number): Row => [
    label,
    current.steps[months - 1]!.balance,
    whatIf.steps[months - 1]!.balance,
  ];
  type Row = [label: string, now: number, then: number, lessIsBetter?: boolean];
  const monthly: Row[] = [
    ["Income", month.income, month.income + income],
    ["Spending", month.spending, month.spending + costs, true],
    ...(month.other === 0 ? [] : [["Other money", month.other, month.other] as Row]),
    ["Left over", over, over + income - costs],
  ];
  const balance: Row[] = [
    ...(horizon.months > 12 ? [balanceAt("After 1 year", 12)] : []),
    balanceAt(`After ${horizon.label}`, horizon.months),
    ["Lowest", lowest(current), lowest(whatIf)],
  ];
  const group = (title: string, rows: Row[]) => (
    <tbody>
      <tr>
        <th scope="rowgroup" colSpan={4} className="table-group">
          {title}
        </th>
      </tr>
      {rows.map(([label, now, then, lessIsBetter]) => {
        const change = cents(then - now);
        const tone = change === 0 ? "" : change > 0 !== !!lessIsBetter ? "money-in" : "error";
        return (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{roundMoney(now, currency)}</td>
            <td>{roundMoney(then, currency)}</td>
            <td className={tone}>
              {change > 0 && Math.round(change) > 0 ? "+" : ""}
              {roundMoney(change, currency)}
            </td>
          </tr>
        );
      })}
    </tbody>
  );
  return (
    <section className="card" aria-labelledby="side-heading">
      <h2 id="side-heading">Side by side</h2>
      <div className="table-details">
        <table className="side-by-side">
          <thead>
            <tr>
              <td />
              <th scope="col">Current path</th>
              <th scope="col">What if</th>
              <th scope="col">Change</th>
            </tr>
          </thead>
          {group("An ordinary month", monthly)}
          {group("Balance", balance)}
        </table>
      </div>
      <p className="hint side-note">
        Costs that come once or yearly aren't part of an ordinary month, but they are in the
        balance.
      </p>
    </section>
  );
}

type GoalProps = ResultProps & { start: number; years: string };

function GoalEffect({ results, start, currency, years }: GoalProps) {
  const query = useGoals();
  const all = query.data?.goals ?? [];
  const open = all.filter((goal) => !goal.reached);
  // Amounts in different currencies can't be compared.
  const same = (goal: Goal) => !goal.currency || !currency || goal.currency === currency;
  const goals = open.filter(same);
  const now = goalDates(goals, start, results.current);
  const then = goalDates(goals, start, results.whatIf);
  const name = (date: string | null) => (date ? shortMonth(date, true) : `Not in ${years}`);

  return (
    <section className="card" aria-labelledby="goal-effect-heading">
      <h2 id="goal-effect-heading">Your goals</h2>
      {query.isPending && <p className="hint">Loading your goals…</p>}
      {query.error && !query.data && (
        <p className="error" role="alert">
          {query.error.message}
        </p>
      )}
      {query.data && goals.length === 0 && (
        <p className="hint">
          {all.length === 0
            ? "You have no saving goals yet. Once you add one, this shows how a what-if would move it."
            : "You have no open goals that this could change."}
        </p>
      )}
      {goals.length > 0 && (
        <>
          <ul className="rows">
            {goals.map((goal, n) => {
              const picked = goal.target_date;
              const timing = picked && goalTiming(picked, then[n]!, results.whatIf);
              return (
                <li key={goal.id} className="goal-effect">
                  <span className="row-title">{goal.name}</span>
                  <span>
                    {now[n] === then[n]
                      ? `${name(then[n]!)}, the same as now`
                      : `${name(then[n]!)} instead of ${name(now[n]!).replace("Not", "not")}`}
                  </span>
                  {picked && (
                    <span className={timing === "late" ? "error" : "hint"}>
                      {timing === "unknown"
                        ? `The graph ends before the ${shortDate(picked)} you picked, so it can't tell yet`
                        : `${timing === "late" ? "Later than" : "In time for"} the ${shortDate(picked)} you picked`}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="hint">
            The earliest you could reach each one, if everything left over from today went to your
            goals, one after the other.
          </p>
        </>
      )}
      {open.length > goals.length && (
        <p className="hint">Goals in another currency are left out.</p>
      )}
    </section>
  );
}

type CardProps = {
  scenario: DraftScenario;
  isSaved: boolean;
  unsaved: boolean;
  valid: boolean;
  onRename: (name: string) => void;
  /** With what was sent and what came back, which is nothing after it was deleted. */
  onSaved: (sent: DraftScenario, result: Scenario | null) => void;
  children: ReactNode;
};

function ScenarioCard(props: CardProps) {
  const { scenario, isSaved, unsaved, valid, onRename, onSaved, children } = props;
  const queryClient = useQueryClient();
  const [tried, setTried] = useState(false);
  const reload = () => queryClient.invalidateQueries({ queryKey: SAVED });
  const save = useMutation({
    mutationFn: ({ sent, copy }: { sent: DraftScenario; copy: boolean }) => {
      const input = inputOf(sent);
      if (sent.id && isSaved && !copy) return api.changeScenario(sent.id, input);
      const name = copy ? `${input.name.slice(0, 55)} copy` : input.name;
      return api.addScenario({ ...input, name });
    },
    onSuccess: async (result, { sent }) => {
      await reload();
      onSaved(sent, result);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteScenario(scenario.id!),
    onSuccess: async () => {
      onSaved(scenario, null);
      await reload();
    },
  });
  const busy = save.isPending || remove.isPending;

  const unready =
    scenario.changes.length === 0
      ? "Add a change first."
      : !valid
        ? "Finish or remove the changes that have a note under them first."
        : !scenario.name.trim()
          ? "Give the scenario a name first."
          : null;
  const problem = tried ? unready : null;
  function submit(copy: boolean) {
    setTried(unready !== null);
    if (!unready) save.mutate({ sent: scenario, copy });
  }
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    submit(false);
  }
  function onDelete() {
    if (window.confirm(`Delete the scenario ${scenario.name}? Your real data isn't affected.`)) {
      remove.mutate();
    }
  }

  return (
    <section className="card" aria-labelledby="scenario-heading">
      <h2 id="scenario-heading">{isSaved ? "Change this scenario" : "Build a scenario"}</h2>
      <form className="scenario-form" onSubmit={onSubmit} noValidate>
        {children}
        {scenario.changes.length > 0 && (
          <>
            <NameField label="Name of this scenario" value={scenario.name} onChange={onRename} />
            <div className="form-actions scenario-actions">
              <button className="button" disabled={busy}>
                {isSaved ? "Save changes" : "Save scenario"}
              </button>
              {isSaved && (
                <>
                  <button
                    type="button"
                    className="link-button"
                    disabled={busy}
                    onClick={() => submit(true)}
                  >
                    Save as a copy
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    disabled={busy}
                    onClick={onDelete}
                  >
                    Delete
                  </button>
                </>
              )}
              <span className="hint" role="status">
                {isSaved ? (unsaved ? "Not saved yet" : "Saved") : ""}
              </span>
            </div>
          </>
        )}
        {(problem ?? save.error ?? remove.error) && (
          <p className="error" role="alert">
            {problem ?? (save.error ?? remove.error)!.message}
          </p>
        )}
      </form>
    </section>
  );
}

type AddProps = { empty: boolean; full: boolean; onAdd: (kind: Change["kind"]) => void };

function AddChange({ empty, full, onAdd }: AddProps) {
  if (full) return <p className="hint">A scenario can have {MOST_CHANGES} changes.</p>;
  const kinds: [Change["kind"], string][] = [
    ["loan", "Buy something with a loan"],
    ["income", "Change my income"],
    ["money", "Other cost or income"],
  ];
  return (
    <div className="add-change">
      <p>{empty ? "What are you thinking about?" : "Add another change to this scenario"}</p>
      <div className="add-buttons">
        {kinds.map(([kind, text]) => (
          <button
            key={kind}
            type="button"
            className={empty ? "button" : "button button-secondary"}
            onClick={() => onAdd(kind)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

type AssumptionsProps = Parameters<typeof AssumptionFields>[0] & {
  unsaved: boolean;
  onSaved: (sent: DraftAssumptions) => void;
};

function AssumptionsCard({ unsaved, onSaved, ...fields }: AssumptionsProps) {
  const queryClient = useQueryClient();
  const { draft, onChange, read } = fields;
  const save = useMutation({
    mutationFn: (sent: DraftAssumptions) => api.setAssumptions(assumptionsInput(sent)),
    onSuccess: (_, sent) => {
      queryClient.setQueryData<WhatIf>(SAVED, (old) =>
        old ? { ...old, assumptions: assumptionsInput(sent) } : old,
      );
      onSaved(sent);
    },
  });
  const wrong = Object.keys(read.problems).length > 0;
  const typed = [draft.balance, draft.income, draft.spending, draft.other].some(
    (text) => text.trim() !== "",
  );
  return (
    <section className="card card-tinted assumptions" aria-labelledby="assumptions-heading">
      <h2 id="assumptions-heading">Assumptions</h2>
      <p className="hint">
        Every scenario starts from these. Type over a number to use your own, or clear it to follow
        your bank again.
      </p>
      <form
        className="scenario-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!wrong) save.mutate(draft);
        }}
      >
        <AssumptionFields {...fields} />
        <div className="form-actions scenario-actions">
          <button className="button" disabled={!unsaved || wrong || save.isPending}>
            Save assumptions
          </button>
          {typed && fields.bank.usual && (
            <button
              type="button"
              className="link-button"
              onClick={() =>
                onChange({ ...draft, balance: "", income: "", spending: "", other: "" })
              }
            >
              Use my bank's numbers
            </button>
          )}
          <span className="hint" role="status">
            {unsaved ? "Used above, but not saved yet" : save.isSuccess ? "Saved" : ""}
          </span>
        </div>
        {save.error && (
          <p className="error" role="alert">
            {save.error.message}
          </p>
        )}
      </form>
    </section>
  );
}

type CompareProps = {
  base: Assumptions;
  saved: WhatIf;
  /** The saved scenario that is open, with whatever was changed in it. */
  draft: DraftScenario | null;
  unsaved: boolean;
  today: string;
  horizon: Horizon;
  currency: string | null;
  onOpen: (id: string) => void;
};

function Compare(props: CompareProps) {
  const { base, saved, draft, unsaved, today, horizon, currency, onOpen } = props;
  const show = (value: number) => roundMoney(value, currency);
  const current = project(base, [], today, horizon.months);
  const rows = saved.scenarios.map((scenario) => {
    const isOpen = scenario.id === draft?.id;
    const reads = (isOpen ? draft : draftOf(scenario)).changes.map((item) =>
      readChange(item, currency),
    );
    const changes = reads.flatMap(({ change }) => (change ? [change] : []));
    const broken = changes.length < reads.length || changes.length === 0;
    return {
      ...scenario,
      name: isOpen ? draft.name.trim() || scenario.name : scenario.name,
      isOpen,
      result: broken ? null : work(base, changes, today, horizon.months),
      interest: cents(reads.reduce((sum, { loan }) => sum + (loan?.interest ?? 0), 0)),
    };
  });
  const balance = (value: number) => (
    <td className={value < 0 ? "error" : undefined}>{show(value)}</td>
  );
  return (
    <section className="card" aria-labelledby="compare-heading">
      <h2 id="compare-heading">Compare your scenarios</h2>
      <div className="table-details">
        <table className="compare">
          <thead>
            <tr>
              <th scope="col">Scenario</th>
              <th scope="col">Each month</th>
              <th scope="col">After {horizon.label}</th>
              <th scope="col">Lowest balance</th>
              <th scope="col">Loan interest</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Current path</th>
              <td>No change</td>
              {balance(current.steps.at(-1)!.balance)}
              {balance(lowest(current))}
              <td>{show(0)}</td>
            </tr>
            {rows.map(({ id, name, isOpen, result, interest }) => (
              <tr key={id} className={isOpen ? "compare-open" : undefined}>
                <th scope="row">
                  {isOpen ? (
                    <>
                      <b>{name}</b> <span className="hint">{unsaved ? "open, not saved" : "open"}</span>
                    </>
                  ) : (
                    <button className="link-button" onClick={() => onOpen(id)}>
                      {name}
                    </button>
                  )}
                </th>
                {result ? (
                  <>
                    <td>
                      {result.effect ? signed(result.effect.amount, currency) : "No change"}
                    </td>
                    {balance(result.whatIf.steps.at(-1)!.balance)}
                    {balance(lowest(result.whatIf))}
                    <td>{show(interest)}</td>
                  </>
                ) : (
                  <td colSpan={4}>Open it to finish its numbers</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type HowProps = { balances: Balances; today: string; horizon: Horizon; currency: string | null };

function HowItWorks({ balances, today, horizon, currency }: HowProps) {
  const { points } = balances;
  const tested = useMemo(() => {
    const whole = pastMiss(points, today, horizon.months);
    if (whole || horizon.months === 12) return { miss: whole, label: horizon.label };
    return { miss: pastMiss(points, today, 12), label: "1 year" };
  }, [points, today, horizon]);
  const { miss, label } = tested;
  return (
    <ul className="how">
      <li>
        {miss
          ? `Tried on your own past ${miss.tests === 1 ? "once" : `${miss.tests} times`}, the current path was off by up to ${roundMoney(miss.amount, currency)} after ${label}${miss.tests >= 5 ? " in 8 of 10 cases" : ""}.`
          : `There isn't enough history to test how far off the current path would be after ${label}.`}
        {miss && label !== horizon.label && " Further ahead than that can't be tested yet."} A
        what-if is an estimate, not a promise.
      </li>
      <li>
        It goes month by month from today. A change counts from the month its date falls in, and the
        first loan payment is a month after the purchase.
      </li>
      <li>
        Your current path is your average month repeated. The Forecast page looks closer at the next
        3 months, so its numbers can differ a little.
      </li>
      <li>
        The balance is money only. What a car or a house would be worth isn't in it, and neither are
        taxes or what your bank charges below zero.
      </li>
    </ul>
  );
}
