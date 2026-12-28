import { type CSSProperties, useState } from "react";

import type { Transaction } from "./api";
import { CategoryForm } from "./CategoryForm";
import { barLength, category, day, groupByDay, signedMoney } from "./format";
import { CategoryIcon } from "./icons";
import { hasMatch, isSettled, MatchForm, matchText } from "./MatchForm";

type Props = { transactions: Transaction[]; editable?: boolean };

/** Transactions by day, with money out drawn left of one centre line and money in right. */
export function Ledger({ transactions, editable = false }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const largest = Math.max(0, ...transactions.map((item) => Math.abs(Number(item.amount))));
  return (
    <div className="ledger-frame">
      <div className="ledger-lines">
        <div className="ledger-key" aria-hidden="true">
          <p>
            <span>Money out</span>
            <span>Money in</span>
          </p>
        </div>
        {groupByDay(transactions).map(([date, items]) => (
          <section key={date} className="ledger-day">
            <h2>{day(date)}</h2>
            <ul>
              {items.map((item) => (
                <Row
                  key={item.id}
                  item={item}
                  largest={largest}
                  editing={editing === item.id}
                  onEdit={editable ? (open) => setEditing(open ? item.id : null) : undefined}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

type RowProps = {
  item: Transaction;
  largest: number;
  editing: boolean;
  onEdit?: (open: boolean) => void;
};

function Row({ item, largest, editing, onEdit }: RowProps) {
  const moneyIn = Number(item.amount) < 0;
  const settled = isSettled(item);
  const label = settled ? matchText(item) : category(item.category);
  const paidFrom =
    item.match?.this_counts && item.match.status !== "unsure" && item.match.status !== "rejected"
      ? item.match.account_name
      : item.paid_from;
  // A matched line already says why it doesn't count.
  const notCounted = item.kind === "not_counted" && !settled;
  const style = { "--bar": `${barLength(item.amount, largest)}%` } as CSSProperties;
  return (
    <li className="row">
      <CategoryIcon name={settled ? "TRANSFER" : item.category} />
      <div className="row-text">
        <p className="row-name">
          {item.name}
          {item.pending && <span className="tag">Pending</span>}
          {item.match?.status === "unsure" && <span className="tag tag-check">Same money?</span>}
        </p>
        <p className="hint">
          {onEdit ? (
            <button
              className="category-button"
              aria-expanded={editing}
              aria-label={`${label}, change ${settled ? "the match" : "the category"} of ${item.name}`}
              onClick={() => onEdit(!editing)}
            >
              {label}
            </button>
          ) : (
            label
          )}
          {settled && item.match.kind === "transfer" ? "" : `, ${settled ? "paid from " : ""}${item.account_name}`}
          {paidFrom && `, paid from ${paidFrom}`}
          {(settled || notCounted) && ", not counted"}
        </p>
      </div>
      <div className={moneyIn ? "bar bar-in" : "bar bar-out"} style={style} aria-hidden="true" />
      <p className={moneyIn ? "row-amount row-amount-in" : "row-amount"}>
        {signedMoney(item.amount, item.currency)}
      </p>
      {editing && onEdit && hasMatch(item) && (
        <MatchForm item={item} onDone={() => onEdit(false)} />
      )}
      {editing && onEdit && !settled && (
        <CategoryForm item={item} onDone={() => onEdit(false)} />
      )}
    </li>
  );
}
