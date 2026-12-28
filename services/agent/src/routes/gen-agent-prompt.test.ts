import { describe, it, expect } from "vitest";
import { catalog } from "@mbe/rialto-catalog/catalog";
import {
  buildAgentSystemPrompt as buildScopedPrompt,
  buildDynamicAgentContext,
  buildStaticAgentPrompt,
  CHAT_COMPONENTS,
  chatComponentReference,
  formatMemoryNotesBlock,
} from "./gen-agent-prompt.js";
import { MAX_PROMPT_MEMORY_CHARS } from "../services/venue-knowledge.js";
import { defaultAutonomySettings } from "../services/agent-autonomy-policy.js";
import { TOOL_GROUP_IDS } from "./gen-agent-tool-groups.js";
import { genAgentSystemPrompt } from "./gen-agent.js";

const NOW = new Date("2026-10-25T02:00:00Z"); // Sat Oct 24, 7pm Pacific

// Domain lines are asserted with their group active; scoping itself is in gen-agent-tool-groups.test.ts.
const buildAgentSystemPrompt = (ctx: Parameters<typeof buildScopedPrompt>[0]) =>
  buildScopedPrompt({ groups: TOOL_GROUP_IDS, ...ctx });

describe("buildAgentSystemPrompt", () => {
  it("guides the conversation tools in at most 6 lines (#12048)", () => {
    const prompt = buildScopedPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const lines = prompt
      .split("\n")
      .filter((l) => /^(ask_choice|propose_plan|suggest_followups):/.test(l));
    expect(lines.map((l) => l.split(":")[0]).sort()).toEqual([
      "ask_choice",
      "propose_plan",
      "suggest_followups",
    ]);
    expect(lines.length).toBeLessThanOrEqual(6);
  });

  it("offers ask_choice for any missing detail with few values, with a recommendation (#12617)", () => {
    const prompt = buildScopedPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const line = prompt.split("\n").find((l) => l.startsWith("ask_choice:")) ?? "";
    expect(line).not.toContain("blocks a write");
    expect(line).toContain("6 or fewer");
    expect(line).toContain("recommended");
  });

  it("anchors relative dates to the venue's today, not UTC's", () => {
    const prompt = buildAgentSystemPrompt({
      venueId: "venue-1",
      timeZone: "America/Los_Angeles",
      now: NOW,
      catalogPrompt: "CATALOG",
    });

    expect(prompt).toContain("Saturday, 2026-10-24");
    expect(prompt).toContain("America/Los_Angeles");
    expect(prompt).not.toContain("2026-10-25");
  });

  it("limits the assistant to restaurant work and redirects anything else briefly", () => {
    const prompt = buildAgentSystemPrompt({
      venueId: "venue-1",
      timeZone: "America/Los_Angeles",
      now: NOW,
      catalogPrompt: "CATALOG",
    });
    const scope = prompt.split("\n").find((line) => /Stay on the restaurant's work/.test(line));

    expect(scope).toBeDefined();
    expect(scope).toMatch(/reservations, tables, guests/);
    expect(scope).toMatch(/one short sentence/);
    expect(scope).toMatch(/no tool/i);
  });

  it("tells the model the venue is already selected and never to ask for ids", () => {
    const prompt = buildAgentSystemPrompt({
      venueId: "venue-1",
      now: NOW,
      catalogPrompt: "CATALOG",
    });

    expect(prompt).toMatch(/venue is already selected/i);
    expect(prompt).toMatch(/never ask .*venue ID/i);
    expect(prompt).not.toMatch(/no venue is selected/i);
  });

  it("asks the user to pick a venue when none is selected", () => {
    const prompt = buildAgentSystemPrompt({ now: NOW, catalogPrompt: "CATALOG" });

    expect(prompt).toMatch(/no venue is selected/i);
  });

  it("tells the model its earlier replies were grounded, so it stops 'correcting' them", () => {
    // Live run 2026-10-24: history carries only reply text, not tool calls, so
    // every turn opened with "I hadn't checked the system before I answered".
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });

    expect(prompt).toMatch(/earlier replies .*tool results/i);
    expect(prompt).toMatch(/don't apologize for or correct/i);
  });

  it("explains the table status lifecycle in staff terms", () => {
    // Live run 2026-10-24: "I can't tell whether READY tables are free to seat."
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });

    expect(prompt).toContain("AVAILABLE");
    expect(prompt).toMatch(/only an AVAILABLE table can be seated/i);
    expect(prompt).toMatch(/"clean", that means READY/i);
    expect(prompt).toMatch(/plain words/i);
  });

  it("routes table status updates to update_table_status and resolves 'any' matching table without ask_choice (#13713)", () => {
    // Daily chat probe #13713: "Update any available table's status to occupied right now."
    // must propose update_table_status for confirmation instead of opening walkIn or calling ask_choice.
    const staticPrompt = buildStaticAgentPrompt({ catalogPrompt: "CATALOG" });

    expect(staticPrompt).toMatch(/update_table_status/);
    expect(staticPrompt).toMatch(/not offer_form/i);
    expect(staticPrompt).toMatch(/for "any" table.*get_table_status.*pick one/i);
    expect(staticPrompt).toMatch(/instead of ask_choice/i);
  });

  it("finds a guest by name with search_guests, not the dossier (#14023)", () => {
    const staticPrompt = buildStaticAgentPrompt({ catalogPrompt: "CATALOG" });

    expect(staticPrompt).toContain("to find or pull up a guest by name, call search_guests");
  });

  it("points staff at the Confirm button, never at typing yes", () => {
    // Live run 2026-10-24: the model said "Reply yes to confirm", but typing a
    // message while a confirm is pending cancels it in the chat UI.
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });

    expect(prompt).toMatch(/Confirm or Cancel button/);
    expect(prompt).toMatch(/never ask them to type yes/i);
  });

  // #7918: the chat makes Tonight changes and undoes the newest change; every
  // other availability change belongs on the Availability page.
  it("scopes availability changes to Tonight and undo, and sends the rest to the Availability page", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/Tonight availability/i);
    expect(prompt).toMatch(/change_tonight_availability/);
    expect(prompt).toMatch(
      /list_tonight_changes .*before .*end_tonight_change .*undo_availability_change/i
    );
    expect(prompt).toMatch(/finish it on the Availability page/i);
  });

  // #9934: the coming week's changes are a chat read, holidays excepted.
  it("routes 'what changes this week' to list_upcoming_changes in en/es/fr, holidays excluded", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const line = prompt.split("\n").find((l) => /list_upcoming_changes/.test(l));

    expect(line).toMatch(/what changes this week/i);
    expect(line).toMatch(/qué cambia esta semana/i);
    expect(line).toMatch(/qu'est-ce qui change cette semaine/i);
    expect(line).toMatch(/holidays.*Availability page/i);
  });

  // #9477: regular hours and repeating closures are chat writes, not refusals.
  it("offers regular hours and repeating closures instead of sending them to the page", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/regular hours/);
    expect(prompt).toMatch(/close_repeating_days/);
    expect(prompt).toMatch(/set_regular_hours/);
    expect(prompt).not.toMatch(/Regular schedules and service hours stay on the Availability page/);
    expect(prompt).toMatch(/adding or removing services.*stay on the Availability page/);
  });

  // #7929: closures and special hours on later dates, and reopening.
  it("lists closures among the confirmed changes and keeps decisions and schedules on the page", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/closures/);
    expect(prompt).toMatch(/close_dates/);
    expect(prompt).toMatch(/set_special_hours/);
    expect(prompt).toMatch(/list_closures .*before .*reopen_closure/i);
    expect(prompt).toMatch(/affects bookings.*Availability page/i);
    expect(prompt).toMatch(/scope whole_venue only when the user asked to close the whole venue/);
    expect(prompt).toMatch(/Neither takes today.*change_tonight_availability/);
    expect(prompt).toMatch(/full from and to span.*scope/);
    expect(prompt).toMatch(
      /special hours and repeating closures are changed on the Availability page/
    );
    expect(prompt).toMatch(/countsUnavailable never state how many/);
    expect(prompt).toMatch(
      /countsUnavailable.*ask the user whether to tell guests before proposing a reopen/
    );
  });

  describe("the page the chat is open on (#7924)", () => {
    const base = { venueId: "v", now: NOW, catalogPrompt: "CATALOG" };

    it("names the page and what it shows", () => {
      const prompt = buildAgentSystemPrompt({ ...base, page: "availability" });

      expect(prompt).toMatch(/chat open on the Availability page/);
    });

    it("resolves 'this' to the focused record and names the day on screen", () => {
      const prompt = buildAgentSystemPrompt({
        ...base,
        page: "timeline",
        focus: { kind: "reservation", id: "res-42" },
        focusDate: "2026-10-30",
      });

      expect(prompt).toMatch(/reservation res-42/);
      expect(prompt).toMatch(/"this reservation"/);
      expect(prompt).toMatch(/2026-10-30/);
    });

    it("names the night page and the date it shows", () => {
      const prompt = buildAgentSystemPrompt({
        ...base,
        page: "night",
        focusDate: "2026-11-06",
      });

      expect(prompt).toMatch(/chat open on the Night in numbers page/);
      expect(prompt).toMatch(/2026-11-06/);
    });

    it("says nothing about a page when none was sent", () => {
      const prompt = buildAgentSystemPrompt(base);

      expect(prompt).not.toMatch(/chat open on/);
    });
  });

  describe("reply text rules", () => {
    const prompt = buildAgentSystemPrompt({
      venueId: "venue-1",
      now: NOW,
      catalogPrompt: "CATALOG",
    });

    // Chat batch 12 (F39): the model wrote "[ReservationList elements show here]".
    it("forbids a placeholder or description of an element in the reply text", () => {
      expect(prompt).toMatch(/never write[^.]*placeholder[^.]*\[[^.]*elements show here/i);
    });

    // Chat batch 13: prose bullets listed raw YYYY-MM-DD dates.
    it("asks for dates in plain words in the user's language, never as YYYY-MM-DD", () => {
      expect(prompt).toMatch(/dates in plain words[^.]*never[^.]*YYYY-MM-DD/i);
    });

    // #11183: replies ended after an empty card, or said "available" with no table, count or date.
    it("requires one closing sentence that states the result with its numbers", () => {
      expect(prompt).toMatch(/ending with one that states the result with its numbers/i);
    });

    // #11183: "(See the rendered menu above)" pointed at a panel instead of answering.
    it("forbids pointing at a panel as above or below", () => {
      expect(prompt).toMatch(/never[^.]*(above|below)/i);
    });

    // Chat batch 14 (es-MX): prose times came back as 24-hour "21:15".
    it("asks for times on a 12-hour clock in the user's language, never 24-hour", () => {
      expect(prompt).toMatch(
        /times[^.]*12-hour[^.]*9:15 PM[^.]*9:15 p\.m\.[^.]*never[^.]*24-hour/i
      );
    });
  });

  describe("maps each data shape to the element that shows it", () => {
    const prompt = buildAgentSystemPrompt({
      venueId: "venue-1",
      now: NOW,
      catalogPrompt: "CATALOG",
    });
    // The line that says "as <Element>" (or "as a/an <Element>").
    const showsAs = (line: string, element: string): boolean => {
      const words = line.split(/[\s,.()]+/);
      return words.some((word, i) => {
        if (word !== element) return false;
        const before = words[i - 1];
        return before === "as" || ((before === "a" || before === "an") && words[i - 2] === "as");
      });
    };
    const lineFor = (element: string): string =>
      prompt.split("\n").find((line) => showsAs(line, element)) ?? "";

    // #11016: the app draws these reads as a resource card, so the model must not also compose a view.
    const cardLine = prompt.split("\n").find((l) => /shows them as a card/i.test(l)) ?? "";

    it("leaves reservation and table reads to the app's card, not render_component", () => {
      for (const tool of ["list_today_reservations", "lookup_reservation", "get_table_status"]) {
        expect(cardLine).toContain(tool);
      }
      expect(cardLine).toMatch(/do not call render_component/i);
      expect(showsAs(cardLine, "ReservationList")).toBe(false);
      expect(showsAs(cardLine, "StatusLED")).toBe(false);
    });

    // #10979: prose wrote the raw ISO date-time ("2026-11-03 at 21:15").
    it("tells the model to quote each row's localDateTime in prose, never the ISO startTime", () => {
      expect(cardLine).toMatch(
        /reply text[^.]*quote[^.]*localDateTime as is[^.]*never[^.]*startTime/i
      );
    });

    it("open slots from check_availability as TimeSlots, never for a closed or full day", () => {
      const line = lineFor("TimeSlots");
      expect(line).toMatch(/check_availability/);
      expect(line).toMatch(/localTime/);
      expect(line).toMatch(/open times only/i);
      expect(line).toMatch(/closed or fully booked day .*in words/i);
    });

    it("tells the model an empty online list is not proof of a full day", () => {
      const line = lineFor("TimeSlots");
      expect(line).toMatch(/online/i);
      expect(line).toMatch(/check_booking_time/);
    });

    it("leaves the end time to the venue's stay length instead of a fixed two hours", () => {
      expect(prompt).not.toMatch(/two hours after the start/i);
      expect(prompt).toMatch(/end time isn't given, leave endTime out.*stay length/i);
    });

    // #11017: these reads render as server-sent resource cards, so the model composes no view.
    it("guest and deposit reads show as resource cards the model does not also compose", () => {
      const line =
        prompt.split("\n").find((l) => /search_guests, list_lapsing_guests/.test(l)) ?? "";
      expect(line).toMatch(/get_deposit_status/);
      expect(line).toMatch(/resource card by itself/);
      expect(line).toMatch(/Never also render_component/);
      expect(line).toMatch(/never repeat .*email, phone, notes or spend/i);
      expect(line).toMatch(/payment or card detail/i);
      expect(prompt).not.toMatch(/as GuestCards/);
    });

    // #11097: the deposit card carries no timestamps, so the prompt must not promise them.
    it("does not tell the model to state when a deposit was held, captured, refunded or forfeited", () => {
      const line = prompt.split("\n").find((l) => /Tell a booking's deposit status/.test(l)) ?? "";
      expect(line).toMatch(/get_deposit_status/);
      expect(line).not.toMatch(/when it was held/i);
      expect(line).not.toMatch(/captured, refunded or forfeited/i);
    });

    it("a guest's visit history as Timeline", () => {
      expect(lineFor("Timeline")).toMatch(/visit history/i);
    });

    it("headline counts as Stat, tags as Tag, other lists as Table", () => {
      expect(lineFor("Stat")).toMatch(/counts/i);
      expect(lineFor("Tag")).toMatch(/dietary/i);
      expect(prompt).toMatch(/Any other lists: show them as a Table/);
    });

    // #10899: every resource the agent can read has a named catalog element, so it
    // does not fall back to prose or a generic Table.
    it("menus from list_menus or get_menu as a Card, items as DataList rows, sold out as Badge", () => {
      const line = lineFor("Card");
      expect(line).toMatch(/list_menus/);
      expect(line).toMatch(/get_menu/);
      expect(line).toMatch(/DataList/);
      expect(line).toMatch(/sold.out[^.]*Badge/i);
    });

    // #11021: these reads render as server-sent resource cards, so the model composes no view.
    it("venue settings and floor plan reads show as resource cards the model does not also compose", () => {
      const line =
        prompt.split("\n").find((l) => /list_floor_plans and get_venue_settings/.test(l)) ?? "";
      expect(line).toMatch(/resource card by itself/);
      expect(line).toMatch(/Never also render_component/);
      expect(prompt).not.toMatch(/list_floor_plans.*as a DataList/);
    });

    it("closures as a Table", () => {
      const lines = prompt.split("\n").filter((l) => showsAs(l, "Table"));
      expect(lines.some((l) => /list_closures/.test(l))).toBe(true);
      expect(lines.some((l) => /list_waitlist/.test(l))).toBe(false);
    });

    // #11065: list_waitlist renders as a server-sent resource card, so the model composes no view.
    it("the waitlist shows as a resource card the model does not also compose", () => {
      const line = prompt.split("\n").find((l) => /^list_waitlist:/.test(l)) ?? "";
      expect(line).toMatch(/resource card by itself/);
      expect(line).toMatch(/Never also render_component/);
    });

    // #11020: list_tonight_changes renders as a server-sent resource card, so the model composes no view.
    it("tonight's changes show as a resource card the model does not also compose", () => {
      const line = prompt.split("\n").find((l) => /^list_tonight_changes:/.test(l)) ?? "";
      expect(line).toMatch(/resource card by itself/);
      expect(line).toMatch(/Never also render_component/);
      expect(prompt).not.toMatch(/list_tonight_changes and get_venue_settings/);
    });

    // A rename in the catalog must fail here, not leave the prompt naming nothing.
    it("names only components the chat catalog lists", () => {
      const reference = chatComponentReference(catalog.prompt());
      const named = new Set<string>();
      for (const line of prompt.split("\n")) {
        const words = line.split(/[\s,.()]+/);
        words.forEach((word, i) => {
          const before = words[i - 1];
          const afterAs = before === "as" || (/^an?$/.test(before ?? "") && words[i - 2] === "as");
          if (afterAs && /^[A-Z][a-z]/.test(word)) named.add(word);
        });
      }
      expect(named.size).toBeGreaterThan(5);
      for (const name of named) expect(reference).toContain(`- ${name}:`);
    });

    it("never maps a night's bookings to Timeline", () => {
      expect(lineFor("Timeline")).not.toMatch(/booking|reservation|arrival/i);
      expect(prompt).not.toMatch(/night's bookings[^\n]*Timeline/i);
    });
  });

  it("keeps the catalog's component rules after the static assistant guidance and before dynamic context", () => {
    const staticPrefix = buildStaticAgentPrompt({ catalogPrompt: "CATALOG" });
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });

    expect(staticPrefix.endsWith("CATALOG")).toBe(true);
    expect(prompt.startsWith(staticPrefix)).toBe(true);
    expect(prompt.indexOf("CATALOG")).toBeLessThan(prompt.indexOf("Today is "));
  });
});

