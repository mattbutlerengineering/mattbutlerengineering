import type * as VenueContext from "../middleware/venue-context.js";
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";

const {
  mockDepositFindFirst,
  mockDepositFindUnique,
  mockDepositUpdate,
  mockDepositUpdateMany,
  mockOutcomeUpdateMany,
  mockOutcomeFindFirst,
} = vi.hoisted(() => ({
  mockDepositFindFirst: vi.fn(),
  mockDepositFindUnique: vi.fn(),
  mockDepositUpdate: vi.fn(),
  mockDepositUpdateMany: vi.fn(),
  mockOutcomeUpdateMany: vi.fn(),
  mockOutcomeFindFirst: vi.fn(),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      deposit: {
        findFirst: mockDepositFindFirst,
        findUnique: mockDepositFindUnique,
        findUniqueOrThrow: vi.fn().mockResolvedValue({ reservationId: "res-123" }),
        create: vi.fn(),
        update: mockDepositUpdate,
        updateMany: mockDepositUpdateMany,
      },
      guest: {
        findUnique: vi.fn(),
        update: vi.fn(),
      },
      reservationEvent: { create: vi.fn() },
      // Ordinary deposits belong to no Big Table event (#11814): no eventId, nothing to finalize.
      reservation: { findUnique: vi.fn().mockResolvedValue({ venueId: "venue-1", eventId: null }) },
      closureOutcome: { updateMany: mockOutcomeUpdateMany, findFirst: mockOutcomeFindFirst },
    },
  });
});

// Deposit CAS writes run in a venue-scoped transaction; this suite asserts the
// state machine, not RLS (see rls-route-sweep.integration.test.ts).
vi.mock("../middleware/venue-context.js", async (importOriginal) => ({
  ...(await importOriginal<typeof VenueContext>()),
  setVenueContext: vi.fn(),
}));

// ADR-026 §3.3 item 4 / #5369 PR 8: the webhook handlers now resolve the
// deposit's venue via `resolveVenueId` (a raw `$queryRaw` call the plain
// `createMockDatabaseService()` stub above can't answer) before touching
// `depositService` — see public-venues.test.ts's identical comment. This
// suite exercises the deposit state-machine logic behind a mocked `prisma`,
// not real RLS scoping (that's `rls-route-sweep.integration.test.ts`), so a
// constant non-null venue id is enough.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

import Stripe from "stripe";
import { buildApp } from "../app.js";
import { createInMemoryPayments, type InMemoryPayments } from "../transitions/in-memory.js";
import { delegatingPayments } from "../test/delegating-payments.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import { setStripeWebhookLogger } from "./stripe-webhook.js";
import { resolveVenueId } from "../services/resolve-venue.js";

