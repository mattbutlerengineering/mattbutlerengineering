/**
 * Currencies with three decimals. Stripe's handling of them is not confirmed, and a wrong guess
 * charges the guest ten times too much, so venues in them take no deposits (#15104).
 */
const NO_DEPOSIT_CURRENCIES: ReadonlySet<string> = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

/** Whether a venue in this currency can take deposits, upgrade fees and other card payments. */
export function takesDepositsIn(currencyCode: string): boolean {
  return !NO_DEPOSIT_CURRENCIES.has(currencyCode.toUpperCase());
}
