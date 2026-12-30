import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

// Domain services are injected via buildApp({ services }) (issue #6771), so the
// migrated public routes need no vi.mock of their service modules.
const venueService = {
  getPolicyBySlug: vi.fn(),
  list: vi.fn(),
  getById: vi.fn(),
  getBySlug: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
} as unknown as DomainServices["venueService"];
const reservationService = {
  list: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  listByUserId: vi.fn(),
  getOriginSessionId: vi.fn(),
} as unknown as DomainServices["reservationService"];
const tableService = {
  getById: vi.fn(),
} as unknown as DomainServices["tableService"];

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

// ADR-026 §3.3 item 3 / #5369 PR 8: see public-venues.test.ts's identical
// comment for why this is mocked rather than hitting real `$queryRaw`.
// Resolves to `mockVenuePolicy.id` so the happy-path tests still line up.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

vi.mock("../services/manage-rebook-deps.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ManageRebookDeps>()),
  rebookRequiresDeposit: vi.fn().mockResolvedValue(false),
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
import type { Reservation } from "@mbe/types";
import type { Deposit } from "../generated/prisma/index.js";

/** The injected DepositService fake, passed as `buildApp({ services: { depositService } })`. */
const depositService = {
  getByReservationId: vi.fn(),
  create: vi.fn(),
  getById: vi.fn(),
  apply: vi.fn(),
  refund: vi.fn(),
  forfeit: vi.fn(),
  findGuestStripeCustomer: vi.fn(),
  linkGuestStripeCustomer: vi.fn(),
};
const guestService = { getById: vi.fn() };
const injectedDeposits = depositService as unknown as DepositService;

const TEST_URL = "/public/v1/venues/test-venue/deposits/payment-intent";

/** The booking-widget session that created (and so owns) `res-1` (#6304). */
const SESSION_ID = "6f1c2d3e-4b5a-4c6d-8e7f-901a2b3c4d5e";
const headers = { "x-session-id": SESSION_ID };

const mockVenuePolicy: VenuePolicy = {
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

const mockReservation: Reservation = {
  id: "res-1",
  venueId: "venue-1",
  tableId: "table-1",
  guestId: null,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: null,
  userId: null,
  date: "2026-07-15",
  startTime: "2026-07-15T19:00:00.000Z",
  endTime: "2026-07-15T21:00:00.000Z",
  partySize: 2,
  status: "PENDING",
  notes: null,
  occasion: null,
  seatingPreference: null,
  cancellationReason: null,
  cancellationNote: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const mockDeposit: Deposit = {
  id: "dep-1",
  reservationId: "res-1",
  holdId: null,
  amountCents: 2500,
  currency: "usd",
  status: "pending",
  stripePaymentIntentId: null,
  stripeSetupIntentId: null,
  stripePaymentMethodId: null,
  stripeCustomerId: null,
  heldAt: null,
  appliedAt: null,
  refundedAt: null,
  forfeitedAt: null,
  forfeitOrigin: null,
  upgradeFeeCents: null,
  upgradeFeeChargedCents: null,
  upgradeFeeCheckedAt: null,
  refundOwedCents: null,
  refundSettledCents: null,
  refundRetriedAt: null,
  uncollectableAt: null,
  feeAmountCents: null,
  refundAmountCents: null,
  postCaptureRefundCents: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

/** In-memory payments injected as `buildApp({ payments })` — the Stripe SDK module is not mocked. */
let payments: InMemoryPayments;
const opCalls = (op: string) => payments.calls.filter((call) => call.op === op);
/** The first `createPaymentIntent` / `createCustomer` call's options (idempotency key included). */
const intentOptions = () =>
  opCalls("createPaymentIntent")[0]?.args[0] as
    { customerId?: string; idempotencyKey?: string } | undefined;

// One app for the whole file. Its `payments` is a delegate to the current
// test's fresh in-memory fake (every beforeEach below assigns a new one), and
// perTestClientIp gives each test its own rate-limit bucket (this route's own
// 10/min limiter included), so nothing carries over between tests.
let app: FastifyInstance;
let nextTest: () => void;

beforeAll(async () => {
  app = await buildApp({
    services: {
      depositService: injectedDeposits,
      venueService,
      reservationService,
      tableService,
      guestService: guestService as unknown as DomainServices["guestService"],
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

describe("a booking's deposit", () => {
  const profile = { id: "guest-1", venueId: "venue-1", email: "jane@example.com" };
  const linked = () => ({
    ...mockReservation,
    guestId: "guest-1",
    startTime: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
  });

  beforeEach(() => {
    vi.clearAllMocks();
    payments = createInMemoryPayments();
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValue(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValue(linked());
    vi.mocked(reservationService.getOriginSessionId).mockResolvedValue(SESSION_ID);
    depositService.getByReservationId.mockResolvedValue(null);
    depositService.create.mockResolvedValue(mockDeposit);
    depositService.findGuestStripeCustomer.mockResolvedValue({
      guestId: "guest-1",
      stripeCustomerId: "cus_saved",
    });
    depositService.linkGuestStripeCustomer.mockResolvedValue(undefined);
    guestService.getById.mockResolvedValue(profile);
  });

  const pay = () =>
    app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1", guestEmail: "jane@example.com" },
    });
  const setupCustomer = () =>
    (opCalls("createSetupIntent")[0]?.args[0] as { customerId?: string } | undefined)?.customerId;

  it("makes its own customer, never the guest profile's, even for the same email (#14318)", async () => {
    const response = await pay();

    expect(response.statusCode).toBe(201);
    expect(depositService.findGuestStripeCustomer).not.toHaveBeenCalled();
    expect(depositService.linkGuestStripeCustomer).not.toHaveBeenCalled();
    expect(setupCustomer()).toBeDefined();
    expect(setupCustomer()).not.toBe("cus_saved");
  });
});

describe("POST /public/v1/venues/:slug/deposits/payment-intent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    payments = createInMemoryPayments();
    // clearAllMocks keeps implementations: the rate-limit test below sets a
    // persistent `null`, so restore the module default for every test (#10219).
    vi.mocked(resolveVenueId).mockReset();
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(reservationService.getOriginSessionId).mockResolvedValue(SESSION_ID);
    vi.mocked(tableService.getById).mockResolvedValue(null);
  });

  it("returns 404 when venue is not found", async () => {
    vi.mocked(resolveVenueId).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(404);
    const body = response.json<{ detail: string }>();
    expect(body.detail).toContain("test-venue");
  });

  it("returns 422 when deposits are disabled for the venue", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...mockVenuePolicy,
      depositEnabled: false,
    });
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(422);
    const body = response.json<{ detail: string }>();
    expect(body.detail).toContain("not enabled");
  });

  it("charges no upgrade fee in a currency we do not charge (#15104)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...mockVenuePolicy,
      currencyCode: "KWD",
      depositEnabled: false,
      depositAmountCents: null,
    });
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...mockReservation,
      table: { upgradeFeeCents: 2500 },
    } as never);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(422);
  });

  it("returns 404 (not 422) for missing reservation when deposits are disabled", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...mockVenuePolicy,
      depositEnabled: false,
    });
    vi.mocked(reservationService.getById).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      payload: { reservationId: "res-missing" },
    });

    expect(response.statusCode).toBe(404);
  });

  it("returns 403 before checking risky-guest override when deposits are disabled", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...mockVenuePolicy,
      depositEnabled: false,
    });
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers: { "x-session-id": "wrong-session" },
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(403);
    expect(rebookRequiresDeposit).not.toHaveBeenCalled();
  });

  it("returns 409 Conflict when depositService.create hits a unique violation", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    vi.mocked(depositService.create).mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" })
    );

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(409);
  });

  it("creates the payment intent for a risky guest at a venue with deposits off (#11764)", async () => {
    // Confirm answers depositRequired=true for this guest, so the route must take the payment.
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...mockVenuePolicy,
      depositEnabled: false,
    });
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(true);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    vi.mocked(depositService.create).mockResolvedValueOnce(mockDeposit);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(201);
    expect(rebookRequiresDeposit).toHaveBeenCalledWith("venue-1", mockReservation);
  });

  it("adds table upgradeFeeCents to the reservation deposit amount (#12876)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(tableService.getById).mockResolvedValueOnce({
      id: "table-1",
      upgradeFeeCents: 1500,
    } as never);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    vi.mocked(depositService.create).mockResolvedValueOnce({ ...mockDeposit, amountCents: 4000 });

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.amountCents).toBe(4000);
  });

  it("takes only table upgradeFeeCents when venue deposits are disabled (#12876)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce({
      ...mockVenuePolicy,
      depositEnabled: false,
    });
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(rebookRequiresDeposit).mockResolvedValueOnce(false);
    vi.mocked(tableService.getById).mockResolvedValueOnce({
      id: "table-1",
      upgradeFeeCents: 1500,
    } as never);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    vi.mocked(depositService.create).mockResolvedValueOnce({ ...mockDeposit, amountCents: 1500 });

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.amountCents).toBe(1500);
  });

  it("returns 404 when reservation does not belong to the venue", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    // Reservation from a different venue
    vi.mocked(reservationService.getById).mockResolvedValueOnce({
      ...mockReservation,
      venueId: "other-venue",
    });

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(404);
    const body = response.json<{ detail: string }>();
    expect(body.detail).toContain("Reservation not found");
  });

  it("returns 404 when reservation is not found at all", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(null);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(404);
  });

  it("rejects an empty {} payload with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: {},
    });

    expect(response.statusCode).toBe(400);
  });

  it("rejects an empty-string reservationId with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("rejects a malformed guestEmail with 400", async () => {
    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1", guestEmail: "not-an-email", guestName: "Jane" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 409 when a deposit already exists for the reservation (idempotency guard)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(mockDeposit);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(409);
    const body = response.json<{ detail: string }>();
    expect(body.detail).toContain("deposit already exists");
  });

  it("returns 201 with clientSecret on the happy path", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    payments.respond("createPaymentIntent", () => ({
      id: "pi_test_abc",
      status: "requires_payment_method",
      clientSecret: "pi_test_abc_secret",
    }));
    vi.mocked(depositService.create).mockResolvedValueOnce({
      ...mockDeposit,
      stripePaymentIntentId: "pi_test_abc",
    });

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json<{
      data: { clientSecret: string; depositId: string; amountCents: number; currency: string };
    }>();
    expect(body.data.clientSecret).toBe("pi_test_abc_secret");
    expect(body.data.depositId).toBe("dep-1");
    expect(body.data.amountCents).toBe(2500);
    expect(body.data.currency).toBe("usd");

    // The PaymentIntent id is written in the single create — no second link write.
    const createCall = vi.mocked(depositService.create).mock.calls[0]?.[0];
    if (!createCall) throw new Error("expected a create call");
    expect(createCall.stripePaymentIntentId).toBe("pi_test_abc");
  });

  it("continues without a Stripe customer when createCustomer fails (silent swallow)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    // Stripe customer creation fails
    payments.respond("createCustomer", () => {
      throw new Error("Stripe customer error");
    });
    // PaymentIntent still succeeds (no customerId attached)
    payments.respond("createPaymentIntent", () => ({
      id: "pi_test_xyz",
      status: "requires_payment_method",
      clientSecret: "pi_test_xyz_secret",
    }));
    vi.mocked(depositService.create).mockResolvedValueOnce({
      ...mockDeposit,
      stripePaymentIntentId: "pi_test_xyz",
    });

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1", guestEmail: "jane@example.com", guestName: "Jane Doe" },
    });

    // Route should still succeed — customer failure is non-fatal
    expect(response.statusCode).toBe(201);
    const body = response.json<{
      data: { clientSecret: string };
    }>();
    expect(body.data.clientSecret).toBe("pi_test_xyz_secret");

    // PaymentIntent was created without a customer
    const piCreateCall = intentOptions();
    if (!piCreateCall) throw new Error("expected a PaymentIntent create call");
    expect(piCreateCall.customerId).toBeUndefined();
  });

  it("attaches Stripe customer when guestEmail and guestName are provided", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    payments.respond("createCustomer", () => ({
      id: "cus_abc",
      email: "jane@example.com",
      name: "Jane Doe",
    }));
    payments.respond("createPaymentIntent", () => ({
      id: "pi_test_cus",
      status: "requires_payment_method",
      clientSecret: "pi_test_cus_secret",
    }));
    vi.mocked(depositService.create).mockResolvedValueOnce({
      ...mockDeposit,
      stripePaymentIntentId: "pi_test_cus",
      stripeCustomerId: "cus_abc",
    });

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1", guestEmail: "jane@example.com", guestName: "Jane Doe" },
    });

    expect(response.statusCode).toBe(201);

    // PaymentIntent was created with the customer ID
    const piCreateCall = intentOptions();
    if (!piCreateCall) throw new Error("expected a PaymentIntent create call");
    expect(piCreateCall.customerId).toBe("cus_abc");

    // The customer id is written atomically in the single deposit create.
    const createCall = vi.mocked(depositService.create).mock.calls[0]?.[0];
    if (!createCall) throw new Error("expected a create call");
    expect(createCall.stripeCustomerId).toBe("cus_abc");
    expect(createCall.stripePaymentIntentId).toBe("pi_test_cus");
  });

  it("passes an idempotency key derived from reservationId + amount to Stripe", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    payments.respond("createPaymentIntent", () => ({
      id: "pi_test_idem",
      status: "requires_payment_method",
      clientSecret: "pi_test_idem_secret",
    }));
    vi.mocked(depositService.create).mockResolvedValueOnce(mockDeposit);

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    expect(response.statusCode).toBe(201);
    const requestOptions = intentOptions();
    if (!requestOptions) throw new Error("expected PaymentIntent create request options");
    expect(requestOptions.idempotencyKey).toBe("res-1:paymentIntent:2500");
  });

  it("passes a stable customer idempotency key so guest-path retries reuse the same customer + PaymentIntent", async () => {
    // Two identical guest-path attempts model a lost-response retry: attempt 1's
    // response never reaches the client, so it retries before the deposit row is
    // observed. A stable `${reservationId}:customer` key lets Stripe dedupe the
    // customer create, so attempt 2 reuses the same customer instead of minting a
    // second one (which would break the PaymentIntent idempotency and 502).
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValue(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValue(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValue(null);
    // Stripe dedupes on the stable idempotency key: same customer + PI both times.
    payments.respond("createCustomer", () => ({
      id: "cus_stable",
      email: "jane@example.com",
      name: "Jane Doe",
    }));
    payments.respond("createPaymentIntent", () => ({
      id: "pi_stable",
      status: "requires_payment_method",
      clientSecret: "pi_stable_secret",
    }));
    vi.mocked(depositService.create).mockResolvedValue({
      ...mockDeposit,
      stripePaymentIntentId: "pi_stable",
      stripeCustomerId: "cus_stable",
    });

    const payload = {
      reservationId: "res-1",
      guestEmail: "jane@example.com",
      guestName: "Jane Doe",
    };
    const first = await app.inject({ method: "POST", url: TEST_URL, headers, payload });
    const second = await app.inject({ method: "POST", url: TEST_URL, headers, payload });

    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);

    // Both attempts sent the SAME stable customer idempotency key.
    const [firstOptions, secondOptions] = opCalls("createCustomer").map(
      (call) => call.args[0] as { idempotencyKey?: string } | undefined
    );
    if (!firstOptions || !secondOptions) {
      throw new Error("expected two customer create calls");
    }
    const firstKey = firstOptions.idempotencyKey;
    const secondKey = secondOptions.idempotencyKey;
    expect(firstKey).toBe("res-1:customer");
    expect(secondKey).toBe("res-1:customer");

    // Same customer + PaymentIntent surfaced on both attempts — no duplicate hold, no 502.
    const firstBody = first.json<{ data: { clientSecret: string } }>();
    const secondBody = second.json<{ data: { clientSecret: string } }>();
    expect(firstBody.data.clientSecret).toBe("pi_stable_secret");
    expect(secondBody.data.clientSecret).toBe("pi_stable_secret");
  });

  it("returns an ADR-008 problem-details response when createPaymentIntent throws a Stripe error", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    // Stripe PaymentIntent creation fails with a Stripe error
    payments.failNext("createPaymentIntent", "StripeConnectionError");

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1" },
    });

    // Must be a structured problem-details envelope, not a raw 500
    expect(response.statusCode).toBe(502);
    const body = response.json<{ status: number; title: string; detail: string }>();
    expect(body.status).toBe(502);
    expect(body.detail).toBeTruthy();
    // A failed PaymentIntent must NOT leave a dangling deposit record
    expect(depositService.create).not.toHaveBeenCalled();
  });

  it("returns 502 problem-details when createCustomer fails with a RETRIABLE Stripe error", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    // A retriable transient Stripe failure (connection error) must NOT be
    // swallowed — swallowing would mint a customer-less PaymentIntent under the
    // shared idempotency key, so a later retry that succeeds at customer-create
    // would 502 on the param mismatch. Fail-fast so the retry re-attempts cleanly.
    payments.failNext("createCustomer", "StripeConnectionError");

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1", guestEmail: "jane@example.com", guestName: "Jane Doe" },
    });

    expect(response.statusCode).toBe(502);
    const body = response.json<{ status: number; title: string; detail: string }>();
    expect(body.status).toBe(502);
    expect(body.detail).toBeTruthy();
    // Must not mint a PaymentIntent nor a dangling deposit on a retriable failure.
    expect(opCalls("createPaymentIntent")).toEqual([]);
    expect(depositService.create).not.toHaveBeenCalled();
  });

  it("proceeds customer-less (201) when createCustomer fails with a NON-retriable Stripe error", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValueOnce(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValueOnce(null);
    // A permanent customer error (invalid request) stays gracefully degraded:
    // the deposit is still worth taking without a Stripe customer attached.
    payments.failNext("createCustomer", "StripeInvalidRequestError");
    payments.respond("createPaymentIntent", () => ({
      id: "pi_test_noncust",
      status: "requires_payment_method",
      clientSecret: "pi_test_noncust_secret",
    }));
    vi.mocked(depositService.create).mockResolvedValueOnce({
      ...mockDeposit,
      stripePaymentIntentId: "pi_test_noncust",
    });

    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: { reservationId: "res-1", guestEmail: "jane@example.com", guestName: "Jane Doe" },
    });

    expect(response.statusCode).toBe(201);
    const body = response.json<{ data: { clientSecret: string } }>();
    expect(body.data.clientSecret).toBe("pi_test_noncust_secret");
    // PaymentIntent minted without a customer — the intentional graceful path.
    const piCreateCall = intentOptions();
    if (!piCreateCall) throw new Error("expected a PaymentIntent create call");
    expect(piCreateCall.customerId).toBeUndefined();
  });

  it("retriable-fail-then-retry-succeeds yields a consistent PaymentIntent customer param (no idempotency mismatch)", async () => {
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValue(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValue(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValue(null);
    // Attempt 1: customer-create hits a transient failure → route 502s (no PI minted).
    // Attempt 2 (the retry): customer-create succeeds → PI minted WITH the customer.
    // Because attempt 1 never minted a customer-less PI under the shared key, the
    // single PI create carries the customer with no param mismatch and no 502.
    payments.failNext("createCustomer", "StripeConnectionError");
    payments.respond("createCustomer", () => ({
      id: "cus_retry",
      email: "jane@example.com",
      name: "Jane Doe",
    }));
    payments.respond("createPaymentIntent", () => ({
      id: "pi_retry",
      status: "requires_payment_method",
      clientSecret: "pi_retry_secret",
    }));
    vi.mocked(depositService.create).mockResolvedValue({
      ...mockDeposit,
      stripePaymentIntentId: "pi_retry",
      stripeCustomerId: "cus_retry",
    });

    const payload = {
      reservationId: "res-1",
      guestEmail: "jane@example.com",
      guestName: "Jane Doe",
    };
    const first = await app.inject({ method: "POST", url: TEST_URL, headers, payload });
    const second = await app.inject({ method: "POST", url: TEST_URL, headers, payload });

    expect(first.statusCode).toBe(502);
    expect(second.statusCode).toBe(201);

    // The PaymentIntent was created exactly once (only on the successful retry)
    // and carried the customer — no earlier customer-less PI under the same key.
    expect(opCalls("createPaymentIntent")).toHaveLength(1);
    const piCreateCall = intentOptions();
    if (!piCreateCall) throw new Error("expected a PaymentIntent create call");
    expect(piCreateCall.customerId).toBe("cus_retry");
  });

  it("returns 400 when reservationId is missing from body", async () => {
    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers,
      payload: {},
    });

    expect(response.statusCode).toBe(400);
  });

  it("has dedicated rate limiting configured at 10 req/min, distinct from the service-wide 100/min limiter", async () => {
    // Venue lookup fails fast (404) so we don't need to mock the full Stripe
    // flow 11 times — the rate limiter runs at the `onRequest` stage, before
    // any handler logic, so it must count and reject regardless of what the
    // downstream business logic would have returned.
    vi.mocked(resolveVenueId).mockResolvedValue(null);

    const responses = [];
    for (let i = 0; i < 11; i++) {
      const response = await app.inject({
        method: "POST",
        url: TEST_URL,
        headers,
        payload: { reservationId: "res-1" },
      });
      responses.push(response);
    }

    // First 10 requests reach the handler (404, venue not found) — proving
    // the dedicated per-route limit (10/min), not the global 100/min cap,
    // is the one in effect for this route.
    for (let i = 0; i < 10; i++) {
      const response = responses[i];
      if (!response) throw new Error(`expected response at index ${i}`);
      expect(response.statusCode).toBe(404);
      expect(response.headers["x-ratelimit-limit"]).toBe("10");
    }

    // 11th is rejected by the limiter itself — proving the global limiter
    // was NOT silently left as the only bound (it would allow up to 100).
    const eleventh = responses[10];
    if (!eleventh) throw new Error("expected an 11th response");
    expect(eleventh.statusCode).toBe(429);
  });
});

