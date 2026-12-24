import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup, VenueRole, VenueRoleLookup } from "@mbe/auth/fastify";
import { buildApp } from "../app.js";
import { delegatingLookup } from "../test/delegating-lookup.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import { venueTimeUpgradeService } from "../services/venue-time-upgrade.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("../services/venue-time-upgrade.js", () => ({
  venueTimeUpgradeService: {
    getSettings: vi.fn(),
    setMode: vi.fn(),
    listChanges: vi.fn(),
    getReport: vi.fn(),
    getManagedSummary: vi.fn(),
    acknowledgeFollowUp: vi.fn(),
  },
}));

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";

const VENUE_A = "venue-a";
const VENUE_B = "venue-b";
const BEARER = { authorization: "Bearer token" };

let memberVenue = VENUE_A;
let roleAtVenue: VenueRole | null = "manager";

const membershipLookup: VenueMembershipLookup = async (_userSub, venueId) =>
  venueId === memberVenue;
const roleLookup: VenueRoleLookup = async (_userSub, venueId) =>
  venueId === memberVenue ? roleAtVenue : null;

function signIn(opts: { sub: string; role: VenueRole | null; venue?: string; admin?: boolean }) {
  memberVenue = opts.venue ?? VENUE_A;
  roleAtVenue = opts.role;
  vi.mocked(jwtVerify).mockResolvedValue({
    payload: {
      sub: opts.sub,
      iss: "https://test.auth0.com/",
      aud: "https://api.example.com",
      permissions: opts.admin ? ["admin"] : [],
    },
    protectedHeader: { alg: "RS256" },
  } as never);
}

const sampleSettings = {
  venueId: VENUE_A,
  timeUpgradeMode: "ACTIVE" as const,
  canManage: true,
  canPause: true,
  activeAuthorizations: 2,
  pendingNotifications: 1,
  failedNotifications: 0,
  updatedAt: "2026-07-10T18:00:00.000Z",
};

