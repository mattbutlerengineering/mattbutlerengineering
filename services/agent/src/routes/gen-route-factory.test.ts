import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { TurnScorer } from "./gen-turn-scores.js";

// Must mock before importing buildApp or the factory
vi.mock("ai", () => ({
  streamText: vi.fn(),
  stepCountIs: vi.fn((n: number) => ({ type: "stepCount", count: n })),
  Output: { object: vi.fn() },
  tool: vi.fn((def: unknown) => def),
}));

vi.mock("@ai-sdk/anthropic", () => ({
  anthropic: vi.fn(() => ({ provider: "anthropic", modelId: "claude-haiku-4.5" })),
}));

// Keep the real id parser; make the run span a pass-through we can assert on.
vi.mock("./gen-telemetry.js", async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return { ...actual, withGenRunSpan: vi.fn((_telemetry: unknown, run: () => unknown) => run()) };
});

// Wrap the real scorer so a test can see what a turn flushed.
const flushed = vi.hoisted(() => ({ names: [] as string[] }));
vi.mock("./gen-turn-scores.js", async (importActual) => {
  const actual = await importActual<{ createTurnScorer: () => TurnScorer }>();
  return {
    createTurnScorer: () => {
      const scorer = actual.createTurnScorer();
      return {
        ...scorer,
        markFallback: () => {
          flushed.names.push("fallback-provider");
          scorer.markFallback();
        },
      };
    },
  };
});

// Partial mock: keep real GEN_MODEL_ID/applyStreamHeaders, spy on logGenCost so we can
// assert the exact cost-log label flows through from each route's config.
vi.mock("./gen-stream.js", async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return { ...actual, logGenCost: vi.fn() };
});

// Spend ceiling storage is Postgres-backed; stub it so tests drive the ceiling directly.
vi.mock("../services/gen-spend-ceiling.js", async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return {
    ...actual,
    getGenSpendToday: vi.fn(async () => ({ generations: 0, costMicroUsd: 0 })),
    getGenVenueSpendToday: vi.fn(async () => ({ generations: 0, costMicroUsd: 0 })),
    recordGenSpend: vi.fn(async () => {}),
    recordGenVenueSpend: vi.fn(async () => {}),
    // Real trackGenSpend would call the module-internal recordGenSpend, not the mock.
    trackGenSpend: vi.fn(async (cost: number, _log: unknown, venueId?: string) => {
      const mod = await import("../services/gen-spend-ceiling.js");
      await mod.recordGenSpend(cost);
      if (venueId) await mod.recordGenVenueSpend(venueId, cost);
    }),
    isSpendTrackingDegraded: vi.fn(() => false),
    getGenDailyCeilingUsd: vi.fn(() => 2),
    getGenVenueDailyCeilingUsd: vi.fn(() => 0.25),
  };
});

// Spec cache storage is Postgres-backed; stub reads/writes, keep the real key function.
vi.mock("../services/gen-spec-cache.js", async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return {
    ...actual,
    getCachedSpec: vi.fn(async () => null),
    putCachedSpec: vi.fn(async () => {}),
  };
});

vi.mock("@mbe/rialto-catalog/catalog", () => ({
  catalog: { prompt: vi.fn(() => "mock system prompt") },
}));

vi.mock("@mbe/auth/fastify", () => ({
  authPlugin: vi.fn(async (_f: unknown, _o: unknown) => {}),
  getAuthPluginOptionsFromEnv: vi.fn(() => ({})),
  requireAuth: vi.fn(async (req: { user?: { id: string } }) => {
    req.user = { id: "test-user" };
  }),
  requireOwnershipOrAdmin: vi.fn(() => vi.fn(async () => {})),
}));

vi.mock("../services/session.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    sessionService: {
      list: vi.fn(),
      getById: vi.fn(),
      create: vi.fn(),
      updateStatus: vi.fn(),
      delete: vi.fn(),
      addEvent: vi.fn(),
      listEvents: vi.fn(),
    },
  };
});

vi.mock("../services/session-executor.js", () => ({
  executeSession: vi.fn().mockResolvedValue(undefined),
  cancelSession: vi.fn(),
  getActiveSessionCount: vi.fn().mockReturnValue(0),
}));

vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});

vi.mock("../services/orchestrator.js", () => ({
  orchestratorService: { decompose: vi.fn() },
}));

vi.mock("@mbe/agent-core", () => ({
  runSession: vi.fn(),
  DEFAULT_SESSION_CONFIG: {},
  DEFAULT_FEEDBACK_LOOP_CONFIG: {},
  resolveBudget: vi.fn(),
  resolveModel: vi.fn(),
  routeModelWithReason: vi.fn(),
  createSanitizedStream: vi.fn((stream: unknown) => stream),
  GEN_BLOCKED_TOOLS: new Set(["WebSearch", "WebFetch", "AskUserQuestion"]),
  genIsBashCommandBlocked: vi.fn(() => null),
}));

import { streamText } from "ai";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { requireAuth } from "@mbe/auth/fastify";
import { createGenRoute } from "./gen-route-factory.js";
import type { GenStreamEvent } from "./gen-runner.js";
import { saveUnsure, writeFailure } from "./gen-tool-support.js";
import { logGenCost } from "./gen-stream.js";
import { withGenRunSpan } from "./gen-telemetry.js";
import { getCachedSpec, putCachedSpec } from "../services/gen-spec-cache.js";
import {
  getGenSpendToday,
  getGenVenueSpendToday,
  recordGenSpend,
  recordGenVenueSpend,
  isSpendTrackingDegraded,
  failedGenCostMicroUsd,
} from "../services/gen-spend-ceiling.js";

async function* mockStream<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

const ChatSchema = z.object({
  venueId: z.string().optional(),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })),
});

function buildTestApp() {
  const app = Fastify({ logger: false });
  // The factory builds its per-identity limiter from the service's rate-limit plugin.
  void app.register(rateLimit, { global: false });
  return app;
}