// #6304: the reservationId alone is not proof of ownership. The caller must
// present the booking-widget session (`x-session-id`) that created the
// reservation, checked BEFORE any Stripe call.
describe("POST /public/v1/venues/:slug/deposits/payment-intent ownership proof", () => {
  const OTHER_SESSION_ID = "0a9b8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d";

  beforeEach(() => {
    vi.clearAllMocks();
    payments = createInMemoryPayments();
    // The rate-limit test above leaves a persistent `null` implementation behind.
    vi.mocked(resolveVenueId).mockResolvedValue("venue-1");
    vi.mocked(venueService.getPolicyBySlug).mockResolvedValue(mockVenuePolicy);
    vi.mocked(reservationService.getById).mockResolvedValue(mockReservation);
    vi.mocked(depositService.getByReservationId).mockResolvedValue(null);
    vi.mocked(depositService.create).mockResolvedValue({
      ...mockDeposit,
      stripePaymentIntentId: "pi_test_abc",
    });
    // res-1 was created by SESSION_ID; OTHER_SESSION_ID owns a different reservation.
    vi.mocked(reservationService.getOriginSessionId).mockImplementation(async (id) =>
      id === "res-1" ? SESSION_ID : OTHER_SESSION_ID
    );
  });

  async function post(requestHeaders: Record<string, string>) {
    const response = await app.inject({
      method: "POST",
      url: TEST_URL,
      headers: requestHeaders,
      payload: { reservationId: "res-1", guestEmail: "jane@example.com", guestName: "Jane" },
    });
    return response;
  }

  function expectNoStripeCall() {
    expect(opCalls("createCustomer")).toHaveLength(0);
    expect(opCalls("createPaymentIntent")).toHaveLength(0);
    expect(depositService.create).not.toHaveBeenCalled();
  }

  it("returns 403 problem-details and makes no Stripe call when x-session-id is missing", async () => {
    const response = await post({});

    expect(response.statusCode).toBe(403);
    expect(response.json<{ status: number; title: string }>()).toMatchObject({
      status: 403,
      title: "Forbidden",
    });
    expectNoStripeCall();
  });

  it("returns 403 and makes no Stripe call when x-session-id belongs to a different reservation", async () => {
    const response = await post({ "x-session-id": OTHER_SESSION_ID });

    expect(response.statusCode).toBe(403);
    expectNoStripeCall();
  });

  it("returns 403 and makes no Stripe call when the reservation has no originating session", async () => {
    vi.mocked(reservationService.getOriginSessionId).mockResolvedValue(null);

    const response = await post({ "x-session-id": SESSION_ID });

    expect(response.statusCode).toBe(403);
    expectNoStripeCall();
  });

  it("returns 201 when x-session-id matches the reservation's originating session", async () => {
    payments.respond("createPaymentIntent", () => ({
      id: "pi_test_abc",
      status: "requires_payment_method",
      clientSecret: "pi_test_abc_secret",
    }));

    const response = await post({ "x-session-id": SESSION_ID });

    expect(response.statusCode).toBe(201);
    expect(reservationService.getOriginSessionId).toHaveBeenCalledWith("res-1");
    expect(opCalls("createPaymentIntent")).toHaveLength(1);
  });
});
