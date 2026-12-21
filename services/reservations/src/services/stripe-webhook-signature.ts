import Stripe from "stripe";

/**
 * Verifies a Stripe webhook's signature and returns the parsed event. Pure
 * local HMAC over the raw body — needs no API key or client, so it is not on
 * `PaymentsPort`. Throws on a missing or invalid signature.
 *
 * Kept in its own module so `stripe.ts` and `app.ts` do not statically load the
 * Stripe SDK (~95ms/worker) until a webhook or payment call actually runs.
 */
export function verifyStripeWebhookSignature(
  rawBody: Buffer,
  signature: string,
  webhookSecret: string
): Stripe.Event {
  return Stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
}
