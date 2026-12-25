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

import { venueKnowledgeRoutes } from "./venue-knowledge.js";
import { createMemoryVenueKnowledgeRepository } from "../services/venue-knowledge.js";

const API_PREFIX = "/api";
const BASE = `${API_PREFIX}/gen/knowledge`;
const AUTH = { authorization: "Bearer tok" };

describe("venueKnowledgeRoutes (#12946)", () => {
  let app: FastifyInstance;
  let logs: string[];

  beforeEach(async () => {
    currentUserId = "user-1";
    logs = [];
    const repo = createMemoryVenueKnowledgeRepository();
    app = Fastify({
      logger: {
        level: "trace",
        stream: {
          write: (line: string) => {
            logs.push(line);
          },
        },
      },
    });
    await app.register(rateLimit, { global: false });
    await app.register(venueKnowledgeRoutes, {
      repository: repo,
      canAccessVenue: async (_token, venueId) => venueId === "venue-1",
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it("returns 401 without authentication", async () => {
    currentUserId = undefined;
    const res = await app.inject({ method: "GET", url: `${BASE}?venueId=venue-1` });
    expect(res.statusCode).toBe(401);
  });

  it("returns bare 404 when caller cannot access the venue", async () => {
    const res = await app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-other`,
      headers: AUTH,
    });
    expect(res.statusCode).toBe(404);
    expect(res.body).toBe("");
  });

  it("creates, lists, searches, updates, pins, and deletes entries without logging sensitive content", async () => {
    const secretContent = "Corkage is $35 per 750ml bottle; waive for wine club members.";
    const created = await app.inject({
      method: "POST",
      url: BASE,
      headers: AUTH,
      payload: {
        venueId: "venue-1",
        audience: "guest_public",
        category: "policy",
        title: "Corkage policy",
        content: secretContent,
        pinned: false,
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as string;
    expect(created.json().data.createdBySub).toBe("user-1");

    // Add a staff-only entry and verify audience filter excludes it
    await app.inject({
      method: "POST",
      url: BASE,
      headers: AUTH,
      payload: {
        venueId: "venue-1",
        audience: "staff_only",
        category: "playbook",
        title: "Corkage comp code",
        content: "Use manager override code ZQX-OVERRIDE for wine club corkage.",
      },
    });

    const publicOnly = await app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-1&audience=guest_public&q=corkage`,
      headers: AUTH,
    });
    expect(publicOnly.statusCode).toBe(200);
    expect(publicOnly.json().data).toHaveLength(1);
    expect(publicOnly.json().data[0].id).toBe(id);

    const updated = await app.inject({
      method: "PATCH",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
      payload: { pinned: true, content: "Corkage is $40 per bottle." },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data.pinned).toBe(true);
    expect(updated.json().data.content).toBe("Corkage is $40 per bottle.");

    const deleted = await app.inject({
      method: "DELETE",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(deleted.statusCode).toBe(204);

    const allLogs = logs.join("\n");
    expect(allLogs).not.toContain(secretContent);
    // Letters only: a timing such as 0.4293849999999111 matched a numeric code (#13883).
    expect(allLogs).not.toContain("ZQX-OVERRIDE");
  });
});
