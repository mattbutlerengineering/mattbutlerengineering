---
summary: Deposit auth fires amount_capturable_updated (not succeeded); unknown cancel reasons mark uncollectable; pending refund throws 500.
sources: services/reservations/src/routes/stripe-webhook.ts, services/reservations/src/services/deposit-state-machine.ts, services/reservations/src/services/hold-expiry.ts, services/reservations/src/services/deposit-hold-rls-policy.test.ts
verified: 91c83623b12938e6813cf4aa3ee9b2850216a1c4
related: postgres-rls-owner-and-force
---

# Stripe Deposit & Webhook Quirks

## Authorization & RLS resolution

- Deposits use `capture_method: "manual"`, so successful authorization fires `payment_intent.amount_capturable_updated` — not `payment_intent.succeeded` (which only fires on capture).
- `stripe_payment_intent_id` is indexed, not unique. `withDepositVenueContext` (and `withSetupIntentVenueContext`) resolves via `SECURITY DEFINER` `app_resolve_venue_id`; zero or multiple matches return `null`, log a `warn`, and HTTP-200 no-op so Stripe does not retry forever.
- `deposits` has no `venue_id` column. Its `deposit_isolation` RLS policy checks `reservation_id` and `hold_id` independently and requires at least one non-null — an OR across both would let one venue's row vouch for another venue's row.
- `releaseExpiringHolds` returns only hold IDs whose Stripe cancel succeeded; holds whose cancel failed must not be deleted because a hold-backed deposit is visible to its venue only through its hold row.

## Cancellation & refund edge cases

- `payment_intent.canceled` treats only `null`, `requested_by_customer`, `duplicate`, `fraudulent`, and `abandoned` as deliberate releases (`refunded`). Every other reason (`automatic`, `expired`, `failed_invoice`, `void_invoice`, future SDK values) transitions to `uncollectable`.
- `charge.refunded` on a `held` deposit skips full refund transition for partial refunds and passes `skipStripeCancel: intent.status !== "requires_capture"` so Stripe retries never loop on 500.
- `charge.refund.updated` (tagged `metadata.leg === "closureRefund"`) intentionally throws 500 when the refund outcome is still `pending`, relying on Stripe redelivery (~3 days) after the job records `done`.
- `stripeWebhookRoutes` captures untouched bytes in an encapsulated `preParsing` hook and fails closed (503 if `STRIPE_WEBHOOK_SECRET` unset, 500 if `rawBody` missing).
