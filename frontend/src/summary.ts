import { wholePercent } from "./goals";

/** What a period came down to, in one sentence. */
export function inWords(spent: number, income: number, show: (amount: number) => string): string {
  const saved = income - spent;
  if (income === 0 && spent === 0) return "Nothing came in or went out.";
  if (saved < 0) return `You spent ${show(-saved)} more than came in.`;
  if (saved === 0) return "You spent exactly what came in.";
  // Refunds can be larger than everything that was bought, even before any income.
  if (spent < 0) {
    const back = `You got ${show(-spent)} more in refunds than you spent`;
    return income > 0 ? `${back}, and kept all of your income.` : `${back}.`;
  }
  const percent = wholePercent(saved, income);
  return percent < 1
    ? "You kept less than 1% of your income."
    : `You kept ${percent}% of your income.`;
}
