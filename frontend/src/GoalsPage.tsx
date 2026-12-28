import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { type FormEvent, useState } from "react";

import { api, BANK_DATA, type Goal, type GoalAccount, type GoalInput } from "./api";
import { isoDate, money } from "./format";
import { addUp, nextStep, percentSaved } from "./goals";
import { ICON } from "./icons";
import { say } from "./Toasts";

const LARGEST = "9999999.99";

/** Reloads with the transactions, because a goal can follow an account's balance. */
export function useGoals() {
  return useQuery({ queryKey: [BANK_DATA, "goals"], queryFn: api.goals });
}

export function GoalBar({ goal }: { goal: Goal }) {
  return (
    <span className="track" aria-hidden="true">
      <span style={{ width: `${percentSaved(goal)}%` }} />
    </span>
  );
}

export function GoalsPage() {
  const query = useGoals();
  const [editing, setEditing] = useState<string | null>(null);
  // The goal whose form was just closed, so that the keyboard carries on from there.
  const [closed, setClosed] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const goals = query.data?.goals ?? [];
  const accounts = query.data?.accounts ?? [];

  return (
    <main>
      <title>Goals | ClearWorth</title>
      <div className="band">
        <div className="band-inner">
          <h1>Goals</h1>
          {goals.length > 0 && <Totals goals={goals} />}
        </div>
      </div>
      <div className="page">
        {query.isPending && <p className="card">Loading your goals…</p>}
        {query.error && (
          <p className="card error" role="alert">
            {query.error.message}
          </p>
        )}
        {query.data && (
          <div className="forecast">
            <div className="stack">
              {goals.length === 0 && (
                <section className="card" aria-labelledby="no-goals-heading">
                  <h2 id="no-goals-heading">What are you saving for?</h2>
                  <p>
                    A trip, a laptop or a rainy day. Give it a name and an amount, and this page
                    shows how far along you are.
                  </p>
                </section>
              )}
              {goals.map((goal) =>
                editing === goal.id ? (
                  <section key={goal.id} className="card" aria-label={`Change ${goal.name}`}>
                    <h2>Change {goal.name}</h2>
                    <GoalForm
                      goal={goal}
                      accounts={accounts}
                      onDone={() => {
                        setEditing(null);
                        setClosed(goal.id);
                      }}
                    />
                  </section>
                ) : (
                  <GoalCard
                    key={goal.id}
                    goal={goal}
                    focused={closed === goal.id}
                    onEdit={() => setEditing(goal.id)}
                  />
                ),
              )}
            </div>
            <section className="card card-tinted" aria-labelledby="add-goal-heading">
              <h2 id="add-goal-heading">Add a goal</h2>
              <GoalForm accounts={accounts} onDone={setAdded} />
              <p className="hint" role="status">
                {goals.some(({ name }) => name === added) && `Added ${added}.`}
              </p>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

function Totals({ goals }: { goals: Goal[] }) {
  const reached = goals.filter((goal) => goal.reached).length;
  const currency = goals[0]?.currency ?? null;
  // Different currencies can't be added, and then only the count is left to show.
  const same = goals.every((goal) => goal.currency === currency);
  const left = addUp(goals.map((goal) => goal.left));
  return (
    <dl className="figures">
      {same && (
        <>
          <div>
            <dt>Saved</dt>
            <dd>{money(addUp(goals.map((goal) => goal.saved)), currency)}</dd>
          </div>
          <div>
            <dt>Still to go</dt>
            <dd>{money(left, currency)}</dd>
          </div>
        </>
      )}
      <div>
        <dt>Reached</dt>
        <dd>
          {reached} of {goals.length}
        </dd>
      </div>
    </dl>
  );
}

type CardProps = { goal: Goal; focused: boolean; onEdit: () => void };

function GoalCard({ goal, focused, onEdit }: CardProps) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.deleteGoal(goal.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [BANK_DATA, "goals"] });
      say(`Deleted ${goal.name}.`);
    },
  });

  function onDelete() {
    if (window.confirm(`Delete the goal ${goal.name}? No money moves.`)) remove.mutate();
  }

  return (
    <section className="card goal" aria-label={goal.name}>
      <div className="card-head">
        <h2>{goal.name}</h2>
        {goal.reached ? (
          <p className="goal-reached">
            <Check {...ICON} /> Reached
          </p>
        ) : (
          <p className="amount">{percentSaved(goal)}%</p>
        )}
      </div>
      <p>
        <span className="figure">{money(Number(goal.saved), goal.currency)}</span>{" "}
        <span className="hint">of {money(Number(goal.target), goal.currency)}</span>
      </p>
      <GoalBar goal={goal} />
      <p>{nextStep(goal, isoDate(new Date()))}</p>
      <div className="goal-foot">
        <p className="hint">
          {goal.account
            ? `Follows the balance of ${goal.account.name}${goal.account.mask ? ` ending ${goal.account.mask}` : ""}`
            : "You keep the amount saved up to date"}
        </p>
        <span className="measure-actions">
          <button
            className="link-button"
            autoFocus={focused}
            onClick={onEdit}
            aria-label={`Change ${goal.name}`}
          >
            Change
          </button>
          <button
            className="link-button"
            disabled={remove.isPending}
            onClick={onDelete}
            aria-label={`Delete ${goal.name}`}
          >
            Delete
          </button>
        </span>
      </div>
      {remove.error && (
        <p className="error" role="alert">
          {remove.error.message}
        </p>
      )}
    </section>
  );
}

