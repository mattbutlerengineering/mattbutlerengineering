import type * as VenueContext from "../middleware/venue-context.js";
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";

// Webhook handling of a deposit taken for a hold, before its booking confirms (ADR-040, #10479).
const {
  mockDepositFindFirst,
  mockDepositFindUnique,
  mockDepositUpdateMany,
  mockReservationCreate,
} = vi.hoisted(() => ({
  mockDepositFindFirst: vi.fn(),
  mockDepositFindUnique: vi.fn(),
  mockDepositUpdateMany: vi.fn(),
  mockReservationCreate: vi.fn(),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      deposit: {
        findFirst: mockDepositFindFirst,
        findUnique: mockDepositFindUnique,
        findUniqueOrThrow: vi.fn().mockResolvedValue({ reservationId: null }),
        update: vi.fn(),
        updateMany: mockDepositUpdateMany,
      },
      reservationEvent: { create: vi.fn() },
      reservation: { create: mockReservationCreate, findUnique: vi.fn() },
    },
  });
});

vi.mock("../middleware/venue-context.js", async (importOriginal) => ({
  ...(await importOriginal<typeof VenueContext>()),
  setVenueContext: vi.fn(),
}));

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

import Stripe from "stripe";
import { buildApp } from "../app.js";
import { createInMemoryPayments, type InMemoryPayments } from "../transitions/in-memory.js";
import { delegatingPayments } from "../test/delegating-payments.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import { setStripeWebhookLogger } from "./stripe-webhook.js";
import type { DomainServices } from "../services/domain-services.js";

const holdService = { getById: vi.fn() } as unknown as DomainServices["holdService"];

const WEBHOOK_SECRET = "whsec_test";
const signFor = (body: string) =>
  Stripe.webhooks.generateTestHeaderString({ payload: body, secret: WEBHOOK_SECRET });

const holdDeposit = {
  id: "dep-hold-1",
  holdId: "hold-1",
  reservationId: null,
  amountCents: 2500,
  currency: "usd",
  status: "pending",
  stripePaymentIntentId: "pi_hold",
  stripeCustomerId: null,
  heldAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const liveHold = {
  id: "hold-1",
  venueId: "venue-1",
  tableId: "table-1",
  date: "2026-07-15",
  startTime: "2026-07-15T19:00:00.000Z",
  endTime: "2026-07-15T21:00:00.000Z",
  partySize: 2,
  sessionId: "s",
  expiresAt: "2099-01-01T00:00:00.000Z",
  createdAt: "2026-07-15T17:50:00.000Z",
};

describe("stripe webhook for a hold deposit", () => {
  const originalSecret = process.env.STRIPE_WEBHOOK_SECRET;
  let payments: InMemoryPayments;
  let app: FastifyInstance;
  let nextTest: () => void;

  const post = (type: string, intentId = "pi_hold", signature?: string) => {
    const event = { type, data: { object: { id: intentId } } };
    const body = JSON.stringify(event);
    return app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(body),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signature ?? signFor(body),
      },
    });
  };

  beforeAll(async () => {
    app = await buildApp({
      services: { holdService },
      logger: false,
      payments: delegatingPayments(() => payments),
    });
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
    setStripeWebhookLogger(app.log);
    process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
    mockDepositFindFirst.mockResolvedValue(holdDeposit);
    mockDepositFindUnique.mockResolvedValue(holdDeposit);
    mockDepositUpdateMany.mockResolvedValue({ count: 1 });
    vi.mocked(holdService.getById).mockResolvedValue(liveHold);
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalSecret;
  });

  it("payment_intent.payment_failed leaves the hold and the deposit alone and creates no reservation", async () => {
    const response = await post("payment_intent.payment_failed");

    expect(response.statusCode).toBe(200);
    expect(mockDepositUpdateMany).not.toHaveBeenCalled();
    expect(mockReservationCreate).not.toHaveBeenCalled();
    expect(holdService.getById).not.toHaveBeenCalled();
    expect(payments.calls.filter((c) => c.op === "cancelPaymentIntent")).toHaveLength(0);
  });

  it("still rejects an invalid signature on payment_intent.payment_failed", async () => {
    const response = await post("payment_intent.payment_failed", "pi_hold", "t=1,v1=bad");

    expect(response.statusCode).toBe(400);
    expect(mockDepositFindFirst).not.toHaveBeenCalled();
  });

  it("holds the deposit when its hold is still live, creating no reservation", async () => {
    const response = await post("payment_intent.amount_capturable_updated");

    expect(response.statusCode).toBe(200);
    expect(holdService.getById).toHaveBeenCalledWith("hold-1");
    expect(mockDepositUpdateMany).toHaveBeenCalledWith({
      where: { id: "dep-hold-1", status: "pending" },
      data: expect.objectContaining({ status: "held" }),
    });
    expect(mockReservationCreate).not.toHaveBeenCalled();
  });

  it("holds nothing when the authorisation lands after the hold ran out", async () => {
    // getById on an expired hold voids its deposit (cancels the intent) and answers null.
    vi.mocked(holdService.getById).mockResolvedValueOnce(null);

    const response = await post("payment_intent.amount_capturable_updated");

    expect(response.statusCode).toBe(200);
    expect(holdService.getById).toHaveBeenCalledWith("hold-1");
    expect(mockDepositUpdateMany).not.toHaveBeenCalled();
    expect(mockReservationCreate).not.toHaveBeenCalled();
  });

  it("handles setup_intent.succeeded by recording stripePaymentMethodId and transitioning pending -> held idempotently (#12870)", async () => {
    const setupDeposit = {
      ...holdDeposit,
      stripePaymentIntentId: null,
      stripeSetupIntentId: "seti_hold",
      stripePaymentMethodId: null,
      stripeCustomerId: "cus_1",
    };
    mockDepositFindFirst.mockResolvedValue(setupDeposit);
    mockDepositFindUnique.mockResolvedValue(setupDeposit);
    mockDepositUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });

    const body = JSON.stringify({
      type: "setup_intent.succeeded",
      data: {
        object: {
          id: "seti_hold",
          payment_method: "pm_card_visa",
          customer: "cus_1",
        },
      },
    });
    const send = () =>
      app.inject({
        method: "POST",
        url: "/api/v1/stripe/webhook",
        payload: Buffer.from(body),
        headers: {
          "content-type": "application/json",
          "stripe-signature": signFor(body),
        },
      });

    const [first, second] = await Promise.all([send(), send()]);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(mockDepositUpdateMany).toHaveBeenCalledWith({
      where: { id: "dep-hold-1", status: "pending" },
      data: expect.objectContaining({
        status: "held",
        stripeSetupIntentId: "seti_hold",
        stripePaymentMethodId: "pm_card_visa",
        stripeCustomerId: "cus_1",
      }),
    });
  });

  it("ignores setup_intent.succeeded when the hold has already expired (#12870)", async () => {
    const setupDeposit = {
      ...holdDeposit,
      stripePaymentIntentId: null,
      stripeSetupIntentId: "seti_hold",
    };
    mockDepositFindFirst.mockResolvedValueOnce(setupDeposit);
    vi.mocked(holdService.getById).mockResolvedValueOnce(null);

    const body = JSON.stringify({
      type: "setup_intent.succeeded",
      data: { object: { id: "seti_hold", payment_method: "pm_card_visa", customer: "cus_1" } },
    });
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/stripe/webhook",
      payload: Buffer.from(body),
      headers: {
        "content-type": "application/json",
        "stripe-signature": signFor(body),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(mockDepositUpdateMany).not.toHaveBeenCalled();
  });
});
