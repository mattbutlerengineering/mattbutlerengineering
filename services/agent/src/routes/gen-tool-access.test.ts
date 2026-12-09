/** Every chat tool declares read or write (#11330); a tool that declares neither is held. */
import type { FastifyBaseLogger } from "fastify";
import { tool } from "ai";
import type { ToolSet } from "ai";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAgentTools, gateWriteTools } from "./gen-agent-tools.js";
import { GEN_READ_TOOL_NAMES, GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";

const LOG = { info() {}, warn() {}, error() {} } as unknown as FastifyBaseLogger;
const describeProposal = async () => undefined;

describe("chat tool access declarations", () => {
  const names = Object.keys(createAgentTools(LOG, {} as Parameters<typeof createAgentTools>[1]));

  it("declares every tool as read or write", () => {
    const declared = new Set<string>([...GEN_READ_TOOL_NAMES, ...GEN_WRITE_TOOL_NAMES]);
    expect(names.filter((name) => !declared.has(name))).toEqual([]);
  });

  it("declares no tool as both", () => {
    const writes = new Set<string>(GEN_WRITE_TOOL_NAMES);
    expect(GEN_READ_TOOL_NAMES.filter((name) => writes.has(name))).toEqual([]);
  });

  it("declares no tool that does not exist", () => {
    const real = new Set(names);
    const declared = [...GEN_READ_TOOL_NAMES, ...GEN_WRITE_TOOL_NAMES];
    expect(declared.filter((name) => !real.has(name))).toEqual([]);
  });

  it("holds a tool that declares neither instead of running it", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const tools: ToolSet = {
      brand_new_tool: tool({ description: "x", inputSchema: z.object({}), execute }),
      check_availability: tool({ description: "x", inputSchema: z.object({}), execute }),
    };
    const gated = gateWriteTools(tools, LOG, describeProposal);
    const held = await gated.brand_new_tool?.execute?.({} as never, {} as never);
    expect(held).toMatchObject({ pendingConfirmation: true });
    expect(execute).not.toHaveBeenCalled();
    await gated.check_availability?.execute?.({} as never, {} as never);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
