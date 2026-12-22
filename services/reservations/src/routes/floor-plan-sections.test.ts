import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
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

const URL_ = "/api/v1/floor-plan-sections";
const Q = "?venueId=venue-1";
const ADMIN = { "x-auth-bypass": "true" };

const section = {
  id: "sec-1",
  venueId: "venue-1",
  floorPlanId: "fp-1",
  name: "Patio",
  color: "#3366cc",
  displayOrder: 0,
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
};

const svc = {
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  reorder: vi.fn(),
  assignTables: vi.fn(),
};

describe("Floor plan section routes", () => {
  let app: FastifyInstance;
  const originalEnv = process.env;

  // One app per file: the section service is an injected mock reset per test,
  // and the global rate-limit bucket is rotated per test (perTestClientIp). The
  // 403 test builds its own app because its membership lookup is baked in.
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
      services: { floorPlanSectionService: svc as never },
    });
    await app.ready();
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

  it("returns 401 without auth", async () => {
    const res = await app.inject({ method: "GET", url: `${URL_}${Q}` });
    expect(res.statusCode).toBe(401);
    expect(svc.list).not.toHaveBeenCalled();
  });

  it("returns 401 on GET without auth even when venueId is missing", async () => {
    const res = await app.inject({ method: "GET", url: URL_ });
    expect(res.statusCode).toBe(401);
    expect(svc.list).not.toHaveBeenCalled();
  });

  it("returns 401 on POST without auth even when venueId and body are missing", async () => {
    const res = await app.inject({ method: "POST", url: URL_ });
    expect(res.statusCode).toBe(401);
    expect(svc.create).not.toHaveBeenCalled();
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
    const lookup = vi.fn<VenueMembershipLookup>().mockResolvedValue(false);
    const scoped = await buildApp({
      logger: false,
      venueMembershipLookup: lookup,
      services: { floorPlanSectionService: svc as never },
    });
    await scoped.ready();
    const res = await scoped.inject({
      method: "GET",
      url: `${URL_}${Q}`,
      headers: { authorization: "Bearer outsider-token" },
    });
    expect(res.statusCode).toBe(403);
    expect(svc.list).not.toHaveBeenCalled();
    await scoped.close();
  });

  it("requires venueId", async () => {
    const res = await app.inject({ method: "GET", url: URL_, headers: ADMIN });
    expect(res.statusCode).toBe(400);
  });

  it("lists sections, optionally for one floor plan", async () => {
    svc.list.mockResolvedValueOnce([section]);
    const res = await app.inject({
      method: "GET",
      url: `${URL_}${Q}&floorPlanId=fp-1`,
      headers: ADMIN,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toHaveLength(1);
    expect(svc.list).toHaveBeenCalledWith("venue-1", "fp-1");
  });

  it("creates a section scoped to the query venue", async () => {
    svc.create.mockResolvedValueOnce(section);
    const res = await app.inject({
      method: "POST",
      url: `${URL_}${Q}`,
      headers: ADMIN,
      payload: { floorPlanId: "fp-1", name: "Patio", color: "#3366cc" },
    });
    expect(res.statusCode).toBe(201);
    expect(svc.create).toHaveBeenCalledWith("venue-1", {
      floorPlanId: "fp-1",
      name: "Patio",
      color: "#3366cc",
    });
  });

  it("404s a create under a floor plan of another venue, and 400s a bad colour", async () => {
    svc.create.mockResolvedValueOnce(null);
    const res = await app.inject({
      method: "POST",
      url: `${URL_}${Q}`,
      headers: ADMIN,
      payload: { floorPlanId: "other", name: "Patio" },
    });
    expect(res.statusCode).toBe(404);
    const bad = await app.inject({
      method: "POST",
      url: `${URL_}${Q}`,
      headers: ADMIN,
      payload: { floorPlanId: "fp-1", name: "Patio", color: "blue" },
    });
    expect(bad.statusCode).toBe(400);
  });

  it("renames/recolours a section and 404s an unknown one", async () => {
    svc.update.mockResolvedValueOnce(section);
    const ok = await app.inject({
      method: "PATCH",
      url: `${URL_}/sec-1${Q}`,
      headers: ADMIN,
      payload: { name: "Bar" },
    });
    expect(ok.statusCode).toBe(200);
    expect(svc.update).toHaveBeenCalledWith("venue-1", "sec-1", { name: "Bar" });
    svc.update.mockResolvedValueOnce(null);
    const missing = await app.inject({
      method: "PATCH",
      url: `${URL_}/nope${Q}`,
      headers: ADMIN,
      payload: { name: "Bar" },
    });
    expect(missing.statusCode).toBe(404);
  });

  it("passes a floor material through the body schema, and rejects one outside the enum", async () => {
    // The body JSON schema is what decides this: a property it does not declare
    // is silently stripped by Fastify, which would make the material unsavable.
    svc.update.mockResolvedValueOnce({ ...section, floorMaterial: "hardwood" });
    const set = await app.inject({
      method: "PATCH",
      url: `${URL_}/sec-1${Q}`,
      headers: ADMIN,
      payload: { floorMaterial: "hardwood" },
    });
    expect(set.statusCode).toBe(200);
    expect(svc.update).toHaveBeenCalledWith("venue-1", "sec-1", { floorMaterial: "hardwood" });

    svc.update.mockResolvedValueOnce({ ...section, floorMaterial: null });
    const cleared = await app.inject({
      method: "PATCH",
      url: `${URL_}/sec-1${Q}`,
      headers: ADMIN,
      payload: { floorMaterial: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(svc.update).toHaveBeenLastCalledWith("venue-1", "sec-1", { floorMaterial: null });

    const rejected = await app.inject({
      method: "PATCH",
      url: `${URL_}/sec-1${Q}`,
      headers: ADMIN,
      payload: { floorMaterial: "lava" },
    });
    expect(rejected.statusCode).toBe(400);
  });

  it("deletes a section (204) and 404s an unknown one", async () => {
    svc.delete.mockResolvedValueOnce(true);
    expect(
      (await app.inject({ method: "DELETE", url: `${URL_}/sec-1${Q}`, headers: ADMIN })).statusCode
    ).toBe(204);
    expect(svc.delete).toHaveBeenCalledWith("venue-1", "sec-1", {
      actorId: expect.any(String),
      actorName: expect.toBeOneOf([null, expect.any(String)]),
    });
    svc.delete.mockResolvedValueOnce(false);
    expect(
      (await app.inject({ method: "DELETE", url: `${URL_}/nope${Q}`, headers: ADMIN })).statusCode
    ).toBe(404);
  });

  it("reorders sections and 404s a foreign id", async () => {
    svc.reorder.mockResolvedValueOnce([section]);
    const ok = await app.inject({
      method: "PUT",
      url: `${URL_}/order${Q}`,
      headers: ADMIN,
      payload: { floorPlanId: "fp-1", ids: ["sec-1"] },
    });
    expect(ok.statusCode).toBe(200);
    expect(svc.reorder).toHaveBeenCalledWith("venue-1", "fp-1", ["sec-1"]);
    svc.reorder.mockResolvedValueOnce(null);
    const bad = await app.inject({
      method: "PUT",
      url: `${URL_}/order${Q}`,
      headers: ADMIN,
      payload: { floorPlanId: "fp-1", ids: ["foreign"] },
    });
    expect(bad.statusCode).toBe(404);
  });

  it("assigns tables to a section and 404s when the section or a table is not found", async () => {
    svc.assignTables.mockResolvedValueOnce([]);
    const ok = await app.inject({
      method: "PUT",
      url: `${URL_}/sec-1/tables${Q}`,
      headers: ADMIN,
      payload: { tableIds: ["t1"] },
    });
    expect(ok.statusCode).toBe(200);
    expect(svc.assignTables).toHaveBeenCalledWith("venue-1", "sec-1", ["t1"]);
    svc.assignTables.mockResolvedValueOnce(null);
    const bad = await app.inject({
      method: "PUT",
      url: `${URL_}/sec-1/tables${Q}`,
      headers: ADMIN,
      payload: { tableIds: ["foreign"] },
    });
    expect(bad.statusCode).toBe(404);
  });

  // Wire-contract pins for the move onto typed endpoint definitions (#9657):
  // exact bodies (key order included), so a serializer or status change cannot
  // pass unnoticed.
  describe("wire contract", () => {
    /** A section in the key order `mapSection` emits (the service's real output). */
    const sectionWith = (floorMaterial: string | null) => {
      const { createdAt, updatedAt, ...head } = section;
      return { ...head, floorMaterial, createdAt, updatedAt };
    };
    const fullSection = sectionWith("hardwood");
    const table = {
      id: "t1",
      name: "T1",
      tableNumber: "1",
      capacity: 4,
      minCovers: 1,
      maxCovers: null,
      location: null,
      isActive: true,
      priority: 0,
      status: "AVAILABLE",
      venueId: "venue-1",
      floorPlanId: "fp-1",
      sectionId: "sec-1",
      shapeMetadata: {
        x: 10,
        y: 20,
        width: 60,
        height: 40,
        rotation: 90,
        shape: "rectangle",
        color: "#112233",
      },
      createdAt: "2026-10-22T00:00:00.000Z",
      updatedAt: "2026-10-22T00:00:00.000Z",
    };

    it("lists sections as the exact JSON body, with a set and an unset floor material", async () => {
      svc.list.mockResolvedValueOnce([fullSection, sectionWith(null)]);

      const res = await app.inject({ method: "GET", url: `${URL_}${Q}`, headers: ADMIN });

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toBe("application/json; charset=utf-8");
      expect(res.body).toBe(JSON.stringify({ data: [fullSection, sectionWith(null)] }));
      expect(svc.list).toHaveBeenCalledWith("venue-1", undefined);
    });

    it("answers create (201), update and reorder with the exact section bodies", async () => {
      svc.create.mockResolvedValueOnce(fullSection);
      svc.update.mockResolvedValueOnce(section);
      svc.reorder.mockResolvedValueOnce([fullSection, section]);

      const created = await app.inject({
        method: "POST",
        url: `${URL_}${Q}`,
        headers: ADMIN,
        payload: { floorPlanId: "fp-1", name: "Patio" },
      });
      const updated = await app.inject({
        method: "PATCH",
        url: `${URL_}/sec-1${Q}`,
        headers: ADMIN,
        payload: { color: "#3366cc" },
      });
      const reordered = await app.inject({
        method: "PUT",
        url: `${URL_}/order${Q}`,
        headers: ADMIN,
        payload: { floorPlanId: "fp-1", ids: ["sec-1", "sec-2"] },
      });

      expect(created.statusCode).toBe(201);
      expect(created.body).toBe(JSON.stringify({ data: fullSection }));
      expect(updated.statusCode).toBe(200);
      expect(updated.body).toBe(JSON.stringify({ data: section }));
      expect(reordered.statusCode).toBe(200);
      expect(reordered.body).toBe(JSON.stringify({ data: [fullSection, section] }));
    });

    it("answers a table assignment with the exact table bodies", async () => {
      const bare = { ...table, id: "t2", sectionId: null, shapeMetadata: null };
      svc.assignTables.mockResolvedValueOnce([table, bare]);

      const res = await app.inject({
        method: "PUT",
        url: `${URL_}/sec-1/tables${Q}`,
        headers: ADMIN,
        payload: { tableIds: ["t1", "t2"] },
      });

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe(JSON.stringify({ data: [table, bare] }));
    });

    it("passes unknown body keys through to the service", async () => {
      svc.create.mockResolvedValueOnce(section);

      await app.inject({
        method: "POST",
        url: `${URL_}${Q}`,
        headers: ADMIN,
        payload: { floorPlanId: "fp-1", name: "Patio", extra: 1 },
      });

      expect(svc.create.mock.calls[0]).toMatchInlineSnapshot(`
        [
          "venue-1",
          {
            "extra": 1,
            "floorPlanId": "fp-1",
            "name": "Patio",
          },
        ]
      `);
    });

    it("answers an empty 204 on delete", async () => {
      svc.delete.mockResolvedValueOnce(true);

      const res = await app.inject({ method: "DELETE", url: `${URL_}/sec-1${Q}`, headers: ADMIN });

      expect(res.statusCode).toBe(204);
      expect(res.body).toBe("");
    });

    it("answers the 400 problem body for a missing venueId", async () => {
      const res = await app.inject({ method: "GET", url: URL_, headers: ADMIN });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "Validation failed: 'venueId' must have required property 'venueId'",
          "details": {
            "validation": [
              {
                "instancePath": "",
                "keyword": "required",
                "message": "must have required property 'venueId'",
                "params": {
                  "missingProperty": "venueId",
                },
                "schemaPath": "#/required",
              },
            ],
          },
          "instance": "/api/v1/floor-plan-sections",
          "status": 400,
          "title": "Bad Request",
          "type": "about:blank",
        }
      `);
    });

    it("answers the 401 problem body", async () => {
      const res = await app.inject({ method: "DELETE", url: `${URL_}/sec-1${Q}` });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "Missing or invalid authorization header",
          "status": 401,
          "title": "Unauthorized",
          "type": "about:blank",
        }
      `);
      expect(svc.delete).not.toHaveBeenCalled();
    });

    it("answers the 403 problem body to a non-member", async () => {
      vi.mocked(jwtVerify).mockResolvedValueOnce({
        payload: {
          sub: "auth0|outsider",
          iss: "https://test.auth0.com/",
          aud: "https://api.example.com",
          permissions: [],
        },
        protectedHeader: { alg: "RS256" },
      } as never);
      const scoped = await buildApp({
        logger: false,
        venueMembershipLookup: vi.fn<VenueMembershipLookup>().mockResolvedValue(false),
        services: { floorPlanSectionService: svc as never },
      });
      await scoped.ready();

      const res = await scoped.inject({
        method: "PUT",
        url: `${URL_}/sec-1/tables${Q}`,
        headers: { authorization: "Bearer outsider-token" },
        payload: { tableIds: [] },
      });
      await scoped.close();

      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchInlineSnapshot(`
        {
          "detail": "You do not have access to this venue",
          "status": 403,
          "title": "Forbidden",
          "type": "about:blank",
        }
      `);
      expect(svc.assignTables).not.toHaveBeenCalled();
    });

    it("answers each route's 404 problem body", async () => {
      svc.create.mockResolvedValueOnce(null);
      svc.update.mockResolvedValueOnce(null);
      svc.delete.mockResolvedValueOnce(false);
      svc.reorder.mockResolvedValueOnce(null);
      svc.assignTables.mockResolvedValueOnce(null);

      const responses = await Promise.all([
        app.inject({
          method: "POST",
          url: `${URL_}${Q}`,
          headers: ADMIN,
          payload: { floorPlanId: "other", name: "Patio" },
        }),
        app.inject({
          method: "PATCH",
          url: `${URL_}/nope${Q}`,
          headers: ADMIN,
          payload: { name: "Bar" },
        }),
        app.inject({ method: "DELETE", url: `${URL_}/nope${Q}`, headers: ADMIN }),
        app.inject({
          method: "PUT",
          url: `${URL_}/order${Q}`,
          headers: ADMIN,
          payload: { floorPlanId: "fp-1", ids: ["foreign"] },
        }),
        app.inject({
          method: "PUT",
          url: `${URL_}/nope/tables${Q}`,
          headers: ADMIN,
          payload: { tableIds: ["t1"] },
        }),
      ]);

      expect(responses.map((res) => [res.statusCode, res.json()])).toMatchInlineSnapshot(`
        [
          [
            404,
            {
              "detail": "Floor plan not found",
              "status": 404,
              "title": "Not Found",
              "type": "about:blank",
            },
          ],
          [
            404,
            {
              "detail": "Floor plan section not found",
              "status": 404,
              "title": "Not Found",
              "type": "about:blank",
            },
          ],
          [
            404,
            {
              "detail": "Floor plan section not found",
              "status": 404,
              "title": "Not Found",
              "type": "about:blank",
            },
          ],
          [
            404,
            {
              "detail": "Floor plan section not found",
              "status": 404,
              "title": "Not Found",
              "type": "about:blank",
            },
          ],
          [
            404,
            {
              "detail": "Section or table not found in this floor plan",
              "status": 404,
              "title": "Not Found",
              "type": "about:blank",
            },
          ],
        ]
      `);
    });
  });
});
