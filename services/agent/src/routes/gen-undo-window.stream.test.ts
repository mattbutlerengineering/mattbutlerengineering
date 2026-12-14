import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import type { ToolSet } from "ai";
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
import { gateWriteTools } from "./gen-agent-tools.js";

const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger;
const toolCtx = { toolCallId: "call-1", messages: [], abortSignal: undefined as never };

function gated(toolName: string, execute: () => Promise<object>, listChanges = vi.fn()) {
  const tools = {
    [toolName]: { description: "x", inputSchema: z.object({}), execute },
  } as unknown as ToolSet;
  const api = { availability: { listChanges } } as never;
  const wrapped = gateWriteTools(
    tools,
    log,
    async () => undefined,
    { actionId: "call-1", toolName, toolInput: {} },
    undefined,
    { api, venueId: "v1", userId: "user-1" }
  );
  return { run: () => wrapped[toolName]!.execute!({} as never, toolCtx as never) };
}

async function completeEvent(toolName: string, output: unknown) {
  vi.mocked(streamText).mockReturnValueOnce({
    fullStream: (async function* () {
      yield { type: "tool-result", toolCallId: "call-1", toolName, output };
    })(),
  } as never);
  const events: GenStreamEvent[] = [];
  await createGenRunner({
    systemPrompt: "t",
    modelId: "m",
    maxOutputTokens: 100,
    maxSteps: 5,
  }).run([{ role: "user", content: "go" }], {}, async (event) => {
    events.push(event);
  });
  return events.find((event) => event.type === "tool_status");
}

describe("the confirmed write gate adds the undo report", () => {
  it("an undoable tool's saved result carries changeId and expiresAt", async () => {
    const at = new Date().toISOString();
    const listChanges = vi.fn().mockResolvedValue({
      items: [{ id: "chg_9", actorId: "user-1", at, notifiedGuests: false }],
    });
    const { run } = gated("pause_tables", async () => ({ outcome: "saved" }), listChanges);

    const result = (await run()) as { undo: { changeId: string; expiresAt: string } };

    expect(result.undo.changeId).toBe("chg_9");
    expect(Date.parse(result.undo.expiresAt)).toBe(Date.parse(at) + 10 * 60 * 1000);
  });

  it("another write tool's saved result says it is not undoable", async () => {
    const { run } = gated("update_guest", async () => ({ outcome: "saved" }));
    expect(await run()).toMatchObject({ undo: { undoable: false, reason: expect.any(String) } });
  });
});

describe("the stream", () => {
  it("tool_status complete carries the undo report", async () => {
    const undo = { changeId: "chg_9", expiresAt: "2026-12-14T20:10:00.000Z" };
    const status = await completeEvent("pause_tables", { outcome: "saved", undo });
    expect(status).toMatchObject({ status: "complete", undo });
  });

  it("carries the not-undoable report too", async () => {
    const undo = { undoable: false, reason: "Guests were already told, so this can't be undone." };
    const status = await completeEvent("send_win_back", { outcome: "saved", undo });
    expect(status).toMatchObject({ status: "complete", undo });
  });

  it("omits undo when the result has none", async () => {
    const status = await completeEvent("pause_tables", { outcome: "saved" });
    expect(status).not.toHaveProperty("undo");
  });
});
