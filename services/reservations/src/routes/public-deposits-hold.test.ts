import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

// The deposit taken for a hold, before its booking confirms (ADR-040, #10479).
const venueService = {
  getPolicyBySlug: vi.fn(),
} as unknown as DomainServices["venueService"];
const holdService = {
  getById: vi.fn(),
  extendForPayment: vi.fn(),
} as unknown as DomainServices["holdService"];
const tableService = {
  getById: vi.fn(),
} as unknown as DomainServices["tableService"];

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

vi.mock("../services/manage-rebook-deps.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ManageRebookDeps>()),
  rebookRequiresDeposit: vi.fn().mockResolvedValue(true),
}));

import { buildApp } from "../app.js";
import type * as ManageRebookDeps from "../services/manage-rebook-deps.js";
import { rebookRequiresDeposit } from "../services/manage-rebook-deps.js";
import { resolveVenueId } from "../services/resolve-venue.js";
import type { VenuePolicy } from "../services/venue.js";
import type { DepositService } from "../services/deposit.js";
import type { DomainServices } from "../services/domain-services.js";
import { createInMemoryPayments, type InMemoryPayments } from "../transitions/in-memory.js";
import { delegatingPayments } from "../test/delegating-payments.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

const depositService = {
  getByHoldId: vi.fn(),
  getById: vi.fn(),
  refund: vi.fn(),
  getByReservationId: vi.fn(),
  create: vi.fn(),
  findGuestStripeCustomer: vi.fn(),
  linkGuestStripeCustomer: vi.fn(),
};

const URL = "/public/v1/venues/test-venue/deposits/payment-intent";
const SESSION_ID = "6f1c2d3e-4b5a-4c6d-8e7f-901a2b3c4d5e";
const headers = { "x-session-id": SESSION_ID };

const policy: VenuePolicy = {
  id: "venue-1",
  slug: "test-venue",
  currencyCode: "USD",
  depositEnabled: true,
  depositType: "flat",
  depositAmountCents: 2500,
  freeCancellationHours: null,
  lateCancellationFeePercent: null,
  noShowFeePercent: null,
};

const pendingDeposit = {
  id: "dep-1",
  holdId: "hold-1",
  reservationId: null,
  status: "pending",
  amountCents: 2500,
  stripePaymentIntentId: "pi_mem_1",
  createdAt: new Date("2026-07-15T17:50:00.000Z"),
};
/** The deposit's creation plus the one 10 minute extension. */
const PAID_UNTIL = new Date("2026-07-15T18:00:00.000Z");

const hold = {
  id: "hold-1",
  venueId: "venue-1",
  tableId: "table-1",
  date: "2026-07-15",
  startTime: "2026-07-15T19:00:00.000Z",
  endTime: "2026-07-15T21:00:00.000Z",
  partySize: 2,
  sessionId: SESSION_ID,
  expiresAt: "2026-07-15T18:00:00.000Z",
  createdAt: "2026-07-15T17:50:00.000Z",
};

let payments: InMemoryPayments;
let app: FastifyInstance;
let nextTest: () => void;

beforeAll(async () => {
  app = await buildApp({
    services: {
      depositService: depositService as unknown as DepositService,
      venueService,
      holdService,
      tableService,
    },
    logger: false,
    payments: delegatingPayments(() => payments),
  });
  await app.ready();
  ({ nextTest } = perTestClientIp(app));
});

beforeEach(() => {
  nextTest();
});

afterAll(async () => {
  await app.close();
});

