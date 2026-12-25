import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import type { VenueRole, VenueRoleLookup } from "@mbe/auth/fastify";
import { buildApp } from "../app.js";
import type { DomainServices } from "../services/domain-services.js";
import type { GuestExportRecord } from "../services/guest-export.js";

// Domain services are injected via buildApp({ services }); only the export read is exercised.
const guestService = {
  exportBatches: vi.fn(),
} as unknown as DomainServices["guestService"];

const venueService = { getById: vi.fn() } as unknown as DomainServices["venueService"];

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("../services/resolve-venue.js", () => ({
  resolveVenueId: vi.fn().mockResolvedValue("venue-1"),
}));

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn(),
}));

import { jwtVerify } from "jose";
import { guestsEndpoints } from "@mbe/types";

const EXPORT_PATH = guestsEndpoints.export.path;
const URL = `${EXPORT_PATH}?venueId=venue-1&format=csv`;

function guest(overrides: Partial<GuestExportRecord> = {}): GuestExportRecord {
  return {
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: null,
    visitCount: 3,
    noShowCount: 0,
    lastVisit: null,
    lifetimeSpend: null,
    tags: null,
    dietaryRestrictions: null,
    communicationPreference: "both",
    unsubscribed: false,
    ...overrides,
  };
}

function batches(...lists: GuestExportRecord[][]): AsyncGenerator<GuestExportRecord[]> {
  return (async function* () {
    for (const list of lists) yield list;
  })();
}

describe("GET /api/v1/guests/export (#13704)", () => {
  let app: FastifyInstance;
  let role: VenueRole | null = null;
  const originalEnv = process.env;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
    };
    const venueRoleLookup: VenueRoleLookup = async () => role;
    app = await buildApp({
      logger: false,
      venueRoleLookup,
      services: { guestService, venueService },
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.mocked(jwtVerify).mockResolvedValue({
      payload: {
        sub: "auth0|operator",
        iss: "https://test.auth0.com/",
        aud: "https://api.example.com",
        permissions: [],
      },
      protectedHeader: { alg: "RS256" },
    } as never);
  });

  afterEach(() => {
    role = null;
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  const get = (url = URL) =>
    app.inject({ method: "GET", url, headers: { authorization: "Bearer token" } });

  it.each(["owner", "manager"] as const)("lets a venue %s download the CSV", async (who) => {
    role = who;
    vi.mocked(guestService.exportBatches).mockReturnValueOnce(batches([guest()]));

    const res = await get();

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="guests-.*\.csv"/);
    expect(res.body.split("\r\n")[0]).toBe(
      "name,email,phone,visitCount,noShowCount,lastVisit,lifetimeSpend,segment,tags,dietaryRestrictions,communicationPreference,marketingOptIn"
    );
    expect(res.body).toContain("Ada Lovelace,ada@example.com");
    expect(res.body).not.toMatch(/guest-\d|cuid/i);
  });

  it("refuses a staff member with 403 and reads nothing", async () => {
    role = "staff";

    const res = await get();

    expect(res.statusCode).toBe(403);
    expect(guestService.exportBatches).not.toHaveBeenCalled();
  });

  it("refuses a non-member with 403 and reads nothing", async () => {
    role = null;

    const res = await get();

    expect(res.statusCode).toBe(403);
    expect(guestService.exportBatches).not.toHaveBeenCalled();
  });

  it("returns a header-only CSV when the venue has no guests", async () => {
    role = "owner";
    vi.mocked(guestService.exportBatches).mockReturnValueOnce(batches());

    const res = await get();

    expect(res.statusCode).toBe(200);
    expect(res.body.split("\r\n").filter(Boolean)).toHaveLength(1);
  });

  it("omits unsubscribed guests when marketingOnly=true", async () => {
    role = "manager";
    vi.mocked(guestService.exportBatches).mockReturnValueOnce(
      batches([guest({ name: "Keep" }), guest({ name: "Drop", unsubscribed: true })])
    );

    const res = await get(`${URL}&marketingOnly=true`);

    expect(res.body).toContain("Keep");
    expect(res.body).not.toContain("Drop");
  });

  it("neutralizes a formula-injection name", async () => {
    role = "owner";
    vi.mocked(guestService.exportBatches).mockReturnValueOnce(
      batches([guest({ name: "=CMD|' /C calc'!A0" })])
    );

    const res = await get();

    expect(res.body).toContain("'=CMD|' /C calc'!A0");
  });

  it("rejects an unknown format with 400", async () => {
    role = "owner";

    const res = await get(`${EXPORT_PATH}?venueId=venue-1&format=xlsx`);

    expect(res.statusCode).toBe(400);
  });
});
