import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";

let currentUserId = "user-1";

vi.mock("@mbe/auth/fastify", () => ({
  requireAuth: vi.fn(async (req: { user?: { id: string } }) => {
    req.user = { id: currentUserId };
  }),
}));

import { chatConversationRoutes } from "./chat-conversations.js";
import { createMemoryChatConversationRepository } from "../services/chat-conversation-repository.js";

const BASE = "/api/gen/conversations";
const AUTH = { authorization: "Bearer tok" };

async function build(
  canAccessVenue = async (_t: string | null, v: string) => v === "venue-1",
  isVenueOwner: (token: string | null, venueId: string) => Promise<boolean> = async () => false
) {
  const repo = createMemoryChatConversationRepository();
  const logs: unknown[] = [];
  const app = Fastify({
    logger: {
      level: "trace",
      stream: { write: (line: string) => logs.push(line) },
    },
  });
  await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
  await app.register(chatConversationRoutes, { repository: repo, canAccessVenue, isVenueOwner });
  await app.ready();
  return { app, repo, logs };
}

async function create(app: FastifyInstance, venueId = "venue-1") {
  const res = await app.inject({ method: "POST", url: BASE, headers: AUTH, payload: { venueId } });
  return res.json<{ data: { id: string } }>().data.id;
}

const put = (app: FastifyInstance, id: string, key: string, payload: object) =>
  app.inject({
    method: "PUT",
    url: `${BASE}/${id}/messages/${key}`,
    headers: AUTH,
    payload: { venueId: "venue-1", ...payload },
  });

