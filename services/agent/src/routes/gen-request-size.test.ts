/**
 * Request-size budget for the chat (#11378, ADR in docs/adr/). Every model call
 * resends the instructions and each active tool's schema, on up to 6 steps, and
 * the provider counts all of it against its input-token limit.
 *
 * The ceilings are the measured step-1 size plus 10%. Raising one needs a reason
 * written here; otherwise they only ratchet down.
 */
import type { FastifyBaseLogger } from "fastify";
import { describe, expect, it } from "vitest";
import { catalog } from "@mbe/rialto-catalog/catalog";
import { createAgentTools } from "./gen-agent-tools.js";
import { genAgentSystemPrompt, genAgentTools } from "./gen-agent.js";
import { genRequestSize } from "./gen-request-size.js";
import { CHAT_PAGE_NAMES } from "./gen-agent-prompt.js";
import type { ChatPage } from "./gen-agent-prompt.js";
import {
  activeToolNames,
  CORE_TOOL_NAMES,
  LOAD_TOOLS,
  TOOL_GROUPS,
} from "./gen-agent-tool-groups.js";

const LOG = { info() {}, warn() {}, error() {} } as unknown as FastifyBaseLogger;
const API = {} as Parameters<typeof createAgentTools>[1];

async function stepOneSize(page: ChatPage | undefined): Promise<number> {
  const tools = genAgentTools(createAgentTools(LOG, API));
  const prompt = genAgentSystemPrompt(
    { venueId: "venue_1", timeZone: "America/Los_Angeles", page },
    catalog.prompt()
  );
  const size = await genRequestSize(prompt, tools, activeToolNames({ page }, []));
  return size.instructionChars + size.toolChars;
}

// Measured 2026-12-08 (before grouping: ~89_300 on every page). Ceiling = measured + 10%.
const CEILINGS: Record<ChatPage | "none", number> = {
  none: 55_500,
  timeline: 57_200,
  dashboard: 70_000,
  reservations: 57_200,
  guests: 59_900,
  waitlist: 58_900,
  briefing: 55_500,
  night: 62_200,
  "floor-plans": 56_600,
  availability: 74_300,
  menus: 60_800,
  "booking-widget": 55_500,
  settings: 58_800,
};

describe("chat request size", () => {
  it.each(["none", ...CHAT_PAGE_NAMES] as const)(
    "step 1 on page %s stays under its ceiling",
    async (key) => {
      const size = await stepOneSize(key === "none" ? undefined : key);
      expect(size).toBeLessThanOrEqual(CEILINGS[key]);
    }
  );

  it("puts every chat tool in exactly one group or in core", () => {
    const owned = [...CORE_TOOL_NAMES, ...TOOL_GROUPS.flatMap((g) => g.tools)];
    expect([...owned].sort()).toEqual(Object.keys(createAgentTools(LOG, API)).sort());
    expect(new Set(owned).size).toBe(owned.length);
    expect(owned).not.toContain(LOAD_TOOLS);
  });
});