describe("POST /api/v1/stripe/webhook", () => {
  const originalWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const WEBHOOK_SECRET = "whsec_test";
  /** A real Stripe signature over `body` (HMAC with the configured secret). */
  const signFor = (body: string) =>
    Stripe.webhooks.generateTestHeaderString({ payload: body, secret: WEBHOOK_SECRET });
  let payments: InMemoryPayments;
  const opCalls = (op: string) => payments.calls.filter((call) => call.op === op);

  // One app for the whole describe. Its `payments` is a delegate to the current
  // test's fresh in-memory fake (reassigned in beforeEach), and perTestClientIp
  // gives each test its own rate-limit bucket. STRIPE_WEBHOOK_SECRET is read per
  // request, so the env set in beforeEach (or deleted by the fail-closed test)
  // applies to the shared app exactly as it did to a fresh one.
  let app: FastifyInstance;
  let nextTest: () => void;

  beforeAll(async () => {
    app = await buildApp({ logger: false, payments: delegatingPayments(() => payments) });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    nextTest();
    vi.clearAllMocks();
    payments = createInMemoryPayments();
    // buildApp points the module-level webhook logger at the app's logger; two
    // tests below swap in a spy. A fresh app used to restore it every test.
    setStripeWebhookLogger(app.log);
    // A configured signing secret is the normal production state. Without it the
    // route fails closed (see dedicated test below), so set it for the tests
    // that exercise the verification + dispatch path.
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
  });

  afterEach(() => {
    if (originalWebhookSecret === undefined) {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    } else {
      process.env.STRIPE_WEBHOOK_SECRET = originalWebhookSecret;
    }
  });

  it("returns 503 and never verifies when STRIPE_WEBHOOK_SECRET is unset (fail closed)", async () => {
    // An empty secret makes Stripe's HMAC use an empty (publicly known) key,
    // which would accept forged events. The route must reject before verifying.
    delete process.env.STRIPE_WEBHOOK_SECRET;
    const verify = vi.spyOn(Stripe.webhooks, "constructEvent");

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify({ type: "payment_intent.succeeded" })),
      headers: {
        "content-type": "application/json",
        "stripe-signature": "anything",
      },
    });

    expect(response.statusCode).toBe(503);
    expect(verify).not.toHaveBeenCalled();
    verify.mockRestore();
  });

  it("returns 400 if stripe-signature header is missing", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from("{}"),
      headers: {
        "content-type": "application/json",
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 400 if webhook signature is invalid", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from("{}"),
      headers: {
        "content-type": "application/json",
        "stripe-signature": "bad_signature",
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 500 and never verifies when the raw body was not captured (preParsing hook decoupled)", async () => {
    // Every other test here goes through app.inject(...), which always runs
    // createRawBodyCaptureHook() first, so request.rawBody is never falsy
    // through the normal harness. Simulate the hook never having run (e.g. a
    // future refactor that decouples the route from its preParsing hook) with
    // a root-level preHandler — which always runs after preParsing in the
    // Fastify lifecycle regardless of registration order — that clears
    // rawBody right before the handler's own `if (!rawBody)` check.
    const verify = vi.spyOn(Stripe.webhooks, "constructEvent");

    // Builds its own app: the extra root-level hook is construction-time state
    // that must not reach the shared app.
    const hookedApp = await buildApp({ logger: false, payments });
    hookedApp.addHook("preHandler", async (request) => {
      if (request.url === "/api/v1/stripe/webhook") {
        request.rawBody = undefined;
      }
    });
    await hookedApp.ready();

    const response = await hookedApp.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from("{}"),
      headers: {
        "content-type": "application/json",
        "stripe-signature": "anything",
      },
    });

    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body)).toMatchObject({ detail: "Unable to verify webhook" });
    expect(verify).not.toHaveBeenCalled();
    verify.mockRestore();
    await hookedApp.close();
  });

  it("returns 200 for an unknown event type (no-op, Stripe should not retry)", async () => {
    const mockEvent = {
      type: "customer.created",
      data: { object: { id: "cus_123" } },
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
  });

  it("returns 500 when a registered handler throws (Stripe should retry)", async () => {
    const mockEvent = {
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_123",
        },
      },
    };
    // Make depositService.getByPaymentIntentId throw to simulate a transient DB error
    mockDepositFindFirst.mockRejectedValueOnce(new Error("DB connection timeout"));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(500);
  });

  it("returns 200 for a retried payment_intent.succeeded when deposit is already held (idempotent no-op)", async () => {
    const mockEvent = {
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_already_held",
        },
      },
    };
    // Deposit is already in 'held' state — handler should be a no-op (no throw)
    mockDepositFindFirst.mockResolvedValueOnce({
      id: "dep_123",
      reservationId: "res_123",
      amountCents: 5000,
      currency: "usd",
      status: "held",
      stripePaymentIntentId: "pi_already_held",
      stripeCustomerId: null,
      heldAt: new Date(),
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    // Already held: the handler skips the transition (status !== 'pending'), no throw → 200
    expect(response.statusCode).toBe(200);
    // depositService.hold() should NOT have been called (no DB update)
    expect(mockDepositUpdate).not.toHaveBeenCalled();
  });

  it("returns 200 and never calls getByPaymentIntentId when the PaymentIntent doesn't resolve to a venue (ADR-026 §3.3 item 4)", async () => {
    const mockEvent = {
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_unresolved",
        },
      },
    };
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const logSpy = { info: vi.fn(), warn: vi.fn() };
    setStripeWebhookLogger(logSpy);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    // NULL resolution is the pre-existing no-deposit no-op, never a 500 retry loop.
    expect(response.statusCode).toBe(200);
    expect(mockDepositFindFirst).not.toHaveBeenCalled();
    expect(logSpy.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentIntentId: "pi_unresolved",
        eventType: "payment_intent.succeeded",
      }),
      expect.stringMatching(/did not resolve to exactly one venue/)
    );
  });

  it("ignores payment_intent.payment_failed: a declined card leaves the intent retryable, so nothing is released (#11814)", async () => {
    const mockEvent = {
      type: "payment_intent.payment_failed",
      data: { object: { id: "pi_declined" } },
    };

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mockDepositFindFirst).not.toHaveBeenCalled();
    expect(mockDepositUpdateMany).not.toHaveBeenCalled();
  });

  it("calls depositService.hold for payment_intent.amount_capturable_updated when deposit is pending", async () => {
    // Manual-capture PaymentIntents (capture_method: "manual") fire
    // amount_capturable_updated on authorization, NOT payment_intent.succeeded
    // — that event only fires later, when the hold is captured. Without this
    // handler a deposit never leaves `pending` and no-show forfeiture has
    // nothing to act on (#5719 item 1).
    const mockEvent = {
      type: "payment_intent.amount_capturable_updated",
      data: {
        object: {
          id: "pi_authorized",
        },
      },
    };
    const depositMock = {
      id: "dep_pending_1",
      reservationId: "res_pending_1",
      amountCents: 5000,
      currency: "usd",
      status: "pending",
      stripePaymentIntentId: "pi_authorized",
      stripeCustomerId: null,
      heldAt: null,
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    // getByPaymentIntentId -> findFirst
    mockDepositFindFirst.mockResolvedValueOnce(depositMock);
    // hold() -> _requireDeposit -> findUnique
    mockDepositFindUnique.mockResolvedValueOnce(depositMock);
    // hold() -> updateMany CAS (pending -> held)
    mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mockDepositUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "dep_pending_1", status: "pending" },
        data: expect.objectContaining({
          status: "held",
          stripePaymentIntentId: "pi_authorized",
        }),
      })
    );
  });

  it("marks automatic-capture Big Table deposits as applied on payment_intent.succeeded (#12878)", async () => {
    const mockEvent = {
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: "pi_auto_evt_1",
          capture_method: "automatic",
        },
      },
    };
    const pendingDeposit = {
      id: "dep_evt_1",
      reservationId: "res_evt_1",
      holdId: null,
      amountCents: 50000,
      currency: "usd",
      status: "pending",
      stripePaymentIntentId: "pi_auto_evt_1",
      stripeCustomerId: null,
      heldAt: null,
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const heldDeposit = { ...pendingDeposit, status: "held", heldAt: new Date() };
    mockDepositFindFirst.mockResolvedValueOnce(pendingDeposit);
    // markCaptured: _requireDeposit (pending) -> hold()._requireDeposit (pending) -> _requireDeposit (held)
    mockDepositFindUnique
      .mockResolvedValueOnce(pendingDeposit)
      .mockResolvedValueOnce(pendingDeposit)
      .mockResolvedValueOnce(heldDeposit);
    mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 1 });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mockDepositUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "dep_evt_1", status: "held" },
        data: expect.objectContaining({
          status: "applied",
          stripePaymentIntentId: "pi_auto_evt_1",
        }),
      })
    );
  });

  it("handles redelivered automatic-capture payment_intent.succeeded idempotently when already applied (#12878)", async () => {
    const mockEvent = {
      type: "payment_intent.succeeded",
      data: { object: { id: "pi_auto_evt_2", capture_method: "automatic" } },
    };
    const appliedDeposit = {
      id: "dep_evt_2",
      reservationId: "res_evt_2",
      holdId: null,
      amountCents: 50000,
      currency: "usd",
      status: "applied",
      stripePaymentIntentId: "pi_auto_evt_2",
      stripeCustomerId: null,
      heldAt: new Date(),
      appliedAt: new Date(),
      refundedAt: null,
      forfeitedAt: null,
      postCaptureRefundCents: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockDepositFindFirst.mockResolvedValueOnce(appliedDeposit);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mockDepositUpdateMany).not.toHaveBeenCalled();
  });

  it("returns 200 for charge.refunded with payment_intent as string id and calls depositService.refund", async () => {
    const mockEvent = {
      type: "charge.refunded",
      data: {
        object: {
          id: "ch_123",
          payment_intent: "pi_held_deposit", // string id
        },
      },
    };
    const depositMock = {
      id: "dep_456",
      reservationId: "res_456",
      amountCents: 10000,
      currency: "usd",
      status: "held",
      stripePaymentIntentId: "pi_held_deposit",
      stripeCustomerId: null,
      heldAt: new Date(),
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    // onChargeRefunded calls getByPaymentIntentId -> findFirst
    mockDepositFindFirst.mockResolvedValueOnce(depositMock);
    // refund() calls _requireDeposit -> findUnique
    mockDepositFindUnique.mockResolvedValueOnce(depositMock);
    // refund() calls updateMany with CAS condition
    mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 });
    // refund() fetches the updated row via _requireDeposit -> findUnique
    mockDepositFindUnique.mockResolvedValueOnce({
      ...depositMock,
      status: "refunded",
      refundedAt: new Date(),
    });
    // onChargeRefunded only cancels a live authorization (requires_capture);
    // anything else has nothing to cancel (#5719 LOW, #5753).
    payments.respond("retrievePaymentIntent", () => ({
      id: "pi_held_deposit",
      status: "requires_capture",
    }));
    // refund() calls stripe.cancelPaymentIntent
    payments.respond("cancelPaymentIntent", () => ({ id: "pi_held_deposit", status: "canceled" }));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    // Should have looked up the deposit by payment intent id
    expect(mockDepositFindFirst).toHaveBeenCalled();
    // Should have transitioned via updateMany
    expect(mockDepositUpdateMany).toHaveBeenCalled();
    // Should have called Stripe to cancel
    expect(opCalls("cancelPaymentIntent")).toHaveLength(1);
  });

  it("logs charge.refunded arriving against a held deposit (#5722 LOW)", async () => {
    const mockEvent = {
      type: "charge.refunded",
      data: {
        object: {
          id: "ch_123",
          payment_intent: "pi_held_deposit",
        },
      },
    };
    const depositMock = {
      id: "dep_456",
      reservationId: "res_456",
      amountCents: 10000,
      currency: "usd",
      status: "held",
      stripePaymentIntentId: "pi_held_deposit",
      stripeCustomerId: null,
      heldAt: new Date(),
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockDepositFindFirst.mockResolvedValueOnce(depositMock);
    mockDepositFindUnique.mockResolvedValueOnce(depositMock);
    mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 });
    mockDepositFindUnique.mockResolvedValueOnce({
      ...depositMock,
      status: "refunded",
      refundedAt: new Date(),
    });
    payments.respond("retrievePaymentIntent", () => ({
      id: "pi_held_deposit",
      status: "requires_capture",
    }));
    payments.respond("cancelPaymentIntent", () => ({ id: "pi_held_deposit", status: "canceled" }));

    const logSpy = { info: vi.fn(), warn: vi.fn() };
    setStripeWebhookLogger(logSpy);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(logSpy.info).toHaveBeenCalledWith(
      expect.objectContaining({ depositId: "dep_456", paymentIntentId: "pi_held_deposit" }),
      expect.stringMatching(/charge\.refunded/i)
    );
  });

  it("returns 200 for charge.refunded with payment_intent as expanded object and calls depositService.refund", async () => {
    const mockEvent = {
      type: "charge.refunded",
      data: {
        object: {
          id: "ch_456",
          payment_intent: { id: "pi_expanded_deposit" }, // expanded object
        },
      },
    };
    const depositMock = {
      id: "dep_789",
      reservationId: "res_789",
      amountCents: 15000,
      currency: "usd",
      status: "held",
      stripePaymentIntentId: "pi_expanded_deposit",
      stripeCustomerId: null,
      heldAt: new Date(),
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mockDepositFindFirst.mockResolvedValueOnce(depositMock);
    mockDepositFindUnique.mockResolvedValueOnce(depositMock);
    mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 });
    mockDepositFindUnique.mockResolvedValueOnce({
      ...depositMock,
      status: "refunded",
      refundedAt: new Date(),
    });
    payments.respond("retrievePaymentIntent", () => ({
      id: "pi_expanded_deposit",
      status: "requires_capture",
    }));
    payments.respond("cancelPaymentIntent", () => ({
      id: "pi_expanded_deposit",
      status: "canceled",
    }));

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mockDepositFindFirst).toHaveBeenCalled();
    expect(mockDepositUpdateMany).toHaveBeenCalled();
    expect(opCalls("cancelPaymentIntent")).toHaveLength(1);
  });

  it.each(["canceled", "succeeded"])(
    "skips the Stripe cancel call on charge.refunded when the intent is already %s (#5719 LOW, #5753)",
    async (intentStatus) => {
      // A dashboard-issued refund can race with (or follow) an already-canceled
      // intent, and a charge.refunded for a `held` row whose intent `succeeded`
      // means the money was captured and then refunded. Either way there is no
      // live authorization to cancel: calling cancelPaymentIntent would fail,
      // and since #5753 refund() then rolls back and throws, so Stripe would
      // retry the webhook forever on the resulting 500.
      const mockEvent = {
        type: "charge.refunded",
        data: {
          object: {
            id: "ch_already_canceled",
            payment_intent: "pi_already_canceled",
          },
        },
      };
      const depositMock = {
        id: "dep_999",
        reservationId: "res_999",
        amountCents: 10000,
        currency: "usd",
        status: "held",
        stripePaymentIntentId: "pi_already_canceled",
        stripeCustomerId: null,
        heldAt: new Date(),
        appliedAt: null,
        refundedAt: null,
        forfeitedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockDepositFindFirst.mockResolvedValueOnce(depositMock);
      mockDepositFindUnique.mockResolvedValueOnce(depositMock);
      mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositFindUnique.mockResolvedValueOnce({
        ...depositMock,
        status: "refunded",
        refundedAt: new Date(),
      });
      payments.respond("retrievePaymentIntent", () => ({
        id: "pi_already_canceled",
        status: intentStatus,
      }));

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/stripe/webhook",
        payload: Buffer.from(JSON.stringify(mockEvent)),
        headers: {
          "content-type": "application/json",
          "stripe-signature": signFor(JSON.stringify(mockEvent)),
        },
      });

      expect(response.statusCode).toBe(200);
      expect(mockDepositUpdateMany).toHaveBeenCalled();
      expect(opCalls("cancelPaymentIntent")).toEqual([]);
    }
  );

  it("returns 200 for charge.refunded when no deposit exists (idempotent no-op)", async () => {
    const mockEvent = {
      type: "charge.refunded",
      data: {
        object: {
          id: "ch_no_deposit",
          payment_intent: "pi_orphaned",
        },
      },
    };
    // No deposit found for this payment intent
    mockDepositFindFirst.mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    // Should not have attempted to refund
    expect(mockDepositUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ["applied", "usd", 2500],
    ["forfeited", "usd", 2500],
    ["partial_refunded", "usd", 2500],
    // Stripe reports forint in two decimals; the deposit row holds whole forint (#15019).
    ["applied", "huf", 250_000],
    ["applied", "cop", 250_000],
    // Rounded up, a later full refund would stop short of the guest's last 0.40 (#15105).
    ["applied", "huf", 250_060],
  ] as const)(
    "reconciles charge.refunded against amount_refunded for a %s %s deposit (#5725 item 2)",
    async (status, currency, amountRefunded) => {
      // A dashboard-issued refund after our own capture never touched the DB
      // before this fix — onChargeRefunded only ever acted on a `held`
      // deposit, so a forfeited/applied/partial_refunded row kept reporting
      // stale money-collected state after the guest was actually made whole.
      const mockEvent = {
        type: "charge.refunded",
        data: {
          object: {
            id: "ch_post_capture",
            payment_intent: "pi_post_capture",
            currency,
            amount_refunded: amountRefunded,
          },
        },
      };
      const depositMock = {
        id: "dep_post_capture",
        reservationId: "res_post_capture",
        amountCents: 5000,
        currency,
        status,
        stripePaymentIntentId: "pi_post_capture",
        stripeCustomerId: null,
        heldAt: new Date(),
        appliedAt: null,
        refundedAt: null,
        forfeitedAt: null,
        // No refundPartial leg of our own on this row, so the full
        // amount_refunded is post-capture regardless of status (#5725 HIGH-1
        // is exercised separately, against a deposit that DOES have one, in
        // deposit.test.ts).
        refundAmountCents: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockDepositFindFirst.mockResolvedValueOnce(depositMock);
      // recordPostCaptureRefund reads the deposit first (_requireDeposit),
      // then CAS-writes via updateMany, then re-reads the updated row.
      mockDepositFindUnique.mockResolvedValueOnce(depositMock);
      mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositFindUnique.mockResolvedValueOnce({
        ...depositMock,
        postCaptureRefundCents: 2500,
      });
      // partial_refunded looks for the deposit's own refund leg at Stripe; none exists.
      payments.respond("findDepositRefund", () => null);

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/stripe/webhook",
        payload: Buffer.from(JSON.stringify(mockEvent)),
        headers: {
          "content-type": "application/json",
          "stripe-signature": signFor(JSON.stringify(mockEvent)),
        },
      });

      expect(response.statusCode).toBe(200);
      expect(mockDepositUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: "dep_post_capture" }),
          data: { postCaptureRefundCents: 2500 },
        })
      );
      // Never touches Stripe — the refund already happened; there's nothing to call.
      expect(opCalls("cancelPaymentIntent")).toEqual([]);
    }
  );

  it.each([
    ["automatic", "automatic"],
    ["expired", "expired"],
    ["failed_invoice (Stripe-internal)", "failed_invoice"],
    ["void_invoice (Stripe-internal)", "void_invoice"],
  ] as const)(
    "moves a held deposit to uncollectable for a Stripe-internal payment_intent.canceled (cancellation_reason %s) WITHOUT calling Stripe again (#5725 item 3)",
    async (_label, cancellationReason) => {
      // cancellation_reason: "automatic" is Stripe's own signal that the
      // authorization expired on its side — nobody decided to cancel it. That
      // is the same "authorization died before we could act" condition the
      // no-show/forfeit capture-failure path already lands on `uncollectable`
      // for. Calling cancelPaymentIntent again would fail against an
      // already-canceled intent and Stripe would retry the webhook forever on
      // the resulting 500 (#5719 item 5); unifying the label is #5725 item 3.
      // Any OTHER reason (including null/unset, which is what our own
      // cancelPaymentIntent call sends) is a deliberate cancel and must go
      // through refund() instead (#5725 MEDIUM-3, see the tests below).
      const mockEvent = {
        type: "payment_intent.canceled",
        data: {
          object: {
            id: "pi_canceled_held",
            cancellation_reason: cancellationReason,
          },
        },
      };
      const depositMock = {
        id: "dep_held_cancel",
        reservationId: "res_held_cancel",
        amountCents: 8000,
        currency: "usd",
        status: "held",
        stripePaymentIntentId: "pi_canceled_held",
        stripeCustomerId: null,
        heldAt: new Date(),
        appliedAt: null,
        refundedAt: null,
        forfeitedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockDepositFindFirst.mockResolvedValueOnce(depositMock);
      mockDepositFindUnique.mockResolvedValueOnce(depositMock);
      mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositFindUnique.mockResolvedValueOnce({
        ...depositMock,
        status: "uncollectable",
        uncollectableAt: new Date(),
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/stripe/webhook",
        payload: Buffer.from(JSON.stringify(mockEvent)),
        headers: {
          "content-type": "application/json",
          "stripe-signature": signFor(JSON.stringify(mockEvent)),
        },
      });

      expect(response.statusCode).toBe(200);
      expect(mockDepositUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep_held_cancel", status: "held" },
          data: expect.objectContaining({ status: "uncollectable" }),
        })
      );
      expect(opCalls("cancelPaymentIntent")).toEqual([]);
    }
  );

  it.each([
    ["null (our own cancelPaymentIntent call sends no reason)", null],
    ["requested_by_customer (a dashboard cancel)", "requested_by_customer"],
    ["duplicate (a dashboard/API cancel)", "duplicate"],
    ["fraudulent (a dashboard/API cancel)", "fraudulent"],
    ["abandoned (a dashboard/API cancel)", "abandoned"],
  ] as const)(
    "moves a held deposit to refunded, not uncollectable, for payment_intent.canceled with cancellation_reason %s (#5725 MEDIUM-3)",
    async (_label, cancellationReason) => {
      const mockEvent = {
        type: "payment_intent.canceled",
        data: {
          object: {
            id: "pi_canceled_deliberate",
            cancellation_reason: cancellationReason,
          },
        },
      };
      const depositMock = {
        id: "dep_held_deliberate",
        reservationId: "res_held_deliberate",
        amountCents: 8000,
        currency: "usd",
        status: "held",
        stripePaymentIntentId: "pi_canceled_deliberate",
        stripeCustomerId: null,
        heldAt: new Date(),
        appliedAt: null,
        refundedAt: null,
        forfeitedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockDepositFindFirst.mockResolvedValueOnce(depositMock);
      mockDepositFindUnique.mockResolvedValueOnce(depositMock);
      mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 });
      mockDepositFindUnique.mockResolvedValueOnce({
        ...depositMock,
        status: "refunded",
        refundedAt: new Date(),
      });

      const response = await app.inject({
        method: "POST",
        url: "/api/v1/stripe/webhook",
        payload: Buffer.from(JSON.stringify(mockEvent)),
        headers: {
          "content-type": "application/json",
          "stripe-signature": signFor(JSON.stringify(mockEvent)),
        },
      });

      expect(response.statusCode).toBe(200);
      expect(mockDepositUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "dep_held_deliberate", status: "held" },
          data: expect.objectContaining({ status: "refunded" }),
        })
      );
      // skipStripeCancel: true — the intent is already canceled (that's this event).
      expect(opCalls("cancelPaymentIntent")).toEqual([]);
    }
  );

  // #5753 ordering: webhook-after-rollback — the mirror of the
  // webhook-before-rollback ordering covered in deposit.test.ts's refund()
  // suite. There, refund()'s OWN ambiguous-cancel reconciliation (this
  // module's #5753 fix) confirms the cancel and keeps the row `refunded`
  // WITHOUT ever rolling it back to `held`. If Stripe's `payment_intent.canceled`
  // webhook instead arrives AFTER that reconciliation has already finished —
  // rather than racing in earlier and finding the row already non-`held` — it
  // must land on the exact same no-op: the row is `refunded`, not `held`, so
  // this handler's own guard drops the event. Asserting this ordering too is
  // the point of #5753: no matter which side finishes first, the row is never
  // left at `held` against an already-canceled PaymentIntent.
  it("ordering: webhook-after-rollback — no-ops when payment_intent.canceled arrives for a deposit refund() has already reconciled to refunded (#5753)", async () => {
    const mockEvent = {
      type: "payment_intent.canceled",
      data: {
        object: {
          id: "pi_already_refunded",
          // null matches what OUR OWN cancelPaymentIntent call sends — the
          // exact signal #5753's race is about.
          cancellation_reason: null,
        },
      },
    };
    mockDepositFindFirst.mockResolvedValueOnce({
      id: "dep_already_refunded",
      reservationId: "res_already_refunded",
      amountCents: 8000,
      currency: "usd",
      status: "refunded", // refund()'s own reconciliation already finished
      stripePaymentIntentId: "pi_already_refunded",
      stripeCustomerId: null,
      heldAt: new Date(),
      appliedAt: null,
      refundedAt: new Date(),
      forfeitedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    // Not `held` — the early-return guard drops the event before any write.
    expect(mockDepositUpdateMany).not.toHaveBeenCalled();
    expect(opCalls("cancelPaymentIntent")).toEqual([]);
  });

  it("verifies against the literal raw request bytes, not a JSON.stringify(JSON.parse()) reconstruction", async () => {
    // Deliberately non-canonical JSON: extra whitespace and a number written in
    // exponential form. JSON.parse(rawPayload) then JSON.stringify(...) collapses
    // the whitespace and reformats 1.50e2 as 150 — so a re-serialized fallback
    // would NOT byte-match this buffer, while the real raw bytes always do.
    const rawPayload = Buffer.from(
      '{ "type":  "customer.created", "data": { "object": { "id": "cus_123" } }, "amount": 1.50e2 }'
    );

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: rawPayload,
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(rawPayload.toString()),
      },
    });

    // The signature is a real HMAC over these exact bytes, so a 200 proves the
    // route verified the raw buffer — a re-serialized body would not match.
    expect(response.statusCode).toBe(200);
  });

  it("does NOT call depositService.refund for payment_intent.canceled when deposit is pending", async () => {
    const mockEvent = {
      type: "payment_intent.canceled",
      data: {
        object: {
          id: "pi_canceled_pending",
        },
      },
    };
    mockDepositFindFirst.mockResolvedValueOnce({
      id: "dep_pending_cancel",
      reservationId: "res_pending_cancel",
      amountCents: 12000,
      currency: "usd",
      status: "pending", // not held
      stripePaymentIntentId: "pi_canceled_pending",
      stripeCustomerId: null,
      heldAt: null,
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(JSON.stringify(mockEvent)),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(JSON.stringify(mockEvent)),
      },
    });

    expect(response.statusCode).toBe(200);
    // Should not have called refund (status is pending, not held)
    expect(mockDepositUpdate).not.toHaveBeenCalled();
  });

  describe("charge.refund.updated for a closure refund (#7794)", () => {
    const post = async (object: Record<string, unknown>, type = "charge.refund.updated") => {
      const event = { type, data: { object } };
      const response = await app.inject({
        method: "POST",
        url: ["", "api", "v1", "stripe", "webhook"].join("/"),
        payload: Buffer.from(JSON.stringify(event)),
        headers: {
          "content-type": "application/json",
          "stripe-signature": signFor(JSON.stringify(event)),
        },
      });
      return response;
    };
    const ours = {
      id: "re_1",
      status: "failed",
      payment_intent: "pi_closure",
      metadata: { depositId: "dep_closure", leg: "closureRefund" },
    };
    const partial = {
      id: "dep_closure",
      reservationId: "res_closure",
      stripePaymentIntentId: "pi_closure",
      status: "partial_refunded",
      refundAmountCents: 3000,
      refundOwedCents: null,
      refundSettledCents: null,
      refundRetriedAt: null,
    };

    beforeEach(() => {
      // No newer closure refund exists at Stripe unless a test scripts one.
      payments.respond("findDepositRefund", () => null);
      mockDepositFindFirst.mockResolvedValue({
        id: "dep_closure",
        reservationId: "res_closure",
        stripePaymentIntentId: "pi_closure",
      });
      mockOutcomeUpdateMany.mockResolvedValue({ count: 1 });
      mockOutcomeFindFirst.mockResolvedValue(null);
      mockDepositUpdateMany.mockResolvedValue({ count: 1 });
    });

    it.each(["failed", "canceled"])(
      "moves the done outcome to failed when the refund is %s",
      async (status) => {
        const response = await post({ ...ours, status });

        expect(response.statusCode).toBe(200);
        expect(mockOutcomeUpdateMany).toHaveBeenCalledWith({
          where: { reservationId: "res_closure", refund: "done" },
          data: { refund: "failed" },
        });
      }
    );

    it("is idempotent on redelivery: the conditional write matches nothing the second time", async () => {
      mockOutcomeUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

      expect((await post(ours)).statusCode).toBe(200);
      expect((await post(ours)).statusCode).toBe(200);
      expect(mockOutcomeUpdateMany).toHaveBeenCalledTimes(2);
      for (const call of mockOutcomeUpdateMany.mock.calls) {
        expect(call[0].where).toEqual({ reservationId: "res_closure", refund: "done" });
      }
    });

    it("records what the guest is still owed when a cancellation's refund fails (#15129)", async () => {
      mockDepositFindFirst.mockResolvedValue(partial);
      mockDepositFindUnique.mockResolvedValue(partial);
      payments.respond("getChargeAmounts", () => ({ capturedCents: 5000, refundedCents: 0 }));

      const response = await post({
        ...ours,
        amount: 3000,
        currency: "usd",
        metadata: { depositId: "dep_closure", leg: "refundPartial" },
      });

      expect(response.statusCode).toBe(200);
      expect(mockDepositUpdateMany.mock.calls).toEqual([
        [
          {
            where: { id: "dep_closure", refundOwedCents: null, refundSettledCents: null },
            data: { refundOwedCents: 3000 },
          },
        ],
      ]);
      expect(mockOutcomeUpdateMany).not.toHaveBeenCalled();
    });

    it("clears what is owed once staff refund it in the Stripe dashboard (#15129)", async () => {
      const owed = { ...partial, refundOwedCents: 3000 };
      // The failure can be recorded between the handler's first read and its last.
      mockDepositFindFirst.mockResolvedValue(partial);
      mockDepositFindUnique.mockResolvedValue(owed);
      payments.respond("getChargeAmounts", () => ({ capturedCents: 5000, refundedCents: 3000 }));

      const response = await post(
        { payment_intent: "pi_closure", amount_refunded: 3000, currency: "usd", refunded: false },
        "charge.refunded"
      );

      expect(response.statusCode).toBe(200);
      expect(mockDepositUpdateMany.mock.calls).toEqual([
        [
          {
            where: { id: "dep_closure", refundOwedCents: 3000, refundSettledCents: null },
            data: { refundOwedCents: null },
          },
        ],
      ]);
    });

    it("counts nothing from an old notice about a refund that was paid another way (#15136)", async () => {
      const settled = {
        ...partial,
        status: "applied",
        refundAmountCents: null,
        postCaptureRefundCents: 3000,
        refundSettledCents: 3000,
      };
      mockDepositFindFirst.mockResolvedValue(settled);
      mockDepositFindUnique.mockResolvedValue(settled);
      payments.respond("getChargeAmounts", () => ({ capturedCents: 5000, refundedCents: 0 }));

      await post(
        { payment_intent: "pi_closure", amount_refunded: 3000, currency: "usd", refunded: false },
        "charge.refunded"
      );

      const due = mockDepositUpdateMany.mock.calls.map(([call]) => call.data);
      expect(due).not.toContainEqual({ postCaptureRefundCents: 6000 });
    });

    it("ignores a refund that is not ours (no closureRefund leg)", async () => {
      await post({ ...ours, metadata: {} });
      await post({ ...ours, metadata: { depositId: "dep_closure", leg: "refund" } });

      expect(mockOutcomeUpdateMany).not.toHaveBeenCalled();
    });

    it("ignores a refund that is not failed or canceled", async () => {
      await post({ ...ours, status: "succeeded" });

      expect(mockOutcomeUpdateMany).not.toHaveBeenCalled();
    });

    it("ignores a refund whose depositId does not match the PaymentIntent's deposit", async () => {
      await post({ ...ours, metadata: { depositId: "dep_other", leg: "closureRefund" } });

      expect(mockOutcomeUpdateMany).not.toHaveBeenCalled();
    });

    it("ignores a failed refund once a newer live closure refund replaced it", async () => {
      payments.respond("findDepositRefund", () => ({ id: "re_B", amount: 1000 }));

      const response = await post(ours);

      expect(response.statusCode).toBe(200);
      expect(mockOutcomeUpdateMany).not.toHaveBeenCalled();
    });

    it("still flips to failed when the live refund is the event's own", async () => {
      payments.respond("findDepositRefund", () => ({ id: "re_1", amount: 1000 }));

      const response = await post(ours);

      expect(response.statusCode).toBe(200);
      expect(mockOutcomeUpdateMany).toHaveBeenCalledWith({
        where: { reservationId: "res_closure", refund: "done" },
        data: { refund: "failed" },
      });
    });

    it("answers 500 while the outcome is still pending so Stripe redelivers", async () => {
      mockOutcomeUpdateMany.mockResolvedValue({ count: 0 });
      mockOutcomeFindFirst.mockResolvedValue({ id: "out-1" });

      const response = await post(ours);

      expect(response.statusCode).toBe(500);
      expect(mockOutcomeFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { reservationId: "res_closure", refund: "pending" } })
      );
    });

    it("answers 200 when the outcome is already failed or settled", async () => {
      mockOutcomeUpdateMany.mockResolvedValue({ count: 0 });

      expect((await post(ours)).statusCode).toBe(200);
    });
  });

  it("returns 500 without leaking error text when loading the signature verifier fails", async () => {
    vi.resetModules();
    vi.doMock("../services/stripe-webhook-signature.js", () => {
      throw new Error("Cannot resolve /internal/path/stripe-webhook-signature");
    });

    let failingApp: FastifyInstance | undefined;
    try {
      const { buildApp: buildFreshApp } = await import("../app.js");
      failingApp = await buildFreshApp({ logger: false, payments });
      await failingApp.ready();

      const response = await failingApp.inject({
        method: "POST",
        url: "/api/v1/stripe/webhook",
        payload: Buffer.from("{}"),
        headers: {
          "content-type": "application/json",
          "stripe-signature": "t=1,v1=abc",
        },
      });

      expect(response.statusCode).toBe(500);
      expect(response.body).not.toContain("/internal/path/stripe-webhook-signature");
    } finally {
      await failingApp?.close();
      vi.doUnmock("../services/stripe-webhook-signature.js");
      vi.resetModules();
    }
  });
});