const TEST_PATH = {
  chat: "/api/test/chat",
  agent: "/api/test/agent",
  fail: "/api/test/fail",
  empty: "/api/test/empty",
  custom: "/api/test/custom",
} as const;

describe("createGenRoute factory", () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app?.close();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  describe("parsing and validation", () => {
    beforeEach(async () => {
      app = buildTestApp();
      const route = createGenRoute({
        path: TEST_PATH.chat,
        costLogLabel: "test-chat cost log",
        rateLimit: { max: 50, timeWindow: "1 hour" },
        schema: ChatSchema,
        streamFormat: "text",
        maxSteps: 1,
        getTools: async () => ({}),
      });
      await app.register(route);
      await app.ready();
    });

    it("returns 400 when messages field is missing", async () => {
      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: {},
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.body) as { status: number };
      expect(body.status).toBe(400);
    });

    it("returns 400 when messages contain invalid roles", async () => {
      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "system", content: "hi" }] },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe("trace id line (#11649)", () => {
    const TRACE_ID = "0af7651916cd43dd8448eb211c80319c";

    async function postTurn(emitTraceId: boolean): Promise<unknown[]> {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.chat,
          costLogLabel: "test-chat cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 1,
          getTools: async () => ({}),
          emitTraceId,
        })
      );
      await app.ready();
      vi.mocked(withGenRunSpan).mockImplementationOnce((_telemetry, run) => run(TRACE_ID));
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hi" }] },
      });

      return response.body
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as unknown);
    }

    it("sends the turn's trace id ahead of the reply", async () => {
      const lines = await postTurn(true);

      expect(lines[0]).toEqual({ type: "trace", traceId: TRACE_ID });
      expect(lines.length).toBeGreaterThan(1);
    });

    it("sends none on a route that did not ask for it", async () => {
      const lines = await postTurn(false);

      expect(lines).not.toContainEqual({ type: "trace", traceId: TRACE_ID });
    });
  });

  describe("conversation tracing", () => {
    const CONVERSATION_ID = "3f1c2a52-6a52-4d7e-9a53-0d2f4b8f1a10";

    beforeEach(async () => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.chat,
          costLogLabel: "test-chat cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "text",
          maxSteps: 1,
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);
    });

    it("runs the turn in a span tagged with the client's conversationId", async () => {
      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { conversationId: CONVERSATION_ID, messages: [{ role: "user", content: "hi" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(withGenRunSpan).toHaveBeenCalledWith(
        expect.objectContaining({
          functionId: "test-chat cost log",
          conversationId: CONVERSATION_ID,
        }),
        expect.any(Function)
      );
    });

    it("tags the span with the venue the route's body names", async () => {
      await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { venueId: "venue-7", messages: [{ role: "user", content: "hi" }] },
      });

      expect(withGenRunSpan).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-7" }),
        expect.any(Function)
      );
    });

    it("names the model call so Langfuse can tell routes apart", async () => {
      vi.stubEnv("LANGFUSE_PUBLIC_KEY", "");
      await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { conversationId: CONVERSATION_ID, messages: [{ role: "user", content: "hi" }] },
      });

      const call = vi.mocked(streamText).mock.calls[0]![0] as Record<string, unknown>;
      expect(call.telemetry).toEqual({
        functionId: "test-chat cost log",
        recordInputs: false,
        recordOutputs: false,
      });
      vi.unstubAllEnvs();
    });

    it("still answers when the conversationId is malformed", async () => {
      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { conversationId: "not-a-uuid", messages: [{ role: "user", content: "hi" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(withGenRunSpan).toHaveBeenCalledWith(
        expect.objectContaining({ conversationId: undefined }),
        expect.any(Function)
      );
    });
  });

  describe("text/plain stream format", () => {
    beforeEach(async () => {
      app = buildTestApp();
      const route = createGenRoute({
        path: TEST_PATH.chat,
        costLogLabel: "test-chat cost log",
        rateLimit: { max: 50, timeWindow: "1 hour" },
        schema: ChatSchema,
        streamFormat: "text",
        maxSteps: 1,
        getTools: async () => ({}),
      });
      await app.register(route);
      await app.ready();
    });

    it("sets Content-Type to text/plain; charset=utf-8", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(response.headers["content-type"]).toBe("text/plain; charset=utf-8");
    });

    it("sets Cache-Control, Connection, X-Accel-Buffering headers", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(response.headers["cache-control"]).toBe("no-cache");
      expect(response.headers["connection"]).toBe("keep-alive");
      expect(response.headers["x-accel-buffering"]).toBe("no");
    });

    it("streams plain text (not JSON) from text events", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          { type: "text-delta", text: "Hello" },
          { type: "text-delta", text: " world" },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(response.statusCode).toBe(200);
      // text/plain: raw text, not JSON lines
      expect(response.body).toBe("Hello world");
    });
  });

  describe("NDJSON stream format", () => {
    const AgentSchema = z.object({
      messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })),
      venueId: z.string().optional(),
    });

    beforeEach(async () => {
      app = buildTestApp();
      const route = createGenRoute({
        path: TEST_PATH.agent,
        costLogLabel: "test-agent cost log",
        rateLimit: { max: 30, timeWindow: "1 hour" },
        schema: AgentSchema,
        streamFormat: "ndjson",
        maxSteps: 5,
        getTools: async () => ({}),
      });
      await app.register(route);
      await app.ready();
    });

    it("sets Content-Type to application/x-ndjson; charset=utf-8", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.agent,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(response.headers["content-type"]).toBe("application/x-ndjson; charset=utf-8");
    });

    it("frames events as NDJSON lines (JSON + newline per event)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          { type: "text-delta", text: "Hello" },
          { type: "text-delta", text: " world" },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.agent,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(response.statusCode).toBe(200);
      const lines = response.body
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l));

      expect(lines).toEqual([
        { type: "text", content: "Hello" },
        { type: "text", content: " world" },
      ]);
    });

    it("NDJSON lines are terminated with newline character (byte-identical framing)", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "Hi" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.agent,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      // A leading blank line keeps the gateway from idling out. The element
      // line still ends with exactly one newline.
      const body = response.body;
      const expectedLine = JSON.stringify({ type: "text", content: "Hi" }) + "\n";
      expect(body).toBe("\n" + expectedLine);
    });
  });

  describe("upstream model failure", () => {
    const cases = [
      { format: "text" as const, status: 529 },
      { format: "text" as const, status: 401 },
      { format: "ndjson" as const, status: 529 },
      { format: "ndjson" as const, status: 401 },
    ];

    it.each(cases)(
      "errors the $format stream on upstream $status instead of closing as an empty 200",
      async ({ format, status }) => {
        app = buildTestApp();
        await app.register(
          createGenRoute({
            path: TEST_PATH.fail,
            costLogLabel: "test-fail cost log",
            rateLimit: { max: 50, timeWindow: "1 hour" },
            schema: ChatSchema,
            streamFormat: format,
            maxSteps: 1,
            getTools: async () => ({}),
          })
        );
        await app.ready();
        vi.mocked(streamText).mockReturnValueOnce({
          fullStream: mockStream([
            { type: "error", error: Object.assign(new Error(`upstream ${status}`), { status }) },
          ]),
        } as never);

        const outcome = await app
          .inject({
            method: "POST",
            url: TEST_PATH.fail,
            payload: { messages: [{ role: "user", content: "hello" }] },
          })
          .then(
            (r) => ({ rejected: false as const, code: r.statusCode, body: r.body }),
            () => ({ rejected: true as const, code: 0, body: "" })
          );

        // Text has not flushed, so Fastify can still answer 502. NDJSON has
        // already written a keepalive, so the failure is a $genError line on
        // a 200 — never a clean success, and never the upstream detail.
        expect(outcome.rejected).toBe(false);
        expect(outcome.body).not.toContain(`upstream ${status}`);
        if (format === "text") {
          expect(outcome.code).toBe(502);
        } else {
          expect(outcome.code).toBe(200);
          expect(outcome.body).toContain('"$genError"');
        }
      }
    );
  });

  describe("failed turn diagnosis (F40)", () => {
    async function runFailing(error: Error) {
      const logLines: Array<Record<string, unknown>> = [];
      app = Fastify({
        logger: {
          level: "error",
          stream: {
            write(line: string) {
              logLines.push(JSON.parse(line) as Record<string, unknown>);
            },
          },
        },
      });
      void app.register(rateLimit, { global: false });
      await app.register(
        createGenRoute({
          path: TEST_PATH.fail,
          costLogLabel: "test-fail cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 1,
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "error", error }]),
      } as never);
      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.fail,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });
      return { response, logLines };
    }

    it("logs provider, step and error class for a failed turn", async () => {
      const { logLines } = await runFailing(
        Object.assign(new Error("Overloaded"), { name: "AI_APICallError", statusCode: 529 })
      );
      const entry = logLines.find((l) => l.msg === "gen stream failed");
      expect(entry).toMatchObject({
        provider: "anthropic",
        step: "before-first-event",
        errorClass: "AI_APICallError",
        upstreamStatus: 529,
      });
    });

    it("tells the user a busy upstream is temporary instead of the generic failure", async () => {
      const { response } = await runFailing(
        Object.assign(new Error("Overloaded"), { name: "AI_APICallError", statusCode: 529 })
      );
      expect(response.body).toContain('"$genError"');
      expect(response.body).toMatch(/busy/i);
      expect(response.body).not.toContain("Overloaded");
    });

    it("reads a retried 429 from AI_RetryError.lastError", async () => {
      const lastError = Object.assign(new Error("Rate limited"), {
        name: "AI_APICallError",
        statusCode: 429,
      });
      const retryError = Object.assign(new Error("Failed after 3 attempts"), {
        name: "AI_RetryError",
        lastError,
      });
      const { response, logLines } = await runFailing(retryError);
      expect(response.body).toMatch(/busy/i);
      expect(logLines.find((l) => l.msg === "gen stream failed")).toMatchObject({
        upstreamStatus: 429,
      });
    });
  });

  describe("Gemini fallback", () => {
    beforeEach(async () => {
      vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.chat,
          costLogLabel: "test-chat cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 1,
          getTools: async () => ({}),
        })
      );
      await app.ready();
    });

    it("retries with Gemini when Anthropic fails before emitting a chat event", async () => {
      vi.mocked(streamText)
        .mockReturnValueOnce({
          fullStream: mockStream([
            { type: "error", error: Object.assign(new Error("Overloaded"), { statusCode: 529 }) },
          ]),
        } as never)
        .mockReturnValueOnce({
          fullStream: mockStream([{ type: "text-delta", text: "Hello from backup" }]),
        } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("Hello from backup");
      expect(response.body).not.toContain("$genError");
      expect(streamText).toHaveBeenCalledTimes(2);
      const fallbackCall = vi.mocked(streamText).mock.calls[1]![0] as {
        model: { modelId?: string };
      };
      expect(fallbackCall.model.modelId).toBe("gemini-3.1-flash-lite");
      expect(flushed.names).toEqual(["fallback-provider"]);
    });

    it("does not retry after the primary has emitted output", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          { type: "text-delta", text: "Partial answer" },
          { type: "error", error: Object.assign(new Error("Overloaded"), { statusCode: 529 }) },
        ]),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(response.body).toContain("Partial answer");
      expect(response.body).toContain("$genError");
      expect(streamText).toHaveBeenCalledTimes(1);
    });
  });

  describe("zero-output guard", () => {
    it.each(["text", "ndjson"] as const)(
      "answers a 502, not an empty 200, when the %s runner returns with no output",
      async (format) => {
        app = buildTestApp();
        await app.register(
          createGenRoute({
            path: TEST_PATH.empty,
            costLogLabel: "test-empty cost log",
            rateLimit: { max: 50, timeWindow: "1 hour" },
            schema: ChatSchema,
            streamFormat: format,
            maxSteps: 1,
            getTools: async () => ({}),
          })
        );
        await app.ready();
        vi.mocked(streamText).mockReturnValueOnce({ fullStream: mockStream([]) } as never);

        const response = await app.inject({
          method: "POST",
          url: TEST_PATH.empty,
          payload: { messages: [{ role: "user", content: "hello" }] },
        });

        if (format === "text") {
          expect(response.statusCode).toBe(502);
        } else {
          expect(response.statusCode).toBe(200);
          expect(response.body).toContain('"$genError"');
          expect(response.body).toMatch(/without a UI/i);
        }
      }
    );

    // #11033: the daily chat probe found "Which tables are open right now?"
    // coming back with no text, element or confirmation. A read tool's call
    // only ever emits `tool_status` (a transient spinner, never shown once the
    // run ends) — a run whose only events are tool_status lines must not
    // close as a clean 200 with nothing for the user to see.
    it("answers a 502/$genError, not a clean 200, when the only output is tool_status", async () => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.empty,
          costLogLabel: "test-empty cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 5,
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          {
            type: "tool-call",
            toolCallId: "t1",
            toolName: "list_closures",
            input: {},
          },
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "list_closures",
            output: { closures: [] },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.empty,
        payload: { messages: [{ role: "user", content: "Which tables are open right now?" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('"tool_status"');
      expect(response.body).toContain('"$genError"');
      expect(response.body).toMatch(/without a UI/i);
    });

    // Mirrors gen-agent.ts's own createEventSerializer: on the armed confirm
    // resend, the write's own action_request is dropped (it was already shown
    // pre-confirm; re-showing it would pop a stale confirm dialog). Without
    // this, the tool-call's action_request event alone would already satisfy
    // the guard and mask the tool_status-visibility question these tests
    // check — so it is reproduced here rather than left to the generic
    // default serializer.
    const dropConfirmedActionRequest = (event: GenStreamEvent) =>
      event.type === "action_request" && event.toolName === "create_reservation"
        ? undefined
        : event;

    // #11043 regression: a confirmed write already mutated state by the time
    // its tool_status:complete event fires. Treating that as "no output" (the
    // first #11033 fix did, since tool_status alone was never visible) would
    // answer $genError on a write that actually succeeded — the client skips
    // navigation and shows "try again", and a retry risks a duplicate write.
    it("does NOT answer $genError for a successful write with no closing text", async () => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.empty,
          costLogLabel: "test-empty cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 5,
          serializeEvent: dropConfirmedActionRequest,
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          {
            type: "tool-call",
            toolCallId: "t1",
            toolName: "create_reservation",
            input: { partySize: 2 },
          },
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "create_reservation",
            output: { reservation: { id: "r1" } },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.empty,
        payload: { messages: [{ role: "user", content: "book a table for 2" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('"tool_status"');
      expect(response.body).not.toContain('"$genError"');
    });

    it("still answers $genError for a FAILED write with no closing text", async () => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.empty,
          costLogLabel: "test-empty cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 5,
          serializeEvent: dropConfirmedActionRequest,
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          {
            type: "tool-call",
            toolCallId: "t1",
            toolName: "create_reservation",
            input: { partySize: 2 },
          },
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "create_reservation",
            output: { error: "no table available" },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.empty,
        payload: { messages: [{ role: "user", content: "book a table for 2" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('"$genError"');
    });

    it.each([
      ["a write's save is unconfirmed", undefined],
      ["a half-saved write's next step is unconfirmed (#11324)", "Confirming the booking"],
    ])("warns the change may have saved when %s and no closing text follows", async (_n, saved) => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.empty,
          costLogLabel: "test-empty cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 5,
          noOutputMessage: "I don't have an answer for that yet. Try asking again or rephrasing.",
          serializeEvent: dropConfirmedActionRequest,
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          {
            type: "tool-call",
            toolCallId: "t1",
            toolName: "create_reservation",
            input: { partySize: 2 },
          },
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "create_reservation",
            output: writeFailure(new TypeError("fetch failed"), {
              action: "book the table",
              unsure: saveUnsure("lookup_reservation"),
              saved,
            }),
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.empty,
        payload: { messages: [{ role: "user", content: "book a table for 2" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toMatch(/may have been saved/i);
      expect(response.body).not.toContain("I don't have an answer");
    });

    it("names what an earlier step saved when a later step is refused and no text follows (#11362)", async () => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.empty,
          costLogLabel: "test-empty cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 5,
          noOutputMessage: "I don't have an answer for that yet. Try asking again or rephrasing.",
          serializeEvent: dropConfirmedActionRequest,
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          {
            type: "tool-call",
            toolCallId: "t1",
            toolName: "create_reservation",
            input: { partySize: 2 },
          },
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "create_reservation",
            output: {
              error:
                "No table fits. The arrival was already saved; check the timeline before trying again.",
              refused: true,
              saved: "The arrival",
            },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.empty,
        payload: { messages: [{ role: "user", content: "seat the walk-in" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain(
        "The arrival was already saved. The rest of that change wasn't made — check the timeline before trying again."
      );
      expect(response.body).not.toContain("I don't have an answer");
    });

    // #11450: the run throws after a confirmed write; "try again" would submit it twice.
    describe("a later model step throws after a write (#11450)", () => {
      const call = {
        type: "tool-call",
        toolCallId: "t1",
        toolName: "create_reservation",
        input: { partySize: 2 },
      };
      const result = (output: unknown) => ({
        type: "tool-result",
        toolCallId: "t1",
        toolName: "create_reservation",
        output,
      });
      const failing = (statusCode: number) => ({
        type: "error",
        error: Object.assign(new Error("upstream detail"), { statusCode }),
      });
      const truncated = { type: "finish-step", finishReason: "length" };
      const saved = result({ reservation: { id: "r1" } });
      const unsure = result({
        unsure: true,
        error:
          "Couldn't confirm the change was saved. Check lookup_reservation before trying again.",
      });
      const half = result({ error: "No table fits.", refused: true, saved: "The arrival" });

      async function reply(parts: unknown[], serializeEvent = dropConfirmedActionRequest) {
        vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
        app = buildTestApp();
        await app.register(
          createGenRoute({
            path: TEST_PATH.empty,
            costLogLabel: "test-empty cost log",
            rateLimit: { max: 50, timeWindow: "1 hour" },
            schema: ChatSchema,
            streamFormat: "ndjson",
            maxSteps: 5,
            failureMessage: "I couldn't finish that reply. Try again, or ask for less at once.",
            serializeEvent,
            getTools: async () => ({}),
          })
        );
        await app.ready();
        vi.mocked(streamText).mockReturnValueOnce({ fullStream: mockStream(parts) } as never);
        const response = await app.inject({
          method: "POST",
          url: TEST_PATH.empty,
          payload: { messages: [{ role: "user", content: "book a table for 2" }] },
        });
        const last = JSON.parse(response.body.trim().split("\n").at(-1)!) as {
          $genError?: string;
          code?: string;
        };
        lastCode = last.code;
        lastLine = last;
        return last.$genError;
      }
      let lastCode: string | undefined;
      let lastLine: unknown;

      // #11451: the client words the failure in the staff member's locale from this code.
      it.each([
        ["saved", [call, saved, failing(529)], "saved"],
        ["unsure", [call, unsure, failing(503)], "unsureSave"],
        ["still running", [call, failing(529)], "unsureSave"],
        ["half saved", [call, half, failing(429)], "partialSave"],
        ["busy, no write", [failing(529)], "busy"],
        ["any other failure", [{ type: "text-delta", text: "Hm." }, failing(500)], "failed"],
        ["the output limit", [truncated], "failed"],
        ["no output", [], "noOutput"],
      ])("names the failure for the client: %s", async (_name, parts, code) => {
        // The provider fallback is stubbed on by `reply`; give it the same failing run.
        const run: unknown[] = parts;
        vi.mocked(streamText).mockReturnValue({ fullStream: mockStream(run) } as never);

        await reply(run);

        expect(lastCode).toBe(code);
      });

      // #11470: the client names the saved step in the staff member's locale.
      it("sends the saved steps with a half-saved write", async () => {
        const steps = { confirmed: true, table: "4" };
        const moved = result({
          error: "No table fits.",
          refused: true,
          saved: "Confirming the booking and moving it to 4",
          savedSteps: steps,
        });
        vi.mocked(streamText).mockReturnValue({ fullStream: mockStream([]) } as never);

        await reply([call, moved, failing(429)]);

        expect(lastLine).toMatchObject({ code: "partialSave", steps });
      });

      const SAVED = "That change was saved, but I couldn't finish my reply. Don't make it again.";
      const UNSURE =
        "I couldn't confirm that change was saved. It may have been saved, so check before trying again.";
      const PARTIAL =
        "The arrival was already saved. The rest of that change wasn't made — check the timeline before trying again.";

      it.each([
        ["saved, then busy 529", [call, saved, failing(529)], SAVED],
        ["saved, then 429", [call, saved, failing(429)], SAVED],
        ["saved, then 503", [call, saved, failing(503)], SAVED],
        ["saved, then the output limit", [call, saved, truncated], SAVED],
        [
          "saved, then closing text and an error",
          [call, saved, { type: "text-delta", text: "Booked." }, failing(500)],
          SAVED,
        ],
        ["unconfirmed, then 503", [call, unsure, failing(503)], UNSURE],
        ["unconfirmed, then the output limit", [call, unsure, truncated], UNSURE],
        ["half saved, then 429", [call, half, failing(429)], PARTIAL],
        ["still running when the model fails", [call, failing(529)], UNSURE],
      ])("answers for the write: %s", async (_name, parts, expected) => {
        expect(await reply(parts)).toBe(expected);
        // The provider fallback must never replay a write.
        expect(streamText).toHaveBeenCalledTimes(1);
      });

      it("keeps the ordinary reply when the confirmed write found nothing to change", async () => {
        const toolName = "activate_floor_plan";
        const parts = [
          { ...call, toolName, input: { floorPlan: "Patio" } },
          { ...result({ alreadyActive: true, floorPlan: "Patio", unchanged: true }), toolName },
          failing(529),
        ];
        // The confirmed call's action_request is dropped, as on the real resend.
        expect(
          await reply(parts, (event) => (event.type === "action_request" ? undefined : event))
        ).toMatch(/busy/i);
      });

      it.each([
        [
          "only proposed",
          result({ pendingConfirmation: true, message: "Ask the user to confirm." }),
        ],
        ["refused", result({ error: "No table fits. Nothing was changed.", refused: true })],
      ])("keeps the ordinary reply when the write was %s", async (_name, output) => {
        // No action_request is dropped on an unconfirmed turn.
        expect(await reply([call, output, failing(529)], (event) => event)).toMatch(/busy/i);
      });
    });

    it("lets a route override the no-output message (#11043)", async () => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.empty,
          costLogLabel: "test-empty cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 1,
          noOutputMessage: "I don't have an answer for that yet. Try asking again or rephrasing.",
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({ fullStream: mockStream([]) } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.empty,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain("I don't have an answer for that yet");
      expect(response.body).not.toMatch(/without a UI/i);
    });

    it("counts a run that streams just a floor_plan_proposal as output", async () => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.empty,
          costLogLabel: "test-empty cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 5,
          noOutputMessage: "I don't have an answer for that yet. Try asking again or rephrasing.",
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "propose_floor_plan_changes",
            output: {
              ok: true,
              proposal: { proposalId: "p1", floorPlanId: "fp1", rows: [], blocked: [] },
            },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.empty,
        payload: { messages: [{ role: "user", content: "make T1 a 2-top" }] },
      });

      expect(response.body).toContain('"type":"floor_plan_proposal"');
      expect(response.body).not.toContain("I don't have an answer");
    });

    it("counts a read-only run that streams just a resource_card as output (#11105)", async () => {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.empty,
          costLogLabel: "test-empty cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: ChatSchema,
          streamFormat: "ndjson",
          maxSteps: 5,
          noOutputMessage: "I don't have an answer for that yet. Try asking again or rephrasing.",
          getTools: async () => ({}),
        })
      );
      await app.ready();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "list_tonight_changes",
            output: { changes: [{ change: "pacing", covers: 8 }], undoable: null },
          },
        ]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.empty,
        payload: { messages: [{ role: "user", content: "How does tonight look?" }] },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('"type":"resource_card"');
      expect(response.body).not.toContain("I don't have an answer");
      expect(response.body).not.toContain('"type":"error"');
    });
  });

  describe("per-route runner and framing options", () => {
    const PromptSchema = z.object({ prompt: z.string() });

    async function registerCustom() {
      app = buildTestApp();
      await app.register(
        createGenRoute({
          path: TEST_PATH.custom,
          costLogLabel: "test-custom cost log",
          rateLimit: { max: 50, timeWindow: "1 hour" },
          schema: PromptSchema,
          streamFormat: "ndjson",
          maxSteps: 1,
          systemPrompt: "custom system prompt",
          toolChoice: { type: "tool", toolName: "render_component" },
          failOnToolError: true,
          toMessages: (parsed) => [{ role: "user", content: parsed.prompt }],
          serializeEvent: (event) => (event.type === "element" ? event.element : undefined),
          getTools: async () => ({}),
        })
      );
      await app.ready();
    }

    it("uses the route's system prompt, derived messages, and toolChoice", async () => {
      await registerCustom();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          {
            type: "tool-call",
            toolCallId: "c1",
            toolName: "render_component",
            input: { elements: [{ key: "a", type: "Card" }] },
          },
        ]),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.custom,
        payload: { prompt: "a form" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toBe("\n" + JSON.stringify({ key: "a", type: "Card" }) + "\n");
      const call = vi.mocked(streamText).mock.calls[0]![0] as {
        instructions: { content: string };
        messages: Array<{ role: string; content: string }>;
        toolChoice: unknown;
      };
      expect(call.instructions.content).toBe("custom system prompt");
      expect(call.messages[0]).toEqual({ role: "user", content: "a form" });
      expect(call.toolChoice).toEqual({ type: "tool", toolName: "render_component" });
    });

    it("counts only serialized events: non-element output alone is a generation failure", async () => {
      await registerCustom();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "no tool call" }]),
      } as never);

      const response = await app.inject({
        method: "POST",
        url: TEST_PATH.custom,
        payload: { prompt: "a form" },
      });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('"$genError"');
      expect(response.body).toMatch(/without a UI/i);
    });
  });

  describe("cost logging", () => {
    beforeEach(async () => {
      app = buildTestApp();
      const route = createGenRoute({
        path: TEST_PATH.chat,
        costLogLabel: "test-chat cost log",
        rateLimit: { max: 50, timeWindow: "1 hour" },
        schema: ChatSchema,
        streamFormat: "text",
        maxSteps: 1,
        getTools: async () => ({}),
      });
      await app.register(route);
      await app.ready();
    });

    it("calls streamText with an onFinish callback", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      const call = vi.mocked(streamText).mock.calls[0]![0] as { onFinish?: unknown };
      expect(typeof call.onFinish).toBe("function");
    });

    it("passes the route's configured costLogLabel to logGenCost", async () => {
      vi.mocked(logGenCost).mockClear();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      const call = vi.mocked(streamText).mock.calls[0]![0] as {
        onFinish?: (a: { usage: unknown; providerMetadata: unknown }) => Promise<void>;
      };
      await call.onFinish!({ usage: { inputTokens: 5, outputTokens: 3 }, providerMetadata: {} });

      expect(vi.mocked(logGenCost)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ label: "test-chat cost log" })
      );
    });

    it("adds ttft, duration, element count and finishReason to the cost line", async () => {
      vi.mocked(logGenCost).mockClear();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([
          { type: "text-delta", text: "a" },
          { type: "text-delta", text: "b" },
        ]),
      } as never);

      await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      const call = vi.mocked(streamText).mock.calls[0]![0] as {
        onFinish?: (a: {
          usage: unknown;
          providerMetadata: unknown;
          finishReason: string;
        }) => Promise<void>;
      };
      await call.onFinish!({
        usage: { inputTokens: 5, outputTokens: 3 },
        providerMetadata: {},
        finishReason: "stop",
      });

      expect(vi.mocked(logGenCost)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          telemetry: {
            ttftMs: expect.any(Number),
            durationMs: expect.any(Number),
            elementCount: 2,
            finishReason: "stop",
          },
        })
      );
    });

    it("still logs a zeroed-usage cost line with finishReason error when the run fails", async () => {
      vi.mocked(logGenCost).mockClear();
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "error", error: new Error("boom") }]),
      } as never);

      await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      expect(vi.mocked(logGenCost)).toHaveBeenCalledOnce();
      expect(vi.mocked(logGenCost)).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          label: "test-chat cost log",
          usage: {},
          telemetry: {
            ttftMs: 0,
            durationMs: expect.any(Number),
            elementCount: 0,
            finishReason: "error",
          },
        })
      );
    });
  });

  describe("system prompt + prompt caching", () => {
    beforeEach(async () => {
      app = buildTestApp();
      const route = createGenRoute({
        path: TEST_PATH.chat,
        costLogLabel: "test-chat cost log",
        rateLimit: { max: 50, timeWindow: "1 hour" },
        schema: ChatSchema,
        streamFormat: "text",
        maxSteps: 1,
        getTools: async () => ({}),
      });
      await app.register(route);
      await app.ready();
    });

    it("passes the system prompt via instructions with ephemeral cache control", async () => {
      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await app.inject({
        method: "POST",
        url: TEST_PATH.chat,
        payload: { messages: [{ role: "user", content: "hello" }] },
      });

      const call = vi.mocked(streamText).mock.calls[0]![0] as {
        instructions: { role: string; content: string; providerOptions?: unknown };
        messages: Array<{ role: string }>;
      };

      expect(call.instructions).toMatchObject({
        role: "system",
        content: "mock system prompt",
        providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
      });
      expect(call.messages.every((m) => m.role !== "system")).toBe(true);
    });
  });

  describe("getTools integration", () => {
    it("passes parsed body to getTools so route-specific tools can be constructed", async () => {
      const getTools = vi.fn().mockResolvedValue({});
      app = buildTestApp();
      const AgentSchema = z.object({
        messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })),
        venueId: z.string().optional(),
      });
      const route = createGenRoute({
        path: TEST_PATH.agent,
        costLogLabel: "test-agent cost log",
        rateLimit: { max: 30, timeWindow: "1 hour" },
        schema: AgentSchema,
        streamFormat: "ndjson",
        maxSteps: 5,
        getTools,
      });
      await app.register(route);
      await app.ready();

      vi.mocked(streamText).mockReturnValueOnce({
        fullStream: mockStream([{ type: "text-delta", text: "x" }]),
        usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
        providerMetadata: Promise.resolve({}),
      } as never);

      await app.inject({
        method: "POST",
        url: TEST_PATH.agent,
        payload: { messages: [{ role: "user", content: "hello" }], venueId: "venue-123" },
      });

      expect(getTools).toHaveBeenCalledOnce();
      const [, parsed] = getTools.mock.calls[0] as [unknown, { venueId?: string }];
      expect(parsed.venueId).toBe("venue-123");
    });
  });
});

