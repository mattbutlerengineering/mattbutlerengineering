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
import { genAgentSystemPromptParts, genAgentTools } from "./gen-agent.js";
import { genRequestSize } from "./gen-request-size.js";
import {
  buildStaticAgentPrompt,
  chatComponentReference,
  CHAT_PAGE_NAMES,
} from "./gen-agent-prompt.js";
import type { ChatFocus, ChatPage } from "./gen-agent-prompt.js";
import { defaultAutonomySettings } from "../services/agent-autonomy-policy.js";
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
  const prompt = genAgentSystemPromptParts(
    { venueId: "venue_1", timeZone: "America/Los_Angeles", page, focus },
    catalog.prompt()
  );
  const size = await genRequestSize(prompt, tools, activeToolNames({ page }, []));
  return size.instructionChars + size.toolChars;
}

// Measured 2026-12-25 after adding core read tool inspect_ref (#13719, compact
// schema for reading slices/fields of stashed oversized read outputs so multi-step
// turns avoid resending raw large payloads). Ceilings bumped to measured + ~250 chars
// (rounded to 50); static cached prefix is untouched. Raised 300 chars on every page
// (2026-12-25, #13705) for get_group_tonight_overview, a counts-only group read tool.
// Raised on every page again (2026-12-25, #13686) for the new "recovery" tool group's
// line in load_tools' always-sent description (draft_recovery_reply / send_recovery_reply
// are not preloaded on any page, so only that one line's bytes land everywhere).
const CEILINGS: Record<ChatPage | "none", number> = {
  none: 33_650,
  host: 36_750,
  timeline: 35_300,
  dashboard: 46_700,
  reservations: 35_250,
  guests: 37_650,
  waitlist: 36_750,
  briefing: 33_750,
  night: 39_800,
  "floor-plans": 35_850,
  availability: 50_750,
  menus: 38_550,
  "booking-widget": 33_750,
  settings: 36_750,
};

// Floor plan open in the editor: measured 36_601 (2026-12-25, #13686, same load_tools growth).
const EDITOR_OPEN_CEILING = 36_900;

// Cached static prefix alone: measured 16_822 (2026-12-20, #12941); raised to
// 17_350 (2026-12-24, #13713) for the table-status routing rule (update_table_status
// vs offer_form/ask_choice) so the daily probe's "any available table" request proposes a write.
const STATIC_PREFIX_CEILING = 17_350;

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

  // #12941: Anthropic's ephemeral prompt cache stays warm only if the cached
  // prefix is byte-identical across navigations, focuses, memory edits, and autonomy changes.
  it("keeps the cached static prefix byte-identical across pages, focus, memory, and autonomy", () => {
    const catalogPrompt = catalog.prompt();
    const expected = buildStaticAgentPrompt({
      catalogPrompt: chatComponentReference(catalogPrompt),
    });
    expect(expected.length).toBeLessThanOrEqual(STATIC_PREFIX_CEILING);
    expect(expected).not.toContain("Today is ");

    for (const page of [undefined, ...CHAT_PAGE_NAMES] as const) {
      const parts = genAgentSystemPromptParts(
        {
          venueId: "venue_1",
          timeZone: "America/Los_Angeles",
          page,
          focus:
            page === "floor-plans"
              ? { kind: "floorPlan", id: "plan_1" }
              : { kind: "reservation", id: "res_1" },
          focusDate: "2026-12-20",
          memoryNotes: [{ content: "Prefer corner booths for VIPs" }],
          recentEntities: [
            { kind: "guest", id: "g42", label: "Maria Garcia" },
            { kind: "reservation", id: "r99", label: "Maria Garcia (19:30)" },
          ],
          autonomy: { ...defaultAutonomySettings(), menus: "observe" },
        },
        catalogPrompt
      );
      expect(parts.staticPrefix).toBe(expected);
      expect(parts.dynamicContext).toContain("Today is ");
      expect(parts.dynamicContext).toContain("Prefer corner booths for VIPs");
      expect(parts.dynamicContext).toContain("guest: id=g42");
      expect(parts.staticPrefix).not.toContain("g42");
    }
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
