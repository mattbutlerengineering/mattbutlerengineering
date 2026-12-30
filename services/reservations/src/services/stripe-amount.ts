/**
 * The app holds money in the minor unit `Intl` reports for a currency, and Stripe takes two
 * decimals unless it lists the currency otherwise (https://docs.stripe.com/currencies). The two
 * disagree for HUF, ISK, UGX, COP, IDR and others, so every amount crossing the Stripe boundary
 * goes through one of these two functions (#15019).
 */
const STRIPE_ZERO_DECIMAL = new Set(
  "bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf".split(" ")
);
const STRIPE_THREE_DECIMAL = new Set("bhd jod kwd omr tnd".split(" "));

function stripeScale(currency: string | undefined): number {
  if (!currency) return 1;
  const code = currency.toLowerCase();
  const stripeDigits = STRIPE_ZERO_DECIMAL.has(code) ? 0 : STRIPE_THREE_DECIMAL.has(code) ? 3 : 2;
  const appDigits =
    new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  return 10 ** (stripeDigits - appDigits);
}

export function toStripeAmount(amount: number, currency: string | undefined): number {
  return Math.round(amount * stripeScale(currency));
}

export function fromStripeAmount(amount: number, currency: string | undefined): number {
  return Math.round(amount / stripeScale(currency));
}
