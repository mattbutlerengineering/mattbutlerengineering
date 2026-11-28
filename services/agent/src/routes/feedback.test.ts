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
        return reply.code(401).send({
          type: "about:blank",
          title: "Unauthorized",
          status: 401,
          detail: "Sign in.",
        });
      }
      req.user = { id: currentUserId };
    }
  ),
}));

import { feedbackRoutes, type FeedbackRouteOptions } from "./feedback.js";

const VALID_BODY = {
  type: "bug",
  message: "The timeline freezes when I drag a booking onto a closed table.",
  context: {
    app: "hospitality",
    route: "/timeline",
    viewport: "1280x800",
    version: "abc1234",
  },
};

async function build(options: FeedbackRouteOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 minute" });
  await app.register(feedbackRoutes, options);
  await app.ready();
  return app;
}

describe("POST /api/gen/feedback", () => {
  let app: FastifyInstance;
  const sendFeedback = vi.fn();

  beforeEach(() => {
    currentUserId = "user-1";
    sendFeedback.mockReset();
  });

  afterEach(async () => {
    await app.close();
  });

  it("sends the feedback to the Sentry sink and answers 202, with no GitHub token set", async () => {
    vi.stubEnv("FEEDBACK_GITHUB_TOKEN", "");
    vi.stubEnv("GITHUB_TOKEN", "");
    app = await build({ sendFeedback, isConfigured: () => true });
    const res = await app.inject({ method: "POST", url: "/api/gen/feedback", payload: VALID_BODY });
    vi.unstubAllEnvs();

    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ success: true, data: { accepted: true }, error: null });
    expect(sendFeedback).toHaveBeenCalledOnce();
    expect(sendFeedback.mock.calls[0]![0]).toEqual({
      message: VALID_BODY.message,
      email: undefined,
      tags: {
        feedbackType: "bug",
        app: "hospitality",
        route: "/timeline",
        viewport: "1280x800",
        version: "abc1234",
        userId: "user-1",
      },
    });
  });

  it("forwards the optional reporter email to the sink", async () => {
    app = await build({ sendFeedback, isConfigured: () => true });
    await app.inject({
      method: "POST",
      url: "/api/gen/feedback",
      payload: { ...VALID_BODY, email: "reporter@example.com" },
    });

    expect(sendFeedback.mock.calls[0]![0]).toMatchObject({ email: "reporter@example.com" });
  });

  it("rejects a too-short message with a friendly 400", async () => {
    app = await build({ sendFeedback, isConfigured: () => true });
    const res = await app.inject({
      method: "POST",
      url: "/api/gen/feedback",
      payload: { ...VALID_BODY, message: "short" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toMatch(/at least 10/);
    expect(sendFeedback).not.toHaveBeenCalled();
  });

  it("rejects an over-length message with a friendly 400", async () => {
    app = await build({ sendFeedback, isConfigured: () => true });
    const res = await app.inject({
      method: "POST",
      url: "/api/gen/feedback",
      payload: { ...VALID_BODY, message: "x".repeat(2001) },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().detail).toMatch(/2000/);
  });

  it("rejects an unknown type", async () => {
    app = await build({ sendFeedback, isConfigured: () => true });
    const res = await app.inject({
      method: "POST",
      url: "/api/gen/feedback",
      payload: { ...VALID_BODY, type: "rant" },
    });

    expect(res.statusCode).toBe(400);
  });

  it("answers 401 without a signed-in user", async () => {
    currentUserId = undefined;
    app = await build({ sendFeedback, isConfigured: () => true });
    const res = await app.inject({ method: "POST", url: "/api/gen/feedback", payload: VALID_BODY });

    expect(res.statusCode).toBe(401);
    expect(sendFeedback).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when Sentry is not initialised", async () => {
    app = await build({ sendFeedback, isConfigured: () => false });
    const res = await app.inject({ method: "POST", url: "/api/gen/feedback", payload: VALID_BODY });

    expect(res.statusCode).toBe(503);
    expect(res.json().detail).toBe("Feedback is not available right now.");
    expect(sendFeedback).not.toHaveBeenCalled();
  });

  it("answers a retryable 502 when the sink throws, without leaking the cause", async () => {
    sendFeedback.mockImplementation(() => {
      throw new Error("transport failed https://key@sentry.io/1");
    });
    app = await build({ sendFeedback, isConfigured: () => true });
    const res = await app.inject({ method: "POST", url: "/api/gen/feedback", payload: VALID_BODY });

    expect(res.statusCode).toBe(502);
    expect(res.body).not.toContain("sentry.io");
  });

  it("limits each user to 5 submissions per hour", async () => {
    app = await build({ sendFeedback, isConfigured: () => true });
    const send = () =>
      app.inject({ method: "POST", url: "/api/gen/feedback", payload: VALID_BODY });

    for (let i = 0; i < 5; i++) expect((await send()).statusCode).toBe(202);
    const sixth = await send();
    expect(sixth.statusCode).toBe(429);
    expect(sixth.headers["retry-after"]).toBeDefined();

    currentUserId = "user-2";
    expect((await send()).statusCode).toBe(202);
  });
});

describe("GET /api/gen/feedback/status", () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app.close();
  });

  it("reports availability from the Sentry check", async () => {
    currentUserId = "user-1";
    app = await build({ sendFeedback: vi.fn(), isConfigured: () => false });
    const res = await app.inject({ method: "GET", url: "/api/gen/feedback/status" });

    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ available: false });
  });
});
