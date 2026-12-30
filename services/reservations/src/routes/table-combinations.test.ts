import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { TABLE_COMBINATIONS_PREFIX } from "@mbe/types";
import { buildApp } from "../app.js";
import { perTestClientIp } from "../test/per-test-client-ip.js";
import type { VenueMembershipLookup } from "@mbe/auth/fastify";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";

const URL_ = TABLE_COMBINATIONS_PREFIX;
const Q = "?venueId=venue-1";
const ADMIN = { "x-auth-bypass": "true" };

const combo = {
  id: "comb-1",
  venueId: "venue-1",
  name: "T1 + T2",
  tableIds: ["t1", "t2"],
  minSeats: 5,
  maxSeats: 8,
  isActive: true,
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
};

const svc = {
  list: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  resolveActiveCombination: vi.fn(),
};

describe("Table combination routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;
  let nextTest: () => void;
  // Reassignable so the "not a member" test below can flip it without
  // paying a second cold buildApp() boot (~200ms vs ~1-2ms) for one
  // assertion; every other test here goes through x-auth-bypass, which
  // short-circuits before this lookup is reached (requireVenueAccess).
  let activeLookup: VenueMembershipLookup = async () => true;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      venueMembershipLookup: (sub, venueId) => activeLookup(sub, venueId),
      services: { tableCombinationService: svc as never },
    });
    await app.ready();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
    activeLookup = async () => true;
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "GET", url: `${URL_}${Q}` });
    expect(res.statusCode).toBe(401);
    expect(svc.list).not.toHaveBeenCalled();
  });

  it("returns 401 without auth even when venueId and body are missing", async () => {
    expect((await app.inject({ method: "GET", url: URL_ })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: URL_ })).statusCode).toBe(401);
    expect((await app.inject({ method: "PATCH", url: `${URL_}/comb-1` })).statusCode).toBe(401);
    expect((await app.inject({ method: "DELETE", url: `${URL_}/comb-1` })).statusCode).toBe(401);
    expect(svc.list).not.toHaveBeenCalled();
    expect(svc.create).not.toHaveBeenCalled();
    expect(svc.update).not.toHaveBeenCalled();
    expect(svc.delete).not.toHaveBeenCalled();
  });

  it("returns 403 for a venue the caller is not a member of", async () => {
    vi.mocked(jwtVerify).mockResolvedValueOnce({
      payload: {
        sub: "auth0|outsider",
        iss: "https://test.auth0.com/",
        aud: "https://api.example.com",
        permissions: [],
      },
      protectedHeader: { alg: "RS256" },
    } as never);
    activeLookup = async () => false;
    const res = await app.inject({
      method: "GET",
      url: `${URL_}${Q}`,
      headers: { authorization: "Bearer outsider-token" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("lists combinations", async () => {
    svc.list.mockResolvedValueOnce([combo]);
    const res = await app.inject({ method: "GET", url: `${URL_}${Q}`, headers: ADMIN });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ data: [combo] });
  });

  it("creates, updates, and deletes combinations and maps domain errors to RFC 7807", async () => {
    svc.create.mockResolvedValueOnce({ ok: true, combination: combo });
    const created = await app.inject({
      method: "POST",
      url: `${URL_}${Q}`,
      headers: ADMIN,
      payload: { name: "T1 + T2", tableIds: ["t1", "t2"], minSeats: 5, maxSeats: 8 },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({ data: combo });

    svc.create.mockResolvedValueOnce({ ok: false, error: "duplicate_name" });
    const dup = await app.inject({
      method: "POST",
      url: `${URL_}${Q}`,
      headers: ADMIN,
      payload: { name: "T1 + T2", tableIds: ["t1", "t2"], minSeats: 5, maxSeats: 8 },
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe("combination-name-taken");

    svc.update.mockResolvedValueOnce({ ok: true, combination: { ...combo, maxSeats: 10 } });
    const updated = await app.inject({
      method: "PATCH",
      url: `${URL_}/comb-1${Q}`,
      headers: ADMIN,
      payload: { maxSeats: 10 },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data.maxSeats).toBe(10);

    svc.delete.mockResolvedValueOnce({ ok: true });
    const deleted = await app.inject({
      method: "DELETE",
      url: `${URL_}/comb-1${Q}`,
      headers: ADMIN,
    });
    expect(deleted.statusCode).toBe(204);

    svc.delete.mockResolvedValueOnce({ ok: false, error: "not_found" });
    const missing = await app.inject({
      method: "DELETE",
      url: `${URL_}/missing${Q}`,
      headers: ADMIN,
    });
    expect(missing.statusCode).toBe(404);

    svc.delete.mockResolvedValueOnce({ ok: false, error: "has_upcoming_bookings" });
    const blocked = await app.inject({
      method: "DELETE",
      url: `${URL_}/comb-1${Q}`,
      headers: ADMIN,
    });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().detail).toMatch(/cancel those reservations/i);
    expect(blocked.json().code).toBe("combination-has-upcoming");
  });

  // 409, not 404: staff screens show a conflict's own reason and replace a 404's (#14434).
  it("answers a set that cannot be switched back on with the reason", async () => {
    svc.update.mockResolvedValueOnce({ ok: false, error: "tables_unavailable" });
    const res = await app.inject({
      method: "PATCH",
      url: `${URL_}/comb-1${Q}`,
      headers: ADMIN,
      payload: { isActive: true },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().detail).toContain("active floor plan");
    expect(res.json().code).toBe("combination-tables-unavailable");
  });

  it("returns 400 problem+json when Zod refinements fail after schema validation", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${URL_}${Q}`,
      headers: ADMIN,
      payload: { name: "Bad", tableIds: ["t1", "t1"], minSeats: 6, maxSeats: 4 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.json()).toMatchObject({ status: 400, title: "Bad Request" });
    expect(svc.create).not.toHaveBeenCalled();
  });
});
