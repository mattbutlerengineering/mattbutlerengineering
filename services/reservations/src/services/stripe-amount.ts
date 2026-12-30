/**
 * The app holds money in each currency's ISO 4217 minor unit (what `Intl` reports), but the
 * Stripe API takes these currencies in two decimals although ISO gives them none
 * (https://docs.stripe.com/currencies, "Special cases"). Every amount crossing the Stripe
 * boundary goes through one of these two functions (#15019).
 */
const TWO_DECIMAL_AT_STRIPE = new Set(["huf", "isk", "ugx"]);

function stripeScale(currency: string | undefined): number {
  return currency && TWO_DECIMAL_AT_STRIPE.has(currency.toLowerCase()) ? 100 : 1;
}

export function toStripeAmount(amount: number, currency: string | undefined): number {
  return amount * stripeScale(currency);
}

export function fromStripeAmount(amount: number, currency: string | undefined): number {
  return Math.round(amount / stripeScale(currency));
}
