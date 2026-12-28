import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";

import { type Account, type AccountInput, api, BANK_DATA, type Purpose } from "./api";
import { say } from "./Toasts";

/** The ones whose files have columns of their own. Any other bank's plain CSV works too. */
export const PROVIDERS = ["Bank of America", "PayPal", "Cash App"];
const APPS = ["PayPal", "Cash App"];
const OTHER = "other";
const KINDS = { checking: "Checking", savings: "Savings", "credit card": "Credit card", wallet: "Payment app" };
type Kind = keyof typeof KINDS;

/** Accounts and everything worked out from them. */
export function useReload() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: ["connections"] });
    await queryClient.invalidateQueries({ queryKey: [BANK_DATA] });
  };
}

const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

export function AddAccount({ onAdded }: { onAdded: (id: string) => void }) {
  const reload = useReload();
  const [provider, setProvider] = useState(PROVIDERS[0]!);
  const add = useMutation({
    mutationFn: api.addAccount,
    onSuccess: async ({ id }, { name }) => {
      await reload();
      say(`Added ${name}.`);
      onAdded(id);
    },
  });
  const [kind, setKind] = useState<Kind>("checking");
  const app = APPS.includes(provider);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const institution = provider === OTHER ? text(form, "institution") : provider;
    add.mutate(
      {
        ...readShared(form),
        name: text(form, "name") || institution,
        institution,
        kind: app ? "wallet" : kind,
      },
      { onSuccess: () => element.reset() },
    );
  }

  return (
    <form className="goal-form" onSubmit={onSubmit}>
      <label>
        Where is it?
        <select value={provider} onChange={(event) => setProvider(event.target.value)}>
          {PROVIDERS.map((name) => (
            <option key={name}>{name}</option>
          ))}
          <option value={OTHER}>Another bank or app</option>
        </select>
      </label>
      {provider === OTHER && (
        <label>
          Name of the bank or app
          <input name="institution" maxLength={60} pattern=".*\S.*" autoComplete="off" required />
        </label>
      )}
      <label>
        Your name for it, if you want one
        <input
          name="name"
          maxLength={60}
          autoComplete="off"
          placeholder={provider === OTHER ? undefined : provider}
        />
      </label>
      {!app && (
        <label>
          Type
          <select value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
            {Object.entries(KINDS).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <PurposeField />
      <BalanceField card={!app && kind === "credit card"} />
      <div className="form-actions">
        <button className="button" disabled={add.isPending}>
          Add account
        </button>
      </div>
      {add.error && (
        <p className="error" role="alert">
          {add.error.message}
        </p>
      )}
    </form>
  );
}

export function EditAccount({ account, onDone }: { account: Account; onDone: () => void }) {
  const reload = useReload();
  const own = account.institution !== null;
  const save = useMutation({
    mutationFn: (input: AccountInput) => api.changeAccount(account.id, input),
    onSuccess: async (_, { name }) => {
      await reload();
      say(`Saved ${name}.`);
      onDone();
    },
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    save.mutate({ ...readShared(form), name: text(form, "name") || account.bank_name });
  }

  return (
    <form className="goal-form" onSubmit={onSubmit} aria-label={`Change ${account.name}`}>
      <label>
        Name
        <input
          name="name"
          defaultValue={account.name}
          maxLength={60}
          placeholder={account.bank_name}
          autoComplete="off"
          autoFocus
        />
      </label>
      <PurposeField value={account.purpose} />
      {own ? (
        <BalanceField card={account.type === "credit"} value={account.current_balance} />
      ) : (
        <p className="hint">The balance comes from the bank.</p>
      )}
      <div className="form-actions">
        <button className="button" disabled={save.isPending}>
          Save
        </button>
        <button type="button" className="link-button" onClick={onDone}>
          Cancel
        </button>
      </div>
      {save.error && (
        <p className="error" role="alert">
          {save.error.message}
        </p>
      )}
    </form>
  );
}

function readShared(form: FormData): AccountInput {
  return {
    name: text(form, "name"),
    purpose: text(form, "purpose") as Purpose,
    balance: text(form, "balance") || null,
  };
}

function PurposeField({ value = "personal" }: { value?: Purpose }) {
  return (
    <fieldset className="purpose">
      <legend>What it's for</legend>
      {(["personal", "business"] as const).map((purpose) => (
        <label key={purpose} className="check">
          <input type="radio" name="purpose" value={purpose} defaultChecked={purpose === value} />
          {purpose === "personal" ? "Personal" : "Business"}
        </label>
      ))}
    </fieldset>
  );
}

function BalanceField({ card, value }: { card: boolean; value?: string | null }) {
  return (
    <label>
      {card ? "Owed today, if you know it" : "Balance today, if you know it"}
      <input
        name="balance"
        type="number"
        inputMode="decimal"
        min="-99999999.99"
        max="99999999.99"
        step="0.01"
        defaultValue={value ?? undefined}
      />
    </label>
  );
}