describe("Venue time-upgrade routes (#13124)", () => {
  let app: FastifyInstance;
  let nextTest: () => void;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: delegatingLookup(() => membershipLookup),
      venueRoleLookup: delegatingLookup(() => roleLookup),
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
    vi.clearAllMocks();
  });

  it("enforces cross-venue isolation (403) across all four endpoints", async () => {
    signIn({ sub: "auth0|host-a", role: "manager", venue: VENUE_A });

    const calls = [
      { method: "GET" as const, url: `/api/v1/venues/${VENUE_B}/time-upgrades/settings` },
      {
        method: "PATCH" as const,
        url: `/api/v1/venues/${VENUE_B}/time-upgrades/mode`,
        payload: { timeUpgradeMode: "DISABLED" },
      },
      { method: "GET" as const, url: `/api/v1/venues/${VENUE_B}/time-upgrades/changes` },
      { method: "GET" as const, url: `/api/v1/venues/${VENUE_B}/time-upgrades/report` },
    ];

    for (const req of calls) {
      const res = await app.inject({ ...req, headers: BEARER });
      expect(res.statusCode).toBe(403);
    }
    expect(venueTimeUpgradeService.getSettings).not.toHaveBeenCalled();
    expect(venueTimeUpgradeService.setMode).not.toHaveBeenCalled();
    expect(venueTimeUpgradeService.listChanges).not.toHaveBeenCalled();
    expect(venueTimeUpgradeService.getReport).not.toHaveBeenCalled();
  });

  it("allows a manager to switch time-upgrade mode", async () => {
    signIn({ sub: "auth0|mgr-a", role: "manager", venue: VENUE_A });
    vi.mocked(venueTimeUpgradeService.setMode).mockResolvedValue({
      ok: true,
      settings: { ...sampleSettings, timeUpgradeMode: "DISABLED" },
    });

    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/mode`,
      headers: BEARER,
      payload: { timeUpgradeMode: "DISABLED" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      data: { ...sampleSettings, timeUpgradeMode: "DISABLED" },
    });
    expect(venueTimeUpgradeService.setMode).toHaveBeenCalledWith({
      venueId: VENUE_A,
      timeUpgradeMode: "DISABLED",
      canManage: true,
      isAdmin: false,
    });
  });

  it("forbids a host from enabling ACTIVE or OBSERVATION mode", async () => {
    signIn({ sub: "auth0|host-a", role: "staff", venue: VENUE_A });

    for (const mode of ["OBSERVATION", "ACTIVE"] as const) {
      const res = await app.inject({
        method: "PATCH",
        url: `/api/v1/venues/${VENUE_A}/time-upgrades/mode`,
        headers: BEARER,
        payload: { timeUpgradeMode: mode },
      });
      expect(res.statusCode).toBe(403);
    }
    expect(venueTimeUpgradeService.setMode).not.toHaveBeenCalled();
  });

  it("allows a host to pause to DISABLED only when hostEmergencyClose is enabled", async () => {
    signIn({ sub: "auth0|host-a", role: "staff", venue: VENUE_A });
    vi.mocked(venueTimeUpgradeService.setMode).mockResolvedValueOnce({
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      title: "Forbidden",
      detail: "Hosts cannot pause time upgrades unless emergency close is enabled for this venue",
    });

    const denied = await app.inject({
      method: "PATCH",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/mode`,
      headers: BEARER,
      payload: { timeUpgradeMode: "DISABLED" },
    });
    expect(denied.statusCode).toBe(403);

    vi.mocked(venueTimeUpgradeService.setMode).mockResolvedValueOnce({
      ok: true,
      settings: {
        ...sampleSettings,
        timeUpgradeMode: "DISABLED",
        canManage: false,
        canPause: true,
      },
    });

    const allowed = await app.inject({
      method: "PATCH",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/mode`,
      headers: BEARER,
      payload: { timeUpgradeMode: "DISABLED" },
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().data.timeUpgradeMode).toBe("DISABLED");
  });

  it("returns 400 Problem Details for invalid report date ranges", async () => {
    signIn({ sub: "auth0|mgr-a", role: "manager", venue: VENUE_A });

    const oneSided = await app.inject({
      method: "GET",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/report?from=2026-07-01`,
      headers: BEARER,
    });
    expect(oneSided.statusCode).toBe(400);

    const tooLong = await app.inject({
      method: "GET",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/report?from=2026-01-01&to=2026-07-01`,
      headers: BEARER,
    });
    expect(tooLong.statusCode).toBe(400);
  });

  it("lets a venue member read settings, changes, and aggregate report", async () => {
    signIn({ sub: "auth0|host-a", role: "staff", venue: VENUE_A });
    vi.mocked(venueTimeUpgradeService.getSettings).mockResolvedValue({
      ...sampleSettings,
      canManage: false,
      canPause: false,
    });
    vi.mocked(venueTimeUpgradeService.listChanges).mockResolvedValue([]);
    vi.mocked(venueTimeUpgradeService.getReport).mockResolvedValue({
      venueId: VENUE_A,
      from: "2026-07-01",
      to: "2026-07-10",
      timeUpgradeMode: "ACTIVE",
      preferredTimeMatches: {
        moved: 0,
        observedMatch: 0,
        observedNoMatch: 0,
        noMatch: 0,
        stale: 0,
        skippedRecursion: 0,
      },
      directFills: 0,
      subsequentReservations: 0,
      futureRequestOffers: 0,
      futureRequestClaims: 0,
      futureRequestCompletedCovers: 0,
      completedCovers: { total: 0, upgraded: 0, direct: 0, subsequent: 0 },
      authorizations: { active: 0, consumed: 0, withdrawn: 0, expired: 0 },
      notifications: { pending: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 },
      byServiceDate: [],
    });

    const settingsRes = await app.inject({
      method: "GET",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/settings`,
      headers: BEARER,
    });
    expect(settingsRes.statusCode).toBe(200);
    expect(settingsRes.json().data.canManage).toBe(false);

    const changesRes = await app.inject({
      method: "GET",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/changes?date=2026-07-10&reservationId=res-1`,
      headers: BEARER,
    });
    expect(changesRes.statusCode).toBe(200);
    expect(changesRes.json().data).toEqual([]);
    expect(venueTimeUpgradeService.listChanges).toHaveBeenCalledWith({
      venueId: VENUE_A,
      date: "2026-07-10",
      reservationId: "res-1",
    });

    const reportRes = await app.inject({
      method: "GET",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/report?from=2026-07-01&to=2026-07-10`,
      headers: BEARER,
    });
    expect(reportRes.statusCode).toBe(200);
    expect(reportRes.json().data.completedCovers.total).toBe(0);
  });

  it("records manual host follow-up for a failed or pending notice via POST follow-up", async () => {
    signIn({ sub: "auth0|host-a", role: "staff", venue: VENUE_A });
    vi.mocked(venueTimeUpgradeService.acknowledgeFollowUp).mockResolvedValueOnce({
      ok: true,
      change: {
        authorizationId: "auth-1",
        reservationId: "res-1",
        serviceDate: "2026-07-10",
        status: "CONSUMED",
        originalStartTime: "2026-07-10T23:00:00.000Z",
        originalEndTime: "2026-07-11T00:30:00.000Z",
        currentStartTime: "2026-07-10T22:00:00.000Z",
        currentEndTime: "2026-07-10T23:30:00.000Z",
        targetStartTime: "2026-07-10T22:00:00.000Z",
        targetEndTime: "2026-07-10T23:30:00.000Z",
        targetLocalTime: "18:00",
        ianaTimezone: "America/New_York",
        partySize: 4,
        durationMinutes: 90,
        originalTableId: "t1",
        currentTableId: "t2",
        reservationStatus: "CONFIRMED",
        reason: "time_upgrade_moved",
        detailReason: null,
        changedAt: "2026-07-10T16:00:00.000Z",
        consistent: true,
        notification: {
          status: "FAILED",
          attempts: 3,
          lastError: "timeout",
          sentAt: null,
          updatedAt: "2026-07-10T16:05:00.000Z",
          manualFollowUpAt: "2026-07-10T16:10:00.000Z",
          manualFollowUpNote: "Called guest",
        },
      },
    });

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/venues/${VENUE_A}/time-upgrades/auth-1/follow-up`,
      headers: BEARER,
      payload: { note: "Called guest" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.notification.manualFollowUpNote).toBe("Called guest");
    expect(venueTimeUpgradeService.acknowledgeFollowUp).toHaveBeenCalledWith({
      venueId: VENUE_A,
      authorizationId: "auth-1",
      actorId: "auth0|host-a",
      note: "Called guest",
    });
  });
});
