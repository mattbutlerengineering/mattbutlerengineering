import type * as VenueContext from "../middleware/venue-context.js";
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import { buildApp } from "../app.js";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";
import { createMockJWTPayload } from "../test/mocks.js";
import { delegatingLookup } from "../test/delegating-lookup.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

/**
 * #9942: the deposit READ routes gate on venue membership, not the platform
 * `admin` permission, so a venue operator reads their own venue's deposits.
 * Real auth guards here (no `@mbe/auth/fastify` mock): only `jose` and the
 * membership lookup are faked, so the 403 below is the production guard's.
 * The write routes keep `requireAdmin`; those rows pin that they did not loosen.
 */
const { mockDepositDb } = vi.hoisted(() => ({
  mockDepositDb: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({ prisma: { deposit: mockDepositDb } });
});

vi.mock("../middleware/venue-context.js", async (importOriginal) => ({
  ...(await importOriginal<typeof VenueContext>()),
  setVenueContext: vi.fn(),
}));

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn(),
}));

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";
import { resolveVenueId } from "../services/resolve-venue.js";

const BASE = "/api/v1/deposits";
const AUTH = { authorization: "Bearer valid-token" };
const BY_RESERVATION = `${BASE}?reservationId=res_1`;
const BY_VENUE_DATE = `${BASE}?venueId=venue_1&date=2026-11-28`;

const row = {
  id: "dep_1",
  reservationId: "res_1",
  amountCents: 5000,
  currency: "usd",
  status: "held",
  stripePaymentIntentId: null,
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
  createdAt: new Date("2026-11-20T09:00:00.000Z"),
  updatedAt: new Date("2026-11-20T09:00:00.000Z"),
};

describe("deposit routes: venue membership vs platform admin (#9942)", () => {
  let app: FastifyInstance;
  let lookup: ReturnType<typeof vi.fn<VenueMembershipLookup>>;
  let nextTest: () => void;
  const originalEnv = process.env;

  const asUser = (permissions: string[]) =>
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: createMockJWTPayload({ permissions }),
      protectedHeader: { alg: "RS256" },
    } as never);

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: delegatingLookup(() => lookup),
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  beforeEach(() => {
    nextTest();
    vi.mocked(resolveVenueId).mockResolvedValue("venue_1");
    mockDepositDb.findUnique.mockResolvedValue(row);
    mockDepositDb.findFirst.mockResolvedValue(row);
    mockDepositDb.findMany.mockResolvedValue([row]);
    lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(true);
    asUser([]);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe.each([
    ["GET /deposits?reservationId=", BY_RESERVATION],
    ["GET /deposits?venueId=&date=", BY_VENUE_DATE],
    ["GET /deposits/:id", `${BASE}/dep_1`],
    ["GET /deposits/owed-refunds", `${BASE}/owed-refunds?venueId=venue_1`],
  ])("%s", (_name, url) => {
    it("returns 401 when not authenticated", async () => {
      const response = await app.inject({ method: "GET", url });

      expect(response.statusCode).toBe(401);
    });

    it("lets a member of the venue read it without the admin permission", async () => {
      const response = await app.inject({ method: "GET", url, headers: AUTH });

      expect(response.statusCode).toBe(200);
      expect(lookup).toHaveBeenCalledWith(expect.anything(), "venue_1");
    });

    it("returns 403 for a user who is not a member of that venue", async () => {
      lookup.mockResolvedValue(false);

      const response = await app.inject({ method: "GET", url, headers: AUTH });

      expect(response.statusCode).toBe(403);
      expect(mockDepositDb.findUnique).not.toHaveBeenCalled();
      expect(mockDepositDb.findMany).not.toHaveBeenCalled();
      expect(mockDepositDb.findFirst).not.toHaveBeenCalled();
    });

    it("still lets a platform admin read it", async () => {
      asUser(["admin"]);

      const response = await app.inject({ method: "GET", url, headers: AUTH });

      expect(response.statusCode).toBe(200);
    });
  });

  describe("the venue is resolved from the entity, never from the client's venueId", () => {
    it("denies a member of venue A who names venue A but addresses a reservation of venue B", async () => {
      vi.mocked(resolveVenueId).mockImplementation(async (kind, key) =>
        kind === "reservation" && key === "res_B" ? "venue_B" : null
      );
      lookup.mockImplementation(async (_user, venueId) => venueId === "venue_A");

      const response = await app.inject({
        method: "GET",
        url: `${BASE}?reservationId=res_B&venueId=venue_A`,
        headers: AUTH,
      });

      expect(response.statusCode).toBe(403);
      expect(lookup).toHaveBeenCalledWith(expect.anything(), "venue_B");
      expect(lookup).not.toHaveBeenCalledWith(expect.anything(), "venue_A");
      expect(mockDepositDb.findUnique).not.toHaveBeenCalled();
      expect(mockDepositDb.findFirst).not.toHaveBeenCalled();
    });

    it("resolves ?reservationId= through the reservation", async () => {
      await app.inject({ method: "GET", url: BY_RESERVATION, headers: AUTH });

      expect(resolveVenueId).toHaveBeenCalledWith("reservation", "res_1");
    });

    it("resolves /:id through the deposit", async () => {
      await app.inject({ method: "GET", url: `${BASE}/dep_1`, headers: AUTH });

      expect(resolveVenueId).toHaveBeenCalledWith("deposit", "dep_1");
    });
  });

  describe("write routes keep the platform-admin gate", () => {
    it.each([
      ["POST /deposits", "POST", BASE, { reservationId: "res_1", amountCents: 5000 }],
      ["POST /deposits/:id/capture", "POST", `${BASE}/dep_1/capture`, undefined],
      ["POST /deposits/:id/refund", "POST", `${BASE}/dep_1/refund`, undefined],
      ["POST /deposits/:id/forfeit", "POST", `${BASE}/dep_1/forfeit`, undefined],
      ["POST /deposits/:id/retry-refund", "POST", `${BASE}/dep_1/retry-refund`, undefined],
      [
        "POST /deposits/:id/settle-refund",
        "POST",
        `${BASE}/dep_1/settle-refund`,
        { refundOwedCents: 1 },
      ],
    ] as const)(
      "%s returns 403 for a venue member without admin",
      async (_n, method, url, payload) => {
        const response = await app.inject({ method, url, headers: AUTH, payload });

        expect(response.statusCode).toBe(403);
        expect(response.json().detail).toBe("Admin role required");
      }
    );
  });
});