type FormProps = {
  /** The goal to change. Without one, the form adds a new goal. */
  goal?: Goal;
  accounts: GoalAccount[];
  onDone: (name: string) => void;
};

function GoalForm({ goal, accounts, onDone }: FormProps) {
  const queryClient = useQueryClient();
  const [accountId, setAccountId] = useState(goal?.account?.id ?? "");
  const save = useMutation({
    mutationFn: (input: GoalInput) => (goal ? api.changeGoal(goal.id, input) : api.addGoal(input)),
    onSuccess: async ({ name }) => {
      await queryClient.invalidateQueries({ queryKey: [BANK_DATA, "goals"] });
      if (goal) say(`Saved ${name}.`);
      onDone(name);
    },
  });
  const free = accounts.filter(({ goal_id }) => goal_id === null || goal_id === goal?.id);
  // An account can be gone by the time the form is sent, such as after a sync.
  const account = free.find(({ id }) => id === accountId);

  const now = new Date();
  const tomorrow = isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  // A date that has passed can stay, but not be moved to another day in the past.
  const earliest = goal?.target_date && goal.target_date < tomorrow ? goal.target_date : tomorrow;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    save.mutate(
      {
        name: String(form.get("name")),
        target: String(form.get("target")),
        ...(account ? {} : { saved: String(form.get("saved") || "0") }),
        account_id: account?.id ?? null,
        target_date: String(form.get("date")) || null,
      },
      {
        onSuccess: () => {
          element.reset();
          setAccountId("");
        },
      },
    );
  }

  return (
    <form className="goal-form" onSubmit={onSubmit}>
      <label>
        Name
        <input
          name="name"
          defaultValue={goal?.name}
          maxLength={60}
          pattern=".*\S.*"
          title="Give the goal a name"
          autoComplete="off"
          autoFocus={goal !== undefined}
          required
        />
      </label>
      <label>
        Target amount
        <input
          name="target"
          type="number"
          inputMode="decimal"
          min="0.01"
          max={LARGEST}
          step="0.01"
          defaultValue={goal?.target}
          required
        />
      </label>
      {free.length > 0 && (
        <label>
          Amount saved
          <select value={account?.id ?? ""} onChange={(event) => setAccountId(event.target.value)}>
            <option value="">I'll type it in</option>
            {free.map((item) => (
              <option key={item.id} value={item.id}>
                Balance of {item.name}, {money(Number(item.balance), item.currency)}
              </option>
            ))}
          </select>
        </label>
      )}
      {!account && (
        <label>
          Saved so far
          <input
            name="saved"
            type="number"
            inputMode="decimal"
            min="0"
            max={LARGEST}
            step="0.01"
            defaultValue={goal?.saved ?? "0"}
            required
          />
        </label>
      )}
      <label>
        Target date, if there is one
        <input
          name="date"
          type="date"
          min={earliest}
          max="2199-12-31"
          defaultValue={goal?.target_date ?? undefined}
        />
      </label>
      <div className="form-actions">
        <button className="button" disabled={save.isPending}>
          {goal ? "Save" : "Add goal"}
        </button>
        {goal && (
          <button type="button" className="link-button" onClick={() => onDone(goal.name)}>
            Cancel
          </button>
        )}
      </div>
      {save.error && (
        <p className="error" role="alert">
          {save.error.message}
        </p>
      )}
    </form>
  );
}
