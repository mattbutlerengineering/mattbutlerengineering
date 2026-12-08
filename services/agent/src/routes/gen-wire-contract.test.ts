/**
 * Wire-format contract tests for the gen-agent route.
 *
 * These tests assert byte-identical wire formats: the Content-Type header,
 * exact body bytes, and framing of every event type. They must stay green
 * before and after the factory refactor to prove behavioral equivalence.
 */
import { describe, it, expect, vi, beforeAll, afterEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

vi.mock("ai", () => ({
  streamText: vi.fn(),
  stepCountIs: vi.fn((n: number) => ({ type: "stepCount", count: n })),
  Output: { object: vi.fn() },
  tool: vi.fn((def: unknown) => def),
}));

vi.mock("@ai-sdk/anthropic", () => ({
  anthropic: vi.fn(() => ({ provider: "anthropic", modelId: "claude-haiku-4.5" })),
}));

// Spend ceiling storage is Postgres-backed; these route tests don't exercise it.
vi.mock("../services/gen-spend-ceiling.js", async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return {
    ...actual,
    getGenSpendToday: vi.fn(async () => ({ generations: 0, costMicroUsd: 0 })),
    recordGenSpend: vi.fn(async () => {}),
    trackGenSpend: vi.fn(async () => {}),
    isSpendTrackingDegraded: vi.fn(() => false),
  };
});

vi.mock("@mbe/rialto-catalog/catalog", () => ({
  // gen-agent keeps only the component list, so the mock carries its markers.
  catalog: {
    prompt: vi.fn(
      () =>
        "mock system prompt\n\nAVAILABLE COMPONENTS (1):\n\n- MockCard: {}\n\nAVAILABLE ACTIONS:"
    ),
  },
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
import { buildApp } from "../app.js";

async function* mockStream<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

// ── gen-chat was removed (#7422) ─────────────────────────────────────────────

describe("removed gen-chat route", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it("POST /api/gen/chat is not registered", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/gen/chat",
      payload: { messages: [{ role: "user", content: "hello" }] },
    });

    expect(res.statusCode).toBe(404);
  });
});

// ── gen-agent wire contract (application/x-ndjson) ──────────────────────────

