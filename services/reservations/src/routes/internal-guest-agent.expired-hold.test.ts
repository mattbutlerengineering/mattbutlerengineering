/**
 * The confirm route against the real `holdService.getById`, which answers null for an
 * expired hold (#13693). Only the database and the deposit release are faked.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import type * as HoldExpiry from "../services/hold-expiry.js";

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      reservationHold: {
        findUnique: vi.fn().mockResolvedValue({
          id: "hold_1",
          venueId: "venue_1",
          tableId: "table_1",
          date: new Date("2026-01-01T00:00:00.000Z"),
          startTime: new Date("2026-01-01T19:00:00.000Z"),
          endTime: new Date("2026-01-01T21:00:00.000Z"),
          partySize: 2,
          sessionId: "sess_1",
          expiresAt: new Date("2026-01-01T00:00:00.000Z"),
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
        }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    },
  });
});

vi.mock("../services/hold-expiry.js", async (importActual) => ({
  ...(await importActual<typeof HoldExpiry>()),
  releaseExpiringHolds: vi.fn().mockResolvedValue(["hold_1"]),
  notifyHoldsReleased: vi.fn().mockResolvedValue(undefined),
}));

describe("internal guest-agent confirm with an expired hold (#13693)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.INTERNAL_SERVICE_TOKEN = "test-internal-service-secret";
    app = await buildApp({
      logger: false,
      services: {
        guestAgentTokenService: {
          verify: vi.fn().mockResolvedValue({
            ok: true,
            token: { id: "gat_1", guestId: "guest_1", maxPartySize: 4, maxDepositCents: 0 },
          }),
          recordAudit: vi.fn().mockResolvedValue("audit_1"),
          recordAuditStatus: vi.fn().mockResolvedValue(undefined),
        } as never,
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("answers 410 HOLD_EXPIRED rather than 404", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/internal/guest-agent/holds/confirm",
      headers: {
        "x-internal-service-token": "test-internal-service-secret",
        authorization: "Bearer mbe_gat_abcdefghijklmnopqrstuvwxyz0123456789abc",
      },
      payload: { holdId: "hold_1", sessionId: "sess_1", confirmNonce: "nonce_expired" },
    });

    expect(res.statusCode).toBe(410);
    expect(res.json().code).toBe("HOLD_EXPIRED");
  });
});
