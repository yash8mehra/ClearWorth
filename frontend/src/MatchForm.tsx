import type { Transaction } from "./api";
import { shortDate } from "./format";
import { useAnswer } from "./MatchReview";

type Matched = Transaction & { match: NonNullable<Transaction["match"]> };

/** What a matched transaction says in the list, in place of its category. */
export function matchText({ match, amount, account_name }: Matched): string {
  if (match.kind === "duplicate") return `Counted as ${match.name} in ${match.account_name}`;
  return Number(amount) < 0
    ? `Transfer from ${match.account_name} to ${account_name}`
    : `Transfer from ${account_name} to ${match.account_name}`;
}

/** Whether another account's line decides how this one counts. */
export function isSettled(item: Transaction): item is Matched {
  const { match } = item;
  return (
    match !== null && (match.status === "sure" || match.status === "confirmed") && !match.this_counts
  );
}

/** Says why a transaction is matched, and lets the user correct it either way. */
export function MatchForm({ item, onDone }: { item: Matched; onDone: () => void }) {
  const { match } = item;
  const answer = useAnswer(onDone);
  const other = `${match.name} in ${match.account_name} on ${shortDate(match.date)}`;
  const settled = match.status === "sure" || match.status === "confirmed";
  const words = {
    sure: "Matched automatically.",
    confirmed: "You confirmed this.",
    unsure: "Not sure, so both count until you answer.",
    rejected: "You said these aren't the same, so both count.",
  }[match.status];
  return (
    <div className="category-form" role="group" aria-label={`Match for ${item.name}`}>
      <p>
        {match.kind === "transfer"
          ? `The same money as ${other}. `
          : match.this_counts
            ? `Also listed as ${other}. `
            : `The same purchase as ${other}. `}
        {words}
        {settled &&
          (match.kind === "transfer"
            ? " Money moved between your accounts isn't income or spending."
            : match.this_counts
              ? " Only this line counts."
              : " Only that line counts.")}
      </p>
      {item.description && <p className="hint">The bank's words: {item.description}</p>}
      <div className="form-actions">
        {match.status !== "confirmed" && match.status !== "sure" && (
          <button
            className="button button-secondary"
            disabled={answer.isPending}
            onClick={() => answer.mutate({ id: match.id, same: true })}
          >
            They're the same
          </button>
        )}
        {match.status !== "rejected" && (
          <button
            className="button button-secondary"
            disabled={answer.isPending}
            onClick={() => answer.mutate({ id: match.id, same: false })}
          >
            They're not the same
          </button>
        )}
        <button className="link-button" onClick={onDone}>
          Close
        </button>
      </div>
      {answer.error && (
        <p className="error" role="alert">
          {answer.error.message}
        </p>
      )}
    </div>
  );
}

export function hasMatch(item: Transaction): item is Matched {
  return item.match !== null;
}