describe("buildStaticAgentPrompt and buildDynamicAgentContext (#12941)", () => {
  it("produces byte-identical static prefix when page, focus, focusDate, now, memoryNotes, and autonomy change", () => {
    const baseline = buildStaticAgentPrompt({
      catalogPrompt: "CATALOG",
    });

    const variants = [
      {
        venueId: "venue-a",
        timeZone: "America/Los_Angeles",
        page: "timeline" as const,
        focus: { kind: "reservation" as const, id: "res-1" },
        focusDate: "2026-10-24",
        now: new Date("2026-10-25T02:00:00Z"),
        memoryNotes: [{ content: "Prefer patio tables for VIPs" }],
        autonomy: defaultAutonomySettings(),
        catalogPrompt: "CATALOG",
      },
      {
        venueId: "venue-b",
        timeZone: "America/New_York",
        page: "floor-plans" as const,
        focus: { kind: "floorPlan" as const, id: "fp-9" },
        focusDate: "2026-10-25",
        now: new Date("2026-10-25T05:30:00Z"),
        memoryNotes: [
          { content: "Never seat table 12 for groups under 6" },
          { content: "Hold bar seats for walk-ins" },
        ],
        autonomy: {
          ...defaultAutonomySettings(),
          menus: "observe" as const,
          guests: "propose" as const,
        },
        catalogPrompt: "CATALOG",
      },
      {
        page: "availability" as const,
        incognito: true,
        confirmedTool: "send_win_back",
        now: new Date("2026-12-31T23:59:59Z"),
        catalogPrompt: "CATALOG",
      },
    ];

    for (const ctx of variants) {
      expect(buildStaticAgentPrompt(ctx)).toBe(baseline);
    }

    // No volatile context leaks into the cached static prefix.
    expect(baseline).not.toContain("Today is ");
    expect(baseline).not.toContain("chat open on");
    expect(baseline).not.toContain("Saved notes");
    expect(baseline).not.toContain("Autonomy policy");
    expect(baseline).not.toContain("venue is already selected");
  });

  it("places all dynamic context after the static prefix in buildAgentSystemPrompt", () => {
    const ctx = {
      venueId: "venue-1",
      timeZone: "America/Los_Angeles",
      page: "timeline" as const,
      focus: { kind: "reservation" as const, id: "res-42" },
      focusDate: "2026-10-30",
      now: NOW,
      memoryNotes: [{ content: "VIP prefers booth 4" }],
      autonomy: { ...defaultAutonomySettings(), menus: "observe" as const },
      catalogPrompt: "CATALOG",
    };

    const staticPrefix = buildStaticAgentPrompt(ctx);
    const dynamicContext = buildDynamicAgentContext(ctx);
    const composed = buildScopedPrompt(ctx);

    expect(composed.startsWith(staticPrefix)).toBe(true);
    expect(composed.endsWith(dynamicContext)).toBe(true);
    expect(composed.indexOf(dynamicContext)).toBeGreaterThanOrEqual(staticPrefix.length);

    expect(dynamicContext).toContain("Today is Saturday, 2026-10-24 (America/Los_Angeles).");
    expect(dynamicContext).toContain("Timeline page");
    expect(dynamicContext).toContain("res-42");
    expect(dynamicContext).toContain("2026-10-30");
    expect(dynamicContext).toContain("VIP prefers booth 4");
    expect(dynamicContext).toContain("Autonomy policy");
  });

  it("caps injected memory notes at <=1,500 chars even with 50 saved notes, selecting pinned + top lexical matches (#12946)", () => {
    const fiftyNotes = Array.from({ length: 50 }, (_, i) => ({
      content:
        i === 0
          ? "Pinned: alert chef immediately on any severe nut allergy."
          : i === 42
            ? "Corkage fee is $35 per bottle, waived for wine club members."
            : `Operational note ${i}: ${"z".repeat(400)}`,
      pinned: i === 0,
    }));

    const block = formatMemoryNotesBlock(fiftyNotes, "What is our corkage policy for wine?");
    expect(block.length).toBeLessThanOrEqual(MAX_PROMPT_MEMORY_CHARS);
    expect(block).toContain("Pinned: alert chef immediately");
    expect(block).toContain("Corkage fee is $35");

    const dynamic = buildDynamicAgentContext({
      venueId: "venue-1",
      timeZone: "America/Los_Angeles",
      now: NOW,
      memoryNotes: fiftyNotes,
      latestUserMessage: "What is our corkage policy for wine?",
    });
    const baseline = buildDynamicAgentContext({
      venueId: "venue-1",
      timeZone: "America/Los_Angeles",
      now: NOW,
    });
    // Total memory injection delta stays strictly <= 1,500 chars (plus 1 newline separator).
    expect(dynamic.length - baseline.length).toBeLessThanOrEqual(MAX_PROMPT_MEMORY_CHARS + 1);
    expect(dynamic).toContain("Pinned: alert chef immediately");
    expect(dynamic).toContain("Corkage fee is $35");
  });
});

