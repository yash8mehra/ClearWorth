import { useQuery } from "@tanstack/react-query";

import { api, BANK_DATA, type BillDue } from "./api";
import { daysBetween, isoDate, money, shortDate } from "./format";
import { CategoryIcon } from "./icons";
import { useScope } from "./scope";

function inDays(date: string): string {
  const days = daysBetween(isoDate(new Date()), date);
  if (days <= 0) return "Due now";
  return days === 1 ? "Tomorrow" : `In ${days} days`;
}

/** What is due soon, and what stays in checking until the next payday. */
export function UpcomingBills() {
  const { scope } = useScope();
  const query = useQuery({
    queryKey: [BANK_DATA, "upcoming", scope],
    queryFn: () => api.upcoming(scope),
  });
  const data = query.data;
  const show = (value: string) => money(Number(value), data?.currency ?? null);
  const payday = data?.payday;
  const cards = data?.card_payments ?? [];
  const paid = cards.reduce((sum, card) => sum + Number(card.amount), 0);
  const unpaid = Number(data?.owed_on_cards ?? 0) - paid;
  const less = [
    Number(data?.bills_before_payday) > 0 && `${show(data!.bills_before_payday)} in bills`,
    paid > 0 && `about ${show(String(paid))} for ${cards.length > 1 ? "your cards" : "your card"}`,
  ].filter(Boolean);
  const due: BillDue[] = [
    ...(data?.bills ?? []),
    ...cards.map((card) => ({
      ...card,
      name: `${card.name} payment`,
      category: "LOAN_PAYMENTS",
      varies: true,
      from_checking: true,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <section className="card card-tinted" aria-labelledby="upcoming-heading">
      <h2 id="upcoming-heading">{payday ? "Until payday" : "Coming up"}</h2>
      {query.isPending && <p className="hint">Looking for bills that are due…</p>}
      {query.error && (
        <p className="error" role="alert">
          {query.error.message}
        </p>
      )}
      {data && data.left_until_payday !== null && (
        <>
          <p className="figure">{show(data.left_until_payday)}</p>
          <p className="hint">
            {show(data.checking!)} in checking
            {less.length > 0 ? `, minus ${less.join(" and ")} ` : ". Nothing is due from it "}
            {payday
              ? `before ${show(payday.amount)} arrives from ${payday.name} on ${shortDate(payday.date)}.`
              : `in the next ${data.days} days. No regular payday was found.`}
          </p>
          {cards.length > 0 && (
            <p className="hint">
              Counts the {show(String(paid))} owed on {cards.map((card) => card.name).join(" and ")}{" "}
              as paid in full on the usual date.
            </p>
          )}
          {unpaid > 0 && (
            <p className="hint">
              {cards.length > 0 ? "Another " : ""}
              {show(String(unpaid))} owed on cards isn't counted, because no payment from checking is
              expected {payday ? "before then" : "in that time"}.
            </p>
          )}
        </>
      )}
      {data && due.length === 0 && (
        <p className="hint">No bills expected in the next {data.days} days.</p>
      )}
      <ul className="rows">
        {due.slice(0, 6).map((bill) => (
          <Due key={`${bill.name} ${bill.date} ${bill.amount}`} bill={bill} show={show} />
        ))}
      </ul>
    </section>
  );
}

function Due({ bill, show }: { bill: BillDue; show: (value: string) => string }) {
  return (
    <li className="line-item">
      <CategoryIcon name={bill.category} />
      <div>
        <p className="row-title">{bill.name}</p>
        <p className="hint">
          {inDays(bill.date)}, {shortDate(bill.date)}
          {!bill.from_checking && ", on a card"}
        </p>
      </div>
      <p className="amount">
        {bill.varies && "About "}
        {show(bill.amount)}
      </p>
    </li>
  );
}
