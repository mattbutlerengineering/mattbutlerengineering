import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueRoleLookup } from "@mbe/auth/fastify";
import {
  AVAILABILITY_CONFIG_PREFIX,
  AvailabilityChangesPageSchema,
  AvailabilityConfigProblemSchema,
  AvailabilityConfigSaveResultSchema,
} from "@mbe/types";
import { buildApp } from "../app.js";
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

const BASE = `${AVAILABILITY_CONFIG_PREFIX}/venue-1/availability/changes`;
const ADMIN = { "x-auth-bypass": "true" };

const svc = { list: vi.fn(), revert: vi.fn() };

async function appWith(options: { venueRoleLookup?: VenueRoleLookup } = {}) {
  const app = await buildApp({
    logger: false,
    services: { availabilityChangesService: svc as never },
    ...options,
  });
  await app.ready();
  return app;
}

const ENTRY = {
  id: "chg-1",
  actorId: "auth0|ana",
  at: "2026-10-25T18:00:00.000Z",
  kind: "config",
  summary: "Availability updated: 1 added, 0 changed, 0 removed",
  affectedFrom: "2026-10-25",
  affectedTo: null,
  notifiedGuests: false,
  revertedById: null,
  revertible: true,
};

describe("availability history routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One app per describe: the service is an injected mock reset per test, and
  // the global rate-limit bucket is rotated per test (perTestClientIp). Tests
  // that need a role lookup baked in build their own with appWith(options).
  let nextTest: () => void;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await appWith();
    ({ nextTest } = perTestClientIp(app));
  });

  beforeEach(() => {
    nextTest();
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  describe("GET /changes", () => {
    it("returns a page, passing the filters and paging defaults", async () => {
      svc.list.mockResolvedValueOnce({ total: 1, offset: 0, items: [ENTRY] });

      const res = await app.inject({
        method: "GET",
        url: `${BASE}?from=2026-10-01&actorId=auth0%7Cana&kind=config`,
        headers: ADMIN,
      });

      expect(res.statusCode).toBe(200);
      expect(AvailabilityChangesPageSchema.parse(res.json().data).items).toEqual([ENTRY]);
      expect(svc.list).toHaveBeenCalledWith("venue-1", {
        from: "2026-10-01",
        actorId: "auth0|ana",
        kind: "config",
        limit: 25,
        offset: 0,
      });
    });

    it("keeps the undoable change on the page through response serialization (#8120)", async () => {
      const undoable = {
        id: "chg-7",
        actorId: "auth0|ana",
        at: "2026-10-25T17:00:00.000Z",
        kind: "reopen",
        summary: "Closure reopened (2026-12-24)",
      };
      svc.list.mockResolvedValueOnce({ total: 2, offset: 0, items: [ENTRY], undoable });

      const res = await app.inject({ method: "GET", url: `${BASE}?limit=1`, headers: ADMIN });

      expect(res.json().data.undoable).toEqual(undoable);
    });

    it("keeps each entry's and the undoable change's code and data through response serialization (#8105)", async () => {
      const detail = { code: "tonight_block_tables", tables: 2 };
      const entry = { ...ENTRY, detail };
      const undoable = {
        id: "chg-1",
        actorId: "auth0|ana",
        at: "2026-10-25T18:00:00.000Z",
        kind: "tonight",
        summary: "Tonight: 2 table(s) blocked",
        detail,
      };
      svc.list.mockResolvedValueOnce({ total: 1, offset: 0, items: [entry], undoable });

      const res = await app.inject({ method: "GET", url: BASE, headers: ADMIN });

      expect(res.json().data.items[0].detail).toEqual(detail);
      expect(res.json().data.undoable.detail).toEqual(detail);
    });

    it("answers a null undoable when the newest change cannot be undone", async () => {
      svc.list.mockResolvedValueOnce({ total: 1, offset: 0, items: [ENTRY], undoable: null });

      const res = await app.inject({ method: "GET", url: BASE, headers: ADMIN });

      expect(res.json().data).toHaveProperty("undoable", null);
    });

    it("404s for an unknown venue and 400s a bad date", async () => {
      svc.list.mockResolvedValueOnce(null);
      expect((await app.inject({ method: "GET", url: BASE, headers: ADMIN })).statusCode).toBe(404);
      const bad = await app.inject({ method: "GET", url: `${BASE}?from=nope`, headers: ADMIN });
      expect(bad.statusCode).toBe(400);
    });

    it("401s without auth", async () => {
      expect((await app.inject({ method: "GET", url: BASE })).statusCode).toBe(401);
      expect(svc.list).not.toHaveBeenCalled();
    });
  });

  describe("POST /changes/:changeId/revert", () => {
    const post = (target: FastifyInstance, headers: Record<string, string> = ADMIN) =>
      target.inject({
        method: "POST",
        url: `${BASE}/chg-1/revert`,
        headers,
        payload: { expectedVersion: 4 },
      });

    it("reverts and returns the new version and the revert's change id", async () => {
      svc.revert.mockResolvedValueOnce({ kind: "saved", version: 5, changeId: "chg-2" });

      const res = await post(app);

      expect(res.statusCode).toBe(200);
      expect(AvailabilityConfigSaveResultSchema.parse(res.json().data)).toEqual({
        version: 5,
        changeId: "chg-2",
      });
      expect(svc.revert).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-1", changeId: "chg-1", expectedVersion: 4 })
      );
    });

    it.each([
      ["guests_notified", "guests-notified"],
      ["already_reverted", "already-reverted"],
      ["superseded", "superseded"],
      ["not_revertable", "not-revertable"],
    ])("answers a %s refusal with 409 %s", async (reason, code) => {
      svc.revert.mockResolvedValueOnce({ kind: "refused", reason });

      const res = await post(app);

      expect(res.statusCode).toBe(409);
      expect(AvailabilityConfigProblemSchema.parse(res.json()).code).toBe(code);
    });

    it("answers a stale version with 409 version-conflict", async () => {
      svc.revert.mockResolvedValueOnce({ kind: "version_conflict", winningChange: null });
      const res = await post(app);
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe("version-conflict");
    });

    it("keeps the winning change's code and data through response serialization (#8105)", async () => {
      const winningChange = {
        id: "chg-9",
        actorId: "auth0|ana",
        at: "2026-10-25T18:42:00.000Z",
        kind: "closure",
        summary: "Closure saved for 2026-12-24: 2 cancelled, 0 moved, 1 kept",
        detail: {
          code: "closure_saved",
          startsOn: "2026-12-24",
          endsOn: null,
          cancelled: 2,
          moved: 0,
          kept: 1,
        },
      };
      svc.revert.mockResolvedValueOnce({ kind: "version_conflict", winningChange });
      const res = await post(app);
      expect(res.statusCode).toBe(409);
      expect(res.json().winningChange).toEqual(winningChange);
    });

    it("carries currentVersion and changesSince on a stale version, like closures (#9680)", async () => {
      const changesSince = { total: 3, changes: [] };
      svc.revert.mockResolvedValueOnce({
        kind: "version_conflict",
        winningChange: null,
        currentVersion: 7,
        changesSince,
      });
      const res = await post(app);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        code: "version-conflict",
        currentVersion: 7,
        changesSince,
      });
    });

    it("answers bookings the revert would strand with 409 stranded-bookings", async () => {
      const reservations = [
        { id: "res-1", startTime: "2026-11-07T06:30:00.000Z", partySize: 2, reason: "closed" },
      ];
      svc.revert.mockResolvedValueOnce({ kind: "stranded", reservations });
      const res = await post(app);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: "stranded-bookings", reservations });
    });

    it("answers an inverse that no longer validates with 422, an unknown change with 404", async () => {
      svc.revert.mockResolvedValueOnce({ kind: "invalid", issues: [] });
      expect((await post(app)).statusCode).toBe(422);
      svc.revert.mockResolvedValueOnce({ kind: "change_not_found" });
      expect((await post(app)).statusCode).toBe(404);
      svc.revert.mockResolvedValueOnce({ kind: "not_found" });
      expect((await post(app)).statusCode).toBe(404);
    });

    it("rejects a malformed body before the store", async () => {
      const res = await app.inject({
        method: "POST",
        url: `${BASE}/chg-1/revert`,
        headers: ADMIN,
        payload: {},
      });
      expect(res.statusCode).toBe(400);
      expect(svc.revert).not.toHaveBeenCalled();
    });

    it("refuses a staff (Host) member with 403", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: {
          sub: "auth0|host",
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          permissions: [],
        },
        protectedHeader: { alg: "RS256" },
      } as never);
      const scoped = await appWith({ venueRoleLookup: vi.fn(async () => "staff" as const) });

      const res = await post(scoped, { authorization: "Bearer host" });

      expect(res.statusCode).toBe(403);
      expect(svc.revert).not.toHaveBeenCalled();
      await scoped.close();
    });

    it("returns 401 without auth even when body is missing", async () => {
      expect((await app.inject({ method: "POST", url: `${BASE}/chg-1/revert` })).statusCode).toBe(
        401
      );
      expect(
        (await app.inject({ method: "GET", url: `${BASE}?limit=not-a-number` })).statusCode
      ).toBe(401);
      expect(svc.revert).not.toHaveBeenCalled();
      expect(svc.list).not.toHaveBeenCalled();
    });
  });
});