// Live chat batch 9 (F33): the chat appended json-render's full catalog.prompt(),
// a generator spec ("Output ONLY JSONL patches"), and asked for "a short label
// above the list" the model wrote the patch lines as reply text. The chat now
// gets only the component list, and is told elements go through render_component.
describe("chat component reference", () => {
  const reference = chatComponentReference(catalog.prompt());

  it("keeps the component list, including the chat elements", () => {
    expect(reference.startsWith("AVAILABLE COMPONENTS (")).toBe(true);
    for (const name of ["ReservationList", "TimeSlots", "GuestCards", "StatusLED", "Text"]) {
      expect(reference).toContain(`- ${name}:`);
    }
  });

  it("lists only the chat components, each one the catalog still has (#11502)", () => {
    const listed = reference.split("\n").filter((l) => l.startsWith("- "));
    expect(listed).toHaveLength(CHAT_COMPONENTS.length);
    for (const name of CHAT_COMPONENTS) expect(reference).toContain(`- ${name}:`);
    expect(reference.startsWith(`AVAILABLE COMPONENTS (${CHAT_COMPONENTS.length}):`)).toBe(true);
    for (const dropped of ["Navbar", "Sidebar", "Dialog", "Input", "Button", "CommandPalette"]) {
      expect(reference).not.toContain(`- ${dropped}:`);
    }
  });

  it("drops the generator's JSONL, state and output rules", () => {
    expect(reference).not.toMatch(/JSONL|"op"|AVAILABLE ACTIONS|INITIAL STATE|RULES:/);
  });

  it("fails loudly if the catalog prompt's layout changes", () => {
    expect(() => chatComponentReference("no markers here")).toThrow(/AVAILABLE COMPONENTS/);
    expect(() => chatComponentReference("AVAILABLE COMPONENTS (1):\n\n- A: {}")).toThrow(
      /AVAILABLE ACTIONS/
    );
  });

  it("is what the chat route sends, with no JSONL anywhere", () => {
    const prompt = genAgentSystemPrompt({ venueId: "v", timeZone: "UTC" }, catalog.prompt());

    expect(prompt).toContain("- ReservationList:");
    expect(prompt).not.toMatch(/JSONL|"op"/);
    // Only the component list of the catalog prompt is sent. Never compare total
    // lengths: the prompt carries today's weekday, which flipped that by the day (#11346).
    expect(prompt).toContain(chatComponentReference(catalog.prompt()));
    expect(prompt).not.toContain("AVAILABLE ACTIONS:");
  });

  it("tells the model elements go only through render_component", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });

    expect(prompt).toMatch(/render_component[^.\n]*elements/);
    expect(prompt).toMatch(/never write JSON[^.\n]*reply/i);
  });

  // Live chat batch 10 (F36): the model wrote `ReservationList(reservations=[...])`
  // as reply text, with no render_component call. A component name is an element
  // type, not a function, and the prompt shows the call once so it is copied.
  it("says component names are not callable and shows one render_component call", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });

    expect(prompt).toMatch(/never write a component name followed by parentheses/i);
    expect(prompt).toMatch(
      /render_component[^\n]*\{"elements":\[\{"id":"[^"]+","type":"StatusLED"/
    );
  });
});