describe("createGenRoute per-identity rate limit", () => {
  let app: FastifyInstance;

  afterEach(async () => {
    await app?.close();
    vi.clearAllMocks();
  });

  async function buildLimitedApp(max: number) {
    // Mirrors createServiceApp: a service-wide onRequest limiter, where
    // request.user does not exist yet.
    app = Fastify({ logger: false });
    await app.register(rateLimit, { global: true, max: 1000, timeWindow: "1 hour" });
    vi.mocked(requireAuth).mockImplementation((async (req: {
      user?: { id: string };
      headers: Record<string, string | undefined>;
    }) => {
      req.user = { id: req.headers["x-user"] ?? "test-user" };
    }) as never);
    vi.mocked(streamText).mockImplementation(
      () =>
        ({
          fullStream: mockStream([]),
          usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
          providerMetadata: Promise.resolve({}),
        }) as never
    );
    await app.register(
      createGenRoute({
        path: TEST_PATH.chat,
        costLogLabel: "limit test",
        rateLimit: { max, timeWindow: "1 hour" },
        schema: ChatSchema,
        streamFormat: "text",
        maxSteps: 1,
        getTools: async () => ({}),
      })
    );
    await app.ready();
  }

  const post = (user: string) =>
    app.inject({
      method: "POST",
      url: TEST_PATH.chat,
      headers: { "x-user": user },
      remoteAddress: "10.0.0.1",
      payload: { messages: [] },
    });

  it("gives different authenticated subjects behind one IP their own bucket", async () => {
    await buildLimitedApp(2);

    expect((await post("alice")).statusCode).not.toBe(429);
    expect((await post("alice")).statusCode).not.toBe(429);
    expect((await post("alice")).statusCode).toBe(429);
    // Same IP, different subject: untouched by alice's exhausted bucket.
    expect((await post("bob")).statusCode).not.toBe(429);
  });
});