describe("POST /public/v1/venues/:slug/deposits/payment-intent for a hold", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    payments = createInMemoryPayments();
    vi.mocked(resolveVenueId).mockReset();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(rebookRequiresDeposit).mockReset();
    vi.mocked(rebookRequiresDeposit).mockResolvedValue(true);
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValue(policy);
    vi.mocked(holdService.getById).mockResolvedValue(hold);
    vi.mocked(tableService.getById).mockResolvedValue(null);
    vi.mocked(holdService.extendForPayment).mockResolvedValue({
      ...hold,
      expiresAt: "2026-07-15T18:10:00.000Z",
    });
    depositService.getByHoldId.mockResolvedValue(null);
    depositService.create.mockResolvedValue(pendingDeposit);
    depositService.findGuestStripeCustomer.mockResolvedValue(null);
    depositService.linkGuestStripeCustomer.mockResolvedValue(undefined);
  });

  it("takes the deposit against the hold and extends the hold once", async () => {
    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1", guestEmail: "jane@example.com" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      data: { depositId: "dep-1", amountCents: 2500, clientSecret: "pi_mem_1_secret" },
    });
    expect(depositService.create).toHaveBeenCalledWith(
      expect.objectContaining({ holdId: "hold-1", stripePaymentIntentId: "pi_mem_1" })
    );
    expect(depositService.create.mock.calls[0]?.[0]).not.toHaveProperty("reservationId");
    // The extension is a fixed time derived from the deposit row, so a repeat changes nothing.
    expect(holdService.extendForPayment).toHaveBeenCalledTimes(1);
    expect(holdService.extendForPayment).toHaveBeenCalledWith("hold-1", SESSION_ID, PAID_UNTIL);
  });

  it("hands back the same intent for a retry while the deposit is pending, extending idempotently", async () => {
    depositService.getByHoldId.mockResolvedValueOnce(pendingDeposit);

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data).toMatchObject({
      depositId: "dep-1",
      clientSecret: "pi_mem_1_secret",
    });
    expect(depositService.create).not.toHaveBeenCalled();
    const [intent] = payments.calls.filter((c) => c.op === "createPaymentIntent");
    expect(intent?.args[0]).toMatchObject({
      idempotencyKey: "hold-hold-1:paymentIntent:2500",
    });
    expect(holdService.extendForPayment).toHaveBeenCalledWith("hold-1", SESSION_ID, PAID_UNTIL);
  });

  it.each([
    ["authorised", { ...pendingDeposit, status: "held" }],
    ["for a different amount", { ...pendingDeposit, amountCents: 9900 }],
  ])("answers 409 when the hold's deposit is %s", async (_label, existing) => {
    depositService.getByHoldId.mockResolvedValueOnce(existing);

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1" },
    });

    expect(response.statusCode).toBe(409);
    expect(holdService.extendForPayment).not.toHaveBeenCalled();
    expect(payments.calls.filter((c) => c.op === "createPaymentIntent")).toHaveLength(0);
  });

  it("treats a racing request that created the deposit first as a retry of the same intent", async () => {
    depositService.getByHoldId.mockResolvedValueOnce(null).mockResolvedValueOnce(pendingDeposit);
    depositService.create.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" })
    );

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1" },
    });

    expect(response.statusCode).toBe(201);
    expect(holdService.extendForPayment).toHaveBeenCalledWith("hold-1", SESSION_ID, PAID_UNTIL);
  });

  it("cancels the intent inline when the hold ran out before it could be extended", async () => {
    vi.mocked(holdService.extendForPayment).mockResolvedValueOnce(null);
    depositService.getById.mockResolvedValueOnce(pendingDeposit);

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1" },
    });

    expect(response.statusCode).toBe(404);
    expect(payments.calls.filter((c) => c.op === "cancelPaymentIntent")).toEqual([
      expect.objectContaining({ args: ["pi_mem_1", "dep-1:void"] }),
    ]);
  });

  it("gives a risky guest at a venue with deposits off an intent, not a 422", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...policy,
      depositEnabled: false,
    });

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1", guestEmail: "jane@example.com", guestPhone: "+15550100" },
    });

    expect(response.statusCode).toBe(201);
    expect(rebookRequiresDeposit).toHaveBeenCalledWith(
      "venue-1",
      { guestEmail: "jane@example.com", guestPhone: "+15550100" },
      null
    );
  });

  it("answers 422 when no deposit is required of this guest", async () => {
    vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(false);

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1" },
    });

    expect(response.statusCode).toBe(422);
    expect(payments.calls.filter((c) => c.op === "createPaymentIntent")).toHaveLength(0);
  });

  it("answers 403 for a session that does not own the hold, before any Stripe call", async () => {
    const response = await app.inject({
      method: "POST",
      url: URL,
      headers: { "x-session-id": "someone-else" },
      payload: { holdId: "hold-1" },
    });

    expect(response.statusCode).toBe(403);
    expect(payments.calls).toHaveLength(0);
  });

  it("answers 404 for a missing or expired hold and for another venue's hold alike", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce(null);
    const missing = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "x" },
    });

    vi.mocked(holdService.getById).mockResolvedValueOnce({ ...hold, venueId: "venue-2" });
    const foreign = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "h" },
    });

    expect(missing.statusCode).toBe(404);
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual(expect.objectContaining({ detail: missing.json().detail }));
  });

  it("answers 400 when it is told neither a hold nor a reservation, or both", async () => {
    const neither = await app.inject({ method: "POST", url: URL, headers, payload: {} });
    const both = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1", reservationId: "res-1" },
    });

    expect(neither.statusCode).toBe(400);
    expect(both.statusCode).toBe(400);
  });

  it("adds snapshotted hold upgradeFeeCents to the venue deposit for a paid table (#12876)", async () => {
    vi.mocked(holdService.getById).mockResolvedValueOnce({ ...hold, upgradeFeeCents: 1500 });
    depositService.create.mockResolvedValueOnce({ ...pendingDeposit, amountCents: 4000 });

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1", guestEmail: "jane@example.com" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.amountCents).toBe(4000);
    expect(depositService.create).toHaveBeenCalledWith(
      expect.objectContaining({ holdId: "hold-1", amountCents: 4000, upgradeFeeCents: 0 })
    );
  });

  it.each([
    [1500, 1500],
    [1000, 1000],
    [9000, 1500],
  ])(
    "records the upgrade fee as charged on dining only up to what the page showed (%d, #14805)",
    async (shownUpgradeFeeCents, upgradeFeeCents) => {
      vi.mocked(holdService.getById).mockResolvedValueOnce({ ...hold, upgradeFeeCents: 1500 });
      depositService.create.mockResolvedValueOnce({ ...pendingDeposit, amountCents: 4000 });

      const response = await app.inject({
        method: "POST",
        url: URL,
        headers,
        payload: { holdId: "hold-1", guestEmail: "jane@example.com", shownUpgradeFeeCents },
      });

      expect(response.statusCode).toBe(201);
      expect(depositService.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ amountCents: 4000, upgradeFeeCents })
      );
    }
  );

  it("charges only hold upgradeFeeCents when base venue deposit is disabled and guest is not risky (#12876)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...policy,
      depositEnabled: false,
      depositAmountCents: 2500,
    });
    vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(false);
    vi.mocked(holdService.getById).mockResolvedValueOnce({ ...hold, upgradeFeeCents: 1500 });
    depositService.create.mockResolvedValueOnce({ ...pendingDeposit, amountCents: 1500 });

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1", guestEmail: "jane@example.com" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.amountCents).toBe(1500);
    expect(depositService.create).toHaveBeenCalledWith(
      expect.objectContaining({ holdId: "hold-1", amountCents: 1500 })
    );
  });

  it("charges hold upgradeFeeCents even when venue has never configured a base deposit (#12876)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...policy,
      depositEnabled: false,
      depositType: null,
      depositAmountCents: null,
    });
    vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(false);
    vi.mocked(holdService.getById).mockResolvedValueOnce({ ...hold, upgradeFeeCents: 2000 });
    depositService.create.mockResolvedValueOnce({ ...pendingDeposit, amountCents: 2000 });

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.amountCents).toBe(2000);
  });

  it("incurs zero upgrade fee for an 'Any table' hold (upgradeFeeCents: null) even if the table itself carries an upgradeFeeCents (#12876)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...policy,
      depositEnabled: false,
      depositAmountCents: 2500,
    });
    vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(false);
    vi.mocked(holdService.getById).mockResolvedValueOnce({ ...hold, upgradeFeeCents: null });
    vi.mocked(tableService.getById).mockResolvedValueOnce({
      id: "table-1",
      upgradeFeeCents: 2500,
    } as never);

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1" },
    });

    expect(response.statusCode).toBe(422);
    expect(tableService.getById).not.toHaveBeenCalled();
  });

  it("creates an off_session SetupIntent for holds >6 days out with a per-hold customer and stable key hold-<holdId>:setupIntent (#12870)", async () => {
    const tenDaysOut = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const futureHold = {
      ...hold,
      startTime: tenDaysOut.toISOString(),
      endTime: new Date(tenDaysOut.getTime() + 2 * 60 * 60 * 1000).toISOString(),
    };
    vi.mocked(holdService.getById).mockResolvedValueOnce(futureHold);
    vi.mocked(holdService.extendForPayment).mockResolvedValueOnce({
      ...futureHold,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    depositService.findGuestStripeCustomer.mockResolvedValueOnce({
      guestId: "guest-1",
      stripeCustomerId: "cus_existing_guest",
    });
    depositService.create.mockResolvedValueOnce({
      ...pendingDeposit,
      stripePaymentIntentId: null,
      stripeSetupIntentId: "seti_mem_1",
      stripeCustomerId: "cus_mem_1",
    });

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1", guestEmail: "jane@example.com", guestName: "Jane Doe" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      data: {
        depositId: "dep-1",
        amountCents: 2500,
        clientSecret: "seti_mem_1_secret",
        intentType: "setup",
      },
    });
    // Public endpoints must never look up or link an existing Guest Stripe customer
    // from unverified email/phone.
    expect(depositService.findGuestStripeCustomer).not.toHaveBeenCalled();
    expect(payments.calls.filter((c) => c.op === "createPaymentIntent")).toHaveLength(0);
    expect(payments.calls.filter((c) => c.op === "createCustomer")).toEqual([
      {
        op: "createCustomer",
        args: [
          {
            email: "jane@example.com",
            name: "Jane Doe",
            idempotencyKey: "hold-hold-1:customer",
          },
        ],
      },
    ]);
    expect(payments.calls.filter((c) => c.op === "createSetupIntent")).toEqual([
      {
        op: "createSetupIntent",
        args: [
          {
            customerId: "cus_mem_1",
            metadata: { holdId: "hold-1" },
            idempotencyKey: "hold-hold-1:setupIntent",
          },
        ],
      },
    ]);
    expect(depositService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        holdId: "hold-1",
        stripeSetupIntentId: "seti_mem_1",
        stripeCustomerId: "cus_mem_1",
      })
    );
    expect(depositService.create.mock.calls[0]?.[0]).not.toHaveProperty("stripePaymentIntentId");
  });

  it("skips customer creation on retry of a pending PaymentIntent that had no stripeCustomerId", async () => {
    depositService.getByHoldId.mockResolvedValueOnce({
      ...pendingDeposit,
      stripePaymentIntentId: "pi_existing",
      stripeSetupIntentId: null,
      stripeCustomerId: null,
    });

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: {
        holdId: "hold-1",
        guestEmail: "jane@example.com",
        guestName: "Jane Doe",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(payments.calls.filter((c) => c.op === "createCustomer")).toHaveLength(0);
    const piCall = payments.calls.find((c) => c.op === "createPaymentIntent");
    expect((piCall?.args[0] as { customerId?: string } | undefined)?.customerId).toBeUndefined();
  });

  it("keeps bookings <=6 days out on manual-capture PaymentIntent and returns intentType 'payment' (#12870)", async () => {
    const threeDaysOut = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const nearHold = {
      ...hold,
      startTime: threeDaysOut.toISOString(),
      endTime: new Date(threeDaysOut.getTime() + 2 * 60 * 60 * 1000).toISOString(),
    };
    vi.mocked(holdService.getById).mockResolvedValueOnce(nearHold);

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: { holdId: "hold-1", guestEmail: "jane@example.com" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      data: {
        clientSecret: "pi_mem_1_secret",
        intentType: "payment",
      },
    });
    expect(payments.calls.filter((c) => c.op === "createSetupIntent")).toHaveLength(0);
    expect(payments.calls.filter((c) => c.op === "createPaymentIntent")).toHaveLength(1);
  });

  it("reuses stored deposit.stripeCustomerId on >6d hold retry even if guest edited email/phone (#12870)", async () => {
    const tenDaysOut = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const futureHold = {
      ...hold,
      startTime: tenDaysOut.toISOString(),
      endTime: new Date(tenDaysOut.getTime() + 2 * 60 * 60 * 1000).toISOString(),
    };
    vi.mocked(holdService.getById).mockResolvedValueOnce(futureHold);
    vi.mocked(holdService.extendForPayment).mockResolvedValueOnce({
      ...futureHold,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    depositService.getByHoldId.mockResolvedValueOnce({
      ...pendingDeposit,
      stripePaymentIntentId: null,
      stripeSetupIntentId: "seti_existing",
      stripeCustomerId: "cus_original_attempt",
    });
    // Even if findGuestStripeCustomer would return a different customer for the edited email,
    // the retry MUST reuse `cus_original_attempt` so Stripe's idempotency key never rejects.
    depositService.findGuestStripeCustomer.mockResolvedValueOnce({
      guestId: "guest-other",
      stripeCustomerId: "cus_other_guest",
    });

    const response = await app.inject({
      method: "POST",
      url: URL,
      headers,
      payload: {
        holdId: "hold-1",
        guestEmail: "edited-email@example.com",
        guestPhone: "+15550001111",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      data: {
        depositId: "dep-1",
        intentType: "setup",
      },
    });
    expect(depositService.findGuestStripeCustomer).not.toHaveBeenCalled();
    expect(payments.calls.filter((c) => c.op === "createCustomer")).toHaveLength(0);
    expect(payments.calls.filter((c) => c.op === "createSetupIntent")).toEqual([
      {
        op: "createSetupIntent",
        args: [
          {
            customerId: "cus_original_attempt",
            metadata: { holdId: "hold-1" },
            idempotencyKey: "hold-hold-1:setupIntent",
          },
        ],
      },
    ]);
  });
});
