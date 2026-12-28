import { Link } from "react-router";

import type { MonthSummary } from "./api";
import { money } from "./format";
import { useScope } from "./scope";

/** Each account's part of the month's totals. The parts add up to them exactly. */
export function AccountTotals({ month, currency }: { month: MonthSummary; currency: string | null }) {
  const { accounts, scope, link } = useScope();
  const show = (value: string) => money(Number(value), currency);
  if (scope.accountId || accounts.length < 2) return null;
  const rows = accounts.flatMap((account) => {
    const part = month.accounts.find(({ account_id }) => account_id === account.id);
    return part ? [{ ...part, account }] : [];
  });
  return (
    <section className="card" aria-labelledby="by-account">
      <h2 id="by-account">By account</h2>
      <div className="table-details">
        <table>
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col">Income</th>
              <th scope="col">Spending</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ account, income, spending }) => (
              <tr key={account.id}>
                <th scope="row">
                  <Link to={link("/transactions", { accounts: account.id, month: month.month })}>
                    {account.name}
                  </Link>
                  {account.purpose === "business" && <span className="tag">Business</span>}
                </th>
                <td>{show(income)}</td>
                <td>{show(spending)}</td>
              </tr>
            ))}
            <tr className="table-total">
              <th scope="row">Together</th>
              <td>{show(month.income)}</td>
              <td>{show(month.spending)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
