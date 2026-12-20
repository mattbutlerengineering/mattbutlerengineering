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

import { agentMemoryRoutes } from "./agent-memory.js";
import { createMemoryAgentMemoryRepository } from "../services/agent-memory-repository.js";

const API_PREFIX = "/api";
const BASE = `${API_PREFIX}/gen/memory`;
const AUTH = { authorization: "Bearer tok" };

describe("agentMemoryRoutes", () => {
  let app: FastifyInstance;
  let logs: string[];

  beforeEach(async () => {
    currentUserId = "user-1";
    logs = [];
    const repo = createMemoryAgentMemoryRepository();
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
    await app.register(agentMemoryRoutes, {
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

  it("creates, lists, updates, and deletes memory notes without logging note content", async () => {
    const secretPhrase = "Seat wine regulars near the cellar";
    const created = await app.inject({
      method: "POST",
      url: BASE,
      headers: AUTH,
      payload: { venueId: "venue-1", content: secretPhrase },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as string;

    const listed = await app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().data).toHaveLength(1);

    const updated = await app.inject({
      method: "PATCH",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
      payload: { content: "Seat wine regulars at tables 10-12" },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data.content).toBe("Seat wine regulars at tables 10-12");

    // Cross-user isolation
    currentUserId = "user-2";
    const otherUserDelete = await app.inject({
      method: "DELETE",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(otherUserDelete.statusCode).toBe(404);

    currentUserId = "user-1";
    const deleted = await app.inject({
      method: "DELETE",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(deleted.statusCode).toBe(204);

    expect(logs.join("\n")).not.toContain(secretPhrase);
    expect(logs.join("\n")).not.toContain("tables 10-12");
  });
});
