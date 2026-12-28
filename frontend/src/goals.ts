import type { Goal } from "./api";
import { money, shortDate } from "./format";

/** Whole percent, rounded down, so that a goal says 100% only once it is reached. */
export function percentSaved(goal: Goal): number {
  if (goal.reached) return 100;
  return Math.min(99, wholePercent(Number(goal.saved), Number(goal.target)));
}

/** One sentence on what is left to do. `today` is a date such as "2026-01-02". */
export function nextStep(goal: Goal, today: string): string {
  const show = (amount: number) => money(amount, goal.currency);
  if (goal.reached) {
    const extra = Number(goal.saved) - Number(goal.target);
    return extra >= 0.005 ? `You have ${show(extra)} more than you needed.` : "You have all of it.";
  }
  const left = show(Number(goal.left));
  if (!goal.target_date) return `${left} to go.`;
  const date = shortDate(goal.target_date);
  if (goal.target_date < today) return `${left} to go. The date you picked was ${date}.`;
  if (goal.monthly_needed === null || goal.monthly_needed === goal.left) {
    return `${left} to go by ${date}.`;
  }
  return `${left} to go. That is ${show(Number(goal.monthly_needed))} a month until ${date}.`;
}

/** Rounded down. Counts in cents, because 0.57 * 100 is a little less than 57. */
export function wholePercent(part: number, whole: number): number {
  return Math.floor((Math.round(part * 100) * 100) / Math.round(whole * 100));
}

/** Adds up money without the drift of adding fractions. */
export function addUp(amounts: string[]): number {
  return amounts.reduce((sum, amount) => sum + Math.round(Number(amount) * 100), 0) / 100;
}
