import type { Transaction } from "./api";

export function money(value: number, currency: string | null): string {
  if (!currency) return value.toFixed(2);
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
}

/** Amounts arrive with money out as positive. People expect a plus on money coming in. */
export function signedMoney(amount: string, currency: string | null): string {
  const value = Number(amount);
  return value < 0 ? `+${money(-value, currency)}` : money(value, currency);
}

/** "2026-01-02" is a calendar day, so build it from its parts to avoid a time zone shift. */
export function day(date: string, today = new Date()): string {
  const [year = 0, month = 1, dayOfMonth = 1] = date.split("-").map(Number);
  const value = new Date(year, month - 1, dayOfMonth);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const daysAgo = Math.round((midnight.getTime() - value.getTime()) / 86_400_000);
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return value.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: year === today.getFullYear() ? undefined : "numeric",
  });
}

/** "FOOD_AND_DRINK" becomes "Food and drink". */
export function category(name: string | null): string {
  if (!name) return "Uncategorized";
  const words = name.toLowerCase().replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function groupByDay(transactions: Transaction[]): [string, Transaction[]][] {
  const days = new Map<string, Transaction[]>();
  for (const transaction of transactions) {
    const existing = days.get(transaction.date);
    if (existing) existing.push(transaction);
    else days.set(transaction.date, [transaction]);
  }
  return [...days];
}

/**
 * Bar length from 0 to 100. A square root keeps a coffee visible next to rent, while
 * larger amounts still draw longer bars.
 */
export function barLength(amount: string, largest: number): number {
  return largest ? Math.sqrt(Math.abs(Number(amount)) / largest) * 100 : 0;
}
