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

// Measured 2026-12-25 (#13962) after tightening prompt & tool-description rules for
// live chat eval failures (confirm-button bypass refusal, modify without extra check,
// optional cancel reason, month+day in plain words, language matching, no invented slots,
// ask_choice before lookup/offer_form on missing/ambiguous details, and untrusted quoted
// guest names). Ceilings bumped to measured + ~200 chars (rounded to 50).
// 2027-01-02: +700 on every page for EmptyState's `illustration` enum (ADR-109), which the
// catalog prompt carries once per chat (measured +693 on each page).
const CEILINGS: Record<ChatPage | "none", number> = {
  none: 35_850,
  host: 38_950,
  timeline: 37_500,
  dashboard: 48_900,
  reservations: 37_450,
  guests: 39_850,
  waitlist: 38_950,
  briefing: 35_950,
  night: 42_000,
  "floor-plans": 38_050,
  availability: 53_000,
  menus: 40_750,
  "booking-widget": 35_950,
  settings: 38_950,
};

// Floor plan open in the editor: measured 38_146 (2026-12-25, #13962).
const EDITOR_OPEN_CEILING = 39_100;

// Cached static prefix alone: measured 18_273 (2026-12-25, #13962).
const STATIC_PREFIX_CEILING = 19_150;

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