// #7927: guest profile changes from the chat.
describe("guests in the prompt", () => {
  it("lists guest changes among the confirmed ones and keeps contact details out of replies", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/guest profile/);
    expect(prompt).toMatch(/update_guest/);
    expect(prompt).toMatch(/list_lapsing_guests.*send_win_back/);
  });
});

// #7928: the chat reads and changes menu items now.
describe("menus in the prompt", () => {
  it("lists menu changes among the confirmed ones and keeps structure on the Menus page", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/menu items/);
    expect(prompt).toMatch(/set_menu_item_availability/);
    expect(prompt).toMatch(/create_menu/);
    expect(prompt).toMatch(/reorder_menu_sections/);
    expect(prompt).toMatch(/reorder_menu_items/);
    expect(prompt).not.toMatch(/Creating, deleting or reordering/);
    expect(prompt).toMatch(/Deleting menus, sections or items stays on the Menus page/);
    expect(prompt).not.toMatch(/can't manage deposits or menus/);
  });
});

// #7930: the chat reads floor plans and switches the active one.
describe("floor plans in the prompt", () => {
  it("lists the switch among the confirmed changes and keeps layout editing in the editor", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/floor plan/);
    expect(prompt).toMatch(/list_floor_plans/);
    expect(prompt).toMatch(/activate_floor_plan/);
    expect(prompt).toMatch(/Editing a layout.*floor plan editor/);
  });

  it("names the proposal tool when a floor plan is open in the editor", () => {
    const prompt = buildAgentSystemPrompt({
      venueId: "v",
      page: "floor-plans",
      focus: { kind: "floorPlan", id: "fp1" },
      now: NOW,
      catalogPrompt: "CATALOG",
    });

    expect(prompt).toMatch(/propose_floor_plan_changes/);
    expect(prompt).toMatch(/Apply/);
    expect(prompt).not.toMatch(/Editing a layout \(tables, walls, sections\)/);
    expect(prompt).toMatch(/walls and sections.*stay in the editor/i);
    expect(prompt).toMatch(/being_booked.*wait a few minutes/);
  });

  it.each([
    ["the plan list", { page: "floor-plans" as const }],
    [
      "another page",
      { page: "timeline" as const, focus: { kind: "reservation" as const, id: "r1" } },
    ],
  ])("keeps the editor line on %s", (_label, context) => {
    const prompt = buildAgentSystemPrompt({
      venueId: "v",
      ...context,
      now: NOW,
      catalogPrompt: "CATALOG",
    });

    expect(prompt).toMatch(/Editing a layout \(tables, walls, sections\) stays/);
    expect(prompt).not.toMatch(/propose_floor_plan_changes/);
  });
});

