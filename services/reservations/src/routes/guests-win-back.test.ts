import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { jwtVerify } from "jose";
import type * as WinBackStore from "../services/win-back-store.js";
import { buildApp } from "../app.js";
import {
  EmailNotConfiguredError,
  ProviderRejectedError,
} from "../notifications/provider-rejected-error.js";
import type { DomainServices } from "../services/domain-services.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

const { findReservations } = vi.hoisted(() => ({ findReservations: vi.fn() }));
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({ prisma: { reservation: { findMany: findReservations } } });
});
vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));
const { claimWinBack, markWinBackSent, releaseWinBackClaim, winBackStatusFor } = vi.hoisted(() => ({
  claimWinBack: vi.fn(),
  markWinBackSent: vi.fn(),
  releaseWinBackClaim: vi.fn(),
  winBackStatusFor: vi.fn(),
}));
vi.mock("../services/win-back-store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof WinBackStore>()),
  claimWinBack,
  markWinBackSent,
  releaseWinBackClaim,
  winBackStatusFor,
  latestBookingLocale: vi.fn().mockResolvedValue("fr-CA"),
}));

const guest = {
  id: "guest-1",
  venueId: "venue-1",
  name: "Alice",
  email: "alice@example.com",
  phone: null,
  communicationPreference: "email_only",
  unsubscribed: false,
};

const guestService = {
  getById: vi.fn(),
  scanLapsedGuests: vi.fn(),
} as unknown as DomainServices["guestService"];
const venueService = {
  getById: vi.fn(),
} as unknown as DomainServices["venueService"];

const notificationPort = { sendWinBack: vi.fn() };