describe("aggregate spend ceiling", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = buildTestApp();
    await app.register(
      createGenRoute({
        path: TEST_PATH.chat,
        costLogLabel: "ceiling test",
        rateLimit: { max: 50, timeWindow: "1 hour" },
        schema: ChatSchema,
        streamFormat: "text",
        maxSteps: 1,
        getTools: async () => ({}),
      })
    );
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    vi.clearAllMocks();
  });

  const post = () =>
    app.inject({
      method: "POST",
      url: TEST_PATH.chat,
      payload: { messages: [{ role: "user", content: "hi" }] },
    });

  it("refuses with a 503 problem+json distinct from a per-user rate limit once the ceiling is spent", async () => {
    vi.mocked(getGenSpendToday).mockResolvedValueOnce({
      generations: 99,
      costMicroUsd: 2_000_000,
    });

    const response = await post();

    expect(response.statusCode).toBe(503);
    expect(response.headers["retry-after"]).toBeDefined();
    const body = JSON.parse(response.body) as { type: string; title: string; detail: string };
    expect(body.type).toBe("urn:mbe:problem:gen-spend-ceiling-reached");
    expect(body.title).toMatch(/spend ceiling/i);
    expect(vi.mocked(streamText)).not.toHaveBeenCalled();
  });

  it("allows generations while accumulated spend is under the ceiling", async () => {
    vi.mocked(getGenSpendToday).mockResolvedValueOnce({
      generations: 1,
      costMicroUsd: 1_999_999,
    });
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([{ type: "text-delta", text: "x" }]),
    } as never);

    expect((await post()).statusCode).toBe(200);
  });

  it("fails closed with a 503 when the counter cannot be read", async () => {
    vi.mocked(getGenSpendToday).mockRejectedValueOnce(new Error("db down"));

    const response = await post();

    expect(response.statusCode).toBe(503);
    expect(vi.mocked(streamText)).not.toHaveBeenCalled();
  });

  it("records actual usage, cache reads priced at the cache rate, when the run finishes", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([{ type: "text-delta", text: "x" }]),
    } as never);
    await post();

    const call = vi.mocked(streamText).mock.calls[0]![0] as unknown as {
      onFinish: (a: { usage: unknown; providerMetadata: unknown }) => Promise<void>;
    };
    await call.onFinish({
      usage: { inputTokens: 1_000_000, outputTokens: 0 },
      providerMetadata: { anthropic: { cacheReadInputTokens: 1_000_000 } },
    });

    expect(vi.mocked(recordGenSpend)).toHaveBeenCalledWith(10_000);
  });

  it("fails closed with a 503 once usage writes have been failing", async () => {
    vi.mocked(isSpendTrackingDegraded).mockReturnValueOnce(true);

    const response = await post();

    expect(response.statusCode).toBe(503);
    expect(vi.mocked(streamText)).not.toHaveBeenCalled();
  });

  it("charges the worst-case estimate when a generation fails before onFinish", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([{ type: "error", error: new Error("boom") }]),
    } as never);

    await post();

    expect(vi.mocked(recordGenSpend)).toHaveBeenCalledWith(failedGenCostMicroUsd());
  });

  it("enforces per-venue daily spend cap independently so Venue A hits 503 while Venue B continues (#12946)", async () => {
    vi.mocked(getGenVenueSpendToday).mockImplementation(async (venueId: string) =>
      venueId === "venue-a"
        ? { generations: 40, costMicroUsd: 250_000 }
        : { generations: 2, costMicroUsd: 10_000 }
    );
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([{ type: "text-delta", text: "ok" }]),
    } as never);

    const resA = await app.inject({
      method: "POST",
      url: TEST_PATH.chat,
      payload: { venueId: "venue-a", messages: [{ role: "user", content: "hi" }] },
    });
    expect(resA.statusCode).toBe(503);
    expect(resA.headers["retry-after"]).toBeDefined();
    expect(resA.json().type).toBe("urn:mbe:problem:gen-spend-ceiling-reached");
    expect(vi.mocked(streamText)).not.toHaveBeenCalled();

    const resB = await app.inject({
      method: "POST",
      url: TEST_PATH.chat,
      payload: { venueId: "venue-b", messages: [{ role: "user", content: "hi" }] },
    });
    expect(resB.statusCode).toBe(200);
    expect(vi.mocked(streamText)).toHaveBeenCalledTimes(1);

    const call = vi.mocked(streamText).mock.calls[0]![0] as unknown as {
      onFinish: (a: { usage: unknown; providerMetadata: unknown }) => Promise<void>;
    };
    await call.onFinish({
      usage: { inputTokens: 1_000_000, outputTokens: 0 },
      providerMetadata: { anthropic: { cacheReadInputTokens: 1_000_000 } },
    });
    expect(vi.mocked(recordGenVenueSpend)).toHaveBeenCalledWith("venue-b", 10_000);
  });
});

