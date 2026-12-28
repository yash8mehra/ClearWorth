import { useMutation } from "@tanstack/react-query";
import { type ChangeEvent, useId, useState } from "react";

import { type Account, api, type ImportInput, type ImportResult } from "./api";
import { useReload } from "./AccountForm";
import { money, shortDate } from "./format";
import { say } from "./Toasts";

const LARGEST_FILE = 4_000_000;

const WHERE: Record<string, string> = {
  "Bank of America":
    "On the bank's website, open the account, choose Download above the transactions, and pick the Excel or CSV format.",
  PayPal:
    "On PayPal's website, open the activity download (under Activity or Reports), pick all transactions, and choose CSV.",
  "Cash App": "Log in to Cash App in a browser and export your activity as CSV.",
};

const some = (count: number, name: string) =>
  `${count.toLocaleString("en-US")} ${name}${count === 1 ? "" : "s"}`;

/** Older files aren't always UTF-8, and names would come out garbled. */
async function readText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

type Choices = Pick<ImportInput, "flip" | "day_first">;
const NO_CHOICES: Choices = { flip: null, day_first: null };

/** Shows what a file would add before anything is saved. */
export function ImportForm({ account, onDone }: { account: Account; onDone: () => void }) {
  const id = useId();
  const reload = useReload();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  // Null until the user says so, and then the account's last file decides.
  const [choices, setChoices] = useState<Choices>(NO_CHOICES);
  const check = useMutation({
    mutationFn: async ({ picked, ...wanted }: { picked: File | string } & Choices) => {
      if (typeof picked !== "string" && picked.size > LARGEST_FILE) {
        throw new Error("This file is larger than 4 MB. Download a shorter time at once.");
      }
      const text = typeof picked === "string" ? picked : await readText(picked);
      if (typeof picked !== "string") setFile({ name: picked.name, text });
      return api.importFile(account.id, { text, ...wanted, preview: true });
    },
  });
  const save = useMutation({
    mutationFn: () => api.importFile(account.id, { text: file!.text, ...choices, preview: false }),
    onSuccess: async ({ added, changed, removed }) => {
      await reload();
      say(
        added > 0
          ? `Added ${some(added, "transaction")} to ${account.name}.`
          : `Updated ${some(changed + removed, "transaction")} in ${account.name}.`,
      );
      onDone();
    },
  });

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    save.reset();
    setFile(null);
    setChoices(NO_CHOICES);
    if (picked) check.mutate({ picked, ...NO_CHOICES });
    // Picking the same file again should check it again.
    event.target.value = "";
  }

  function choose(choice: Partial<Choices>) {
    const next = { ...choices, ...choice };
    setChoices(next);
    save.reset();
    check.mutate({ picked: file!.text, ...next });
  }

  const result = check.data;
  const corrected = result ? result.changed + result.removed : 0;
  const error = save.error ?? check.error;
  return (
    <div className="import" role="group" aria-label={`Add a file to ${account.name}`}>
      <p className="hint">
        {WHERE[account.institution ?? ""] ??
          "Download your transactions as CSV. The file needs a date, a description and an amount."}{" "}
        The file is read once and not kept.
      </p>
      <label className="button button-secondary file-button" htmlFor={id}>
        {file ? "Pick another file" : "Pick a CSV file"}
        <input
          id={id}
          className="sr-only"
          type="file"
          accept=".csv,text/csv,text/plain"
          onChange={onPick}
        />
      </label>
      {check.isPending && (
        <p className="hint" role="status">
          Reading the file…
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error.message}
        </p>
      )}
      {result && file && !check.isPending && (
        <>
          <Preview name={file.name} result={result} account={account} />
          {result.institution === null && (
            <label className="check">
              <input
                type="checkbox"
                checked={result.flipped}
                onChange={(event) => choose({ flip: event.target.checked })}
              />
              Money in and money out are the wrong way around
            </label>
          )}
          {result.dates_unclear && (
            <label className="check">
              <input
                type="checkbox"
                checked={result.day_first === true}
                onChange={(event) => choose({ day_first: event.target.checked })}
              />
              Dates in this file start with the day, like 31/12
            </label>
          )}
          <div className="form-actions">
            <button
              className="button"
              disabled={save.isPending || result.added + corrected === 0}
              onClick={() => save.mutate()}
            >
              {save.isPending
                ? "Saving…"
                : result.added > 0 || corrected === 0
                  ? `Add ${some(result.added, "transaction")}`
                  : `Update ${some(corrected, "transaction")}`}
            </button>
            <button type="button" className="link-button" onClick={onDone}>
              Cancel
            </button>
          </div>
        </>
      )}
      {!(result && file) && (
        <button type="button" className="link-button" onClick={onDone}>
          Cancel
        </button>
      )}
    </div>
  );
}

type PreviewProps = { name: string; result: ImportResult; account: Account };

function Preview({ name, result, account }: PreviewProps) {
  const show = (value: string) => money(Number(value), result.currency);
  const same = result.already_here - result.changed;
  const changes = result.changed + result.removed > 0;
  const matched = [
    result.transfers > 0 && some(result.transfers, "transfer"),
    result.duplicates > 0 && some(result.duplicates, "duplicate"),
  ].filter(Boolean);
  return (
    <div className="import-preview" role="status">
      <p className="row-title">
        {name}: {shortDate(result.first_date)} to {shortDate(result.last_date)}
      </p>
      <ul>
        <li>
          {result.added === 0
            ? changes
              ? "No new transactions"
              : "Nothing new. Everything in it is here already."
            : `${some(result.added, "new transaction")}: ${show(result.money_in)} in and ${show(result.money_out)} out`}
        </li>
        {same > 0 && (result.added > 0 || changes) && (
          <li>{same.toLocaleString("en-US")} already here, and not added again</li>
        )}
        {result.changed > 0 && (
          <li>{some(result.changed, "transaction")} already here, and corrected by this file</li>
        )}
        {result.removed > 0 && (
          <li>
            {some(result.removed, "transaction")} removed, because {result.removed === 1 ? "it" : "they"}{" "}
            failed or {result.removed === 1 ? "was" : "were"} cancelled since
          </li>
        )}
        {result.left_out.map(({ reason, count }) => (
          <li key={reason}>
            {some(count, "row")} left out: {reason}
          </li>
        ))}
        {matched.length > 0 && (
          <li>
            {matched.join(" and ")} with your other accounts found, and not counted twice
          </li>
        )}
        {result.to_check > 0 && (
          <li>{some(result.to_check, "possible match")} to check after adding</li>
        )}
        {result.balance !== null && result.balance_date && (
          <li>
            {show(result.balance)} {account.type === "credit" ? "owed" : "in it"} on{" "}
            {shortDate(result.balance_date)}
          </li>
        )}
      </ul>
      {result.same_as && (
        <p className="notice">
          {result.same_as} already has most of these transactions. If it is the same account, don't
          add this file, or everything counts twice.
        </p>
      )}
    </div>
  );
}
