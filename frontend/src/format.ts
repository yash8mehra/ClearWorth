import type { Transaction } from "./api";

export function money(value: number, currency: string | null): string {
  return new Intl.NumberFormat(
    "en-US",
    currency
      ? { style: "currency", currency }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 },
  ).format(value);
}

/** Without cents, for estimates and graph labels. "$12.4K" when `short`. */
export function roundMoney(value: number, currency: string | null, short = false): string {
  return new Intl.NumberFormat("en-US", {
    ...(currency ? { style: "currency", currency } : {}),
    ...(short && Math.abs(value) >= 10_000
      ? { notation: "compact", maximumFractionDigits: 1 }
      : { maximumFractionDigits: 0 }),
    // Without this, a small negative number would be written as "-$0".
    signDisplay: "negative",
  }).format(value);
}

/** Amounts arrive with money out as positive. People expect a plus on money coming in. */
export function signedMoney(amount: string, currency: string | null): string {
  const value = Number(amount);
  return value < 0 ? `+${money(-value, currency)}` : money(value, currency);
}

/** "2026-01-02" is a calendar day, so build it from its parts to avoid a time zone shift. */
export function day(date: string, today = new Date()): string {
  const value = fromParts(date);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const daysAgo = Math.round((midnight.getTime() - value.getTime()) / 86_400_000);
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return value.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: value.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}

/** The calendar day where the visitor is, as "2026-01-02". */
export function isoDate(date: Date): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The first day of the current month, which is how reports name a month. */
export function thisMonth(): string {
  return `${isoDate(new Date()).slice(0, 7)}-01`;
}

function fromParts(date: string): Date {
  const [year = 0, month = 1, dayOfMonth = 1] = date.split("-").map(Number);
  return new Date(year, month - 1, dayOfMonth);
}

/** The last day of the month that starts on this date. */
export function lastDayOf(month: string): string {
  const first = fromParts(month);
  return isoDate(new Date(first.getFullYear(), first.getMonth() + 1, 0));
}

/** "2026-01-01" becomes "Jan", or "Jan 2026" with the year. */
export function shortMonth(date: string, year = false): string {
  return fromParts(date).toLocaleDateString("en-US", {
    month: "short",
    year: year ? "numeric" : undefined,
  });
}

export function daysBetween(from: string, to: string): number {
  return Math.round((fromParts(to).getTime() - fromParts(from).getTime()) / 86_400_000);
}

/** "2026-01-01" becomes "January 2026". */
export function monthName(date: string): string {
  return fromParts(date).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

/** "2026-01-02" becomes "Jan 2", for dates close enough that the year is obvious. */
export function dayOfYear(date: string): string {
  return fromParts(date).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "2026-01-02" becomes "Jan 2", with the year if it isn't this one. */
export function shortDate(date: string, today = new Date()): string {
  const value = fromParts(date);
  return value.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: value.getFullYear() === today.getFullYear() ? undefined : "numeric",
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

/** Takes and returns the first day of a month, such as 2026-02-01. */
export function monthBefore(month: string): string {
  const first = fromParts(month);
  return isoDate(new Date(first.getFullYear(), first.getMonth() - 1, 1));
}