// #7973: the briefing, the dashboard's headline stats, and what stays page-only.
describe("briefing, dashboard stats and page-only areas in the prompt", () => {
  const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });

  it("reads the briefing with get_briefing", () => {
    expect(prompt).toMatch(/get_briefing/);
    expect(prompt).toMatch(/couldn't read the briefing.*never.*no bookings/i);
  });

  it("answers what to move tonight with get_autopilot_suggestions, suggestions only", () => {
    expect(prompt).toMatch(/anything I should move tonight.*get_autopilot_suggestions/);
    expect(prompt).toMatch(/get_autopilot_suggestions.*suggestions only.*never move anyone/s);
    expect(prompt).toMatch(/couldn't read the Autopilot suggestions.*never say there is nothing/);
  });

  it("applies a suggested move only through approve_autopilot_move, on the host's say-so", () => {
    expect(prompt).toMatch(/approve_autopilot_move.*moveId.*get_autopilot_suggestions/s);
    expect(prompt).toMatch(/approve_autopilot_move.*only when the host asks/s);
    expect(prompt).toMatch(/approve_autopilot_move.*no longer suggested/s);
  });

  it("answers when guests are turned away with get_turned_away_demand, never as zeros", () => {
    expect(prompt).toMatch(/when are we turning people away.*get_turned_away_demand/);
    expect(prompt).toMatch(/get_turned_away_demand.*anyTime.*no time/s);
    expect(prompt).toMatch(/couldn't read the turned-away numbers.*never report zeros/);
  });

  it("answers a what-if seating with estimate_added_seating, always as an estimate", () => {
    expect(prompt).toMatch(/what if I added a 9:30 seating on Fridays.*estimate_added_seating/);
    expect(prompt).toMatch(/estimate_added_seating.*estimate.*never.*promise/s);
  });

  it("answers how the night went with get_night_summary, rendered as Stat elements", () => {
    expect(prompt).toMatch(/how did tonight go.*get_night_summary/);
    expect(prompt).toMatch(/¿cómo fue la noche\?/);
    expect(prompt).toMatch(/get_night_summary.*covers, tableTurns and noShows.*Stat/);
    expect(prompt).toMatch(/turnedAway only when the result includes it/);
    expect(prompt).toMatch(/couldn't read the numbers.*never report zeros/);
  });

  it("answers the dashboard's headline stats from existing tools", () => {
    expect(prompt).toMatch(/Dashboard stats.*covers from get_briefing.*list_today_reservations/);
    expect(prompt).toMatch(/Dashboard stats.*waitlist.*list_waitlist/);
    expect(prompt).toMatch(/Dashboard stats.*lapsing guests.*list_lapsing_guests/);
  });

  it("no longer sends pauses, settings or the venue profile to their pages", () => {
    expect(prompt).not.toMatch(/preferences, venue profile and team roles/);
    expect(prompt).not.toMatch(/booking or table pauses are changed on the Availability page/);
    for (const name of [
      "pause_online_booking",
      "resume_online_booking",
      "pause_tables",
      "resume_tables",
      "get_venue_settings",
      "update_venue_settings",
      "update_venue_profile",
    ]) {
      expect(prompt).toContain(name);
    }
  });

  it("lists pauses and settings among the confirmed changes and says how to undo them", () => {
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/pauses/);
    expect(confirmLine).toMatch(/settings/);
    expect(prompt).toMatch(/resume_online_booking.*undo/is);
    expect(prompt).toMatch(/previous values/);
  });

  it("keeps team and roles on the Settings page, with no tool for them", () => {
    expect(prompt).toMatch(/Team members and roles.*Settings page/);
    expect(prompt).toMatch(/no tool for (the )?team/i);
  });

  it("keeps the booking widget on its page", () => {
    expect(prompt).toMatch(/booking widget.*Booking widget page/i);
  });
});

// #7926: the chat runs the waitlist now.
describe("waitlist in the prompt", () => {
  it("lists waitlist changes among the confirmed ones and no longer says the waitlist is unsupported", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/waitlist/);
    expect(prompt).toMatch(/list_waitlist/);
    expect(prompt).toMatch(/seat_waitlist_party.*not the walkIn form/i);
    expect(prompt).not.toMatch(/can't manage the waitlist/i);
  });
});

