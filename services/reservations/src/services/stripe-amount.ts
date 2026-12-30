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
  if (!currency) throw new Error("Cannot convert a Stripe amount without its currency");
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

/**
 * How much of a charge is refunded, rounded down to a whole app unit. A dashboard refund can be a
 * fraction of one (HUF 1.40), and rounding it up would leave part of the guest's money behind.
 */
export function refundedAppAmount(amount: number, currency: string | undefined): number {
  const scale = stripeScale(currency);
  return scale > 1 ? Math.floor(amount / scale) : Math.round(amount / scale);
}

/**
 * The amount to send for a refund. The app's total can be over what Stripe has left by less than
 * one app unit, because of a fractional refund; then the rest is sent. A larger gap is not
 * rounding, so it goes to Stripe unchanged and Stripe refuses it (#15079).
 */
export function toStripeRefund(
  amount: number,
  currency: string | undefined,
  charge: { amount_captured: number; amount_refunded: number }
): number {
  const asked = toStripeAmount(amount, currency);
  const left = charge.amount_captured - charge.amount_refunded;
  return left > 0 && asked > left && asked - left < stripeScale(currency) ? left : asked;
}

/**
 * What the app asked for in one of its own refunds. Those are whole app units unless
 * `toStripeRefund` sent a little less, so rounding up gives the amount asked for. Rounded down, a
 * retry would try to refund a guest who already has everything.
 */
export function ownRefundAmount(amount: number, currency: string | undefined): number {
  const scale = stripeScale(currency);
  return scale > 1 ? Math.ceil(amount / scale) : Math.round(amount / scale);
}
