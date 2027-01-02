import { createHash, timingSafeEqual } from "crypto";
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import {
  depositIn,
  createProblemDetails,
  publicDepositBodyJsonSchema,
  type DepositIntentType,
} from "@mbe/types";
import { calculateDepositAmount, shouldUseSetupIntent } from "../services/deposit.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { StripeOperationError } from "../services/stripe.js";
import { createHoldDepositVoider } from "../services/hold-deposit.js";
import { PAYMENT_HOLD_MINUTES } from "../services/hold-expiry.js";
import type { Deposit } from "../generated/prisma/index.js";
import { publicVenueScoped } from "./public-venue-scope.js";
import { isDemoVenueId } from "../services/demo-venue.js";
import { checkoutDetails, readCheckoutGuest, sendInvalidGuestLink } from "./checkout-guest.js";

interface CreatePublicPaymentIntentBody {
  reservationId?: string;
  holdId?: string;
  guestEmail?: string;
  guestName?: string;
  guestPhone?: string;
  /** The table upgrade fee the page told the guest is charged when they dine (#14805). */
  shownUpgradeFeeCents?: number;
}

interface PublicPaymentIntentResponse {
  clientSecret: string;
  intentType: DepositIntentType;
  depositId: string;
  amountCents: number;
  currency: string;
  /** The hold's new expiry, set when the deposit is for a hold (ADR-040). */
  holdExpiresAt?: string;
}

const SESSION_ID_HEADER = "x-session-id";

/**
 * Constant-time equality for opaque session ids. Hashing both sides first
 * gives `timingSafeEqual` equal-length inputs, so neither the content nor the
 * length of the stored id leaks through response timing.
 */
function sessionIdsMatch(presented: string, stored: string): boolean {
  const sha256 = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(sha256(presented), sha256(stored));
}

/**
 * Proof of ownership (#6304): the caller must present the booking-widget
 * session (`x-session-id`, minted at hold creation) that confirmed this
 * reservation. A bare reservationId is a guessable cuid and proves nothing.
 * A reservation with no originating session (created outside the widget)
 * can never be proven, so it is always rejected here.
 */
function ownsReservation(request: FastifyRequest, originSessionId: string | null): boolean {
  const presented = request.headers[SESSION_ID_HEADER];
  if (typeof presented !== "string" || presented.length === 0) return false;
  if (originSessionId === null) return false;
  return sessionIdsMatch(presented, originSessionId);
}

/**
 * Public (unauthenticated) endpoint for creating a Stripe PaymentIntent + Deposit
 * during the booking widget flow.
 *
 * The booking widget is public — guests are not authenticated. This endpoint:
 * 1. Verifies the reservation belongs to the given venue slug, and that the
 *    caller's `x-session-id` is the session that confirmed it (403 otherwise).
 * 2. Calculates the deposit amount from venue config.
 * 3. Creates a Stripe PaymentIntent (manual capture).
 * 4. Creates a Deposit record in `pending` state.
 * 5. Returns the client_secret for Stripe.js to confirm on the frontend.
 */
