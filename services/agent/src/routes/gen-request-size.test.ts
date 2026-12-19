/**
 * Request-size budget for the chat (#11378, ADR in docs/adr/). Every model call
 * resends the instructions and each active tool's schema, on up to 6 steps, and
 * the provider counts all of it against its input-token limit.
 *
 * The ceilings are the measured step-1 size plus a little headroom. Raising one needs a reason
 * written here; otherwise they only ratchet down.
 */
import type { FastifyBaseLogger } from "fastify";
import { describe, expect, it } from "vitest";
import { catalog } from "@mbe/rialto-catalog/catalog";
import { createAgentTools } from "./gen-agent-tools.js";
import { genAgentSystemPrompt, genAgentTools } from "./gen-agent.js";
import { genRequestSize } from "./gen-request-size.js";
import { CHAT_PAGE_NAMES } from "./gen-agent-prompt.js";
import type { ChatFocus, ChatPage } from "./gen-agent-prompt.js";
import {
  activeToolNames,
  CORE_TOOL_NAMES,
  FORM_COVERED_TOOL_NAMES,
  LOAD_TOOLS,
  TOOL_GROUPS,
} from "./gen-agent-tool-groups.js";

const LOG = { info() {}, warn() {}, error() {} } as unknown as FastifyBaseLogger;
const API = {} as Parameters<typeof createAgentTools>[1];

async function stepOneSize(page: ChatPage | undefined, focus?: ChatFocus): Promise<number> {
  const tools = genAgentTools(createAgentTools(LOG, API));
  const prompt = genAgentSystemPrompt(
    { venueId: "venue_1", timeZone: "America/Los_Angeles", page, focus },
    catalog.prompt()
  );
  const size = await genRequestSize(prompt, tools, activeToolNames({ page }, []));
  return size.instructionChars + size.toolChars;
}

// Measured 2026-12-08 after trimming the component reference to the chat's
// components (#11502; before grouping: ~89_300 on every page, before the trim
// ~50_700 with no page). Ceiling = measured + ~5%.
const CEILINGS: Record<ChatPage | "none", number> = {
  none: 31_050,
  timeline: 32_650,
  dashboard: 44_050,
  reservations: 32_650,
  guests: 35_050,
  waitlist: 34_150,
  briefing: 31_150,
  night: 37_150,
  "floor-plans": 33_250,
  availability: 48_150,
  menus: 35_950,
  "booking-widget": 31_150,
  settings: 34_150,
};

// Raised 600 on every page except dashboard and availability (#12048): suggest_followups, ask_choice
// and propose_plan join core (measured +530 chars: three short tool schemas and three guidance lines).

// Raised 150 on every page (#12617): ask_choice gains recommended and why, and the guidance asks for
// a recommendation and followups after every answer (measured +120 chars).

// Raised ~500 on every page (#12619): offer_navigation joins core (measured +485 chars: one tool schema).

// Raised ~1_000 on every page (#12620): offer_form joins core (measured +~940 chars: one tool schema and one guidance line).

// Floor plan open in the editor: measured 30_546 (53_972 before the trim, #11502).
const EDITOR_OPEN_CEILING = 34_250;

describe("chat request size", () => {
  it.each(["none", ...CHAT_PAGE_NAMES] as const)(
    "step 1 on page %s stays under its ceiling",
    async (key) => {
      const size = await stepOneSize(key === "none" ? undefined : key);
      expect(size).toBeLessThanOrEqual(CEILINGS[key]);
    }
  );

  // The editor-open request adds the floor plan guidance line on top of the page's (#11502).
  it("step 1 with a floor plan open in the editor stays under its ceiling", async () => {
    const size = await stepOneSize("floor-plans", { kind: "floorPlan", id: "plan_1" });
    expect(size).toBeLessThanOrEqual(EDITOR_OPEN_CEILING);
  });

  it("puts every chat tool in exactly one group or in core", () => {
    const owned = [
      ...CORE_TOOL_NAMES,
      ...FORM_COVERED_TOOL_NAMES,
      ...TOOL_GROUPS.flatMap((g) => g.tools),
    ];
    expect([...owned].sort()).toEqual(Object.keys(createAgentTools(LOG, API)).sort());
    expect(new Set(owned).size).toBe(owned.length);
    expect(owned).not.toContain(LOAD_TOOLS);
  });
});
