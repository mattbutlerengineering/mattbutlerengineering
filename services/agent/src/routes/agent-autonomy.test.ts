import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";

let currentUserId: string | undefined = "user-1";

vi.mock("@mbe/auth/fastify", () => ({
  requireAuth: vi.fn(
    async (
      req: { user?: { id: string } },
      reply: { code: (c: number) => { send: (b?: unknown) => unknown } }
    ) => {
      if (!currentUserId) {
        return reply.code(401).send({
          type: "about:blank",
          title: "Unauthorized",
          status: 401,
          detail: "Authentication required",
        });
      }
      req.user = { id: currentUserId };
    }
  ),
}));

import { agentAutonomyRoutes } from "./agent-autonomy.js";
import { createMemoryAgentAutonomyRepository } from "../services/agent-autonomy-repository.js";

const API_PREFIX = "/api";
const BASE = `${API_PREFIX}/gen/autonomy`;
const AUTH = { authorization: "Bearer tok" };

describe("agentAutonomyRoutes (#12056)", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    currentUserId = "user-1";
    const repo = createMemoryAgentAutonomyRepository();
    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: false });
    await app.register(agentAutonomyRoutes, {
      repository: repo,
      canAccessVenue: async (_token, venueId) => venueId === "venue-1",
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns 401 unauthenticated and bare 404 for inaccessible venue", async () => {
    currentUserId = undefined;
    expect((await app.inject({ method: "GET", url: `${BASE}?venueId=venue-1` })).statusCode).toBe(
      401
    );

    currentUserId = "user-1";
    const denied = await app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-other`,
      headers: AUTH,
    });
    expect(denied.statusCode).toBe(404);
    expect(denied.body).toBe("");
  });

  it("defaults every task category to confirm and persists live updates", async () => {
    const initial = await app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json().data).toEqual({
      reservations: "confirm",
      availability: "confirm",
      menus: "confirm",
      guests: "confirm",
      settings: "confirm",
    });

    const updated = await app.inject({
      method: "PUT",
      url: BASE,
      headers: AUTH,
      payload: {
        venueId: "venue-1",
        settings: { menus: "observe", guests: "propose" },
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data).toEqual({
      reservations: "confirm",
      availability: "confirm",
      menus: "observe",
      guests: "propose",
      settings: "confirm",
    });
  });

  it("rejects deferred autonomous tier with RFC 7807 422", async () => {
    const rejected = await app.inject({
      method: "PUT",
      url: BASE,
      headers: AUTH,
      payload: {
        venueId: "venue-1",
        settings: { reservations: "autonomous" },
      },
    });
    expect(rejected.statusCode).toBe(422);
    expect(rejected.json()).toMatchObject({ status: 422, title: "Unprocessable Entity" });
  });
});
