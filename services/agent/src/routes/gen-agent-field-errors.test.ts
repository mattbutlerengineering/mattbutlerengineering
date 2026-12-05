import { describe, it, expect, vi } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";

const log = {
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
  debug: vi.fn(),
  fatal: vi.fn(),
  trace: vi.fn(),
  child: vi.fn(),
  silent: vi.fn(),
  level: "info",
} as unknown as FastifyBaseLogger;

const ctx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

describe("confirmed action with edited input: field errors", () => {
  function setup(toolInput: Record<string, unknown>) {
    const api = { tables: { list: vi.fn(), updateStatus: vi.fn() } };
    const tools = createAgentTools(log, api as never, {
      venueId: "v1",
      confirmedAction: { actionId: "a1", toolName: "update_table_status", toolInput },
    });
    return { api, tools };
  }
  const run = (tools: ReturnType<typeof setup>["tools"]) =>
    tools.update_table_status!.execute!({ table: "3", status: "DIRTY" } as never, ctx) as Promise<
      Record<string, unknown>
    >;

  it("returns per-field errors and writes nothing for invalid edited input", async () => {
    const { api, tools } = setup({ table: "3", status: "NOPE" });
    const result = await run(tools);
    expect(result).toMatchObject({ fieldErrors: { status: expect.any(String) } });
    expect(result.error).toEqual(expect.any(String));
    expect(result.toolInput).toEqual({ table: "3", status: "NOPE" });
    expect(api.tables.list).not.toHaveBeenCalled();
    expect(api.tables.updateStatus).not.toHaveBeenCalled();
  });

  it("does not spend the single use on a validation failure", async () => {
    const { api, tools } = setup({ table: "3", status: "NOPE" });
    await run(tools);
    api.tables.list.mockResolvedValue({ data: [] });
    const again = await run(tools);
    // Still refused as invalid, not as "already attempted".
    expect(again).toMatchObject({ fieldErrors: { status: expect.any(String) } });
  });
});
