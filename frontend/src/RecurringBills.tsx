import { useQuery } from "@tanstack/react-query";

import { api, BANK_DATA, type RecurringItem } from "./api";
import { category, dayOfYear, isoDate, money } from "./format";

export function RecurringBills() {
  const recurring = useQuery({ queryKey: [BANK_DATA, "recurring"], queryFn: api.recurring });
  const data = recurring.data;

  return (
    <section aria-labelledby="recurring-heading">
      <h2 id="recurring-heading">Recurring bills</h2>
      {recurring.isPending && <p className="hint">Looking for repeated charges…</p>}
      {recurring.error && (
        <p className="error" role="alert">
          {recurring.error.message}
        </p>
      )}
      {data?.items.length === 0 && (
        <p className="hint">
          None found yet. A monthly bill shows up here after its third charge.
        </p>
      )}
      {data && data.items.length > 0 && (
        <>
          <p className="hint">
            Bills and subscriptions found in your transactions, about{" "}
            {money(Number(data.monthly_total), data.currency)} a month in total.
          </p>
          <ul>
            {data.items.map((item) => (
              <Bill
                key={`${item.name} ${item.amount} ${item.next_date}`}
                item={item}
                currency={data.currency}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Bill({ item, currency }: { item: RecurringItem; currency: string | null }) {
  // Both are YYYY-MM-DD, so they sort as text.
  const late = item.next_date < isoDate(new Date());
  return (
    <li className="measure">
      <span>{item.name}</span>
      <span className="amount">
        {item.varies && "About "}
        {money(Number(item.amount), currency)}
      </span>
      <span className="hint">
        {category(item.category)}, every {item.every}. {late ? "Was due" : "Next"}{" "}
        {dayOfYear(item.next_date)}
      </span>
      {item.previous_amount && (
        <span className="hint amount">Was {money(Number(item.previous_amount), currency)}</span>
      )}
    </li>
  );
}