export const publicDepositRoutes: FastifyPluginAsync = async (fastify) => {
  const { depositService, reservationService, venueService, tableService } = fastify.services;

  fastify.post<{
    Params: { slug: string };
    Body: CreatePublicPaymentIntentBody;
    Reply: { data: PublicPaymentIntentResponse } | ReturnType<typeof createProblemDetails>;
  }>(
    "/:slug/deposits/payment-intent",
    {
      // Dedicated per-route cap: each call creates a real Stripe Customer +
      // PaymentIntent (cost, quota pressure, and an enumeration oracle
      // against reservationId/slug pairs). Default `onRequest` hook stage —
      // no auth/request-context is needed to key on, so this only swaps the
      // service-wide 100/min limiter for a stricter one at the SAME stage,
      // never disabling it (see gotchas.md "Fastify / rate limiting" for the
      // preHandler footgun this deliberately avoids).
      config: {
        rateLimit: { max: 10, timeWindow: "1 minute" },
      },
      schema: {
        summary: "Create PaymentIntent for deposit (public booking widget)",
        tags: ["Public"],
        params: {
          type: "object",
          required: ["slug"],
          properties: { slug: { type: "string" } },
        },
        body: publicDepositBodyJsonSchema,
      },
    },
    publicVenueScoped({ slug: (request) => request.params.slug }, async (request, reply) => {
      const { slug } = request.params;
      const { reservationId, holdId, guestEmail, guestName, guestPhone, shownUpgradeFeeCents } =
        request.body;

      // Exactly one subject: a hold (deposit before confirm, ADR-040) or a reservation.
      if ((holdId === undefined) === (reservationId === undefined)) return badSubject(reply);

      // ADR-026 §3.3 item 3: resolve via the SECURITY DEFINER function, then
      // run the whole flow (policy lookup, reservation ownership check,
      // deposit create) inside that venue's RLS context.

      // Typed deposit/cancellation policy for this venue — no raw Prisma row.
      const policy = await venueService.getPolicyBySlug(slug);
      if (!policy) {
        return reply
          .status(404)
          .send(createProblemDetails(404, "Not Found", `No venue found with slug '${slug}'.`));
      }

      if (holdId !== undefined) {
        return createHoldDeposit(fastify, request, reply, {
          policy,
          holdId,
          typed: { email: guestEmail, name: guestName, phone: guestPhone },
          shownUpgradeFeeCents: shownUpgradeFeeCents ?? 0,
        });
      }

      if (reservationId === undefined) return badSubject(reply);

      // Verify reservation belongs to this venue AND caller owns it BEFORE checking
      // depositEnabled / risky-guest / upgrade-fee status (prevents unauthenticated
      // existence & risky-guest enumeration on deposits-off venues).
      const reservation = await reservationService.getById(reservationId);
      if (!reservation || reservation.venueId !== policy.id) {
        return reply
          .status(404)
          .send(createProblemDetails(404, "Not Found", "Reservation not found for this venue."));
      }

      // Ownership proof, checked before any Stripe call (#6304). 403, not
      // 404: the 404 above is the enumeration path, this is the auth path.
      const originSessionId = await reservationService.getOriginSessionId(reservationId);
      if (!ownsReservation(request, originSessionId)) {
        return reply
          .status(403)
          .send(
            createProblemDetails(
              403,
              "Forbidden",
              `Pass the booking session ID via the ${SESSION_ID_HEADER} header to pay a deposit for this reservation.`
            )
          );
      }

      // A deposits-off venue still takes a deposit from a risky guest when an amount is
      // configured (#11764), or when the reserved table carries a paid upgrade fee (#12876).
      let baseApplies = policy.depositEnabled;
      const upgradeFeeCents = depositIn(
        policy.currencyCode,
        await resolveTableUpgradeFeeCents(tableService, reservation.tableId, reservation.table)
      );
      if (!policy.depositEnabled) {
        baseApplies = await rebookRequiresDeposit(policy.id, reservation);
        if (!baseApplies && upgradeFeeCents <= 0) {
          return reply
            .status(422)
            .send(
              createProblemDetails(
                422,
                "Unprocessable Entity",
                "Deposits are not enabled for this venue."
              )
            );
        }
      }

      // Check no deposit already exists for this reservation
      const existingDeposit = await depositService.getByReservationId(reservationId);
      if (existingDeposit) {
        return reply
          .status(409)
          .send(
            createProblemDetails(409, "Conflict", "A deposit already exists for this reservation.")
          );
      }

      const depositAmountCents = calculateDepositAmount(policy, reservation.partySize, {
        baseApplies,
        tableUpgradeFeeCents: upgradeFeeCents,
      });
      const currency = policy.currencyCode.toLowerCase();

      const useSetupIntent = shouldUseSetupIntent(reservation.startTime);
      const opened = await openIntent(fastify, request, reply, {
        venueId: policy.id,
        keyBase: reservationId,
        amountCents: depositAmountCents,
        currency,
        reservationId,
        // The link to a profile rests on typed contact, so its saved customer is not this caller's.
        guestId: null,
        guestEmail,
        guestName,
        guestPhone,
        useSetupIntent,
      });
      if (!opened) return reply;

      // Create deposit record in pending state with the PaymentIntent or SetupIntent id already
      // set, in one atomic write. This guarantees the succeeded webhook can always
      // find the row — no create → link two-write window that could strand it.
      let deposit;
      try {
        deposit = await depositService.create({
          reservationId,
          // No `upgradeFeeCents`: nothing on this path tells the guest that dining is charged (#14805).
          amountCents: depositAmountCents,
          currency,
          ...(opened.intentType === "setup"
            ? { stripeSetupIntentId: opened.intentId }
            : { stripePaymentIntentId: opened.intentId }),
          stripeCustomerId: opened.stripeCustomerId,
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          return reply
            .status(409)
            .send(
              createProblemDetails(
                409,
                "Conflict",
                "A deposit already exists for this reservation."
              )
            );
        }
        throw err;
      }

      return reply.status(201).send({
        data: {
          clientSecret: opened.clientSecret,
          intentType: opened.intentType,
          depositId: deposit.id,
          amountCents: depositAmountCents,
          currency,
        },
      });
    })
  );
};

function badSubject(reply: FastifyReply) {
  return reply
    .status(400)
    .send(createProblemDetails(400, "Bad Request", "Pass exactly one of holdId or reservationId."));
}

/**
 * Resolves the positive upgrade fee (in cents) for a table, or 0 when free/unset (#12876).
 * Uses an already-loaded table relation when present to avoid an extra read.
 */
async function resolveTableUpgradeFeeCents(
  tableService: FastifyInstance["services"]["tableService"],
  tableId: string | undefined,
  preloadedTable?: { upgradeFeeCents?: number | null } | null
): Promise<number> {
  if (preloadedTable && preloadedTable.upgradeFeeCents !== undefined) {
    return Math.max(0, preloadedTable.upgradeFeeCents ?? 0);
  }
  if (!tableId) return 0;
  const table = await tableService.getById(tableId);
  return Math.max(0, table?.upgradeFeeCents ?? 0);
}

interface OpenIntentInput {
  venueId: string;
  /** Prefix of the stable Stripe idempotency keys: the reservation id, or `hold-<id>`. */
  keyBase: string;
  amountCents: number;
  currency: string;
  reservationId?: string;
  holdId?: string;
  guestId?: string | null;
  guestEmail?: string;
  guestName?: string;
  guestPhone?: string;
  /** Stored `stripeCustomerId` from an existing pending deposit row, reused verbatim on retry so the Stripe idempotency key never sees mismatched customer params. */
  existingCustomerId?: string | null;
  /** True when retrying an existing pending deposit row; prevents creating a new customer on a customer-less PI retry. */
  isRetry?: boolean;
  /** True for advance bookings (>6 days out) that save a card off-session via SetupIntent (#12870). */
  useSetupIntent: boolean;
}

interface OpenedIntent {
  intentType: DepositIntentType;
  intentId: string;
  clientSecret: string;
  stripeCustomerId: string | undefined;
}

/**
 * Creates (or reuses) the Stripe customer and opens either a SetupIntent (>6 days out,
 * `usage: "off_session"`) or a manual-capture PaymentIntent (<=6 days out).
 * Replies 502 and returns null on a Stripe failure.
 */
async function openIntent(
  fastify: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  input: OpenIntentInput
): Promise<OpenedIntent | null> {
  const badGateway = () =>
    reply
      .status(502)
      .send(
        createProblemDetails(
          502,
          "Bad Gateway",
          "Failed to create payment intent with the payment provider."
        )
      );

  if (isDemoVenueId(input.venueId)) {
    return {
      intentType: input.useSetupIntent ? "setup" : "payment",
      intentId: `demo_sim_${input.keyBase}`,
      clientSecret: `demo_sim_secret_${input.keyBase}`,
      stripeCustomerId: undefined,
    };
  }

  let stripeCustomerId: string | undefined = input.existingCustomerId ?? undefined;
  let existingGuestId: string | undefined;

  if (input.useSetupIntent) {
    // SetupIntent off-session charges require a Stripe customer. On retry, reuse the
    // deposit's stored customerId verbatim so Stripe's idempotency key never rejects
    // with a customer param mismatch if the guest edited email/phone.
    // Only look up / link a Guest Stripe customer when the caller has a verified guestId
    // (never from unverified email/phone on public endpoints — prevents customer poisoning/hijack).
    if (
      !stripeCustomerId &&
      input.guestId &&
      typeof fastify.services.depositService.findGuestStripeCustomer === "function"
    ) {
      try {
        const guest = await fastify.services.depositService.findGuestStripeCustomer(input.venueId, {
          guestId: input.guestId,
        });
        if (guest) {
          existingGuestId = guest.guestId;
          if (guest.stripeCustomerId) {
            stripeCustomerId = guest.stripeCustomerId;
          }
        }
      } catch (err) {
        request.log.warn({ err }, "Could not look up existing guest Stripe customer; creating one");
      }
    }

    if (!stripeCustomerId) {
      try {
        const customer = await fastify.payments.createCustomer({
          email: input.guestEmail,
          name: input.guestName,
          ...(existingGuestId ? { metadata: { guestId: existingGuestId } } : {}),
          idempotencyKey: `${input.keyBase}:customer`,
        });
        stripeCustomerId = customer.id;
        if (
          existingGuestId &&
          typeof fastify.services.depositService.linkGuestStripeCustomer === "function"
        ) {
          await fastify.services.depositService
            .linkGuestStripeCustomer(existingGuestId, stripeCustomerId)
            .catch(() => undefined);
        }
      } catch (err) {
        request.log.error({ err }, "Stripe customer creation failed for SetupIntent");
        badGateway();
        return null;
      }
    }

    try {
      const setupIntent = await fastify.payments.createSetupIntent({
        customerId: stripeCustomerId,
        ...(input.reservationId ? { reservationId: input.reservationId } : {}),
        ...(input.holdId ? { metadata: { holdId: input.holdId } } : {}),
        idempotencyKey: `${input.keyBase}:setupIntent`,
      });
      return {
        intentType: "setup",
        intentId: setupIntent.id,
        clientSecret: setupIntent.clientSecret!,
        stripeCustomerId,
      };
    } catch (err) {
      request.log.error({ err }, "Stripe SetupIntent creation failed");
      badGateway();
      return null;
    }
  }

  if (!input.isRetry && !stripeCustomerId && (input.guestEmail || input.guestName)) {
    try {
      const customer = await fastify.payments.createCustomer({
        email: input.guestEmail,
        name: input.guestName,
        // Stable key so a lost-response retry reuses the same customer
        // instead of minting a new one — otherwise the second attempt would
        // change the PaymentIntent's customer param and break its own
        // idempotency key, degrading a safe retry into a 502.
        idempotencyKey: `${input.keyBase}:customer`,
      });
      stripeCustomerId = customer.id;
    } catch (err) {
      // A retriable transient failure must fail-fast, not be swallowed:
      // swallowing mints a customer-less PaymentIntent under the shared
      // `${keyBase}:paymentIntent:${amount}` key, so a later retry that
      // succeeds at customer-create would attach a customer and 502 on the
      // Stripe idempotency param mismatch. Returning 502 here lets the retry
      // re-attempt customer creation deterministically.
      if (err instanceof StripeOperationError && err.isRetriable) {
        request.log.error({ err }, "Stripe customer creation failed (retriable)");
        badGateway();
        return null;
      }
      // Non-retriable (permanent) customer error — degrade gracefully and
      // take the deposit without a Stripe customer attached.
      request.log.warn(
        { err },
        "Stripe customer creation failed (non-retriable), continuing without customer"
      );
    }
  }

  // Stable idempotency key makes a lost-response retry safe — Stripe returns the original
  // PaymentIntent instead of minting a second hold. Matches the `${id}:${action}` key convention
  // used by the capture/cancel/refund flows.
  try {
    const paymentIntent = await fastify.payments.createPaymentIntent({
      amountCents: input.amountCents,
      currency: input.currency,
      customerId: stripeCustomerId,
      ...(input.reservationId ? { reservationId: input.reservationId } : {}),
      ...(input.holdId ? { metadata: { holdId: input.holdId } } : {}),
      idempotencyKey: `${input.keyBase}:paymentIntent:${input.amountCents}`,
    });
    return {
      intentType: "payment",
      intentId: paymentIntent.id,
      clientSecret: paymentIntent.clientSecret!,
      stripeCustomerId,
    };
  } catch (err) {
    request.log.error({ err }, "Stripe PaymentIntent creation failed");
    badGateway();
    return null;
  }
}

/** Prisma's unique-constraint violation: a racing request created this hold's deposit first. */
const isUniqueViolation = (err: unknown): boolean =>
  typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";

/**
 * The deposit for a live hold, taken before the booking confirms (ADR-040). Holds the table until
 * payment is authorised; starting payment extends the hold once, and the unique `holdId` on the
 * deposit row is what keeps a retry or a race from extending it twice.
 */
async function createHoldDeposit(
  fastify: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  input: {
    policy: {
      id: string;
      currencyCode: string;
      depositType: string | null;
      depositAmountCents: number | null;
    };
    holdId: string;
    typed: { email?: string; name?: string; phone?: string };
    shownUpgradeFeeCents: number;
  }
) {
  const { depositService, holdService } = fastify.services;
  const { policy, holdId, typed, shownUpgradeFeeCents } = input;

  // Missing, expired and another venue's hold answer the same, so a hold id reveals nothing.
  const hold = await holdService.getById(holdId);
  if (!hold || hold.venueId !== policy.id) {
    return reply
      .status(404)
      .send(createProblemDetails(404, "Not Found", "Hold not found or expired."));
  }
  if (!ownsReservation(request, hold.sessionId)) {
    return reply
      .status(403)
      .send(
        createProblemDetails(
          403,
          "Forbidden",
          `Pass the booking session ID via the ${SESSION_ID_HEADER} header to pay a deposit for this hold.`
        )
      );
  }

  // The same identity and details hold-confirm books (#13902), see `checkoutDetails`.
  const checkout = await readCheckoutGuest(request, { venueId: policy.id, holdId });
  if (checkout.invalid) return sendInvalidGuestLink(reply);
  const record = checkout.guest;
  const guest = checkoutDetails(record, typed);

  // The same verdict hold-confirm acts on: a deposits-off
  // venue still takes a deposit from a risky guest (#11764, #10479) or when the hold carries a
  // snapshotted seat-selection upgrade fee (#12876). "Any table" holds always carry null (free).
  const baseRequired =
    policy.depositAmountCents !== null &&
    (await rebookRequiresDeposit(
      policy.id,
      { guestEmail: guest.email ?? null, guestPhone: guest.phone ?? null },
      record
    ));
  const upgradeFeeCents = depositIn(policy.currencyCode, Math.max(0, hold.upgradeFeeCents ?? 0));
  if (!baseRequired && upgradeFeeCents <= 0) {
    return reply
      .status(422)
      .send(
        createProblemDetails(
          422,
          "Unprocessable Entity",
          "A deposit is not required for this booking."
        )
      );
  }

  const conflict = () =>
    reply
      .status(409)
      .send(createProblemDetails(409, "Conflict", "A deposit already exists for this booking."));
  const amountCents = calculateDepositAmount(policy, hold.partySize, {
    baseApplies: baseRequired,
    tableUpgradeFeeCents: upgradeFeeCents,
  });
  const currency = policy.currencyCode.toLowerCase();
  // A deposit already on this hold is a retry only while it is still unpaid and for the same
  // amount; anything else is a conflict.
  const isRetry = (deposit: Deposit | null): deposit is Deposit =>
    deposit !== null && deposit.status === "pending" && deposit.amountCents === amountCents;
  let deposit = await depositService.getByHoldId(holdId);
  if (deposit && !isRetry(deposit)) return conflict();

  // On a retry of an existing pending deposit, honor the intent kind already stored on the row
  // so crossing the 6-day boundary mid-checkout never mints a second intent of the other kind.
  const useSetupIntent = deposit
    ? Boolean(deposit.stripeSetupIntentId && !deposit.stripePaymentIntentId)
    : shouldUseSetupIntent(hold.startTime);

  // Same idempotency key on a retry: Stripe hands back the same intent and its secret.
  const opened = await openIntent(fastify, request, reply, {
    venueId: policy.id,
    keyBase: `hold-${holdId}`,
    amountCents,
    currency,
    holdId,
    // The guest's saved Stripe customer is reused or linked only for their own contact.
    guestId: guest.fromRecord ? record?.id : undefined,
    guestEmail: guest.email,
    guestName: guest.name,
    guestPhone: guest.phone,
    existingCustomerId: deposit?.stripeCustomerId ?? undefined,
    isRetry: deposit !== null,
    useSetupIntent,
  });
  if (!opened) return reply;

  if (!deposit) {
    try {
      deposit = await depositService.create({
        holdId,
        amountCents,
        // A page loaded before the notice existed says the whole hold is released when they dine.
        upgradeFeeCents: Math.min(upgradeFeeCents, shownUpgradeFeeCents),
        currency,
        ...(opened.intentType === "setup"
          ? { stripeSetupIntentId: opened.intentId }
          : { stripePaymentIntentId: opened.intentId }),
        stripeCustomerId: opened.stripeCustomerId,
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // A racing request created it first, on the same intent: this one is a retry of it.
      const racing = await depositService.getByHoldId(holdId);
      if (!isRetry(racing)) return conflict();
      deposit = racing;
    }
  }

  // The one extension is a fixed time derived from the deposit row, so repeating it (a retry, a
  // race, a request that died between the create and this write) never extends further.
  const extended = await holdService.extendForPayment(
    holdId,
    hold.sessionId,
    new Date(deposit.createdAt.getTime() + PAYMENT_HOLD_MINUTES * 60 * 1000)
  );
  if (!extended) {
    // The hold ran out before it could be extended: cancel the intent now rather than leave the
    // guest a payable intent for a table they no longer hold.
    try {
      await createHoldDepositVoider({
        deposits: depositService,
        payments: fastify.payments,
        logger: request.log,
      }).voidDeposit(deposit.id);
    } catch (err) {
      request.log.warn({ err, holdId }, "could not cancel the intent of a hold that ran out");
    }
    return reply
      .status(404)
      .send(createProblemDetails(404, "Not Found", "Hold not found or expired."));
  }

  return reply.status(201).send({
    data: {
      clientSecret: opened.clientSecret,
      intentType: opened.intentType,
      depositId: deposit.id,
      amountCents,
      currency,
      holdExpiresAt: extended.expiresAt,
    },
  });
}
