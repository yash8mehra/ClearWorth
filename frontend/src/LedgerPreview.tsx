import type { Transaction } from "./api";
import { Ledger } from "./Ledger";

// The same merchants as the demo bank in backend/app/bank.py.
const SAMPLE: [daysAgo: number, name: string, category: string, amount: string, account: string][] =
  [
    [0, "Copper Kettle Coffee", "FOOD_AND_DRINK", "5.40", "Rewards Card"],
    [0, "Lakeside Studio Payroll", "INCOME", "-1840.00", "Everyday Checking"],
    [1, "Harvest Market", "FOOD_AND_DRINK", "64.18", "Rewards Card"],
    [1, "Maple Street Apartments", "RENT_AND_UTILITIES", "1250.00", "Everyday Checking"],
    [2, "Northside Fuel", "TRANSPORTATION", "41.20", "Rewards Card"],
    [2, "Noodle House", "FOOD_AND_DRINK", "23.75", "Rewards Card"],
    [2, "Brightline Internet", "RENT_AND_UTILITIES", "59.00", "Everyday Checking"],
  ];

function dateDaysAgo(days: number): string {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Shows what ClearWorth does before there is a bank to show. Screen readers skip it. */
export function LedgerPreview() {
  const transactions = SAMPLE.map(
    ([daysAgo, name, category, amount, account], index): Transaction => ({
      id: String(index),
      account_id: account,
      account_name: account,
      date: dateDaysAgo(daysAgo),
      name,
      amount,
      currency: "USD",
      category,
      pending: false,
    }),
  );
  return (
    <div className="preview" aria-hidden="true">
      <p className="hint">Sample transactions</p>
      <Ledger transactions={transactions} showAccount />
    </div>
  );
}
