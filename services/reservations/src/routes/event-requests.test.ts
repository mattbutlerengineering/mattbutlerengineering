import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueMembershipLookup, VenueRole, VenueRoleLookup } from "@mbe/auth/fastify";
import { buildApp } from "../app.js";
import { delegatingLookup } from "../test/delegating-lookup.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";

const VENUE = "venue-1";
const URL_BASE = "/api/v1/event-requests";

const summary = {
  id: "evr-1",
  guestName: "Ada",
  guestEmail: "ada@example.com",
  guestPhone: null,
  partySize: 24,
  requestedDate: "2027-03-14",
  occasion: "Birthday",
  budgetBand: "1k_to_2_5k",
  notes: null,
  status: "NEW",
  createdAt: "2026-12-01T10:00:00.000Z",
};

const svc = {
  list: vi.fn(),
  getById: vi.fn(),
  countNew: vi.fn(),
  createByStaff: vi.fn(),
  pipeline: vi.fn(),
  decline: vi.fn(),
};

const venueSvc = { getById: vi.fn() };

const isMember: VenueMembershipLookup = async () => true;
const noRole: VenueRoleLookup = async () => {
  throw new Error("signInAs(role) was not called for this test");
};
let roleLookup: VenueRoleLookup = noRole;

function signInAs(role: VenueRole): void {
  vi.mocked(jwtVerify).mockResolvedValue({
    payload: {
      sub: `auth0|${role}`,
      iss: "https://test.auth0.com/",
      aud: "https://api.example.com",
      permissions: [],
    },
    protectedHeader: { alg: "RS256" },
  } as never);
  roleLookup = async () => role;
}

const BEARER = { authorization: "Bearer token" };

