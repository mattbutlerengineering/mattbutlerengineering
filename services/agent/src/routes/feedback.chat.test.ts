import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";

let currentUserId: string | undefined = "user-1";

vi.mock("@mbe/auth/fastify", () => ({
  requireAuth: vi.fn(
    async (
      req: { user?: { id: string } },
      reply: { code: (n: number) => { send: (b: unknown) => unknown } }
    ) => {
      if (!currentUserId) {
        return reply
          .code(401)
          .send({ type: "about:blank", title: "Unauthorized", status: 401, detail: "Sign in." });
      }
      req.user = { id: currentUserId };
    }
  ),
}));

import { feedbackRoutes } from "./feedback.js";

const TRACE = "0af7651916cd43dd8448eb211c80319c";
const fetchMock = vi.fn();
const sendFeedback = vi.fn();
let app: FastifyInstance;

async function build(): Promise<FastifyInstance> {
  const instance = Fastify({ logger: false });
  await instance.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
  // Sentry off: chat votes must not depend on it.
  await instance.register(feedbackRoutes, { sendFeedback, isConfigured: () => false });
  await instance.ready();
  return instance;
}

function vote(payload: Record<string, unknown>) {
  return app.inject({ method: "POST", url: "/api/gen/feedback", payload });
}

function sentScores(): Array<Record<string, unknown>> {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse((init as { body: string }).body));
}

beforeEach(async () => {
  currentUserId = "user-1";
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue({ ok: true, status: 200 });
  vi.stubEnv("LANGFUSE_PUBLIC_KEY", "pk-test");
  vi.stubEnv("LANGFUSE_SECRET_KEY", "sk-test");
  vi.stubEnv("LANGFUSE_BASE_URL", "https://langfuse.example/");
  app = await build();
});

afterEach(async () => {
  await app.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("POST /api/gen/feedback, a vote on a chat reply", () => {
  it("writes a user-feedback score and answers 204", async () => {
    const res = await vote({ traceId: TRACE, rating: "up" });

    expect(res.statusCode).toBe(204);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe("https://langfuse.example/api/public/scores");
    expect(init.headers.Authorization).toBe(
      `Basic ${Buffer.from("pk-test:sk-test").toString("base64")}`
    );
    expect(sentScores()[0]).toEqual({
      id: `user-feedback-${TRACE}`,
      traceId: TRACE,
      name: "user-feedback",
      value: 1,
      dataType: "BOOLEAN",
      comment: "",
    });
    expect(sendFeedback).not.toHaveBeenCalled();
  });

  it("reuses the score id on a changed vote, so the score is updated", async () => {
    await vote({ traceId: TRACE, rating: "up" });
    await vote({ traceId: TRACE, rating: "down", comment: "  Wrong date.  " });

    const [first, second] = sentScores();
    expect(second!.id).toBe(first!.id);
    expect(second).toMatchObject({ value: 0, comment: "Wrong date." });
  });

  it("drops a comment sent with a thumbs up", async () => {
    await vote({ traceId: TRACE, rating: "up", comment: "stale" });
    expect(sentScores()[0]).toMatchObject({ comment: "" });
  });

  it.each([
    ["no comment", {}],
    ["a blank comment", { comment: "   " }],
  ])("leaves a saved comment alone on a thumbs down with %s", async (_label, extra) => {
    await vote({ traceId: TRACE, rating: "down", ...extra });
    expect(sentScores()[0]).toMatchObject({ value: 0 });
    expect(sentScores()[0]).not.toHaveProperty("comment");
  });

  it("needs a signed-in user", async () => {
    currentUserId = undefined;
    const res = await vote({ traceId: TRACE, rating: "up" });
    expect(res.statusCode).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a malformed trace id", { traceId: "../secrets", rating: "up" }],
    ["an unknown rating", { traceId: TRACE, rating: "meh" }],
    ["a missing rating", { traceId: TRACE }],
    ["an over-long comment", { traceId: TRACE, rating: "down", comment: "x".repeat(1001) }],
    ["a non-string comment", { traceId: TRACE, rating: "down", comment: 4 }],
  ])("rejects %s", async (_label, payload) => {
    const res = await vote(payload);
    expect(res.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"])(
    "answers 204 and writes nothing without %s",
    async (key) => {
      vi.stubEnv(key, "");
      const res = await vote({ traceId: TRACE, rating: "down", comment: "no" });
      expect(res.statusCode).toBe(204);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["is rejected", () => fetchMock.mockResolvedValue({ ok: false, status: 500 })],
    ["cannot be sent", () => fetchMock.mockRejectedValue(new Error("down sk-test"))],
  ])("answers a retryable 502 when the score %s", async (_label, arrange) => {
    arrange();
    const res = await vote({ traceId: TRACE, rating: "down" });
    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain("sk-test");
  });

  it("limits each user, apart from the app feedback limit", async () => {
    for (let i = 0; i < 60; i++) {
      expect((await vote({ traceId: TRACE, rating: "up" })).statusCode).toBe(204);
    }
    const over = await vote({ traceId: TRACE, rating: "up" });
    expect(over.statusCode).toBe(429);
    expect(over.headers["retry-after"]).toBeDefined();

    // App feedback keeps its own count (503 here: Sentry is off).
    const appFeedback = await vote({ type: "bug" });
    expect(appFeedback.statusCode).toBe(503);

    currentUserId = "user-2";
    expect((await vote({ traceId: TRACE, rating: "up" })).statusCode).toBe(204);
  });
});
