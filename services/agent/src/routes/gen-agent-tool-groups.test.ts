/** Chat tools load by group (#11378): what is offered on each step. */
import type { FastifyBaseLogger } from "fastify";
import type * as Ai from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const streamText = vi.hoisted(() => vi.fn());
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof Ai>()),
  streamText,
}));

import { createGenRunner, GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import { createAgentTools } from "./gen-agent-tools.js";
import { genAgentSystemPrompt, genAgentTools } from "./gen-agent.js";
import { CHAT_PAGE_NAMES } from "./gen-agent-prompt.js";
import {
  activeToolNames,
  CORE_TOOL_NAMES,
  createLoadToolsTool,
  FORM_COVERED_TOOL_NAMES,
  guidanceFor,
  LOAD_TOOLS,
  TOOL_GROUPS,
} from "./gen-agent-tool-groups.js";

const CATALOG = "AVAILABLE COMPONENTS (1):\n- Card\n\nAVAILABLE ACTIONS:";
const LOG = { info() {}, warn() {}, error() {} } as unknown as FastifyBaseLogger;
const load = (...groups: string[]) => ({
  toolCalls: [{ toolName: LOAD_TOOLS, input: { groups } }],
});

describe("activeToolNames", () => {
  it("offers only core and load_tools with no page", () => {
    expect(activeToolNames({}, [])).toEqual([...CORE_TOOL_NAMES, LOAD_TOOLS]);
  });

  it("offers the page's group from step 1", () => {
    expect(activeToolNames({ page: "menus" }, [])).toContain("update_menu_item");
    expect(activeToolNames({ page: "menus" }, [])).not.toContain("list_waitlist");
    expect(activeToolNames({ page: "host" }, [])).toContain("list_waitlist");
    expect(activeToolNames({ page: "host" }, [])).toContain("seat_waitlist_party");
  });

  it("adds the groups loaded in earlier steps", () => {
    const names = activeToolNames({}, [load("waitlist"), load("deposits")]);
    expect(names).toContain("seat_waitlist_party");
    expect(names).toContain("get_deposit_status");
  });

  it("ignores a load_tools call with unusable input", () => {
    const steps = [{ toolCalls: [{ toolName: LOAD_TOOLS, input: "waitlist" }] }];
    expect(activeToolNames({}, steps)).toEqual(activeToolNames({}, []));
  });

  it.each(GEN_WRITE_TOOL_NAMES)("can run a confirmed %s from any page", (confirmedTool) => {
    expect(activeToolNames({ confirmedTool }, [])).toContain(confirmedTool);
    expect(activeToolNames({ page: "night", confirmedTool }, [])).toContain(confirmedTool);
  });

  it.each(FORM_COVERED_TOOL_NAMES)(
    "never offers %s as a write proposal, since offer_form opens its form (#12621)",
    (name) => {
      expect(activeToolNames({}, [])).not.toContain(name);
      expect(activeToolNames({ page: "timeline" }, [])).not.toContain(name);
      expect(activeToolNames({}, [load(...TOOL_GROUPS.map((g) => g.id))])).not.toContain(name);
      expect(activeToolNames({}, [])).toContain("offer_form");
    }
  );

  it("covers exactly the forms offer_form can open", () => {
    expect([...FORM_COVERED_TOOL_NAMES].sort()).toEqual(["create_reservation", "seat_walk_in"]);
  });

  it("puts the confirmed tool's guidance in the prompt", () => {
    const prompt = genAgentSystemPrompt(
      { page: "night", actionConfirm: { toolName: "send_win_back" } },
      CATALOG
    );
    for (const line of guidanceFor(["guests"])) expect(prompt).toContain(line);
  });

  it("withholds all tools when hasVenue is false and no action is being confirmed (#13636)", () => {
    expect(activeToolNames({ hasVenue: false }, [])).toEqual([]);
    expect(activeToolNames({ page: "night", hasVenue: false }, [])).toEqual([]);
    expect(activeToolNames({ hasVenue: false, confirmedTool: "cancel_reservation" }, [])).toContain(
      "cancel_reservation"
    );
  });
});

describe("chat system prompt", () => {
  it("offers floor plan proposals on the floor plans page (#10620)", () => {
    expect(activeToolNames({ page: "floor-plans" }, [])).toContain("propose_floor_plan_changes");
  });

  it.each([undefined, ...CHAT_PAGE_NAMES])("points layout edits to the editor on %s", (page) => {
    const prompt = genAgentSystemPrompt({ page }, CATALOG);
    expect(prompt).toMatch(/Editing a layout \(tables, walls, sections\) stays/);
  });

  it("carries only the active groups' guidance, and the safety rules always", () => {
    const prompt = genAgentSystemPrompt({ page: "menus" }, CATALOG);
    for (const group of TOOL_GROUPS) {
      const active = group.id === "menus" || group.id === "menu_structure";
      for (const line of group.guidance) expect(prompt.includes(line)).toBe(active);
    }
    expect(prompt).toMatch(/Confirm or Cancel button/);
    expect(prompt).toMatch(/couldn't confirm a change/);
    expect(prompt).toMatch(/call load_tools/);
  });

  it.each([undefined, ...CHAT_PAGE_NAMES])("keeps cross-group rules on page %s", (page) => {
    const prompt = genAgentSystemPrompt({ page }, CATALOG);
    expect(prompt).toMatch(
      /seat_waitlist_party \(load the waitlist group first\), not the walkIn form/
    );
    expect(prompt).toContain("Never list a card's fields.");
    expect(prompt).toContain("Never repeat a guest's email or phone.");
  });
});

describe("load_tools", () => {
  it("lists every group and returns the loaded groups' guidance", async () => {
    const loadTools = createLoadToolsTool();
    for (const group of TOOL_GROUPS) expect(loadTools.description).toContain(group.summary);
    const result = await loadTools.execute!(
      { groups: ["waitlist"] },
      { toolCallId: "t", messages: [], context: {} }
    );
    expect(result).toEqual({ loaded: ["waitlist"], guidance: guidanceFor(["waitlist"]) });
  });

  it.each([
    ["schedule", ["adding or removing services", "seating pattern"]],
    ["settings", ["postal address", "theme"]],
    ["menus", ["delete menus, sections or items"]],
    ["insights", ["heatmap"]],
  ])("names the requests whose page pointer lives in the %s group", (id, phrases) => {
    const group = TOOL_GROUPS.find((g) => g.id === id);
    for (const phrase of phrases) expect(group?.summary.toLowerCase()).toContain(phrase);
  });

  it("is a chat tool only: MCP's createAgentTools does not have it", () => {
    const tools = createAgentTools(LOG, {} as Parameters<typeof createAgentTools>[1]);
    expect(Object.keys(tools)).not.toContain(LOAD_TOOLS);
    expect(Object.keys(genAgentTools(tools))).toContain(LOAD_TOOLS);
  });
});

describe("prepareStep with grouped tools", () => {
  const tools = genAgentTools(createAgentTools(LOG, {} as Parameters<typeof createAgentTools>[1]));

  beforeEach(() => {
    streamText.mockReset();
    streamText.mockImplementation(() => {
      throw new Error("captured");
    });
  });

  async function prepareStep() {
    const runner = createGenRunner({
      systemPrompt: "s",
      modelId: "m",
      maxSteps: 6,
      maxOutputTokens: 100,
      telemetryFunctionId: "t",
      getActiveTools: (steps) => activeToolNames({ page: "waitlist" }, steps),
    });
    await runner.run([], tools, async () => {}).catch(() => {});
    return streamText.mock.calls[0]![0].prepareStep as (arg: object) => {
      activeTools?: string[];
    };
  }

  it("scopes an ordinary step to the active tools", async () => {
    const step = await prepareStep();
    expect(step({ stepNumber: 1, steps: [load("menus")] }).activeTools).toEqual(
      activeToolNames({ page: "waitlist" }, [load("menus")])
    );
  });

  it("offers only active proposal tools on the last step", async () => {
    const step = await prepareStep();
    const names = step({ stepNumber: 5, steps: [load("menus")] }).activeTools!;
    expect(names).toContain("seat_waitlist_party");
    expect(names).toContain("update_menu_item");
    expect(names).not.toContain("send_win_back");
    expect(names).not.toContain("list_waitlist");
    expect(names).not.toContain(LOAD_TOOLS);
  });
});
