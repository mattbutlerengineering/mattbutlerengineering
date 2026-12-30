import { describe, it, expect, vi, beforeAll, afterEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import type { AgentSessionEvent } from "@mbe/types";
import { buildBugFixFixture } from "@mbe/agent-core/testing";

/**
 * Integration tests for the session events SSE endpoint.
 *
 * The endpoint replays persisted events from the database once on connect
 * (catch-up), then streams new events live via the in-process subscription
 * seam — no fixed-interval poll loop. These tests verify the wire format,
 * catch-up, terminal close, live delivery without a poll timer, single DB
 * read per connect, and shared fan-out across concurrent subscribers.
 */

vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => "mock-jwks"),
  jwtVerify: vi.fn().mockResolvedValue({
    payload: {
      sub: "test-user",
      email: "test@example.com",
      permissions: [],
      exp: Math.floor(Date.now() / 1000) + 3600,
      iat: Math.floor(Date.now() / 1000),
    },
    protectedHeader: { alg: "RS256" },
  }),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      $queryRaw: vi.fn(),
      session: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        count: vi.fn(),
      },
      sessionEvent: {
        findMany: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        findUnique: vi.fn(),
      },
    },
  });
});

vi.mock("../services/session-executor.js", () => ({
  executeSession: vi.fn(),
  cancelSession: vi.fn(),
  getActiveSessionCount: vi.fn(() => 0),
}));

const { prisma } = await import("../services/database.js");
const { projectEvent } = await import("../services/storage-event-mapper.js");
const { getSessionEventEmitter } = await import("../services/session-event-emitter.js");
const { buildApp } = await import("../app.js");

function makeLiveEvent(
  sessionId: string,
  id: string,
  type: string,
  data: Record<string, unknown> = {}
): AgentSessionEvent {
  return { id, sessionId, type, data, createdAt: new Date().toISOString() };
}

/**
 * Drain the macrotask queue so SSE writes flush before assertions.
 * Uses setImmediate rather than setTimeout(resolve, 0) to avoid triggering
 * the setTimeout spy in the "no poll timer" test and to be immune to
 * timer-starvation under full parallel turbo load.
 */
