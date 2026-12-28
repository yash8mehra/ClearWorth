import { useQuery } from "@tanstack/react-query";

import { api, BANK_DATA, type RecurringItem } from "./api";
import { category, dayOfYear, isoDate, money } from "./format";
import { CategoryIcon } from "./icons";
import { useScope } from "./scope";

export function RecurringBills() {
  const { scope } = useScope();
  const recurring = useQuery({
    queryKey: [BANK_DATA, "recurring", scope],
    queryFn: () => api.recurring(scope),
  });
  const data = recurring.data;

  return (
    <section className="card" aria-labelledby="recurring-heading">
      <h2 id="recurring-heading">Recurring bills</h2>
      {recurring.isPending && <p className="hint">Looking for repeated charges…</p>}
      {recurring.error && (
        <p className="error" role="alert">
          {recurring.error.message}
        </p>
      )}
      {data?.items.length === 0 && (
        <p className="hint">
          None found yet. A monthly bill usually shows up here after its third charge.
        </p>
      )}
      {data && data.items.length > 0 && (
        <>
          <p className="hint">
            Bills and subscriptions found in your transactions, about{" "}
            {money(Number(data.monthly_total), data.currency)} a month in total.
          </p>
          <ul className="rows">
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
    <li className="line-item">
      <CategoryIcon name={item.category} />
      <div>
        <p className="row-title">{item.name}</p>
        <p className="hint">
          {category(item.category)}, every {item.every}. {late ? "Was due" : "Next"}{" "}
          {dayOfYear(item.next_date)}
        </p>
      </div>
      <div className="amount">
        <p>
          {item.varies && "About "}
          {money(Number(item.amount), currency)}
        </p>
        {item.previous_amount && (
          <p className="hint">Was {money(Number(item.previous_amount), currency)}</p>
        )}
      </div>
    </li>
  );
}
