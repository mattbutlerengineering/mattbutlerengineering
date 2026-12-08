import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";

// GEN_PROVIDER is read once at module load, so set it before any import runs.
vi.hoisted(() => {
  process.env.GEN_PROVIDER = "google";
});

vi.mock("ai", () => ({
  streamText: vi.fn(),
  stepCountIs: vi.fn((n: number) => ({ type: "stepCount", count: n })),
  Output: { object: vi.fn(), json: vi.fn() },
  tool: vi.fn((def: unknown) => def),
}));

vi.mock("../services/gen-spend-ceiling.js", async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return {
    ...actual,
    getGenSpendToday: vi.fn(async () => ({ generations: 0, costMicroUsd: 0 })),
    trackGenSpend: vi.fn(async () => {}),
    isSpendTrackingDegraded: vi.fn(() => false),
    getGenDailyCeilingUsd: vi.fn(() => 2),
  };
});

vi.mock("@mbe/rialto-catalog/catalog", () => ({
  catalog: { prompt: vi.fn(() => "mock system prompt") },
}));

vi.mock("@mbe/auth/fastify", () => ({
  requireAuth: vi.fn(async (req: { user?: { id: string } }) => {
    req.user = { id: "test-user" };
  }),
}));

import { streamText } from "ai";
import { createGenRoute } from "./gen-route-factory.js";
import { trackGenSpend } from "../services/gen-spend-ceiling.js";

const PATH = "/test/chat";

async function* mockStream<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

const overloaded = () =>
  ({
    fullStream: mockStream([
      { type: "error", error: Object.assign(new Error("high demand"), { statusCode: 503 }) },
    ]),
  }) as never;

describe("fallback when Google is primary", () => {
  let app: FastifyInstance;
  let logLines: Array<Record<string, unknown>>;

  async function post() {
    logLines = [];
    app = Fastify({
      logger: {
        level: "info",
        stream: { write: (line: string) => void logLines.push(JSON.parse(line)) },
      },
    });
    await app.register(rateLimit, { global: false });
    await app.register(
      createGenRoute({
        path: PATH,
        costLogLabel: "test-chat cost log",
        rateLimit: { max: 50, timeWindow: "1 hour" },
        schema: z.object({
          messages: z.array(z.object({ role: z.enum(["user"]), content: z.string() })),
        }),
        streamFormat: "ndjson",
        maxSteps: 1,
        getTools: async () => ({}),
      })
    );
    return app.inject({
      method: "POST",
      url: PATH,
      payload: { messages: [{ role: "user", content: "hello" }] },
    });
  }

  const calledModels = () =>
    vi.mocked(streamText).mock.calls.map(([call]) => (call.model as { modelId: string }).modelId);

  beforeEach(() => {
    vi.mocked(streamText).mockReset();
    vi.mocked(trackGenSpend).mockClear();
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
    vi.stubEnv("ANTHROPIC_API_KEY", "test-anthropic-key");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  it("retries with Haiku when Gemini fails before emitting an event", async () => {
    vi.mocked(streamText)
      .mockReturnValueOnce(overloaded())
      .mockImplementationOnce((options) => {
        const finish = options.onFinish as unknown as (result: unknown) => Promise<void>;
        return {
          fullStream: (async function* () {
            yield { type: "text-delta", text: "Hello from backup" };
            await finish({ usage: { inputTokens: 10, outputTokens: 2 }, finishReason: "stop" });
          })(),
        } as never;
      });

    const response = await post();

    expect(response.body).toContain("Hello from backup");
    expect(response.body).not.toContain("$genError");
    expect(calledModels()).toEqual(["gemini-3.1-flash-lite", "claude-haiku-5-5"]);
    expect(logLines.find((l) => l.msg === "test-chat cost log")).toMatchObject({
      modelId: "claude-haiku-5-5",
    });
    // Gemini worst case, then 10 input and 2 output tokens at Haiku rates.
    expect(vi.mocked(trackGenSpend).mock.calls.map(([cost]) => cost)).toEqual([6144, 2]);
  });

  it("names Haiku on the cost line when the fallback run fails too", async () => {
    vi.mocked(streamText).mockReturnValueOnce(overloaded()).mockReturnValueOnce(overloaded());

    await post();

    expect(logLines.find((l) => l.msg === "test-chat cost log")).toMatchObject({
      modelId: "claude-haiku-5-5",
    });
  });

  it("does not retry without an Anthropic key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.mocked(streamText).mockReturnValueOnce(overloaded());

    const response = await post();

    expect(response.body).toContain("busy");
    expect(calledModels()).toEqual(["gemini-3.1-flash-lite"]);
  });
});
