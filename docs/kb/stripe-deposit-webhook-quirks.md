---
summary: Deposit auth fires amount_capturable_updated (not succeeded); unknown cancel reasons mark uncollectable; pending refund throws 500.
sources: services/reservations/src/services/completed-visit-deposits.ts, services/reservations/src/services/deposit.ts, services/reservations/src/transitions/index.ts, services/reservations/src/routes/stripe-webhook.ts, services/reservations/src/services/deposit-state-machine.ts, services/reservations/src/services/hold-expiry.ts, services/reservations/src/services/deposit-hold-rls-policy.test.ts, services/reservations/src/services/stripe-amount.ts
verified: f7d29ea8cff6c1639f7cf6b44e838c837b00f48f
related: postgres-rls-owner-and-force
---

# Stripe Deposit & Webhook Quirks

## Authorization & RLS resolution

- Deposits use `capture_method: "manual"`, so successful authorization fires `payment_intent.amount_capturable_updated` — not `payment_intent.succeeded` (which only fires on capture).
- `stripe_payment_intent_id` is indexed, not unique. `withDepositVenueContext` (and `withSetupIntentVenueContext`) resolves via `SECURITY DEFINER` `app_resolve_venue_id`; zero or multiple matches return `null`, log a `warn`, and HTTP-200 no-op so Stripe does not retry forever.
- `deposits` has no `venue_id` column. Its `deposit_isolation` RLS policy checks `reservation_id` and `hold_id` independently and requires at least one non-null — an OR across both would let one venue's row vouch for another venue's row.
- A retried public confirm returns the first booking with `replayed: true` (#15066). It skips `onHoldConfirmed` and makes no Stripe call, so nothing that must happen on every confirm may depend on that callback.
- `releaseExpiringHolds` returns only hold IDs whose Stripe cancel succeeded; holds whose cancel failed must not be deleted because a hold-backed deposit is visible to its venue only through its hold row.

## Amount units

- Rows hold the minor unit `Intl` reports; Stripe differs for HUF, ISK, UGX, COP, IDR and others. Convert every amount to or from Stripe with `toStripeAmount` / `fromStripeAmount`, webhook payloads included (#15019). Read a refunded total with `refundedAppAmount`, which rounds down. A dashboard refund can be a fraction of an app unit (HUF 1.40), so refund only through `createPartialRefund`, which sends what Stripe has left (#15079). Three-decimal currencies are unconfirmed, so nothing new is charged in them (#15104): read a stored deposit through `depositIn` and gate on `takesDepositsIn` (`@mbe/types`). A saved card there is written off, not charged.

## Cancellation & refund edge cases

- `payment_intent.canceled` treats only `null`, `requested_by_customer`, `duplicate`, `fraudulent`, and `abandoned` as deliberate releases (`refunded`). Every other reason (`automatic`, `expired`, `failed_invoice`, `void_invoice`, future SDK values) transitions to `uncollectable`.
- `charge.refunded` on a `held` deposit skips full refund transition for partial refunds and passes `skipStripeCancel: intent.status !== "requires_capture"` so Stripe retries never loop on 500.
- A refund Stripe accepted can still fail later (`failed` or `canceled`), and a repeated idempotency key returns the first reply without sending money. Both refund paths put the count of failed refunds in the retry's key (#15128). `refreshRefundOwed` reads Stripe's total and stores what is missing in `refund_owed_cents`; `retryFailedRefund` sends it (#15129). `refund_settled_cents` is what the venue paid outside Stripe; every refund path subtracts it, and stamps `refund_retried_at` first so the two cannot overlap; only a clear Stripe refusal, never a rate limit or a timeout, takes the stamp off early (#15153). After that, `charge.refunded` reads the live total: a repeated event still counts the failed refund.
- `charge.refund.updated` (tagged `metadata.leg === "closureRefund"`) intentionally throws 500 when the refund outcome is still `pending`, relying on Stripe redelivery (~3 days) after the job records `done`.
- `stripeWebhookRoutes` captures untouched bytes in an encapsulated `preParsing` hook and fails closed (503 if `STRIPE_WEBHOOK_SECRET` unset, 500 if `rawBody` missing).

## A party on record as seated

- `partyCame` (`services/party-came.ts`) reads the table history, not the booking's status, which can still be CONFIRMED (#15086). A guest cancel then charges no late fee: a `held` deposit is released and an `applied` one does not move. A half-done late fee is checked with Stripe, never replayed as a new charge.
- Staff no-show, `capture` and `forfeit` answer 409 `party-was-seated` until `despiteSeating` is sent. A new route or tool that keeps a guest's money needs the same question.

## Release when the visit completes

- Staff completing a visit releases a `held` deposit (`releaseDepositForVisit` in `transitions/index.ts`, #14411), so any new way to complete a booking must go through `transitions.updateByStaff`; writing the status directly leaves the guest's card held.
- A failed release never undoes the visit. It is logged and sent to Sentry, and the sweep in `completed-visit-deposits.ts` (#14685) tries again every 6 hours for 3 days. The sweep also releases a deposit whose webhook made it `held` after the visit was completed.
- `deposits.upgrade_fee_cents` is the table upgrade fee the guest was told is charged when they dine (#14805). `DepositService.settleVisit` charges the smaller of it and the fee on the table they sat at, and releases the rest; null releases everything. Set it only where the guest is told before paying: the page sends `shownUpgradeFeeCents`, so one loaded before the notice existed records no fee.
- The fee is a partial capture, so there is no Stripe refund behind the `partial_refunded` it ends in. `upgrade_fee_charged_cents` marks such a row; read it before calling a deposit refunded. Stripe allows one capture per card hold and releases the remainder. Its docs do not say whether `amount_refunded` counts that remainder, so `recordPostCaptureRefund` handles both.
- `settleVisit` records the charge before making it. The sweep's `confirmVisitCharge` asks Stripe about each one until it is settled (`upgrade_fee_checked_at`) and retries or writes off what never landed. A saved-card charge with no recorded PaymentIntent is replayed only for 23 hours, while Stripe still holds its idempotency key. After that it is reported once: the Sentry report "Table upgrade fee is not confirmed as charged" needs a person: look the guest up in the Stripe dashboard.
- After three days the sweep gives up the fee on a saved card that is still `held` and marks it released.
- Big Table event deposits are charged up front and sit at `applied`, so completing a table leaves them alone.
