import type * as VenueContext from "../middleware/venue-context.js";
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

const { mockDepositDb, mockGuestDb, mockVenueDb, mockQueryRaw } = vi.hoisted(() => ({
  mockDepositDb: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn().mockResolvedValue({ reservationId: "res-123" }),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  mockGuestDb: {
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  mockVenueDb: { findUnique: vi.fn() },
  // ADR-026 §3.3 item 6 / #5369 PR 7: `deposits` carries no venue_id column,
  // so every deposit route resolves its venue scope through the deposit's
  // own reservation — via the SECURITY DEFINER `app_resolve_venue_id`
  // function (`resolveVenueId`, `../services/resolve-venue.ts`), a raw
  // `$queryRaw` call, not a plain `reservation.findUnique`/`deposit.findUnique`
  // read (that was itself an unscoped read of an RLS table and the bug this
  // PR closes). One mock covers every `resolveVenueId` call this suite makes,
  // regardless of `kind` ("reservation" or "deposit").
  mockQueryRaw: vi.fn(),
}));

vi.mock("../services/party-came.js", async (importOriginal) => ({
  ...(await importOriginal<typeof PartyCame>()),
  partyCame: vi.fn(async () => false),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      deposit: mockDepositDb,
      guest: mockGuestDb,
      venue: mockVenueDb,
      reservation: { findUnique: vi.fn(async () => null) },
      reservationEvent: { create: vi.fn() },
      $queryRaw: mockQueryRaw,
    },
  });
});

// Deposit CAS writes run in a venue-scoped transaction; this suite asserts the
// state machine, not RLS (see rls-route-sweep.integration.test.ts).
vi.mock("../middleware/venue-context.js", async (importOriginal) => ({
  ...(await importOriginal<typeof VenueContext>()),
  setVenueContext: vi.fn(),
}));

// Mock auth so we don't need real JWT
vi.mock("@mbe/auth/fastify", () => ({
  requireAuth: vi.fn(async (request: { user?: unknown }) => {
    request.user = {
      sub: "auth0|user-123",
      iss: "https://test.auth0.com/",
      aud: "https://api.example.com",
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
      email: "test@example.com",
      email_verified: true,
      name: "Test User",
      picture: "https://example.com/pic.jpg",
      permissions: ["admin"],
    };
  }),
  optionalAuth: vi.fn(async () => {}),
  hasPermission: vi.fn(
    (user: { permissions?: string[] } | undefined, permission: string) =>
      Array.isArray(user?.permissions) && user.permissions.includes(permission)
  ),
  requireOwnershipOrAdmin: vi.fn().mockReturnValue(vi.fn(async () => {})),
  requireAdmin: vi.fn(
    async (
      request: { user?: { permissions?: string[] } },
      reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }
    ) => {
      const isAdmin =
        Array.isArray(request.user?.permissions) && request.user.permissions.includes("admin");
      if (!isAdmin) {
        reply.code(403).send({
          type: "about:blank",
          status: 403,
          title: "Forbidden",
          detail: "Admin role required",
        });
      }
    }
  ),
  requireVenueAccess: vi.fn(() => vi.fn(async () => {})),
  // buildApp registers venueRoutes, whose create route imports this guard at
  // registration time. These specs exercise deposits, not venue bootstrap, so
  // the stub admits every request.
  requireVenueCreateAccess: vi.fn(() => vi.fn(async () => {})),
}));

import { requireAuth } from "@mbe/auth/fastify";
import type * as PartyCame from "../services/party-came.js";
import { partyCame } from "../services/party-came.js";
import { reservationService } from "../services/reservation.js";
import { buildApp } from "../app.js";
import {
  createInMemoryPayments,
  type InMemoryPayments,
  type PaymentsOp,
} from "../transitions/in-memory.js";
import { delegatingPayments } from "../test/delegating-payments.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import { getCurrentVenueId } from "../services/venue-context-store.js";
import type { Deposit } from "../generated/prisma/index.js";

function makeDeposit(overrides: Partial<Deposit> = {}): Deposit {
  return {
    id: "dep-123",
    reservationId: "res-123",
    holdId: null,
    amountCents: 5000,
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
    createdAt: new Date("2026-01-25T00:00:00.000Z"),
    updatedAt: new Date("2026-01-25T00:00:00.000Z"),
    ...overrides,
  };
}

const ADMIN_TOKEN = "Bearer test-token";
const VENUE_ID = "venue-1";

/** Route constants — the one place this suite spells the deposits path. */
const DEPOSITS_URL = "/api/v1/deposits";
const depositUrl = (id: string, action?: string): string =>
  action ? `${DEPOSITS_URL}/${id}/${action}` : `${DEPOSITS_URL}/${id}`;