describe("spec cache", () => {
  let app: FastifyInstance;
  const store = new Map<string, unknown[]>();

  const elementRun = (key: string) =>
    ({
      fullStream: mockStream([
        {
          type: "tool-call",
          toolCallId: "t1",
          toolName: "render_component",
          input: { elements: [{ key, type: "Text" }] },
        },
      ]),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
      providerMetadata: Promise.resolve({}),
    }) as never;

  const post = (content: string) =>
    app.inject({
      method: "POST",
      url: TEST_PATH.custom,
      payload: { messages: [{ role: "user", content }] },
    });

  beforeEach(async () => {
    store.clear();
    vi.mocked(getCachedSpec).mockImplementation(async (key: string) => store.get(key) ?? null);
    vi.mocked(putCachedSpec).mockImplementation(async (key: string, lines: unknown[]) => {
      store.set(key, lines);
    });
    app = buildTestApp();
    await app.register(
      createGenRoute({
        path: TEST_PATH.custom,
        costLogLabel: "test-cache cost log",
        rateLimit: { max: 50, timeWindow: "1 hour" },
        schema: ChatSchema,
        streamFormat: "ndjson",
        maxSteps: 1,
        cache: true,
        getTools: async () => ({}),
      })
    );
    await app.ready();
  });

  afterEach(async () => {
    await app?.close();
    vi.clearAllMocks();
  });

  it("serves the second identical request from cache with one model call and identical bytes", async () => {
    vi.mocked(streamText).mockReturnValueOnce(elementRun("a"));
    const first = await post("hello");
    const second = await post("  hello ");

    expect(streamText).toHaveBeenCalledTimes(1);
    expect(second.statusCode).toBe(200);
    expect(second.headers["content-type"]).toBe(first.headers["content-type"]);
    expect(second.body).toBe(first.body);
    expect(first.body).toBe(
      `\n${JSON.stringify({ type: "element", element: { key: "a", type: "Text" } })}\n`
    );
  });

  it("does not charge spend for a cache hit", async () => {
    vi.mocked(streamText).mockReturnValueOnce(elementRun("a"));
    await post("hello");
    vi.mocked(recordGenSpend).mockClear();
    await post("hello");
    expect(recordGenSpend).not.toHaveBeenCalled();
  });

  it("does not cache a failed run", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([{ type: "error", error: new Error("529") }]),
      usage: Promise.resolve({}),
      providerMetadata: Promise.resolve({}),
    } as never);
    await post("hello").catch(() => undefined);
    expect(putCachedSpec).not.toHaveBeenCalled();
  });

  it("does not cache a run truncated by the output cap", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([
        {
          type: "tool-call",
          toolCallId: "t1",
          toolName: "render_component",
          input: { elements: [{ key: "a", type: "Text" }] },
        },
        { type: "finish", finishReason: "length" },
      ]),
      usage: Promise.resolve({}),
      providerMetadata: Promise.resolve({}),
    } as never);
    await post("hello").catch(() => undefined);
    expect(putCachedSpec).not.toHaveBeenCalled();
  });

  it("falls through to the model when the cache read throws", async () => {
    vi.mocked(getCachedSpec).mockRejectedValueOnce(new Error("db down"));
    vi.mocked(streamText).mockReturnValueOnce(elementRun("a"));
    const res = await post("hello");
    expect(res.statusCode).toBe(200);
    expect(streamText).toHaveBeenCalledTimes(1);
  });
});