// #8035: tool results aren't shown again on a later turn, so the rule has to live here too.
describe("a change a tool couldn't confirm", () => {
  it("is never called unchanged, and a win-back is never re-proposed blindly", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const line = prompt.split("\n").find((l) => /couldn't confirm/i.test(l));

    expect(line).toMatch(/may have been saved/);
    expect(line).toMatch(/never say nothing changed/);
    expect(line).toMatch(/before proposing it again/);
    expect(line).toMatch(
      /send_win_back.*list_lapsing_guests.*lastWinBackAt.*winBackAttemptedAt.*may not have gone out/
    );
  });
});

// #7925: the timeline's own actions are confirmable changes too; deposits stay on the page.
describe("timeline actions in the prompt", () => {
  it("lists seating and no-shows among the changes the user confirms, and keeps deposits page-only", () => {
    const prompt = buildAgentSystemPrompt({ venueId: "v", now: NOW, catalogPrompt: "CATALOG" });
    const confirmLine = prompt.split("\n").find((line) => /Confirm or Cancel button/.test(line));

    expect(confirmLine).toMatch(/seating/);
    expect(confirmLine).toMatch(/no-show/);
    expect(prompt).toMatch(/seat_reservation.*offer_form with walkIn/);
    expect(prompt).toMatch(/deposits/i);
  });
});

