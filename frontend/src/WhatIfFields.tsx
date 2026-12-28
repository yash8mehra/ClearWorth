import { type ReactNode, useId } from "react";

import type { SavedAssumptions } from "./api";
import { money, shortMonth } from "./format";
import {
  type BankFacts,
  type DraftAssumptions,
  type DraftChange,
  type DraftLoan,
  EARLIEST,
  LATEST,
  months,
  paidOff,
  readChange,
  type ReadAssumptions,
  type ReadChange,
  readNumber,
  startNote,
} from "./plan";

type FieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: ReactNode;
  placeholder?: string;
  type?: "text" | "date";
  /** Amounts and rates bring up the number keys on a phone. */
  numeric?: boolean;
  maxLength?: number;
  required?: boolean;
};

/** Amounts are typed as text, so that "30,000" works and nothing half-typed gets lost. */
function Field(props: FieldProps) {
  const { label, value, onChange, error, hint, type = "text", numeric = true } = props;
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type={type}
        inputMode={type === "text" && numeric ? "decimal" : undefined}
        value={value}
        placeholder={props.placeholder}
        maxLength={props.maxLength ?? (type === "text" ? 20 : undefined)}
        min={type === "date" ? EARLIEST : undefined}
        max={type === "date" ? LATEST : undefined}
        required={props.required}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {(error || hint) && (
        <p id={`${id}-note`} className={error ? "field-note error" : "field-note hint"}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

export function NameField(props: Pick<FieldProps, "label" | "value" | "onChange" | "error">) {
  return <Field {...props} numeric={false} maxLength={60} />;
}

const TITLES = {
  loan: "Purchase with a loan",
  income: "Change in income",
  money: "Other cost or income",
};

type ChangeProps = {
  change: DraftChange;
  onChange: (change: DraftChange) => void;
  onRemove: () => void;
  today: string;
  /** How many months the graph shows. */
  shown: number;
  currency: string | null;
};

export function ChangeForm({ change, onChange, onRemove, today, shown, currency }: ChangeProps) {
  const read = readChange(change, currency);
  const { problems, message, fittingPayment } = read;
  const set = (values: Partial<DraftChange>) => onChange({ ...change, ...values } as DraftChange);
  const title = change.name.trim() || TITLES[change.kind];

  return (
    <fieldset className="change">
      <legend className="sr-only">
        {TITLES[change.kind]}: {title}
      </legend>
      <div className="card-head">
        <h3>{TITLES[change.kind]}</h3>
        <button
          type="button"
          className="link-button"
          onClick={onRemove}
          aria-label={`Remove ${title}`}
        >
          Remove
        </button>
      </div>
      <div className="field-grid">
        <NameField
          label="What is it?"
          value={change.name}
          onChange={(name) => set({ name })}
          error={problems.name}
        />
        <Field
          label={change.kind === "loan" ? "Date you buy it" : "Start date"}
          type="date"
          value={change.start}
          onChange={(start) => set({ start })}
          error={problems.start}
          hint={startNote(change.start, today, shown)}
        />
        {change.kind === "loan" && (
          <LoanFields change={change} set={set} read={read} currency={currency} />
        )}
        {change.kind === "income" && (
          <>
            <Field
              label="Take-home pay a month now"
              value={change.before}
              onChange={(before) => set({ before })}
              error={problems.before}
              hint="After tax. It starts as your usual monthly income."
            />
            <Field
              label="Take-home pay a month after"
              value={change.after}
              onChange={(after) => set({ after })}
              error={problems.after}
              hint={payHint(change.before, change.after)}
            />
          </>
        )}
        {change.kind === "money" && (
          <>
            <Choice
              label="Direction"
              value={change.direction}
              onChange={(direction) => set({ direction })}
              options={{ out: "Money out", in: "Money in" }}
            />
            <Field
              label="Amount"
              value={change.amount}
              onChange={(amount) => set({ amount })}
              error={problems.amount}
            />
            <Choice
              label="How often"
              value={change.repeat}
              onChange={(repeat) => set({ repeat })}
              options={{ once: "Once", month: "Every month", year: "Every year" }}
            />
            {change.repeat !== "once" && (
              <Field
                label="Last date, if it ends"
                type="date"
                value={change.end}
                onChange={(end) => set({ end })}
                error={problems.end}
              />
            )}
          </>
        )}
      </div>
      <div role="status">
        {message && <p className={message.wrong ? "error" : "hint"}>{message.text}</p>}
        {read.loan && read.loan.borrowed > 0 && (
          <p>
            {money(read.loan.payment, currency)} a month for {months(read.loan.months)}.{" "}
            {money(read.loan.interest, currency)} of interest in total. Paid off in{" "}
            {shortMonth(paidOff(change.start, read.loan, today), true)}.
            {read.loan.payments.at(-1)! > read.loan.payment * 1.02 &&
              ` The last payment is larger, at ${money(read.loan.payments.at(-1)!, currency)}.`}
          </p>
        )}
        {read.loan?.borrowed === 0 && <p>Paid in full, so there is no loan.</p>}
      </div>
      {fittingPayment !== undefined && (
        <button
          type="button"
          className="link-button"
          onClick={() => set({ payment: fittingPayment.toFixed(2) })}
        >
          Use {money(fittingPayment, currency)}
        </button>
      )}
    </fieldset>
  );
}

function payHint(before: string, after: string): string | undefined {
  const [from, to] = [readNumber(before), readNumber(after)];
  if (!from || to === null || !(from > 0) || Number.isNaN(to) || from === to) return undefined;
  const percent = Math.abs(((to - from) / from) * 100);
  return `${percent < 0.1 ? "Less than 0.1" : Number(percent.toFixed(1)).toLocaleString("en-US")}% ${to < from ? "less" : "more"}`;
}

type ChoiceProps<T extends string> = {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Record<T, string>;
};

function Choice<T extends string>({ label, value, onChange, options }: ChoiceProps<T>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {(Object.entries(options) as [T, string][]).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

type LoanProps = {
  change: DraftLoan;
  set: (values: Partial<DraftLoan>) => void;
  read: ReadChange;
  currency: string | null;
};

function LoanFields({ change, set, read, currency }: LoanProps) {
  const { problems, loan } = read;
  const hint = (field: "price" | "down" | "apr" | "months" | "payment") => {
    if (loan?.solved !== field) return undefined;
    if (field === "apr") return `Worked out: ${loan.apr}%`;
    return `Worked out: ${field === "months" ? months(loan.months) : money(loan[field], currency)}`;
  };
  const term = readNumber(change.months);
  const years = term !== null && term >= 12 && term % 12 === 0 ? months(term) : undefined;
  return (
    <>
      <Field
        label="Price"
        value={change.price}
        onChange={(price) => set({ price })}
        error={problems.price}
        hint={hint("price")}
      />
      <Field
        label="Down payment"
        value={change.down}
        onChange={(down) => set({ down })}
        error={problems.down}
        hint={hint("down")}
      />
      <Field
        label="APR, in %"
        value={change.apr}
        onChange={(apr) => set({ apr })}
        error={problems.apr}
        hint={hint("apr")}
      />
      <Field
        label="Loan term, in months"
        value={change.months}
        onChange={(value) => set({ months: value })}
        error={problems.months}
        hint={hint("months") ?? years}
      />
      <Field
        label="Monthly payment"
        value={change.payment}
        onChange={(payment) => set({ payment })}
        error={problems.payment}
        hint={hint("payment") ?? (change.payment ? undefined : "Leave empty to work it out")}
      />
      <Field
        label="Running costs a month"
        value={change.running}
        onChange={(running) => set({ running })}
        error={problems.running}
        hint="Such as insurance, fuel and repairs"
      />
    </>
  );
}

type AssumptionProps = {
  draft: DraftAssumptions;
  onChange: (draft: DraftAssumptions) => void;
  read: ReadAssumptions;
  bank: BankFacts;
  currency: string | null;
};

export function AssumptionFields({ draft, onChange, read, bank, currency }: AssumptionProps) {
  const { usual } = bank;
  const average = usual && `Average of your last ${usual.months} full months`;
  const field = (
    name: keyof SavedAssumptions,
    label: string,
    fromBank: number | null | undefined,
    source: string | null,
  ) => {
    const known = fromBank !== null && fromBank !== undefined;
    return (
      <Field
        label={label}
        value={draft[name]}
        onChange={(value) => onChange({ ...draft, [name]: value })}
        error={read.problems[name]}
        placeholder={known ? money(fromBank, currency) : undefined}
        required={!known && name !== "other"}
        hint={
          !known
            ? source
            : draft[name].trim()
              ? `Yours. From your bank: ${money(fromBank, currency)}`
              : source
        }
      />
    );
  };
  const rate = (name: keyof SavedAssumptions, label: string, hint: string) => (
    <Field
      label={label}
      value={draft[name]}
      onChange={(value) => onChange({ ...draft, [name]: value })}
      error={read.problems[name]}
      hint={hint}
    />
  );
  return (
    <div className="field-grid">
      {field(
        "balance",
        "Balance today",
        bank.balance,
        bank.balance === null
          ? "Money in the bank, minus what you owe on cards"
          : "In your accounts, minus what you owe on cards",
      )}
      {field("income", "Income a month", usual?.income, average ?? "What you take home")}
      {field("spending", "Spending a month", usual?.spending, average ?? "Everything you spend")}
      {field(
        "other",
        "Other money moving a month",
        usual?.other,
        usual
          ? "Counted as neither, such as cash withdrawals. Below zero means it leaves."
          : "Optional. Below zero means it leaves.",
      )}
      {rate("savings_rate", "Interest you earn, % a year", "On your whole balance while above zero")}
      {rate("income_growth", "Income rises by, % a year", "0 means no raises")}
      {rate("spending_growth", "Spending rises by, % a year", "0 means prices stay the same")}
    </div>
  );
}
