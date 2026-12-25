import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { InvalidActivityCursorError, InvalidActivityFilterError } from "../services/activity.js";

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

const mockListActivity = vi.fn();

describe("GET /api/venues/activity", () => {
  const originalEnv = process.env;
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env = {
      ...originalEnv,
      AUTH_AUTHORITY: "https://test.auth0.com",
      AUTH_AUDIENCE: "https://api.example.com",
      AUTH_BYPASS_IN_TESTS: "true",
    };
    app = await buildApp({
      logger: false,
      services: {
        activityService: { list: mockListActivity },
      },
    });
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
    process.env = originalEnv;
  });

  it("returns 400 when neither venueGroupId nor venueId is provided", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/venues/activity",
      headers: { "x-auth-bypass": "true" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toContain("venueGroupId or venueId");
  });

  it("returns 400 on InvalidActivityCursorError and InvalidActivityFilterError", async () => {
    mockListActivity.mockRejectedValueOnce(new InvalidActivityCursorError());
    const badCursor = await app.inject({
      method: "GET",
      url: "/api/venues/activity?venueId=v1&cursor=bad",
      headers: { "x-auth-bypass": "true" },
    });
    expect(badCursor.statusCode).toBe(400);

    mockListActivity.mockRejectedValueOnce(new InvalidActivityFilterError("Invalid category"));
    const badFilter = await app.inject({
      method: "GET",
      url: "/api/venues/activity?venueId=v1&categories=nope",
      headers: { "x-auth-bypass": "true" },
    });
    expect(badFilter.statusCode).toBe(400);
  });

  it("maps forbidden and not_found outcomes to 403 and 404 Problem Details", async () => {
    mockListActivity.mockResolvedValueOnce({ kind: "forbidden" });
    const forbidden = await app.inject({
      method: "GET",
      url: "/api/venues/activity?venueGroupId=group-1",
      headers: { "x-auth-bypass": "true" },
    });
    expect(forbidden.statusCode).toBe(403);

    mockListActivity.mockResolvedValueOnce({ kind: "not_found" });
    const notFound = await app.inject({
      method: "GET",
      url: "/api/venues/activity?venueGroupId=group-missing",
      headers: { "x-auth-bypass": "true" },
    });
    expect(notFound.statusCode).toBe(404);
  });

  it("returns 200 with timeline page payload and forwards filters to activityService", async () => {
    const payload = {
      items: [
        {
          id: "availability:chg-1",
          category: "availability",
          kind: "closure",
          occurredAt: "2026-12-25T20:00:00.000Z",
          venueId: "venue-a",
          venueName: "Bistro Alpha",
          actorType: "staff",
          actorId: "staff-1",
          actorName: "Sam",
          actedVia: null,
          summary: "Closed patio for rain",
          detail: {
            availabilityChangeId: "chg-1",
            serviceDate: "2026-12-25",
            notifiedGuests: true,
            reverted: false,
          },
        },
      ],
      nextCursor: null,
      venues: [{ id: "venue-a", name: "Bistro Alpha" }],
      venueGroup: { id: "group-1", name: "Alpha Group" },
    };
    mockListActivity.mockResolvedValueOnce({ kind: "ok", data: payload });

    const res = await app.inject({
      method: "GET",
      url: "/api/venues/activity?venueGroupId=group-1&categories=availability&actorType=staff&q=patio&limit=10",
      headers: { "x-auth-bypass": "true" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(payload);
    expect(mockListActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        venueGroupId: "group-1",
        categories: "availability",
        actorType: "staff",
        q: "patio",
        limit: 10,
        isAdmin: true,
      })
    );
  });
});