describe("gen-agent wire contract (application/x-ndjson)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it("Content-Type is exactly application/x-ndjson; charset=utf-8", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([{ type: "text-delta", text: "x" }]),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      providerMetadata: Promise.resolve({}),
    } as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: { messages: [{ role: "user", content: "hello" }] },
    });

    expect(res.headers["content-type"]).toBe("application/x-ndjson; charset=utf-8");
  });

  it("shared streaming headers are present", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([{ type: "text-delta", text: "x" }]),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1 }),
      providerMetadata: Promise.resolve({}),
    } as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: { messages: [{ role: "user", content: "hello" }] },
    });

    expect(res.headers["cache-control"]).toBe("no-cache");
    expect(res.headers["connection"]).toBe("keep-alive");
    expect(res.headers["x-accel-buffering"]).toBe("no");
  });

  it("text events are framed as NDJSON: JSON object + exactly one newline", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([
        { type: "text-delta", text: "Hello" },
        { type: "text-delta", text: " world" },
      ]),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
      providerMetadata: Promise.resolve({}),
    } as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: { messages: [{ role: "user", content: "hello" }] },
    });

    expect(res.statusCode).toBe(200);

    // Byte-exact: each line is JSON.stringify(event) + "\n"
    const expectedBody =
      "\n" +
      JSON.stringify({ type: "text", content: "Hello" }) +
      "\n" +
      JSON.stringify({ type: "text", content: " world" }) +
      "\n";
    expect(res.body).toBe(expectedBody);
  });

  it("tool_status events are framed as NDJSON lines", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "check_availability",
          input: { venueId: "v1" },
        },
        {
          type: "tool-result",
          toolCallId: "c1",
          toolName: "check_availability",
          result: { slots: [] },
        },
        // A final answer, so this run has real output beyond the tool_status
        // pair (see the next test for the all-tool_status case, #11033).
        { type: "text-delta", text: "No slots are open." },
      ]),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
      providerMetadata: Promise.resolve({}),
    } as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: { messages: [{ role: "user", content: "check" }] },
    });

    const lines = res.body
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));

    expect(lines).toEqual([
      { type: "tool_status", tool: "check_availability", status: "running" },
      { type: "tool_status", tool: "check_availability", status: "complete" },
      { type: "text", content: "No slots are open." },
    ]);
  });

  // #11033: the daily chat probe found "Which tables are open right now?"
  // coming back with no text, element or confirmation. A run whose only
  // output is the tool_status pair (a read tool the model never answered
  // from) must not close as a clean 200 with nothing for the user to see.
  it("answers $genError, not a clean 200, when the only output is tool_status", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "check_availability",
          input: { venueId: "v1" },
        },
        {
          type: "tool-result",
          toolCallId: "c1",
          toolName: "check_availability",
          result: { slots: [] },
        },
      ]),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
      providerMetadata: Promise.resolve({}),
    } as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: { messages: [{ role: "user", content: "check" }] },
    });

    expect(res.statusCode).toBe(200);
    const lines = res.body
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));

    expect(lines).toEqual([
      { type: "tool_status", tool: "check_availability", status: "running" },
      { type: "tool_status", tool: "check_availability", status: "complete" },
      // Chat-specific copy (#11043): the factory's generic "no UI" message
      // would misdescribe a failed chat reply as a failed UI generation.
      { $genError: expect.stringMatching(/don't have an answer/i), code: "noOutput" },
    ]);
  });

  // #11043 regression: a confirmed write already mutated state by the time
  // its tool_status:complete fires. The real /api/gen/agent wiring (its own
  // createEventSerializer drops the write's action_request on the confirm
  // resend, exactly like the propose/confirm handshake) must still treat that
  // completion as real output, not a failure — unlike the read-only case above.
  it("does NOT answer $genError for a successful confirmed write with no closing text", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([
        {
          type: "tool-call",
          toolCallId: "c1",
          toolName: "seat_walk_in",
          input: { partySize: 2, tableId: "t1" },
        },
        {
          type: "tool-result",
          toolCallId: "c1",
          toolName: "seat_walk_in",
          result: { reservation: { id: "r1" } },
        },
      ]),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
      providerMetadata: Promise.resolve({}),
    } as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: {
        messages: [{ role: "user", content: "seat a walk-in of 2" }],
        actionConfirm: {
          actionId: "c1",
          toolName: "seat_walk_in",
          toolInput: { partySize: 2, tableId: "t1" },
        },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('"$genError"');
    expect(res.body).toContain('"tool_status"');
  });

  it("action_request events are framed as NDJSON lines", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([
        {
          type: "tool-call",
          toolCallId: "call-3",
          toolName: "create_reservation",
          input: { guestName: "Smith", date: "2026-06-18" },
        },
        {
          type: "tool-result",
          toolCallId: "call-3",
          toolName: "create_reservation",
          result: {},
        },
      ]),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
      providerMetadata: Promise.resolve({}),
    } as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: { messages: [{ role: "user", content: "book" }] },
    });

    const lines = res.body
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));

    expect(lines[0]).toMatchObject({
      type: "action_request",
      actionId: "call-3",
      toolName: "create_reservation",
      toolInput: { guestName: "Smith", date: "2026-06-18" },
    });
  });

  it("element events are framed as NDJSON lines", async () => {
    const elementSpec = { id: "card-1", type: "Card", props: { title: "Slots" }, children: [] };

    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: mockStream([
        {
          type: "tool-call",
          toolCallId: "c2",
          toolName: "render_component",
          input: { elements: [elementSpec] },
        },
        {
          type: "tool-result",
          toolCallId: "c2",
          toolName: "render_component",
          result: { rendered: true },
        },
      ]),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 3 }),
      providerMetadata: Promise.resolve({}),
    } as never);

    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: { messages: [{ role: "user", content: "show" }] },
    });

    const lines = res.body
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));

    expect(lines).toContainEqual({ type: "element", element: elementSpec });
  });

  it("400 for missing messages field", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/gen/agent",
      payload: {},
    });

    expect(res.statusCode).toBe(400);
  });
});
