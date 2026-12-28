import { type CSSProperties, useState } from "react";

import type { Transaction } from "./api";
import { CategoryForm } from "./CategoryForm";
import { barLength, category, day, groupByDay, signedMoney } from "./format";
import { CategoryIcon } from "./icons";

type Props = { transactions: Transaction[]; showAccount: boolean; editable?: boolean };

/** Transactions by day, with money out drawn left of one centre line and money in right. */
export function Ledger({ transactions, showAccount, editable = false }: Props) {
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
                  showAccount={showAccount}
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
  showAccount: boolean;
  editing: boolean;
  onEdit?: (open: boolean) => void;
};

function Row({ item, largest, showAccount, editing, onEdit }: RowProps) {
  const moneyIn = Number(item.amount) < 0;
  const style = { "--bar": `${barLength(item.amount, largest)}%` } as CSSProperties;
  return (
    <li className="row">
      <CategoryIcon name={item.category} />
      <div className="row-text">
        <p className="row-name">
          {item.name}
          {item.pending && <span className="tag">Pending</span>}
        </p>
        <p className="hint">
          {onEdit ? (
            <button
              className="category-button"
              aria-expanded={editing}
              aria-label={`${category(item.category)}, change the category of ${item.name}`}
              onClick={() => onEdit(!editing)}
            >
              {category(item.category)}
            </button>
          ) : (
            category(item.category)
          )}
          {showAccount && `, ${item.account_name}`}
        </p>
      </div>
      <div className={moneyIn ? "bar bar-in" : "bar bar-out"} style={style} aria-hidden="true" />
      <p className={moneyIn ? "row-amount row-amount-in" : "row-amount"}>
        {signedMoney(item.amount, item.currency)}
      </p>
      {editing && onEdit && <CategoryForm item={item} onDone={() => onEdit(false)} />}
    </li>
  );
}