/** In-memory payments injected as `buildApp({ payments })` — the Stripe SDK module is not mocked. */
let payments: InMemoryPayments;
const opCalls = (op: PaymentsOp) => payments.calls.filter((call) => call.op === op);

describe("Deposit API routes", () => {
  // One app for the whole describe. Its `payments` is a delegate to the current
  // test's fresh in-memory fake (reassigned in beforeEach), and perTestClientIp
  // gives each test its own rate-limit bucket, so nothing carries over.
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
    // ADR-026 venue scoping: every deposit route resolves its venue through
    // `app_resolve_venue_id`. Default to a resolvable venue so the existing
    // specs exercise the happy path; the fail-closed specs override it.
    mockQueryRaw.mockResolvedValue([{ app_resolve_venue_id: VENUE_ID }]);
    mockVenueDb.findUnique.mockResolvedValue({ currencyCode: "USD" });
  });

  it.each([
    ["capture", 409],
    ["forfeit", 409],
    ["refund", 200],
  ])("%s answers %i for a party on record as seated (#15086)", async (action, status) => {
    vi.spyOn(reservationService, "getById").mockResolvedValue({ id: "res-123" } as never);
    vi.mocked(partyCame).mockResolvedValue(true);
    const held = makeDeposit({ status: "held", heldAt: new Date() });
    mockDepositDb.findUnique.mockResolvedValue(held);
    mockDepositDb.updateMany.mockResolvedValue({ count: 1 });
    const send = (query = "") =>
      app.inject({
        method: "POST",
        url: `${depositUrl("dep-123", action)}${query}`,
        headers: { authorization: ADMIN_TOKEN },
      });

    expect((await send()).statusCode).toBe(status);
    expect((await send("?despiteSeating=true")).statusCode).toBe(200);
    vi.mocked(partyCame).mockResolvedValue(false);
  });

  describe("POST /api/v1/deposits", () => {
    it("creates a deposit and returns 201 with pending status", async () => {
      const mockDeposit = makeDeposit();
      mockDepositDb.create.mockResolvedValueOnce(mockDeposit);

      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: {
          reservationId: "res-123",
          amountCents: 5000,
          currency: "usd",
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body) as { data: Deposit };
      expect(body.data.status).toBe("pending");
    });

    it("records no deposit in a currency we do not charge (#15104)", async () => {
      mockVenueDb.findUnique.mockResolvedValue({ currencyCode: "KWD" });

      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000 },
      });

      expect(response.statusCode).toBe(400);
      expect(mockDepositDb.create).not.toHaveBeenCalled();
    });

    it("stores the reservation's venue currency, lowercased, when the body omits it", async () => {
      mockVenueDb.findUnique.mockResolvedValue({ currencyCode: "CAD" });
      mockDepositDb.create.mockResolvedValueOnce(makeDeposit({ currency: "cad" }));

      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000 },
      });

      expect(response.statusCode).toBe(201);
      expect(mockDepositDb.create.mock.calls[0]![0].data.currency).toBe("cad");
    });

    it("accepts a body currency matching the venue's, case-insensitively", async () => {
      mockVenueDb.findUnique.mockResolvedValue({ currencyCode: "CAD" });
      mockDepositDb.create.mockResolvedValueOnce(makeDeposit({ currency: "cad" }));

      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000, currency: "Cad" },
      });

      expect(response.statusCode).toBe(201);
      expect(mockDepositDb.create.mock.calls[0]![0].data.currency).toBe("cad");
    });

    it("rejects a body currency that differs from the venue's with 400", async () => {
      mockVenueDb.findUnique.mockResolvedValue({ currencyCode: "CAD" });

      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000, currency: "usd" },
      });

      expect(response.statusCode).toBe(400);
      expect(mockDepositDb.create).not.toHaveBeenCalled();
    });

    it("returns 400 if reservationId is missing", async () => {
      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: {
          amountCents: 5000,
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it("returns 400 if amountCents is missing", async () => {
      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: {
          reservationId: "res-123",
        },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe("GET /api/v1/deposits/:id", () => {
    it("returns a deposit by id", async () => {
      const mockDeposit = makeDeposit();
      // One read: the venue resolves via `app_resolve_venue_id` (mocked in
      // beforeEach), then the deposit is read once inside that context
      // (ADR-026 §3.3 item 6 / #5369 PR 7).
      mockDepositDb.findUnique.mockResolvedValue(mockDeposit);

      const response = await app.inject({
        method: "GET",
        url: depositUrl("dep-123"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { data: Deposit };
      expect(body.data.id).toBe("dep-123");
    });

    it("returns 404 if deposit not found", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: depositUrl("not-found"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(404);
    });
  });

  describe("GET /api/v1/deposits?reservationId= (operator visibility, #5725 item 1)", () => {
    it("returns the deposit for the reservation, venue-scoped", async () => {
      const mockDeposit = makeDeposit();
      mockDepositDb.findUnique.mockResolvedValueOnce(mockDeposit);

      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?reservationId=res-123`,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { data: Deposit | null };
      expect(body.data?.id).toBe("dep-123");
      expect(mockDepositDb.findUnique).toHaveBeenCalledWith({
        where: { reservationId: "res-123" },
      });
    });

    it("returns 200 with null data when the reservation has no deposit yet", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?reservationId=res-no-deposit`,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { data: Deposit | null };
      expect(body.data).toBeNull();
    });

    it("returns 400 when reservationId is missing", async () => {
      const response = await app.inject({
        method: "GET",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(400);
    });

    it("returns 404 when the reservation does not exist", async () => {
      mockQueryRaw.mockResolvedValueOnce([{ app_resolve_venue_id: null }]);

      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?reservationId=res-missing`,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(404);
      expect(mockDepositDb.findUnique).not.toHaveBeenCalled();
    });

    it("reads inside the reservation's resolved venue context (ADR-026)", async () => {
      const observed: { current: string | null | undefined } = { current: undefined };
      mockDepositDb.findUnique.mockImplementationOnce(async () => {
        observed.current = getCurrentVenueId();
        return makeDeposit();
      });

      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?reservationId=res-123`,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      expect(observed.current).toBe(VENUE_ID);
    });
  });

  describe("GET /api/v1/deposits?venueId=&date= (list, #5832)", () => {
    it("returns all deposits for the venue and date, venue-scoped", async () => {
      const depositA = makeDeposit({ id: "dep-a" });
      const depositB = makeDeposit({ id: "dep-b", reservationId: "res-456" });
      mockDepositDb.findMany.mockResolvedValueOnce([depositA, depositB]);

      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?venueId=${VENUE_ID}&date=2026-01-25`,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { data: Deposit[] };
      expect(body.data).toHaveLength(2);
      expect(body.data.map((d) => d.id)).toEqual(["dep-a", "dep-b"]);
      expect(mockDepositDb.findMany).toHaveBeenCalledWith({
        where: { reservation: { venueId: VENUE_ID, date: new Date("2026-01-25") } },
      });
    });

    it("returns 400 when neither reservationId nor venueId+date is supplied", async () => {
      const response = await app.inject({
        method: "GET",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(400);
      expect(mockDepositDb.findMany).not.toHaveBeenCalled();
    });

    it("returns 400 when venueId is supplied without date", async () => {
      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?venueId=${VENUE_ID}`,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(400);
      expect(mockDepositDb.findMany).not.toHaveBeenCalled();
    });

    it("returns 400 when date is supplied without venueId", async () => {
      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?date=2026-01-25`,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(400);
      expect(mockDepositDb.findMany).not.toHaveBeenCalled();
    });

    it.each(["not-a-date", "2026-01-25T10:00:00Z", "2026-02-31"])(
      "returns 400 Problem Details for invalid date '%s' without querying deposits (#13324)",
      async (badDate) => {
        const response = await app.inject({
          method: "GET",
          url: `${DEPOSITS_URL}?venueId=${VENUE_ID}&date=${encodeURIComponent(badDate)}`,
          headers: { authorization: ADMIN_TOKEN },
        });

        expect(response.statusCode).toBe(400);
        const body = JSON.parse(response.body) as {
          status: number;
          title: string;
          detail: string;
        };
        expect(body).toMatchObject({ status: 400, title: "Bad Request" });
        expect(body.detail).toMatch(/date/i);
        expect(mockDepositDb.findMany).not.toHaveBeenCalled();
      }
    );

    it("runs inside the requested venue's context (ADR-026)", async () => {
      const observed: { current: string | null | undefined } = { current: undefined };
      mockDepositDb.findMany.mockImplementationOnce(async () => {
        observed.current = getCurrentVenueId();
        return [makeDeposit()];
      });

      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?venueId=${VENUE_ID}&date=2026-01-25`,
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      expect(observed.current).toBe(VENUE_ID);
    });
  });

  describe("POST /api/v1/deposits/:id/capture", () => {
    it("captures (applies) a held deposit and returns 200", async () => {
      const heldDeposit = makeDeposit({
        status: "held",
        stripePaymentIntentId: "pi_test_123",
        heldAt: new Date(),
      });
      const appliedDeposit = makeDeposit({ status: "applied", appliedAt: new Date() });

      // getById (route check) + apply (service._requireDeposit + CAS + post-CAS fetch)
      mockDepositDb.findUnique
        .mockResolvedValueOnce(heldDeposit) // route existence check
        .mockResolvedValueOnce(heldDeposit) // service._requireDeposit
        .mockResolvedValueOnce(appliedDeposit); // post-CAS fetch
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      payments.respond("capturePaymentIntent", () => ({
        id: "pi_test_123",
        status: "succeeded",
      }));

      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "capture"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { data: Deposit };
      expect(body.data.status).toBe("applied");
    });

    it("returns 404 if deposit not found", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(null);

      const response = await app.inject({
        method: "POST",
        url: depositUrl("not-found", "capture"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(404);
    });

    it("returns 422 if deposit is not in held state", async () => {
      const pendingDeposit = makeDeposit({ status: "pending" });
      // route check + service._requireDeposit
      mockDepositDb.findUnique
        .mockResolvedValueOnce(pendingDeposit)
        .mockResolvedValueOnce(pendingDeposit);

      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "capture"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(422);
    });
  });

  describe("POST /api/v1/deposits/:id/refund", () => {
    it("refunds a held deposit and returns 200", async () => {
      const heldDeposit = makeDeposit({
        status: "held",
        stripePaymentIntentId: "pi_test_123",
        heldAt: new Date(),
      });
      const refundedDeposit = makeDeposit({ status: "refunded", refundedAt: new Date() });

      mockDepositDb.findUnique
        .mockResolvedValueOnce(heldDeposit) // route existence check
        .mockResolvedValueOnce(heldDeposit) // service._requireDeposit
        .mockResolvedValueOnce(refundedDeposit); // post-CAS fetch
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      payments.respond("cancelPaymentIntent", () => ({
        id: "pi_test_123",
        status: "canceled",
      }));

      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "refund"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { data: Deposit };
      expect(body.data.status).toBe("refunded");
    });

    it("returns 422 if deposit is not in held state", async () => {
      const appliedDeposit = makeDeposit({ status: "applied" });
      mockDepositDb.findUnique
        .mockResolvedValueOnce(appliedDeposit)
        .mockResolvedValueOnce(appliedDeposit);

      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "refund"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(422);
    });
  });

  describe("POST /api/v1/deposits/:id/retry-refund", () => {
    it("sends the refund the bank returned again (#15129)", async () => {
      const owed = makeDeposit({
        status: "applied",
        stripePaymentIntentId: "pi_test_123",
        postCaptureRefundCents: 5000,
        refundOwedCents: 5000,
      });
      mockDepositDb.findUnique
        .mockResolvedValueOnce(owed) // route existence check
        .mockResolvedValueOnce(owed) // retryFailedRefund
        .mockResolvedValueOnce(owed) // refreshRefundOwed
        .mockResolvedValueOnce({ ...owed, refundOwedCents: null });
      mockDepositDb.updateMany
        .mockResolvedValueOnce({ count: 1 }) // claimed for sending
        .mockResolvedValueOnce({ count: 1 }) // nothing owed any more
        .mockResolvedValueOnce({ count: 1 }); // claim released
      const totals = [0, 5000];
      payments.respond("getChargeAmounts", () => ({
        capturedCents: 5000,
        refundedCents: totals.shift()!,
      }));
      payments.respond("countFailedDepositRefunds", () => 1);
      payments.respond("createPartialRefund", () => ({
        id: "re_2",
        status: "succeeded",
        amount: 5000,
      }));

      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "retry-refund"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body).data.refundOwedCents).toBeNull();
      expect(payments.calls.filter((call) => call.op === "createPartialRefund")).toHaveLength(1);
    });
  });

  describe("GET /api/v1/deposits/owed-refunds (#15137)", () => {
    it("lists who is still owed what, without payment ids", async () => {
      mockDepositDb.findMany.mockResolvedValueOnce([
        {
          refundOwedCents: 2500,
          currency: "usd",
          reservation: { id: "res-9", date: new Date("2027-01-02"), guestName: "Ada" },
        },
      ]);

      const response = await app.inject({
        method: "GET",
        url: "/api/v1/deposits/owed-refunds?venueId=venue-1",
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({
        data: [
          {
            reservationId: "res-9",
            guestName: "Ada",
            date: "2027-01-02",
            refundOwedCents: 2500,
            currency: "usd",
          },
        ],
      });
      expect(mockDepositDb.findMany.mock.lastCall![0].where).toEqual({
        reservation: { venueId: "venue-1" },
        refundOwedCents: { gt: 0 },
      });
    });
  });

  describe("POST /api/v1/deposits/:id/forfeit", () => {
    it("forfeits a held deposit and returns 200", async () => {
      const heldDeposit = makeDeposit({
        status: "held",
        stripePaymentIntentId: "pi_test_123",
        heldAt: new Date(),
      });
      const forfeitedDeposit = makeDeposit({ status: "forfeited", forfeitedAt: new Date() });

      mockDepositDb.findUnique
        .mockResolvedValueOnce(heldDeposit) // route existence check
        .mockResolvedValueOnce(heldDeposit) // service._requireDeposit
        .mockResolvedValueOnce(forfeitedDeposit); // post-CAS fetch
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      payments.respond("capturePaymentIntent", () => ({
        id: "pi_test_123",
        status: "succeeded",
      }));

      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "forfeit"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body) as { data: Deposit };
      expect(body.data.status).toBe("forfeited");
    });

    it('persists forfeitOrigin "staff" for the manual staff forfeit route (#5744 stripe-flow-reviewer follow-up)', async () => {
      const heldDeposit = makeDeposit({
        status: "held",
        stripePaymentIntentId: "pi_test_123",
        heldAt: new Date(),
      });
      const forfeitedDeposit = makeDeposit({
        status: "forfeited",
        forfeitedAt: new Date(),
        forfeitOrigin: "staff",
      });

      mockDepositDb.findUnique
        .mockResolvedValueOnce(heldDeposit) // route existence check
        .mockResolvedValueOnce(heldDeposit) // service._requireDeposit
        .mockResolvedValueOnce(forfeitedDeposit); // post-CAS fetch
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 1 });
      payments.respond("capturePaymentIntent", () => ({
        id: "pi_test_123",
        status: "succeeded",
      }));

      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "forfeit"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      expect(mockDepositDb.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ forfeitOrigin: "staff" }),
        })
      );
    });

    it("returns 422 if deposit is not in held state", async () => {
      const pendingDeposit = makeDeposit({ status: "pending" });
      mockDepositDb.findUnique
        .mockResolvedValueOnce(pendingDeposit)
        .mockResolvedValueOnce(pendingDeposit);

      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "forfeit"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(422);
    });
  });

  describe("non-admin authorization", () => {
    beforeEach(() => {
      vi.mocked(requireAuth).mockImplementationOnce(async (request: { user?: unknown }) => {
        request.user = {
          sub: "auth0|guest-456",
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          exp: Math.floor(Date.now() / 1000) + 3600,
          iat: Math.floor(Date.now() / 1000),
          email: "guest@example.com",
          email_verified: true,
          name: "Guest User",
          picture: "https://example.com/pic.jpg",
          permissions: [],
        };
      });
    });

    it("returns 403 for POST /api/v1/deposits as non-admin", async () => {
      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000 },
      });

      expect(response.statusCode).toBe(403);
    });

    it("returns 403 for POST /api/v1/deposits/:id/capture as non-admin", async () => {
      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "capture"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(403);
    });

    it("returns 403 for POST /api/v1/deposits/:id/refund as non-admin", async () => {
      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "refund"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(403);
    });

    it("returns 403 for POST /api/v1/deposits/:id/forfeit as non-admin", async () => {
      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "forfeit"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(403);
    });
  });

  /**
   * ADR-026 (#5382): these five admin routes carry no venueId of their own —
   * only an opaque deposit/reservation id — so nothing set `app.venue_id` for
   * them and the `deposit_isolation` policy would make every deposit
   * invisible to staff under default-deny. Each spec below proves the venue
   * context is actually LIVE at the moment the deposit query is issued, by
   * reading `getCurrentVenueId()` from inside the Prisma mock.
   */
  describe("ADR-026 venue context", () => {
    /** Records the venue context observed at the moment the query ran. */
    function observeVenueContext(): { current: string | null | undefined } {
      return { current: undefined };
    }

    it("POST / runs the create inside the reservation's resolved venue context", async () => {
      const observed = observeVenueContext();
      mockDepositDb.create.mockImplementationOnce(async () => {
        observed.current = getCurrentVenueId();
        return makeDeposit();
      });

      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000, currency: "usd" },
      });

      expect(response.statusCode).toBe(201);
      expect(observed.current).toBe(VENUE_ID);
      // resolveVenueId("reservation", "res-123", null) — the SECURITY
      // DEFINER call's parameterized values, per resolve-venue.ts's own tests.
      expect(mockQueryRaw.mock.calls[0]?.slice(1)).toEqual(["reservation", "res-123", null]);
    });

    it("GET /:id returns the row read inside the resolved venue context", async () => {
      const observed = observeVenueContext();
      mockDepositDb.findUnique.mockImplementationOnce(async () => {
        observed.current = getCurrentVenueId();
        return makeDeposit();
      });

      const response = await app.inject({
        method: "GET",
        url: depositUrl("dep-123"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(200);
      expect(observed.current).toBe(VENUE_ID);
    });

    // Acceptance criterion 3: admin capture/refund/forfeit still succeed with
    // `app.venue_id` scoping active — the transition's compare-and-swap write
    // (the money-adjacent statement the RLS policy governs) sees the venue.
    it.each([
      ["capture", "applied", "capturePaymentIntent"],
      ["refund", "refunded", "cancelPaymentIntent"],
      ["forfeit", "forfeited", "capturePaymentIntent"],
    ] as const)(
      "%s succeeds and writes inside the resolved venue context",
      async (action, expectedStatus, stripeCall) => {
        const heldDeposit = makeDeposit({
          status: "held",
          stripePaymentIntentId: "pi_test_123",
          heldAt: new Date(),
        });
        const transitioned = makeDeposit({ status: expectedStatus });
        mockDepositDb.findUnique
          .mockResolvedValueOnce(heldDeposit) // route existence check
          .mockResolvedValueOnce(heldDeposit) // service._requireDeposit
          .mockResolvedValueOnce(transitioned); // post-CAS fetch

        const observed = observeVenueContext();
        mockDepositDb.updateMany.mockImplementationOnce(async () => {
          observed.current = getCurrentVenueId();
          return { count: 1 };
        });
        // Either op resolves `{ id, status }`; the union of their signatures needs the cast.
        payments.respond(stripeCall, ((id: string) => ({ id, status: "succeeded" })) as never);

        const response = await app.inject({
          method: "POST",
          url: depositUrl("dep-123", action),
          headers: { authorization: ADMIN_TOKEN },
        });

        expect(response.statusCode).toBe(200);
        const body = JSON.parse(response.body) as { data: Deposit };
        expect(body.data.status).toBe(expectedStatus);
        expect(observed.current).toBe(VENUE_ID);
        // The Stripe call still fires, unchanged, with its idempotency key.
        expect(opCalls(stripeCall)).toHaveLength(1);
      }
    );

    it("POST / rejects a reservation that does not exist, without creating a deposit", async () => {
      mockQueryRaw.mockResolvedValue([{ app_resolve_venue_id: null }]);

      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-missing", amountCents: 5000 },
      });

      expect(response.statusCode).toBe(404);
      expect(mockDepositDb.create).not.toHaveBeenCalled();
    });

    it("POST / rejects a reservation with no venue (never treated as venue-less)", async () => {
      mockQueryRaw.mockResolvedValue([{ app_resolve_venue_id: null }]);

      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000 },
      });

      expect(response.statusCode).toBe(404);
      expect(mockDepositDb.create).not.toHaveBeenCalled();
    });

    it("GET /:id rejects a deposit whose reservation is gone", async () => {
      // app_resolve_venue_id("deposit", id) joins to the reservation inside
      // its own definer body — a gone reservation resolves to NULL there, so
      // depositService.getById is never even reached.
      mockQueryRaw.mockResolvedValue([{ app_resolve_venue_id: null }]);

      const response = await app.inject({
        method: "GET",
        url: depositUrl("dep-123"),
        headers: { authorization: ADMIN_TOKEN },
      });

      expect(response.statusCode).toBe(404);
      expect(mockDepositDb.findUnique).not.toHaveBeenCalled();
    });

    // Fail closed on a PAYMENT surface: an unresolvable venue must stop the
    // transition before any money moves — no CAS write, no Stripe call.
    it.each([
      ["capture", "capturePaymentIntent"],
      ["refund", "cancelPaymentIntent"],
      ["forfeit", "capturePaymentIntent"],
    ] as const)(
      "%s rejects an unresolvable venue before any money moves",
      async (action, stripeCall) => {
        // Resolved before depositService.getById is ever called (former loadInVenueContext
        // returns the not-found fallback without invoking `load`) — no unscoped
        // read of the deposit happens either.
        mockQueryRaw.mockResolvedValue([{ app_resolve_venue_id: null }]);

        const response = await app.inject({
          method: "POST",
          url: depositUrl("dep-123", action),
          headers: { authorization: ADMIN_TOKEN },
        });

        expect(response.statusCode).toBe(404);
        expect(mockDepositDb.findUnique).not.toHaveBeenCalled();
        expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
        expect(opCalls(stripeCall)).toEqual([]);
      }
    );
  });

  /**
   * Refusal pins (docs/fixes/venue-scoped-routes, PR 4), written against the
   * pre-`venueScoped` routes so the migration keeps every refusal
   * identical in status. Before the routes registered from `depositEndpoints`
   * (#9657) each 400/404 response schema was a bare `{ type: "object" }`, so
   * fast-json-stringify dropped every problem-details field and the wire body
   * was `{}`. They now declare `problem()` (the `Error#` serializer), so the
   * same statuses carry the route's own problem body.
   */
  describe("refusal bodies (venue-scoped-routes pins)", () => {
    async function send(method: "GET" | "POST", url: string, payload?: object) {
      const response = await app.inject({
        method,
        url,
        headers: { authorization: ADMIN_TOKEN },
        ...(payload ? { payload } : {}),
      });
      return { statusCode: response.statusCode, body: response.body };
    }

    /** A refusal: this status, carrying a problem-details body of the same status. */
    const refused = (status: number) => ({
      statusCode: status,
      body: expect.stringContaining(`"status":${status}`) as unknown as string,
    });

    const BY_ID = [
      ["GET", depositUrl("dep-123")],
      ["POST", depositUrl("dep-123", "capture")],
      ["POST", depositUrl("dep-123", "refund")],
      ["POST", depositUrl("dep-123", "forfeit")],
    ] as const;

    it.each(BY_ID)("%s %s: unresolvable venue → 404, nothing read", async (method, url) => {
      mockQueryRaw.mockResolvedValue([{ app_resolve_venue_id: null }]);
      expect(await send(method, url)).toEqual(refused(404));
      expect(mockDepositDb.findUnique).not.toHaveBeenCalled();
    });

    it.each(BY_ID)("%s %s: venue resolves, deposit gone → 404", async (method, url) => {
      mockDepositDb.findUnique.mockResolvedValue(null);
      expect(await send(method, url)).toEqual(refused(404));
      expect(mockDepositDb.updateMany).not.toHaveBeenCalled();
    });

    it("POST /: unresolvable reservation → 404, nothing created", async () => {
      mockQueryRaw.mockResolvedValue([{ app_resolve_venue_id: null }]);
      expect(
        await send("POST", DEPOSITS_URL, { reservationId: "res-x", amountCents: 5000 })
      ).toEqual(refused(404));
      expect(mockDepositDb.create).not.toHaveBeenCalled();
    });

    it("GET ?reservationId=: unresolvable reservation → 404", async () => {
      mockQueryRaw.mockResolvedValue([{ app_resolve_venue_id: null }]);
      expect(await send("GET", `${DEPOSITS_URL}?reservationId=res-x`)).toEqual(refused(404));
    });

    it.each(["", "?venueId=venue-1", "?date=2026-02-15", "?venueId=&date=2026-02-15"])(
      "GET %s: no usable selector → 400, nothing resolved or read",
      async (query) => {
        expect(await send("GET", `${DEPOSITS_URL}${query}`)).toEqual(refused(400));
        expect(mockQueryRaw).not.toHaveBeenCalled();
        expect(mockDepositDb.findMany).not.toHaveBeenCalled();
      }
    );

    it("GET ?venueId=&date=: the venue is taken from the query, never resolved", async () => {
      mockDepositDb.findMany.mockResolvedValue([]);
      expect(await send("GET", `${DEPOSITS_URL}?venueId=venue-9&date=2026-02-15`)).toEqual({
        statusCode: 200,
        body: JSON.stringify({ data: [] }),
      });
      expect(mockQueryRaw).not.toHaveBeenCalled();
    });
  });

  /**
   * Wire-contract pins (#9657), written against the hand-written routes first
   * and kept unchanged across the move to `depositEndpoints`: the exact success
   * bodies (allowlisted keys only, ISO dates) and the exact bytes of the
   * statuses the routes answer but declare no schema for.
   */
  describe("wire contract (#9657 pins)", () => {
    /** The 15 allowlisted keys, in the order the old response schema listed them. */
    const WIRE_DEPOSIT = {
      id: "dep-123",
      reservationId: "res-123",
      amountCents: 5000,
      currency: "usd",
      status: "pending",
      stripePaymentIntentId: null,
      stripeCustomerId: null,
      heldAt: null,
      appliedAt: null,
      refundedAt: null,
      forfeitedAt: null,
      uncollectableAt: null,
      postCaptureRefundCents: null,
      refundOwedCents: null,
      refundSettledCents: null,
      createdAt: "2026-01-25T00:00:00.000Z",
      updatedAt: "2026-01-25T00:00:00.000Z",
    };

    /** A row carrying columns the allowlist must keep off the wire. */
    const leakyDeposit = (overrides: Partial<Deposit> = {}) =>
      makeDeposit({
        forfeitOrigin: "staff",
        feeAmountCents: 100,
        refundAmountCents: 200,
        ...overrides,
      });

    const json = (body: string): unknown => JSON.parse(body);

    it("POST /: 201 body is the allowlisted deposit, extra columns dropped", async () => {
      mockDepositDb.create.mockResolvedValueOnce(leakyDeposit());
      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000 },
      });
      expect(response.statusCode).toBe(201);
      expect(json(response.body)).toEqual({ data: WIRE_DEPOSIT });
    });

    it("GET /:id: 200 body is the allowlisted deposit with ISO dates", async () => {
      const heldAt = new Date("2026-01-26T10:00:00.000Z");
      mockDepositDb.findUnique.mockResolvedValue(leakyDeposit({ status: "held", heldAt }));
      const response = await app.inject({
        method: "GET",
        url: depositUrl("dep-123"),
        headers: { authorization: ADMIN_TOKEN },
      });
      expect(response.statusCode).toBe(200);
      expect(json(response.body)).toEqual({
        data: { ...WIRE_DEPOSIT, status: "held", heldAt: heldAt.toISOString() },
      });
    });

    it("GET ?reservationId=: 200 body is the deposit object, then null", async () => {
      mockDepositDb.findUnique.mockResolvedValueOnce(leakyDeposit());
      const found = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?reservationId=res-123`,
        headers: { authorization: ADMIN_TOKEN },
      });
      expect(json(found.body)).toEqual({ data: WIRE_DEPOSIT });

      mockDepositDb.findUnique.mockResolvedValueOnce(null);
      const none = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?reservationId=res-123`,
        headers: { authorization: ADMIN_TOKEN },
      });
      expect(none.body).toBe('{"data":null}');
    });

    it("GET ?venueId=&date=: 200 body is the array of allowlisted deposits", async () => {
      mockDepositDb.findMany.mockResolvedValueOnce([leakyDeposit(), leakyDeposit({ id: "dep-b" })]);
      const response = await app.inject({
        method: "GET",
        url: `${DEPOSITS_URL}?venueId=${VENUE_ID}&date=2026-01-25`,
        headers: { authorization: ADMIN_TOKEN },
      });
      expect(json(response.body)).toEqual({
        data: [WIRE_DEPOSIT, { ...WIRE_DEPOSIT, id: "dep-b" }],
      });
    });

    it("POST /: a body breaking the request schema is a 400", async () => {
      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 0 },
      });
      expect(response.statusCode).toBe(400);
      expect(mockDepositDb.create).not.toHaveBeenCalled();
    });

    it("POST /: a currency differing from the venue's is a 400", async () => {
      const response = await app.inject({
        method: "POST",
        url: DEPOSITS_URL,
        headers: { authorization: ADMIN_TOKEN },
        payload: { reservationId: "res-123", amountCents: 5000, currency: "eur" },
      });
      expect(response.statusCode).toBe(400);
      expect(mockDepositDb.create).not.toHaveBeenCalled();
    });

    it.each(["capture", "refund", "forfeit"] as const)(
      "POST /:id/%s: a deposit not in held state answers 422",
      async (action) => {
        mockDepositDb.findUnique.mockResolvedValue(makeDeposit({ status: "pending" }));
        const response = await app.inject({
          method: "POST",
          url: depositUrl("dep-123", action),
          headers: { authorization: ADMIN_TOKEN },
        });
        expect(response.statusCode).toBe(422);
        expect(response.body).toMatchSnapshot();
      }
    );

    it("POST /:id/capture: losing the compare-and-swap race answers 409", async () => {
      mockDepositDb.findUnique.mockResolvedValue(makeDeposit({ status: "held" }));
      mockDepositDb.updateMany.mockResolvedValueOnce({ count: 0 });
      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "capture"),
        headers: { authorization: ADMIN_TOKEN },
      });
      expect(response.statusCode).toBe(409);
      expect(response.body).toMatchSnapshot();
    });

    it("POST /:id/capture: a non-admin is refused 403 with the guard's body", async () => {
      vi.mocked(requireAuth).mockImplementationOnce(async (request: { user?: unknown }) => {
        request.user = { sub: "auth0|guest-456", permissions: [] };
      });
      const response = await app.inject({
        method: "POST",
        url: depositUrl("dep-123", "capture"),
        headers: { authorization: ADMIN_TOKEN },
      });
      expect(response.statusCode).toBe(403);
      expect(response.body).toMatchSnapshot();
    });
  });
});
