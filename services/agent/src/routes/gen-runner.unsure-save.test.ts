import { describe, it, expect, vi, beforeEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import type { GenStreamEvent } from "./gen-runner.js";

vi.mock("ai", () => ({
  streamText: vi.fn(),
  stepCountIs: vi.fn((n: number) => ({ type: "stepCount", count: n })),
  Output: { json: vi.fn() },
  tool: vi.fn((def: unknown) => def),
}));

vi.mock("@ai-sdk/anthropic", () => ({
  anthropic: vi.fn(() => ({ provider: "anthropic" })),
}));

import { streamText } from "ai";
import { createGenRunner } from "./gen-runner.js";
import { createAgentTools } from "./gen-agent-tools.js";

// The real tool's result joined to the real runner: the tool composes the failure
// copy and the runner reads it, so testing either alone misses a mismatch (#11324).

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

function problem(status: number) {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail: "Refused." },
  });
}

const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger;

const BOOKING = { id: "r1", venueId: "v1", status: "PENDING", tableId: "t1" };

function createMockApiClient() {
  return {
    reservations: {
      get: vi.fn().mockResolvedValue(BOOKING),
      update: vi.fn().mockResolvedValue(BOOKING),
    },
    tables: {
      list: vi.fn().mockResolvedValue({
        data: [
          { id: "t1", name: "Patio 2", tableNumber: "12", status: "AVAILABLE" },
          { id: "t2", name: "St. James", tableNumber: "3", status: "AVAILABLE" },
        ],
      }),
      updateStatus: vi.fn(),
    },
  };
}

async function completedStatus(api: ReturnType<typeof createMockApiClient>, table?: string) {
  const input = { reservationId: "r1", ...(table ? { table } : {}) };
  const tools = createAgentTools(log, api as never, {
    venueId: "v1",
    confirmedAction: { actionId: "call-1", toolName: "seat_reservation", toolInput: input },
  });
  const output = await tools.seat_reservation!.execute!(input as never, toolCtx);
  return statusOf(output, tools);
}

/** The runner's `tool_status` for one seat_reservation result. */
async function statusOf(output: unknown, tools: Record<string, unknown> = {}) {
  vi.mocked(streamText).mockReturnValueOnce({
    fullStream: (async function* () {
      yield { type: "tool-result", toolCallId: "call-1", toolName: "seat_reservation", output };
    })(),
  } as never);

  const events: GenStreamEvent[] = [];
  const runner = createGenRunner({
    systemPrompt: "test",
    modelId: "test-model",
    maxOutputTokens: 100,
    maxSteps: 5,
  });
  await runner.run([{ role: "user", content: "seat them" }], tools, async (event) => {
    events.push(event);
  });
  return events.find((event) => event.type === "tool_status");
}

describe("a half-saved seat_reservation through the runner (#11324)", () => {
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    api = createMockApiClient();
  });

  it("flags unsure when the step after a saved one is never answered", async () => {
    api.tables.updateStatus.mockRejectedValue(new TypeError("fetch failed"));

    const status = await completedStatus(api);

    expect(status).toMatchObject({ status: "complete", failed: true, unsure: true });
  });

  it("flags unsure when the saved step names a table with a full stop", async () => {
    api.tables.updateStatus.mockRejectedValue(problem(502));

    const status = await completedStatus(api, "St. James");

    expect(status).toMatchObject({ failed: true, unsure: true });
  });

  it("does not flag unsure when the server refused the step after a saved one", async () => {
    api.tables.updateStatus.mockRejectedValue(problem(409));

    const status = await completedStatus(api);

    expect(status).toMatchObject({ failed: true });
    expect(status).not.toHaveProperty("unsure");
  });
});

describe("the runner reads the typed outcome, not the wording (#11647)", () => {
  it("flags unsure from the outcome field alone", async () => {
    const status = await statusOf({ outcome: "unsure", error: "The line went quiet." });

    expect(status).toMatchObject({ failed: true, unsure: true });
  });

  it.each(["refused", "not-executed"])("flags %s as failed, not unsure", async (outcome) => {
    const status = await statusOf({ outcome, error: "Couldn't confirm the change was saved." });

    expect(status).toMatchObject({ failed: true });
    expect(status).not.toHaveProperty("unsure");
  });

  it("does not flag a saved write as failed", async () => {
    const status = await statusOf({ outcome: "saved", seated: true });

    expect(status).not.toHaveProperty("failed");
  });

  it("keeps reading the unsure flag of a family not yet migrated", async () => {
    const status = await statusOf({ error: "Anything.", unsure: true });

    expect(status).toMatchObject({ failed: true, unsure: true });
  });
});
