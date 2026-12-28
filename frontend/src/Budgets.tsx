import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { api, type Budget, type MonthSummary } from "./api";
import { category, money } from "./format";
import { say } from "./Toasts";

type Props = {
  month: MonthSummary;
  currency: string | null;
  /** Whether the rest of the page is about only some of the accounts. */
  partly: boolean;
};

/** Limits apply to every month, and are compared with the month on screen. */
export function Budgets({ month, currency, partly }: Props) {
  const budgets = useQuery({ queryKey: ["budgets"], queryFn: api.budgets });
  const [editing, setEditing] = useState<string | null>(null);

  const used = new Set(budgets.data?.budgets.map((budget) => budget.category));
  const unused = budgets.data?.categories.filter((name) => !used.has(name)) ?? [];
  const spentOn = (name: string) =>
    Number(month.categories.find((item) => item.category === name)?.amount ?? 0);

  return (
    <section className="card" aria-labelledby="budgets-heading">
      <h2 id="budgets-heading">Budgets</h2>
      {partly && <p className="hint">Budgets always count all of your accounts.</p>}
      {budgets.isPending && <p className="hint">Loading your budgets…</p>}
      {budgets.error && (
        <p className="error" role="alert">
          {budgets.error.message}
        </p>
      )}
      {budgets.data?.budgets.length === 0 && (
        <p className="hint">Set a monthly limit for a category to see how much is left.</p>
      )}
      <ul>
        {budgets.data?.budgets.map((budget) => (
          <li key={budget.category}>
            {editing === budget.category ? (
              <BudgetForm budget={budget} onDone={() => setEditing(null)} />
            ) : (
              <BudgetRow
                budget={budget}
                spent={spentOn(budget.category)}
                currency={currency}
                onEdit={() => setEditing(budget.category)}
              />
            )}
          </li>
        ))}
      </ul>
      {unused.length > 0 && editing === null && <BudgetForm categories={unused} />}
    </section>
  );
}

type RowProps = { budget: Budget; spent: number; currency: string | null; onEdit: () => void };

function BudgetRow({ budget, spent, currency, onEdit }: RowProps) {
  const queryClient = useQueryClient();
  const name = category(budget.category);
  const remove = useMutation({
    mutationFn: () => api.removeBudget(budget.category),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["budgets"] });
      say(`Removed the ${name} budget.`, async () => {
        await api.setBudget(budget.category, budget.limit);
        await queryClient.invalidateQueries({ queryKey: ["budgets"] });
        say(`Brought back the ${name} budget.`);
      });
    },
  });
  const limit = Number(budget.limit);
  const left = limit - spent;
  // Compare whole cents, because 0.1 + 0.2 isn't exactly 0.3 here.
  const over = Math.round(left * 100) < 0;
  const width = Math.min(100, Math.max(0, (spent / limit) * 100));

  return (
    <div className="measure">
      <span>{name}</span>
      <span className={over ? "amount error" : "amount"}>
        {over ? `${money(-left, currency)} over` : `${money(left, currency)} left`}
      </span>
      <span className={over ? "track track-over" : "track"} aria-hidden="true">
        <span style={{ width: `${width}%` }} />
      </span>
      <span className="hint">
        {money(spent, currency)} of {money(limit, currency)}
      </span>
      <span className="measure-actions">
        <button className="link-button" onClick={onEdit} aria-label={`Change ${name} budget`}>
          Change
        </button>
        <button
          className="link-button"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
          aria-label={`Remove ${name} budget`}
        >
          Remove
        </button>
      </span>
      {remove.error && (
        <span className="error" role="alert">
          {remove.error.message}
        </span>
      )}
    </div>
  );
}

type FormProps =
  | { budget: Budget; onDone: () => void; categories?: undefined }
  | { categories: string[]; budget?: undefined; onDone?: undefined };

/** Adds a budget for one of `categories`, or changes the limit of `budget`. */
function BudgetForm({ budget, categories, onDone }: FormProps) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: ({ name, limit }: { name: string; limit: string }) => api.setBudget(name, limit),
    onSuccess: async (_, { name }) => {
      await queryClient.invalidateQueries({ queryKey: ["budgets"] });
      say(`Saved the ${category(name)} budget.`);
      onDone?.();
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    save.mutate(
      { name: budget?.category ?? String(form.get("category")), limit: String(form.get("limit")) },
      { onSuccess: () => element.reset() },
    );
  }

  return (
    <form className="budget-form" onSubmit={onSubmit}>
      {categories ? (
        <label>
          Category
          <select name="category">
            {categories.map((name) => (
              <option key={name} value={name}>
                {category(name)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>{category(budget.category)}</p>
      )}
      <label>
        Monthly limit
        <input
          name="limit"
          type="number"
          inputMode="decimal"
          min="0.01"
          max="9999999.99"
          step="0.01"
          defaultValue={budget?.limit}
          autoFocus={budget !== undefined}
          required
        />
      </label>
      <button className="button button-secondary" disabled={save.isPending}>
        {budget ? "Save" : "Add budget"}
      </button>
      {onDone && (
        <button type="button" className="link-button" onClick={onDone}>
          Cancel
        </button>
      )}
      {save.error && (
        <p className="error" role="alert">
          {save.error.message}
        </p>
      )}
    </form>
  );
}