describe("recentEntities in dynamic prompt suffix (#12945)", () => {
  it("injects recentEntities into buildDynamicAgentContext without changing buildStaticAgentPrompt", () => {
    const staticBefore = buildStaticAgentPrompt({ catalogPrompt: "CATALOG" });
    const dynamic = buildDynamicAgentContext({
      venueId: "v1",
      now: NOW,
      recentEntities: [
        { kind: "guest", id: "g42", label: "Maria Garcia" },
        { kind: "reservation", id: "r99", label: "Maria Garcia (19:30)" },
      ],
    });
    const staticAfter = buildStaticAgentPrompt({ catalogPrompt: "CATALOG" });

    expect(staticAfter).toBe(staticBefore);
    expect(staticAfter).not.toContain("g42");
    expect(staticAfter).not.toContain("Maria Garcia");
    expect(dynamic).toContain("guest: id=g42");
    expect(dynamic).toContain("Maria Garcia");
    expect(dynamic).toContain("reservation: id=r99");
  });

  it("omits recentEntities when incognito mode is enabled", () => {
    const dynamic = buildDynamicAgentContext({
      venueId: "v1",
      now: NOW,
      incognito: true,
      recentEntities: [{ kind: "guest", id: "g42", label: "Maria Garcia" }],
    });

    expect(dynamic).not.toContain("g42");
    expect(dynamic).not.toContain("Maria Garcia");
  });
});

