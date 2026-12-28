import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { buildApp } from "../app.js";
import type { DomainServices } from "../services/domain-services.js";
import type { FastifyInstance } from "fastify";
import { generateManageToken } from "../services/manage-token.js";

// Minimal app-level integration test for the manage-token scope (token + ownership checks).
// We test via the manage-reservation GET route (simplest passthrough).

// Domain services are injected via buildApp({ services }) (issue #6772), so the
// migrated routes need no vi.mock of their service modules.
const reservationService = {
  getById: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  cancel: vi.fn(),
  updateWithConflictCheck: vi.fn(),
} as unknown as DomainServices["reservationService"];

const venueService = {
  list: vi.fn(),
  getById: vi.fn(),
  getBySlug: vi.fn(),
} as unknown as DomainServices["venueService"];

const depositService = {
  getByReservationId: vi.fn().mockResolvedValue(null),
} as unknown as DomainServices["depositService"];

vi.mock("jose", () => ({
  jwtVerify: vi.fn(),
  createRemoteJWKSet: vi.fn(() => vi.fn()),
}));

// ADR-026 §3.3 item 4 / #5369 PR 8: this preHandler and the route it guards
// now resolve the reservation's venue via `resolveVenueId` — see
// public-venues.test.ts's identical comment. Resolves to `mockReservation
// .venueId`/`mockVenue.id` so both call sites' own service mocks stay in
// control of the actual test-case behavior.
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue_1"),
}));

vi.mock("../services/venue-time-upgrade.js", () => ({
  venueTimeUpgradeService: {
    getManagedSummary: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock("../services/time-upgrade-authorization.js", () => ({
  getTimeUpgradeEligibility: vi.fn().mockResolvedValue({
    eligible: false,
    reason: "TIME_UPGRADES_DISABLED",
    notificationChannels: ["email"],
  }),
}));

const mockReservation = {
  id: "res_1",
  venueId: "venue_1",
  date: "2026-06-15",
  startTime: "19:00",
  endTime: "21:00",
  partySize: 4,
  guestName: "Jane Doe",
  guestEmail: "jane@example.com",
  guestPhone: null,
  status: "PENDING",
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  guestId: null,
  userId: null,
  tableId: "table_1",
  table: null,
  createdAt: "2026-06-01T00:00:00Z",
  updatedAt: "2026-06-01T00:00:00Z",
};

const mockVenue = {
  id: "venue_1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/Los_Angeles",
};

describe("manage-token scope (token + ownership checks)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: { reservationService, venueService, depositService },
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.AUTH_BYPASS_IN_TESTS;
  });

  it("returns 400 RFC 7807 when token query param is missing", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/public/v1/reservations/manage",
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.type).toBe("about:blank");
    expect(body.title).toBe("Missing Token");
    expect(body.status).toBe(400);
  });

  it("returns 410 RFC 7807 for expired token", async () => {
    const { createHmac } = await import("crypto");
    const secret = process.env.MANAGE_TOKEN_SECRET ?? "";
    const expiry = Date.now() - 1000;
    const payload = `res_1:jane@example.com:${expiry}`;
    const signature = createHmac("sha256", secret).update(payload).digest("hex");
    const expiredToken = Buffer.from(`${payload}:${signature}`).toString("base64url");

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${expiredToken}`,
    });

    expect(response.statusCode).toBe(410);
    const body = response.json();
    expect(body.type).toBe("about:blank");
    expect(body.title).toBe("Token Expired");
    expect(body.status).toBe(410);
  });

  describe("a link older than its 7 days (#14303)", () => {
    const openOldLink = async (endTime: string, email = "jane@example.com") => {
      vi.useFakeTimers({ now: Date.now() - 8 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
      const token = generateManageToken("res_1", email);
      vi.useRealTimers();
      vi.mocked(reservationService.getById).mockResolvedValueOnce({
        ...mockReservation,
        endTime,
      } as never);
      vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);
      return app.inject({
        method: "GET",
        url: `/public/v1/reservations/manage?token=${token}`,
        remoteAddress: "10.0.0.3",
      });
    };
    const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    afterEach(() => {
      vi.mocked(reservationService.getById).mockReset();
      vi.mocked(venueService.getById).mockReset();
    });

    it("still works until the visit has ended", async () => {
      expect((await openOldLink(inHours(240))).statusCode).toBe(200);
    });

    it("has expired once the visit is over", async () => {
      expect((await openOldLink(inHours(-1))).statusCode).toBe(410);
    });

    it("still has to match the booking's email", async () => {
      expect((await openOldLink(inHours(240), "other@example.com")).statusCode).toBe(403);
    });
  });

  it("returns 401 RFC 7807 for invalid token", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/public/v1/reservations/manage?token=garbage-token",
    });

    expect(response.statusCode).toBe(401);
    const body = response.json();
    expect(body.type).toBe("about:blank");
    expect(body.title).toBe("Invalid Token");
    expect(body.status).toBe(401);
  });

  it("passes through for valid token", async () => {
    const token = generateManageToken("res_1", "jane@example.com");

    // the manage-token scope loads the reservation once
    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    // Handler ran (uses managedReservationId) — reservation returned successfully
    expect(response.statusCode).toBe(200);
    expect(response.json().data.reservation.id).toBe("res_1");
  });

  it("returns 403 when token guestEmail does not match reservation guestEmail", async () => {
    const token = generateManageToken("res_1", "attacker@example.com");

    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${token}`,
    });

    expect(response.statusCode).toBe(403);
    const body = response.json();
    expect(body.type).toBe("about:blank");
    expect(body.title).toBe("Forbidden");
    expect(body.status).toBe(403);
  });

  it("passes through when token is sent as an Authorization: Bearer header", async () => {
    const token = generateManageToken("res_1", "jane@example.com");

    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);

    const response = await app.inject({
      method: "GET",
      url: "/public/v1/reservations/manage",
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.reservation.id).toBe("res_1");
  });

  it("prefers the Authorization header over a query param when both are present", async () => {
    const headerToken = generateManageToken("res_1", "jane@example.com");
    const bogusQueryToken = "not-a-real-token";

    vi.mocked(reservationService.getById).mockResolvedValueOnce(mockReservation as never);
    vi.mocked(venueService.getById).mockResolvedValueOnce(mockVenue as never);

    const response = await app.inject({
      method: "GET",
      url: `/public/v1/reservations/manage?token=${bogusQueryToken}`,
      headers: { authorization: `Bearer ${headerToken}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.reservation.id).toBe("res_1");
  });

  it("returns 400 when neither an Authorization header nor a token query param is present", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/public/v1/reservations/manage",
      headers: { authorization: "Bearer " },
    });

    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.title).toBe("Missing Token");
  });
});
