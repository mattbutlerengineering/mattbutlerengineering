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

import { chatHandoffRoutes } from "./chat-handoffs.js";
import { createMemoryChatHandoffRepository } from "../services/chat-handoff-repository.js";

const API_PREFIX = "/api";
const BASE = `${API_PREFIX}/gen/handoffs`;
const AUTH = { authorization: "Bearer tok" };

describe("chatHandoffRoutes (#12606, #12857)", () => {
  let app: FastifyInstance;
  let logs: string[];

  beforeEach(async () => {
    currentUserId = "user-1";
    logs = [];
    const repo = createMemoryChatHandoffRepository();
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
    await app.register(chatHandoffRoutes, {
      repository: repo,
      canAccessVenue: async (_token, venueId) => venueId === "venue-1",
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it.each([
    { method: "GET", url: BASE, payload: undefined },
    { method: "POST", url: BASE, payload: {} },
    { method: "PATCH", url: `${BASE}/ho_1`, payload: {} },
  ] as const)(
    "answers 401, not 400, to an unauthenticated $method with invalid input (#14670)",
    async ({ method, url, payload }) => {
      currentUserId = undefined;
      const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
      expect(res.statusCode).toBe(401);
    }
  );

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

  it("creates, lists, claims, and resolves handoffs without logging private text", async () => {
    const secretSummary = "VIP party of 10 arriving late with nut allergy";
    const created = await app.inject({
      method: "POST",
      url: BASE,
      headers: AUTH,
      payload: {
        venueId: "venue-1",
        recipientId: "user-2",
        recipientLabel: "Sam",
        reason: "Shift change",
        summary: secretSummary,
        suggestedNextStep: "Confirm table 14 hold",
        note: "Guest prefers quiet corner",
        pendingActions: ["Hold table 14"],
      },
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

    currentUserId = "user-2";
    const claimed = await app.inject({
      method: "PATCH",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
      payload: { action: "claim" },
    });
    expect(claimed.statusCode).toBe(200);
    expect(claimed.json().data).toMatchObject({ status: "claimed", claimedByUserId: "user-2" });

    const resolved = await app.inject({
      method: "PATCH",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
      payload: { action: "resolve" },
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json().data.status).toBe("resolved");

    const openAfter = await app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(openAfter.json().data).toEqual([]);

    const logText = logs.join("\n");
    expect(logText).not.toContain(secretSummary);
    expect(logText).not.toContain("quiet corner");
    expect(logText).not.toContain("Hold table 14");
  });
});