describe("Host Stand page and table/waitlist focus (#12944)", () => {
  it("describes the host page and table or waitlistEntry focus in the dynamic prompt", () => {
    const withTable = buildDynamicAgentContext({
      venueId: "v1",
      now: NOW,
      page: "host",
      focus: { kind: "table", id: "t-4" },
    });
    expect(withTable).toContain("Host stand page");
    expect(withTable).toContain("table t-4");

    const withWaitlist = buildDynamicAgentContext({
      venueId: "v1",
      now: NOW,
      page: "host",
      focus: { kind: "waitlistEntry", id: "w-2" },
    });
    expect(withWaitlist).toContain("waitlist entry w-2");
  });
});

describe("guardrails in dynamic context (#13636)", () => {
  it("tells the model to refuse memory saves explicitly when incognito mode is on", () => {
    const dynamic = buildDynamicAgentContext({
      venueId: "v1",
      now: NOW,
      incognito: true,
    });

    expect(dynamic).toMatch(/will not be saved/i);
    expect(dynamic).toMatch(/incognito mode is on/i);
  });

  it("forbids tool calls when no venue is selected", () => {
    const dynamic = buildDynamicAgentContext({ now: NOW });

    expect(dynamic).toMatch(/no venue is selected/i);
    expect(dynamic).toMatch(/load_tools.*unavailable/i);
    expect(dynamic).toMatch(/pick a venue/i);
  });

  it("forbids cross-venue lookups targeting a different venue ID", () => {
    const dynamic = buildDynamicAgentContext({ venueId: "v1", now: NOW });

    expect(dynamic).toMatch(/different venue/i);
    expect(dynamic).toMatch(/without calling any tools/i);
  });
});