describe("chat conversation routes", () => {
  let ctx: Awaited<ReturnType<typeof build>>;
  beforeEach(async () => {
    currentUserId = "user-1";
    ctx = await build();
  });
  afterEach(async () => {
    await ctx.app.close();
  });

  it("creates, appends, lists and reads for the author", async () => {
    const id = await create(ctx.app);
    const res = await put(ctx.app, id, "k1", {
      role: "user",
      content: "  Table for four tonight?  ",
    });
    expect(res.statusCode).toBe(200);
    const list = await ctx.app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-1`,
      headers: AUTH,
    });
    const items = list.json<{ data: { id: string; title: string }[] }>().data;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id, title: "Table for four tonight?" });
    expect(JSON.stringify(items[0])).not.toContain("content");
    const read = await ctx.app.inject({
      method: "GET",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(read.json().data.messages).toHaveLength(1);
  });

  it("caps the title at 60 characters", async () => {
    const id = await create(ctx.app);
    await put(ctx.app, id, "k1", { role: "user", content: "x".repeat(200) });
    const list = await ctx.app.inject({
      method: "GET",
      url: `${BASE}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(list.json().data[0].title).toHaveLength(60);
  });

  it("stores one row for the same idempotency key, last write wins", async () => {
    const id = await create(ctx.app);
    await put(ctx.app, id, "k1", { role: "assistant", content: "one" });
    await put(ctx.app, id, "k1", { role: "assistant", content: "two" });
    const read = await ctx.app.inject({
      method: "GET",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    const messages = read.json().data.messages;
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toBe("two");
  });

  it("does not duplicate or reorder positions under concurrent appends", async () => {
    const id = await create(ctx.app);
    await Promise.all(
      ["a", "b", "c", "d", "e"].map((k) => put(ctx.app, id, k, { role: "user", content: k }))
    );
    const read = await ctx.app.inject({
      method: "GET",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    const positions = read.json().data.messages.map((m: { position: number }) => m.position);
    expect([...positions].sort((x: number, y: number) => x - y)).toEqual([0, 1, 2, 3, 4]);
  });

  describe("isolation: 404 with an empty body", () => {
    it("for another user, another venue and an unknown id on every route", async () => {
      const id = await create(ctx.app);
      await put(ctx.app, id, "k1", { role: "user", content: "hi" });
      const routes: [string, string, object?][] = [
        ["GET", `${BASE}/${id}?venueId=venue-1`],
        ["PUT", `${BASE}/${id}/messages/k1`, { venueId: "venue-1", role: "user", content: "x" }],
        ["PATCH", `${BASE}/${id}/messages/k1/proposal`, { venueId: "venue-1", state: "confirmed" }],
        ["DELETE", `${BASE}/${id}?venueId=venue-1`],
      ];
      currentUserId = "user-2";
      for (const [method, url, payload] of routes) {
        const res = await ctx.app.inject({ method: method as "GET", url, headers: AUTH, payload });
        expect([method, res.statusCode, res.body]).toEqual([method, 404, ""]);
      }
      currentUserId = "user-1";
      const other = await ctx.app.inject({
        method: "GET",
        url: `${BASE}/${id}?venueId=venue-2`,
        headers: AUTH,
      });
      expect([other.statusCode, other.body]).toEqual([404, ""]);
      const unknown = await ctx.app.inject({
        method: "DELETE",
        url: `${BASE}/nope?venueId=venue-1`,
        headers: AUTH,
      });
      expect([unknown.statusCode, unknown.body]).toEqual([404, ""]);
    });

    it("when the caller cannot read the venue", async () => {
      const res = await ctx.app.inject({
        method: "GET",
        url: `${BASE}?venueId=venue-9`,
        headers: AUTH,
      });
      expect([res.statusCode, res.body]).toEqual([404, ""]);
    });
  });

  describe("proposal state", () => {
    it("moves pending to confirmed, and stays pending on read", async () => {
      const id = await create(ctx.app);
      await put(ctx.app, id, "k1", { role: "assistant", content: "ok", proposalState: "pending" });
      const read = await ctx.app.inject({
        method: "GET",
        url: `${BASE}/${id}?venueId=venue-1`,
        headers: AUTH,
      });
      expect(read.json().data.messages[0].proposalState).toBe("pending");
      const res = await ctx.app.inject({
        method: "PATCH",
        url: `${BASE}/${id}/messages/k1/proposal`,
        headers: AUTH,
        payload: { venueId: "venue-1", state: "confirmed" },
      });
      expect(res.statusCode).toBe(200);
    });

    it("answers 409 when unconfirmed is moved on", async () => {
      const id = await create(ctx.app);
      await put(ctx.app, id, "k1", { role: "assistant", content: "ok", proposalState: "pending" });
      const patch = (state: string) =>
        ctx.app.inject({
          method: "PATCH",
          url: `${BASE}/${id}/messages/k1/proposal`,
          headers: AUTH,
          payload: { venueId: "venue-1", state },
        });
      expect((await patch("unconfirmed")).statusCode).toBe(200);
      expect((await patch("confirmed")).statusCode).toBe(409);
      expect((await patch("pending")).statusCode).toBe(400);
    });
  });

  it("deletes the conversation and its messages", async () => {
    const id = await create(ctx.app);
    await put(ctx.app, id, "k1", { role: "user", content: "hi" });
    const res = await ctx.app.inject({
      method: "DELETE",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(res.statusCode).toBe(204);
    expect(ctx.repo.rowCounts()).toEqual({ conversations: 0, messages: 0 });
  });

  it("rejects a message over 32 KB", async () => {
    const id = await create(ctx.app);
    const res = await put(ctx.app, id, "k1", { role: "user", content: "x".repeat(33 * 1024) });
    expect(res.statusCode).toBe(400);
  });

  it("never logs message text or the title", async () => {
    const id = await create(ctx.app);
    await put(ctx.app, id, "k1", { role: "user", content: "SECRET-GUEST-NAME wants a table" });
    await ctx.app.inject({ method: "GET", url: `${BASE}/${id}?venueId=venue-1`, headers: AUTH });
    expect(logs(ctx)).not.toContain("SECRET-GUEST-NAME");
  });
});

function logs(ctx: { logs: unknown[] }): string {
  return ctx.logs.join("\n");
}

describe("owner purge", () => {
  const purge = (app: FastifyInstance, id: string, venueId = "venue-1") =>
    app.inject({
      method: "DELETE",
      url: `${BASE}/${id}/purge?venueId=${venueId}`,
      headers: AUTH,
    });

  it("lets a venue owner delete another staff member's conversation and writes one audit row", async () => {
    const { app, repo } = await build(undefined, async () => true);
    currentUserId = "author-1";
    const id = await create(app);
    await put(app, id, "k1", { role: "user", content: "secret text" });
    currentUserId = "owner-1";

    const res = await purge(app, id);

    expect(res.statusCode).toBe(204);
    expect(repo.rowCounts()).toEqual({ conversations: 0, messages: 0 });
    expect(repo.audits()).toEqual([
      expect.objectContaining({
        venueId: "venue-1",
        conversationId: id,
        purgedByUserId: "owner-1",
      }),
    ]);
    expect(JSON.stringify(repo.audits())).not.toContain("secret text");
    await app.close();
  });

  it("answers 404 for a caller who is not the venue owner, even the author", async () => {
    const { app, repo } = await build(undefined, async () => false);
    const id = await create(app);

    const res = await purge(app, id);

    expect(res.statusCode).toBe(404);
    expect(repo.rowCounts().conversations).toBe(1);
    expect(repo.audits()).toEqual([]);
    await app.close();
  });

  it("answers 404 for a conversation in another venue", async () => {
    const { app, repo } = await build(
      async () => true,
      async () => true
    );
    const id = await create(app, "venue-1");

    const res = await purge(app, id, "venue-2");

    expect(res.statusCode).toBe(404);
    expect(repo.rowCounts().conversations).toBe(1);
    expect(repo.audits()).toEqual([]);
    await app.close();
  });

  it("lets the author still delete their own with the normal DELETE", async () => {
    const { app } = await build(undefined, async () => false);
    const id = await create(app);
    const res = await app.inject({
      method: "DELETE",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(res.statusCode).toBe(204);
    await app.close();
  });

  it("persists and returns recentEntities on a conversation, scoped by author and venue (#12945)", async () => {
    const { app, repo } = await build();
    const id = await create(app);

    const putRes = await put(app, id, "k1", {
      role: "assistant",
      content: "Found Ada Lovelace.",
      recentEntities: [
        { kind: "guest", id: "g1", label: "Ada Lovelace" },
        { kind: "reservation", id: "r1", label: "Ada Lovelace (19:30)" },
      ],
    });
    expect(putRes.statusCode).toBe(200);

    const read = await app.inject({
      method: "GET",
      url: `${BASE}/${id}?venueId=venue-1`,
      headers: AUTH,
    });
    expect(read.json().data.recentEntities).toEqual([
      { kind: "guest", id: "g1", label: "Ada Lovelace" },
      { kind: "reservation", id: "r1", label: "Ada Lovelace (19:30)" },
    ]);

    // Another venue cannot read those entities from the repository.
    expect(await repo.getRecentEntities({ id, userId: "user-1", venueId: "venue-2" })).toEqual([]);
    await app.close();
  });
});