function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe("Session Events SSE Integration", () => {
  let app: FastifyInstance;

  // buildApp() is a cold Fastify bootstrap (plugin registration, schema
  // compilation) repeated per test bought nothing here: every test in this
  // describe uses the identical config, and the route's session-event
  // emitter is already a process-wide singleton (session-event-emitter.ts),
  // not per-app state — so sharing one app across tests changes no test's
  // isolation.
  beforeAll(async () => {
    process.env.AUTH_AUTHORITY = "https://test.auth0.com";
    process.env.AUTH_AUDIENCE = "https://api.test.com";
    process.env.AUTH_BYPASS_IN_TESTS = "true";
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("returns SSE content-type for event stream", async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-1",
      status: "SUCCEEDED",
      taskDescription: "test",
      branchName: null,
      baseBranch: "main",
      model: "claude-sonnet-4-6",
      maxTurns: 50,
      maxBudgetUsd: 1,
      prUrl: null,
      prNumber: null,
      resultText: null,
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      numTurns: 0,
      durationMs: 0,
      parentId: null,
      errors: [],
      startedAt: new Date(),
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      sdkSessionId: null,
    } as unknown as never);

    // Replay the STORED shape (what the DB holds), not the in-memory event shape.
    const events = buildBugFixFixture({ sessionId: "session-1" }).map((e, i) => ({
      id: `evt-${i}`,
      sessionId: "session-1",
      ...projectEvent(e),
      createdAt: new Date(),
    }));

    vi.mocked(prisma.sessionEvent.findMany).mockResolvedValue(events as unknown as never);

    const response = await app.inject({
      method: "GET",
      url: "/v1/sessions/session-1/events",
      headers: { "x-auth-bypass": "true" },
    });

    expect(response.headers["content-type"]).toContain("text/event-stream");
    // Stored-shape fields from projectEvent (not the in-memory tool_use shape).
    expect(response.body).toContain('"toolName":"Read"');
    expect(response.body).toContain('"toolInput":{"file_path":"/repo/src/auth.ts"}');
  });

  it("returns 404 for non-existent session", async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue(null);

    const response = await app.inject({
      method: "GET",
      url: "/v1/sessions/nonexistent/events",
      headers: { "x-auth-bypass": "true" },
    });

    expect(response.statusCode).toBe(404);
  });

  it("replays existing events on connect, then closes a terminal session", async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-replay",
      status: "SUCCEEDED",
      taskDescription: "test",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as never);

    vi.mocked(prisma.sessionEvent.findMany).mockResolvedValue([
      { id: "e1", sessionId: "session-replay", type: "t1", data: {}, createdAt: new Date() },
      { id: "e2", sessionId: "session-replay", type: "t2", data: {}, createdAt: new Date() },
    ] as unknown as never);

    const response = await app.inject({
      method: "GET",
      url: "/v1/sessions/session-replay/events",
      headers: { "x-auth-bypass": "true" },
    });

    expect(response.body).toContain("event: t1");
    expect(response.body).toContain("event: t2");
    expect(response.body).toContain("event: stream:end");
    expect(response.body).toContain("session_complete");
    // Catch-up read happens exactly once; no poll loop.
    expect(prisma.sessionEvent.findMany).toHaveBeenCalledTimes(1);
  });

  it("delivers a live event via the subscription without advancing any poll timer", async () => {
    // Real timers + a spy proves no setTimeout-based poll loop is relied upon.
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");

    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-live",
      status: "RUNNING",
      taskDescription: "test",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as never);

    vi.mocked(prisma.sessionEvent.findMany).mockResolvedValue([] as unknown as never);

    const reply = app.inject({
      method: "GET",
      url: "/v1/sessions/session-live/events",
      headers: { "x-auth-bypass": "true" },
    });

    // Let the route subscribe and finish catch-up.
    await tick();

    const dbCallsBeforeLive = vi.mocked(prisma.sessionEvent.findMany).mock.calls.length;

    // Publish a live event, then a terminal one to close the stream.
    getSessionEventEmitter().publish(makeLiveEvent("session-live", "live-1", "agent:message"));
    getSessionEventEmitter().publish(
      makeLiveEvent("session-live", "live-2", "session:complete", { status: "SUCCEEDED" })
    );

    const response = await reply;

    expect(response.body).toContain("event: agent:message");
    expect(response.body).toContain("event: session:complete");
    expect(response.body).toContain("event: stream:end");
    // No additional DB event-list read after connect — live path is the subscription.
    expect(vi.mocked(prisma.sessionEvent.findMany).mock.calls.length).toBe(dbCallsBeforeLive);
    expect(prisma.sessionEvent.findMany).toHaveBeenCalledTimes(1);

    setTimeoutSpy.mockRestore();
  });

  it.each([
    ["session:complete", { status: "succeeded" }, "succeeded"],
    ["session:complete", { status: "failed" }, "failed"],
    ["session:cancelled", {}, "cancelled"],
    // A session:error can precede the final status write, so it claims none.
    ["session:error", { message: "boom" }, undefined],
  ])(
    "ends a live %s stream with that event's outcome, not the status at connect",
    async (type, data, status) => {
      vi.mocked(prisma.session.findUnique).mockResolvedValue({
        id: "session-end",
        status: "RUNNING",
        taskDescription: "test",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as unknown as never);
      vi.mocked(prisma.sessionEvent.findMany).mockResolvedValue([] as unknown as never);

      const reply = app.inject({
        method: "GET",
        url: "/v1/sessions/session-end/events",
        headers: { "x-auth-bypass": "true" },
      });
      await tick();

      getSessionEventEmitter().publish(makeLiveEvent("session-end", "end-1", type, data));
      const response = await reply;

      const expected = { reason: "session_complete", ...(status && { status }) };
      expect(response.body).toContain(`event: stream:end\ndata: ${JSON.stringify(expected)}\n`);
    }
  );

  it("shares a single emit across concurrent subscribers with one DB read each", async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-multi",
      status: "RUNNING",
      taskDescription: "test",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as never);

    vi.mocked(prisma.sessionEvent.findMany).mockResolvedValue([] as unknown as never);

    const replyA = app.inject({
      method: "GET",
      url: "/v1/sessions/session-multi/events",
      headers: { "x-auth-bypass": "true" },
    });
    const replyB = app.inject({
      method: "GET",
      url: "/v1/sessions/session-multi/events",
      headers: { "x-auth-bypass": "true" },
    });

    await tick();

    // Each subscriber read the DB once on connect (2 connects = 2 reads). No
    // further reads happen for the live event below.
    expect(prisma.sessionEvent.findMany).toHaveBeenCalledTimes(2);
    const readsAfterConnect = vi.mocked(prisma.sessionEvent.findMany).mock.calls.length;

    // A single publish fans out to both subscribers.
    getSessionEventEmitter().publish(
      makeLiveEvent("session-multi", "m-1", "session:complete", { status: "SUCCEEDED" })
    );

    const [responseA, responseB] = await Promise.all([replyA, replyB]);

    expect(responseA.body).toContain("event: session:complete");
    expect(responseB.body).toContain("event: session:complete");
    // No per-client DB reads after connect.
    expect(vi.mocked(prisma.sessionEvent.findMany).mock.calls.length).toBe(readsAfterConnect);
  });

  it("drains catch-up history past a single page via the afterId cursor (150 events)", async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-150",
      status: "SUCCEEDED",
      taskDescription: "test",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as never);

    const totalEvents = 150;
    const makePage = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `evt-${start + i}`,
        sessionId: "session-150",
        type: `type-${start + i}`,
        data: {},
        createdAt: new Date(2026, 0, 1, 0, 0, start + i),
      }));

    // Page 1: events 0-99 (a full page, so the route must fetch again).
    vi.mocked(prisma.sessionEvent.findMany).mockResolvedValueOnce(
      makePage(0, 100) as unknown as never
    );
    // The cursor lookup for the second page's afterId ("evt-99").
    vi.mocked(prisma.sessionEvent.findUnique).mockResolvedValueOnce({
      createdAt: new Date(2026, 0, 1, 0, 0, 99),
    } as never);
    // Page 2: events 100-149 (a short page — signals end of history).
    vi.mocked(prisma.sessionEvent.findMany).mockResolvedValueOnce(
      makePage(100, 50) as unknown as never
    );

    const response = await app.inject({
      method: "GET",
      url: "/v1/sessions/session-150/events",
      headers: { "x-auth-bypass": "true" },
    });

    for (let i = 0; i < totalEvents; i++) {
      expect(response.body).toContain(`event: type-${i}`);
    }
    expect(response.body).not.toContain("event: events:truncated");
    expect(response.body).toContain("event: stream:end");
    // Two pages fetched: the full first page forced a second fetch.
    expect(prisma.sessionEvent.findMany).toHaveBeenCalledTimes(2);
  });

  it("emits a distinct events:truncated marker when catch-up history exceeds the bound", async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-huge",
      status: "RUNNING",
      taskDescription: "test",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as never);

    // 10 full pages of 100 (=1000 events) plus one more event on an 11th
    // page: genuinely more history than the bound, not merely landing on
    // it (see the exact-boundary test below for that case).
    const pageCount = 10;
    const makePage = (page: number, count = 100) =>
      Array.from({ length: count }, (_, i) => ({
        id: `evt-${page * 100 + i}`,
        sessionId: "session-huge",
        type: `type-${page * 100 + i}`,
        data: {},
        createdAt: new Date(2026, 0, 1, 0, 0, page * 100 + i),
      }));

    for (let page = 0; page <= pageCount; page++) {
      if (page > 0) {
        vi.mocked(prisma.sessionEvent.findUnique).mockResolvedValueOnce({
          createdAt: new Date(2026, 0, 1, 0, 0, page * 100 - 1),
        } as never);
      }
      const count = page === pageCount ? 1 : 100;
      vi.mocked(prisma.sessionEvent.findMany).mockResolvedValueOnce(
        makePage(page, count) as unknown as never
      );
    }

    const reply = app.inject({
      method: "GET",
      url: "/v1/sessions/session-huge/events",
      headers: { "x-auth-bypass": "true" },
    });

    await tick();

    // Terminate the still-open live stream deterministically.
    getSessionEventEmitter().publish(
      makeLiveEvent("session-huge", "live-end", "session:complete", { status: "SUCCEEDED" })
    );

    const response = await reply;

    expect(response.body).toContain("event: events:truncated");
    expect(response.body).toContain("event: stream:end");
    // The loop stopped after detecting overflow on the 11th page.
    expect(prisma.sessionEvent.findMany).toHaveBeenCalledTimes(pageCount + 1);
  });

  it("does not emit events:truncated when history lands exactly on the bound", async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-exact",
      status: "SUCCEEDED",
      taskDescription: "test",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as never);

    // 10 full pages of 100 = exactly MAX_CATCHUP_EVENTS, with nothing left
    // after it. An 11th, empty page is the only way to prove history is
    // actually exhausted rather than merely paused at the boundary — without
    // checking the bound before the short-page break, this used to fire a
    // false events:truncated marker even though nothing was dropped.
    const pageCount = 10;
    const makePage = (page: number) =>
      Array.from({ length: 100 }, (_, i) => ({
        id: `evt-${page * 100 + i}`,
        sessionId: "session-exact",
        type: `type-${page * 100 + i}`,
        data: {},
        createdAt: new Date(2026, 0, 1, 0, 0, page * 100 + i),
      }));

    for (let page = 0; page <= pageCount; page++) {
      if (page > 0) {
        vi.mocked(prisma.sessionEvent.findUnique).mockResolvedValueOnce({
          createdAt: new Date(2026, 0, 1, 0, 0, page * 100 - 1),
        } as never);
      }
      vi.mocked(prisma.sessionEvent.findMany).mockResolvedValueOnce(
        (page === pageCount ? [] : makePage(page)) as unknown as never
      );
    }

    const response = await app.inject({
      method: "GET",
      url: "/v1/sessions/session-exact/events",
      headers: { "x-auth-bypass": "true" },
    });

    expect(response.body).not.toContain("event: events:truncated");
    expect(response.body).toContain("event: stream:end");
    // The full history (1000 events) plus the confirming empty 11th page.
    expect(prisma.sessionEvent.findMany).toHaveBeenCalledTimes(pageCount + 1);
  });

  it("drains every persisted event regardless of the real DB page size (drift guard)", async () => {
    // Simulates the real DB by respecting the actual `take`/cursor args the
    // route's catch-up loop passes to sessionService.listEvents, instead of
    // handing back fixed-size arrays the route's own page-size assumption
    // happens to match. If the route's break condition were keyed off a
    // value that drifted from listEvents' real page size, this would either
    // stop early (dropping events, the #5010 regression) or hang/mis-detect
    // truncation. A non-round total (237) deliberately doesn't align to any
    // particular page size.
    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-drift",
      status: "SUCCEEDED",
      taskDescription: "test",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as never);

    const totalEvents = 237;
    const allEvents = Array.from({ length: totalEvents }, (_, i) => ({
      id: `evt-${i}`,
      sessionId: "session-drift",
      type: `type-${i}`,
      data: {},
      createdAt: new Date(2026, 0, 1, 0, 0, i),
    }));

    const findUniqueImpl = (async (args: { where: { id: string } }) => {
      const found = allEvents.find((e) => e.id === args.where.id);
      return found ?? null;
    }) as unknown as never;
    vi.mocked(prisma.sessionEvent.findUnique).mockImplementation(findUniqueImpl);

    const findManyImpl = (async (args?: {
      where?: { createdAt?: { gt?: Date } };
      take?: number;
    }) => {
      const after = args?.where?.createdAt?.gt;
      const filtered = after ? allEvents.filter((e) => e.createdAt > after) : allEvents;
      return filtered.slice(0, args?.take ?? filtered.length);
    }) as unknown as never;
    vi.mocked(prisma.sessionEvent.findMany).mockImplementation(findManyImpl);

    const response = await app.inject({
      method: "GET",
      url: "/v1/sessions/session-drift/events",
      headers: { "x-auth-bypass": "true" },
    });

    for (let i = 0; i < totalEvents; i++) {
      expect(response.body).toContain(`event: type-${i}`);
    }
    expect(response.body).not.toContain("event: events:truncated");
    expect(response.body).toContain("event: stream:end");
  });

  it("emits a stream:error if catch-up read fails", async () => {
    vi.mocked(prisma.session.findUnique).mockResolvedValue({
      id: "session-err",
      status: "RUNNING",
      taskDescription: "test",
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as never);

    vi.mocked(prisma.sessionEvent.findMany).mockRejectedValue(new Error("DB down"));

    const response = await app.inject({
      method: "GET",
      url: "/v1/sessions/session-err/events",
      headers: { "x-auth-bypass": "true" },
    });

    expect(response.body).toContain("event: stream:error");
    expect(response.body).toContain("Internal stream error");
  });
});