describe("win-back send record (#8041)", () => {
  let app: FastifyInstance;

  // One app for the file: its services and notification port are injected
  // mocks set up again in beforeEach and cleared after every test, and
  // perTestClientIp gives each test its own rate-limit bucket.
  let nextTest: () => void;

  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.example.com";
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({
      logger: false,
      services: { guestService, venueService },
      notificationPort: notificationPort as never,
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    nextTest();
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: { sub: "auth0|user-123", email: "test@example.com", email_verified: true },
      protectedHeader: { alg: "RS256" },
    } as never);
    vi.mocked(guestService.getById).mockResolvedValue(guest as never);
    vi.mocked(venueService.getById).mockResolvedValue({
      id: "venue-1",
      name: "Oak",
      ianaTimezone: "America/Los_Angeles",
    } as never);
    notificationPort.sendWinBack.mockResolvedValue(undefined);
    findReservations.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const send = () =>
    app.inject({
      method: "POST",
      url: "/api/v1/guests/guest-1/win-back",
      headers: { "x-auth-bypass": "true" },
    });

  it("sends, then records the sent time, and answers sent:true", async () => {
    claimWinBack.mockResolvedValueOnce({ claimed: true, previousClaimedAt: null });

    const res = await send();

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ data: { sent: true } });
    expect(claimWinBack).toHaveBeenCalledWith("venue-1", "guest-1", expect.any(Date));
    expect(notificationPort.sendWinBack).toHaveBeenCalledOnce();
    expect(notificationPort.sendWinBack).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "fr-CA" }),
      expect.any(String)
    );
    expect(markWinBackSent).toHaveBeenCalledWith(
      "venue-1",
      "guest-1",
      expect.any(Date),
      expect.any(Date)
    );
  });

  it("answers 409 saying a send happened, with when, when the provider confirmed one; sends nothing", async () => {
    claimWinBack.mockResolvedValueOnce({
      claimed: false,
      claimedAt: new Date("2026-10-30T09:00:00Z"),
      sentAt: new Date("2026-10-30T09:00:01Z"),
    });

    const res = await send();

    expect(res.statusCode).toBe(409);
    const { detail } = JSON.parse(res.body);
    expect(JSON.parse(res.body).code).toBe("win-back-sent-recently");
    expect(detail).toContain("was sent a win-back message on Oct 30, 2026, 2:00 AM PDT");
    expect(detail).toContain("after Nov 6, 2026, 1:00 AM PST");
    expect(detail).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(notificationPort.sendWinBack).not.toHaveBeenCalled();
  });

  it("answers 409 saying a send was attempted and may not have gone out when it was never confirmed", async () => {
    claimWinBack.mockResolvedValueOnce({
      claimed: false,
      claimedAt: new Date("2026-10-30T09:00:00Z"),
      sentAt: null,
    });

    const res = await send();

    expect(res.statusCode).toBe(409);
    const { detail } = JSON.parse(res.body);
    expect(JSON.parse(res.body)).toHaveProperty("code", "win-back-tried-recently");
    expect(detail).toContain("attempted on Oct 30, 2026, 2:00 AM PDT");
    expect(detail).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(detail).toContain("may not have gone out");
    expect(detail).not.toMatch(/was sent a win-back/);
  });

  it("refuses a guest who has an upcoming booking, without claiming or sending (#14398)", async () => {
    findReservations.mockResolvedValueOnce([
      { guestId: "guest-1", guestEmail: null, guestPhone: null },
    ]);

    const res = await send();

    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body)).toMatchObject({
      code: "guest-booked",
      detail: "Alice has an upcoming booking, so no win-back message was sent.",
    });
    expect(claimWinBack).not.toHaveBeenCalled();
    expect(releaseWinBackClaim).not.toHaveBeenCalled();
    expect(markWinBackSent).not.toHaveBeenCalled();
    expect(notificationPort.sendWinBack).not.toHaveBeenCalled();
  });

  it("releases the claim and answers 424 when the provider rejects: nothing was sent, a retry is possible", async () => {
    claimWinBack.mockResolvedValueOnce({ claimed: true, previousClaimedAt: null });
    notificationPort.sendWinBack.mockRejectedValueOnce(
      new ProviderRejectedError("Resend send failed (rate_limit_exceeded): Too many requests")
    );

    const res = await send();

    expect(res.statusCode).toBe(424);
    expect(JSON.parse(res.body).code).toBe("win-back-rejected");
    expect(JSON.parse(res.body).detail).toMatch(/Nothing was sent.*try again/i);
    // The same refusal answers for a text, so it must not name a channel.
    expect(JSON.parse(res.body).detail).not.toMatch(/email/i);
    expect(releaseWinBackClaim).toHaveBeenCalledWith("venue-1", "guest-1", expect.any(Date), null);
    expect(markWinBackSent).not.toHaveBeenCalled();
  });

  it("answers 424 and releases the claim when email is not configured: nothing was sent, no sent time", async () => {
    claimWinBack.mockResolvedValueOnce({ claimed: true, previousClaimedAt: null });
    notificationPort.sendWinBack.mockRejectedValueOnce(new EmailNotConfiguredError());

    const res = await send();

    expect(res.statusCode).toBe(424);
    expect(JSON.parse(res.body).code).toBe("win-back-unavailable");
    expect(JSON.parse(res.body).detail).toMatch(/isn't set up.*Nothing was sent/i);
    expect(releaseWinBackClaim).toHaveBeenCalledWith("venue-1", "guest-1", expect.any(Date), null);
    expect(markWinBackSent).not.toHaveBeenCalled();
  });

  it("keeps the claim on an ambiguous failure: a 500, no release, no sent time", async () => {
    claimWinBack.mockResolvedValueOnce({ claimed: true, previousClaimedAt: null });
    notificationPort.sendWinBack.mockRejectedValueOnce(new Error("socket hang up"));

    const res = await send();

    expect(res.statusCode).toBe(500);
    expect(releaseWinBackClaim).not.toHaveBeenCalled();
    expect(markWinBackSent).not.toHaveBeenCalled();
  });

  it("still answers sent:false for a guest who can't be emailed, without claiming", async () => {
    vi.mocked(guestService.getById).mockResolvedValue({ ...guest, email: null } as never);

    const res = await send();

    expect(JSON.parse(res.body)).toEqual({ data: { sent: false } });
    expect(claimWinBack).not.toHaveBeenCalled();
  });

  it("returns lastWinBackAt (confirmed sends only) and winBackAttemptedAt (unconfirmed claims), read for this venue", async () => {
    vi.mocked(guestService.scanLapsedGuests).mockResolvedValueOnce([
      { guestId: "guest-1", name: "Alice", daysSinceLastVisit: 30, daysOverdue: 16 },
      { guestId: "guest-2", name: "Bo", daysSinceLastVisit: 30, daysOverdue: 16 },
      { guestId: "guest-3", name: "Cy", daysSinceLastVisit: 30, daysOverdue: 16 },
    ] as never);
    winBackStatusFor.mockResolvedValueOnce(
      new Map([
        ["guest-1", { sentAt: new Date("2026-10-30T09:00:00Z"), attemptedAt: null }],
        ["guest-2", { sentAt: null, attemptedAt: new Date("2026-10-31T09:00:00Z") }],
      ])
    );

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/guests/lapsing?venueId=venue-1",
      headers: { "x-auth-bypass": "true" },
    });

    expect(res.statusCode).toBe(200);
    const { data } = JSON.parse(res.body);
    expect(
      data.map((g: { lastWinBackAt: string | null; winBackAttemptedAt: string | null }) => [
        g.lastWinBackAt,
        g.winBackAttemptedAt,
      ])
    ).toEqual([
      ["2026-10-30T09:00:00.000Z", null],
      [null, "2026-10-31T09:00:00.000Z"],
      [null, null],
    ]);
    expect(winBackStatusFor).toHaveBeenCalledWith("venue-1", ["guest-1", "guest-2", "guest-3"]);
  });

  it("returns days since the last visit and days overdue as whole days", async () => {
    vi.mocked(guestService.scanLapsedGuests).mockResolvedValueOnce([
      { guestId: "guest-1", name: "Alice", daysSinceLastVisit: 20.4, daysOverdue: 6.4 },
    ] as never);
    winBackStatusFor.mockResolvedValueOnce(new Map());

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/guests/lapsing?venueId=venue-1",
      headers: { "x-auth-bypass": "true" },
    });

    expect(JSON.parse(res.body).data[0]).toMatchObject({
      daysSinceLastVisit: 20,
      daysOverdue: 6,
    });
  });
});