describe("Owner event request routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: isMember,
      venueRoleLookup: delegatingLookup(() => roleLookup),
      services: { eventRequestService: svc as never, venueService: venueSvc as never },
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
    roleLookup = noRole;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("lists the venue's requests, page one of 25 by default", async () => {
    signInAs("owner");
    const page = { data: [summary], meta: { page: 1, pageSize: 25, total: 1 } };
    svc.list.mockResolvedValueOnce(page);

    const res = await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=${VENUE}`,
      headers: BEARER,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(page);
    expect(svc.list).toHaveBeenCalledWith(VENUE, { page: 1, pageSize: 25 });
  });

  it("passes the status filter and page through", async () => {
    signInAs("manager");
    svc.list.mockResolvedValueOnce({ data: [], meta: { page: 2, pageSize: 10, total: 0 } });

    await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=${VENUE}&status=NEW&page=2&pageSize=10`,
      headers: BEARER,
    });

    expect(svc.list).toHaveBeenCalledWith(VENUE, { status: "NEW", page: 2, pageSize: 10 });
  });

  it.each(["status=BOGUS", "page=0", "pageSize=1000"])(
    "rejects an invalid query (%s) with 400",
    async (query) => {
      signInAs("owner");

      const res = await app.inject({
        method: "GET",
        url: `${URL_BASE}?venueId=${VENUE}&${query}`,
        headers: BEARER,
      });

      expect(res.statusCode).toBe(400);
      expect(svc.list).not.toHaveBeenCalled();
    }
  );

  it("refuses a role without manager access with 403", async () => {
    signInAs("staff");

    const res = await app.inject({
      method: "GET",
      url: `${URL_BASE}?venueId=${VENUE}`,
      headers: BEARER,
    });

    expect(res.statusCode).toBe(403);
    expect(svc.list).not.toHaveBeenCalled();
  });

  it("returns the request addressed by id within the venue", async () => {
    signInAs("owner");
    svc.getById.mockResolvedValueOnce(summary);

    const res = await app.inject({
      method: "GET",
      url: `${URL_BASE}/evr-1?venueId=${VENUE}`,
      headers: BEARER,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: summary });
    expect(svc.getById).toHaveBeenCalledWith(VENUE, "evr-1");
  });

  it("answers 404, not 403, for another venue's request id", async () => {
    signInAs("owner");
    svc.getById.mockResolvedValueOnce(null);

    const res = await app.inject({
      method: "GET",
      url: `${URL_BASE}/evr-other?venueId=${VENUE}`,
      headers: BEARER,
    });

    expect(res.statusCode).toBe(404);
  });

  it("refuses staff on the detail route with 403", async () => {
    signInAs("staff");

    const res = await app.inject({
      method: "GET",
      url: `${URL_BASE}/evr-1?venueId=${VENUE}`,
      headers: BEARER,
    });

    expect(res.statusCode).toBe(403);
    expect(svc.getById).not.toHaveBeenCalled();
  });

  it("returns the count of new requests", async () => {
    signInAs("owner");
    svc.countNew.mockResolvedValueOnce(3);

    const res = await app.inject({
      method: "GET",
      url: `${URL_BASE}/new-count?venueId=${VENUE}`,
      headers: BEARER,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: { count: 3 } });
    expect(svc.countNew).toHaveBeenCalledWith(VENUE);
  });

  it("requires sign-in", async () => {
    const res = await app.inject({ method: "GET", url: `${URL_BASE}?venueId=${VENUE}` });

    expect(res.statusCode).toBe(401);
  });

  it("creates a staff event inquiry with POST /", async () => {
    signInAs("owner");
    const created = { ...summary, startTime: "18:00", endTime: "22:00" };
    svc.createByStaff.mockResolvedValueOnce(created);

    const res = await app.inject({
      method: "POST",
      url: `${URL_BASE}?venueId=${VENUE}`,
      headers: BEARER,
      payload: {
        guestName: "Ada",
        guestEmail: "ada@example.com",
        partySize: 24,
        requestedDate: "2099-03-14",
        startTime: "18:00",
        endTime: "22:00",
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ data: created });
  });

  it("refuses a staff inquiry dated before today at the venue with 422 (#15363)", async () => {
    signInAs("owner");
    venueSvc.getById.mockResolvedValue({ id: VENUE, ianaTimezone: "Pacific/Honolulu" });
    // 2027-01-01 05:00 UTC is still 31 December in Honolulu.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T05:00:00.000Z") });
    const post = (requestedDate: string) =>
      app.inject({
        method: "POST",
        url: `${URL_BASE}?venueId=${VENUE}`,
        headers: BEARER,
        payload: { guestName: "Ada", guestEmail: "ada@example.com", partySize: 24, requestedDate },
      });

    const past = await post("2026-12-30");
    expect(past.statusCode).toBe(422);
    expect(past.json().detail).toBe("That date has passed.");
    expect(svc.createByStaff).not.toHaveBeenCalled();

    svc.createByStaff.mockResolvedValueOnce(summary);
    expect((await post("2026-12-31")).statusCode).toBe(201);
  });

  it("returns pipeline revenue summary", async () => {
    signInAs("manager");
    const pipeline = {
      newCount: 1,
      newRevenueCents: 175000,
      proposedCount: 1,
      proposedRevenueCents: 240000,
      acceptedCount: 1,
      acceptedRevenueCents: 500000,
      totalRevenueCents: 915000,
    };
    svc.pipeline.mockResolvedValueOnce(pipeline);

    const res = await app.inject({
      method: "GET",
      url: `${URL_BASE}/pipeline?venueId=${VENUE}`,
      headers: BEARER,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: pipeline });
  });

  it("declines an event request and maps conflict/not_found", async () => {
    signInAs("owner");
    svc.decline.mockResolvedValueOnce({ ok: true, request: { ...summary, status: "DECLINED" } });
    const okRes = await app.inject({
      method: "POST",
      url: `${URL_BASE}/evr-1/decline?venueId=${VENUE}`,
      headers: BEARER,
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().data.status).toBe("DECLINED");

    svc.decline.mockResolvedValueOnce({ ok: false, reason: "already_accepted" });
    const conflictRes = await app.inject({
      method: "POST",
      url: `${URL_BASE}/evr-1/decline?venueId=${VENUE}`,
      headers: BEARER,
    });
    expect(conflictRes.statusCode).toBe(409);
    expect(conflictRes.json().code).toBe("event-accepted-cannot-decline");
  });
});
