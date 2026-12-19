import { describe, it, expect, vi } from "vitest";
import { asSchema } from "ai";
import type { ToolSet } from "ai";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import {
  CORE_TOOL_NAMES,
  FORM_COVERED_TOOL_NAMES,
  LOAD_TOOLS,
  TOOL_GROUPS,
  TOOL_GROUP_IDS,
  createLoadToolsTool,
} from "./gen-agent-tool-groups.js";

/**
 * Pins the chat tool surface (#12070, ADR-065): the name, description and input
 * schema of every gen-agent tool. A rename or an edit to a description or schema
 * fails until the snapshot is updated in the same PR, which also trips the
 * chat-eval path gate. Follows mcp-conformance.test.ts.
 */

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

/** Every tool the chat can offer, keyed by name: the built set plus load_tools. */
function allTools(): ToolSet {
  const built = createAgentTools(log, {} as never, {
    venueId: "v1",
    userId: "u1",
    timeZone: "America/New_York",
    locale: "en-US",
    floorPlanId: "fp1",
  });
  return { ...built, [LOAD_TOOLS]: createLoadToolsTool() };
}

/** Where each tool is offered: "core" or the id of the one group that holds it. */
function placement(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const add = (name: string, where: string) => {
    out[name] = [...(out[name] ?? []), where];
  };
  CORE_TOOL_NAMES.forEach((n) => add(n, "core"));
  FORM_COVERED_TOOL_NAMES.forEach((n) => add(n, "form_covered"));
  TOOL_GROUPS.forEach((g) => g.tools.forEach((n) => add(n, g.id)));
  add(LOAD_TOOLS, "core");
  return out;
}

function describeTool(name: string, t: ToolSet[string], where: string[]) {
  return {
    name,
    placement: where,
    description: t.description ?? null,
    inputSchema: asSchema(t.inputSchema).jsonSchema,
  };
}

describe("gen-agent tool definitions (#12070)", () => {
  const tools = allTools();
  const where = placement();

  it("every tool group is declared, and holds only tools that exist", () => {
    expect(TOOL_GROUPS.map((g) => g.id)).toEqual([...TOOL_GROUP_IDS]);
    const missing = TOOL_GROUPS.flatMap((g) =>
      g.tools.filter((n) => !(n in tools)).map((n) => `${g.id}:${n}`)
    );
    expect(missing).toEqual([]);
  });

  it("every built tool is placed in core or exactly one group", () => {
    const unplaced = Object.keys(tools).filter((n) => (where[n]?.length ?? 0) !== 1);
    expect(unplaced).toEqual([]);
  });

  it("serializes every tool's name, description and input schema", () => {
    const snapshot = Object.keys(tools)
      .sort()
      .map((name) => describeTool(name, tools[name]!, where[name] ?? []));
    expect(snapshot).toMatchSnapshot();
  });
});
