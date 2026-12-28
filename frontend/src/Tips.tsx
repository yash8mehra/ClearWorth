import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router";

import { api, BANK_DATA, type Tip } from "./api";
import { category, dayOfYear, money, thisMonth } from "./format";
import { CategoryIcon, ICON } from "./icons";
import { useScope } from "./scope";

/** Things worth acting on, each with the numbers it comes from. */
export function Tips() {
  const { scope } = useScope();
  const query = useQuery({
    queryKey: [BANK_DATA, "tips", scope],
    queryFn: () => api.tips(scope),
  });
  const { tips, currency } = query.data ?? { tips: [], currency: null };

  return (
    <section className="card" aria-labelledby="tips-heading">
      <h2 id="tips-heading">Worth a look</h2>
      {query.isPending && <p className="hint">Comparing this month with your past ones…</p>}
      {query.error && (
        <p className="error" role="alert">
          {query.error.message}
        </p>
      )}
      {query.isSuccess && tips.length === 0 && (
        <p className="hint">
          Nothing stands out. Price rises, unusual spending and budgets about to run over show up
          here.
        </p>
      )}
      <ul className="tips">
        {tips.slice(0, 6).map((tip) => (
          <TipRow
            key={`${tip.kind} ${tip.name} ${tip.category} ${tip.date} ${tip.amount}`}
            tip={tip}
            show={(value) => money(Number(value), currency)}
          />
        ))}
      </ul>
    </section>
  );
}

function words(tip: Tip, show: (value: string) => string): [title: string, detail: string] {
  const name = category(tip.category);
  const months = `the average of your last ${tip.based_on} full months`;
  switch (tip.kind) {
    case "price_rise":
      return [
        `${tip.name} went up`,
        `Since ${dayOfYear(tip.date!)}. That is ${show(tip.difference)} more a year.`,
      ];
    case "over_budget":
      return [
        `${name} is heading over budget`,
        `About ${show(tip.difference)} over by the end of the month, if the rest of it goes like ${months}.`,
      ];
    case "above_usual":
      return [
        `${name} is above your usual`,
        `${show(tip.difference)} more than you have usually spent by this day, going by ${months}.`,
      ];
    case "large_charge":
      return [
        `A large charge at ${tip.name}`,
        `On ${dayOfYear(tip.date!)}. The usual there is the middle of ${tip.based_on} earlier charges.`,
      ];
  }
}

const COMPARED = {
  price_rise: ["Was", "Now"],
  over_budget: ["Budget", "Heading for"],
  above_usual: ["Usual", "So far"],
  large_charge: ["Usual", "This time"],
};

function TipRow({ tip, show }: { tip: Tip; show: (value: string) => string }) {
  const [title, detail] = words(tip, show);
  const [before, after] = COMPARED[tip.kind];
  const { link } = useScope();
  const values: Record<string, string> = tip.name
    ? { search: tip.name }
    : { category: tip.category, month: thisMonth() };
  return (
    <li className="tip">
      <CategoryIcon name={tip.category} />
      <div>
        <p className="row-title">
          <Link to={link("/transactions", values)}>{title}</Link>
        </p>
        <p className="hint">{detail}</p>
        <p className="tip-numbers">
          <span>
            {before} <b>{show(tip.compared_with)}</b>
          </span>
          <ArrowRight {...ICON} size={14} />
          <span>
            {after} <b>{show(tip.amount)}</b>
          </span>
        </p>
      </div>
    </li>
  );
}
