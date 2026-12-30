/** Chat UI tools whose results the runner turns into suggestions, question and plan events (#12048). */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ApiClient } from "./gen-tool-support.js";
import {
  conversationEventOfResult,
  createConversationTools,
  needsServiceQuestion,
} from "./gen-agent-conversation-tools.js";

type Exec = (input: unknown) => Promise<unknown>;
const tools = createConversationTools();
const run = (name: keyof typeof tools, input: unknown) =>
  (tools[name]!.execute as unknown as Exec)(input);

describe("suggest_followups", () => {
  it("trims and de-duplicates items into a suggestions event", async () => {
    const out = await run("suggest_followups", {
      items: ["  Show tonight ", "Show tonight", "Seat a walk-in"],
    });
    expect(conversationEventOfResult("suggest_followups", out)).toEqual({
      type: "suggestions",
      items: ["Show tonight", "Seat a walk-in"],
    });
  });

  it.each([[[]], [["a", "b", "c", "d"]], [["x".repeat(61)]]])(
    "rejects %j with no event",
    async (items) => {
      const out = await run("suggest_followups", { items });
      expect(out).toHaveProperty("error");
      expect(conversationEventOfResult("suggest_followups", out)).toBeUndefined();
    }
  );
});

describe("ask_choice", () => {
  const valid = {
    prompt: "Which table?",
    options: [
      { id: "t1", label: "Table 1" },
      { id: "t2", label: "Table 2" },
    ],
    multi: false,
    allowOther: true,
  };

  it("yields a question event with the documented shape", async () => {
    const event = conversationEventOfResult("ask_choice", await run("ask_choice", valid));
    expect(event).toMatchObject({
      type: "question",
      prompt: "Which table?",
      multi: false,
      allowOther: true,
    });
    expect(event).toHaveProperty("id");
    expect((event as unknown as { options: unknown[] }).options).toHaveLength(2);
  });

  it("carries a recommended option and its reason (#12617)", async () => {
    const event = conversationEventOfResult(
      "ask_choice",
      await run("ask_choice", { ...valid, recommended: 1, why: "Closest to 7pm" })
    );
    expect(event).toMatchObject({ recommended: 1, why: "Closest to 7pm" });
  });

  it("refuses a recommended index outside the options", async () => {
    const result = await run("ask_choice", { ...valid, recommended: 2 });
    expect(result).toHaveProperty("error");
  });

  it("validates recommended against the de-duplicated options", async () => {
    const [a, b] = valid.options;
    const dupes = { ...valid, options: [a, a, b] };
    expect(await run("ask_choice", { ...dupes, recommended: 2 })).toHaveProperty("error");
    const event = conversationEventOfResult(
      "ask_choice",
      await run("ask_choice", { ...dupes, recommended: 1 })
    );
    expect(event).toMatchObject({ options: [a, b], recommended: 1 });
  });

  it("rejects one option and 7 options", async () => {
    const one = await run("ask_choice", { ...valid, options: [valid.options[0]] });
    const seven = await run("ask_choice", {
      ...valid,
      options: Array.from({ length: 7 }, (_, i) => ({ id: `o${i}`, label: `Option ${i}` })),
    });
    expect(one).toHaveProperty("error");
    expect(seven).toHaveProperty("error");
    expect(conversationEventOfResult("ask_choice", one)).toBeUndefined();
  });

  it("omits optional keys when absent and hashes prompt + option ids into distinct ids", async () => {
    const first = conversationEventOfResult(
      "ask_choice",
      await run("ask_choice", { prompt: "Which table?", options: valid.options })
    );
    expect(first).toBeDefined();
    expect(first).not.toHaveProperty("multi");
    expect(first).not.toHaveProperty("allowOther");
    expect(first).not.toHaveProperty("recommended");
    expect(first).not.toHaveProperty("why");

    const differentPrompt = conversationEventOfResult(
      "ask_choice",
      await run("ask_choice", { prompt: "Which time?", options: valid.options })
    );
    const differentOptions = conversationEventOfResult(
      "ask_choice",
      await run("ask_choice", {
        prompt: "Which table?",
        options: [
          { id: "t1", label: "Table 1" },
          { id: "t3", label: "Table 3" },
        ],
      })
    );
    const idOf = (e: unknown) => (e as { id: string }).id;
    expect(idOf(first)).toMatch(/^q-\d+$/);
    expect(idOf(first)).not.toBe(idOf(differentPrompt));
    expect(idOf(first)).not.toBe(idOf(differentOptions));
    expect(idOf(differentPrompt)).not.toBe(idOf(differentOptions));
  });

  it("rejects a prompt over 140 characters", async () => {
    expect(await run("ask_choice", { ...valid, prompt: "p".repeat(141) })).toHaveProperty("error");
  });
});

describe("propose_plan", () => {
  it("yields a plan event", async () => {
    const out = await run("propose_plan", {
      steps: [
        { id: "s1", label: "Close the patio" },
        { id: "s2", label: "Move the 7pm party indoors" },
      ],
    });
    expect(conversationEventOfResult("propose_plan", out)).toEqual({
      type: "plan",
      steps: [
        { id: "s1", label: "Close the patio" },
        { id: "s2", label: "Move the 7pm party indoors" },
      ],
    });
  });

  it("rejects 1 step and 9 steps", async () => {
    const step = (i: number) => ({ id: `s${i}`, label: `Step ${i}` });
    expect(await run("propose_plan", { steps: [step(1)] })).toHaveProperty("error");
    expect(
      await run("propose_plan", { steps: Array.from({ length: 9 }, (_, i) => step(i)) })
    ).toHaveProperty("error");
  });
});

describe("conversationEventOfResult", () => {
  it("ignores other tools, error results, nullish outputs, and non-object events", () => {
    expect(conversationEventOfResult("check_availability", { event: {} })).toBeUndefined();
    expect(conversationEventOfResult("propose_plan", { error: "x" })).toBeUndefined();
    expect(conversationEventOfResult("propose_plan", null)).toBeUndefined();
    expect(conversationEventOfResult("propose_plan", undefined)).toBeUndefined();
    expect(conversationEventOfResult("propose_plan", { event: null })).toBeUndefined();
    expect(conversationEventOfResult("propose_plan", { event: "bad" })).toBeUndefined();
  });
});

describe("offer_navigation", () => {
  it("yields a navigation event for a known page and date", async () => {
    const out = await run("offer_navigation", {
      page: "timeline",
      focusDate: "2026-12-18",
      label: "  Open Friday's timeline ",
    });
    expect(conversationEventOfResult("offer_navigation", out)).toEqual({
      type: "navigation",
      page: "timeline",
      focusDate: "2026-12-18",
      label: "Open Friday's timeline",
    });
  });

  it("carries a focus record", async () => {
    const out = await run("offer_navigation", {
      page: "timeline",
      focus: { kind: "reservation", id: "res-1" },
      label: "Open the booking",
    });
    expect(conversationEventOfResult("offer_navigation", out)).toMatchObject({
      focus: { kind: "reservation", id: "res-1" },
    });
  });

  it("refuses an unknown page with a sentence that names the next step", async () => {
    const out = (await run("offer_navigation", { page: "billing", label: "Open billing" })) as {
      error: string;
    };
    expect(out.error).toMatch(/not shown/);
    expect(out.error).toMatch(/answer in text/);
    expect(conversationEventOfResult("offer_navigation", out)).toBeUndefined();
  });

  it.each([
    [{ page: "timeline", focusDate: "Friday", label: "Go" }],
    [{ page: "timeline", focusDate: "x2026-12-18", label: "Go" }],
    [{ page: "timeline", focusDate: "2026-12-18x", label: "Go" }],
    [{ page: "timeline", label: "" }],
    [{ page: "timeline", label: "x".repeat(61) }],
    [{ page: "timeline", focus: { kind: "reservation", id: "../x" }, label: "Go" }],
    [{ page: "timeline", focus: { kind: "reservation", id: "res-1!" }, label: "Go" }],
  ])("rejects %j", async (input) => {
    const out = await run("offer_navigation", input);
    expect(out).toHaveProperty("error");
  });
});

describe("missing-detail guidance (#13962)", () => {
  const offerForm = tools.offer_form?.description ?? "";
  const askChoice = tools.ask_choice?.description ?? "";

  it("limits offer_form's ask-first rule to newReservation", () => {
    expect(offerForm).toContain(
      "For newReservation, call ask_choice first if party size, date, or time is missing"
    );
    expect(offerForm).toContain("walkIn needs no date or time");
    expect(offerForm).toContain("guest needs none of the three");
  });

  it("limits ask_choice's form rule to new bookings", () => {
    expect(askChoice).toContain("availability check, or new-booking form;");
    expect(askChoice).not.toContain("offer_form");
  });
});

describe("offer_form", () => {
  it("yields a navigation event that carries the form and its patch", async () => {
    const out = await run("offer_form", {
      formId: "newReservation",
      patch: { guestName: "Lee", partySize: "4", date: "2026-12-18", startTime: "19:00" },
      label: "  Open new reservation, prefilled ",
    });
    expect(conversationEventOfResult("offer_form", out)).toEqual({
      type: "navigation",
      page: "reservations",
      label: "Open new reservation, prefilled",
      form: {
        id: "newReservation",
        data: { guestName: "Lee", partySize: "4", date: "2026-12-18", startTime: "19:00" },
      },
    });
  });

  it("sends a walk-in to the timeline", async () => {
    const out = await run("offer_form", {
      formId: "walkIn",
      patch: { guestName: "Sam", partySize: "2" },
      label: "Open walk-in, prefilled",
    });
    expect(conversationEventOfResult("offer_form", out)).toMatchObject({ page: "timeline" });
  });

  it("supports editReservation on the timeline with optional recordId and focusDate", async () => {
    const out = await run("offer_form", {
      formId: "editReservation",
      recordId: "res_123",
      focusDate: "2026-12-18",
      patch: { startTime: "20:00", notes: "Nut allergy" },
      label: "Edit reservation",
    });
    expect(conversationEventOfResult("offer_form", out)).toEqual({
      type: "navigation",
      page: "timeline",
      focus: { kind: "reservation", id: "res_123" },
      focusDate: "2026-12-18",
      label: "Edit reservation",
      form: {
        id: "editReservation",
        data: { startTime: "20:00", notes: "Nut allergy" },
      },
    });
  });

  it("supports guest form on the guests page with optional recordId", async () => {
    const out = await run("offer_form", {
      formId: "guest",
      recordId: "guest_42",
      patch: { phone: "555-0142", dietaryRestrictions: "Vegetarian" },
      label: "Update guest profile",
    });
    expect(conversationEventOfResult("offer_form", out)).toEqual({
      type: "navigation",
      page: "guests",
      focus: { kind: "guest", id: "guest_42" },
      label: "Update guest profile",
      form: {
        id: "guest",
        data: { phone: "555-0142", dietaryRestrictions: "Vegetarian" },
      },
    });
  });

  it.each([
    [{ formId: "unknown", patch: { guestName: "Lee" }, label: "Open" }],
    [{ formId: "walkIn", patch: { date: "2026-12-18" }, label: "Open" }],
    [{ formId: "walkIn", patch: {}, label: "Open" }],
    [{ formId: "walkIn", patch: { guestName: "Sam" }, label: "" }],
    [{ formId: "editReservation", recordId: "../bad", patch: { notes: "hi" }, label: "Edit" }],
    [{ formId: "editReservation", focusDate: "Friday", patch: { notes: "hi" }, label: "Edit" }],
  ])("refuses %j with no event", async (input) => {
    const out = await run("offer_form", input);
    expect(out).toHaveProperty("error");
    expect(conversationEventOfResult("offer_form", out)).toBeUndefined();
  });

  describe("grounding with live venue API (#12942)", () => {
    function groundedRunner(overrides?: {
      getTimeSlots?: ReturnType<typeof vi.fn>;
      searchGuests?: ReturnType<typeof vi.fn>;
      getGuest?: ReturnType<typeof vi.fn>;
      getReservation?: ReturnType<typeof vi.fn>;
    }) {
      const api = {
        availability: {
          getTimeSlots:
            overrides?.getTimeSlots ??
            vi.fn().mockResolvedValue([
              { time: "2026-12-18T19:00:00.000Z", available: true },
              { time: "2026-12-18T19:30:00.000Z", available: false },
              { time: "2026-12-18T20:00:00.000Z", available: true },
            ]),
        },
        guests: {
          search: overrides?.searchGuests ?? vi.fn().mockResolvedValue({ data: [] }),
          get:
            overrides?.getGuest ??
            vi.fn().mockResolvedValue({ id: "guest_1", venueId: "venue-1", name: "Ana" }),
        },
        reservations: {
          get:
            overrides?.getReservation ??
            vi.fn().mockResolvedValue({
              id: "res_1",
              venueId: "venue-1",
              date: "2026-12-18",
              startTime: "2026-12-18T19:00:00.000Z",
              partySize: 4,
            }),
        },
      } as unknown as ApiClient;
      const groundedTools = createConversationTools({
        api,
        venueId: "venue-1",
        timeZone: "UTC",
      });
      return {
        api,
        runOffer: (input: unknown) =>
          (groundedTools["offer_form"]!.execute as unknown as Exec)(input),
      };
    }

    it("refuses newReservation when startTime is not in open availability slots", async () => {
      const { runOffer } = groundedRunner();
      const out = (await runOffer({
        formId: "newReservation",
        patch: { guestName: "Lee", partySize: "4", date: "2026-12-18", startTime: "19:30" },
        label: "Book 7:30 PM",
      })) as { error: string };
      expect(out.error).toMatch(/No open slot at 19:30/);
      expect(out.error).toMatch(/19:00, 20:00/);
      expect(conversationEventOfResult("offer_form", out)).toBeUndefined();
    });

    it("refuses newReservation with startTime when date or partySize is missing", async () => {
      const { runOffer } = groundedRunner();
      const out = (await runOffer({
        formId: "newReservation",
        patch: { guestName: "Lee", startTime: "19:00" },
        label: "Book 7 PM",
      })) as { error: string };
      expect(out.error).toMatch(/date and partySize/i);
      expect(conversationEventOfResult("offer_form", out)).toBeUndefined();
    });

    it("accepts newReservation when startTime is bookable and attaches unique guestId", async () => {
      const searchGuests = vi
        .fn()
        .mockResolvedValue({ data: [{ id: "guest_9", name: "Ana Garcia", venueId: "venue-1" }] });
      const { runOffer } = groundedRunner({ searchGuests });
      const out = await runOffer({
        formId: "newReservation",
        patch: { guestName: "Ana Garcia", partySize: "4", date: "2026-12-18", startTime: "19:00" },
        label: "Book Ana for 7 PM",
      });
      expect(conversationEventOfResult("offer_form", out)).toEqual({
        type: "navigation",
        page: "reservations",
        label: "Book Ana for 7 PM",
        form: {
          id: "newReservation",
          data: {
            guestId: "guest_9",
            guestName: "Ana Garcia",
            partySize: "4",
            date: "2026-12-18",
            startTime: "19:00",
          },
        },
      });
    });

    it("refuses an invalid or cross-venue guestId", async () => {
      const getGuest = vi
        .fn()
        .mockResolvedValue({ id: "guest_other", venueId: "venue-2", name: "Other" });
      const { runOffer } = groundedRunner({ getGuest });
      const out = (await runOffer({
        formId: "walkIn",
        patch: { guestId: "guest_other", partySize: "2" },
        label: "Seat walk-in",
      })) as { error: string };
      expect(out.error).toMatch(/guestId/i);
      expect(conversationEventOfResult("offer_form", out)).toBeUndefined();
    });

    it("validates editReservation target reservation and new startTime against availability", async () => {
      const { runOffer } = groundedRunner();
      const refused = (await runOffer({
        formId: "editReservation",
        recordId: "res_1",
        patch: { startTime: "19:30" },
        label: "Move to 7:30 PM",
      })) as { error: string };
      expect(refused.error).toMatch(/No open slot at 19:30/);
      expect(conversationEventOfResult("offer_form", refused)).toBeUndefined();

      const accepted = await runOffer({
        formId: "editReservation",
        recordId: "res_1",
        patch: { startTime: "20:00", notes: "Window table" },
        label: "Move to 8 PM",
      });
      expect(conversationEventOfResult("offer_form", accepted)).toEqual({
        type: "navigation",
        page: "timeline",
        focus: { kind: "reservation", id: "res_1" },
        focusDate: "2026-12-18",
        label: "Move to 8 PM",
        form: {
          id: "editReservation",
          data: { startTime: "20:00", notes: "Window table" },
        },
      });
    });

    it("grounds an after-midnight booking on its service date, not the calendar date", async () => {
      const getReservation = vi.fn().mockResolvedValue({
        id: "res_1",
        venueId: "venue-1",
        date: "2026-12-18",
        startTime: "2026-12-19T00:30:00.000Z",
        partySize: 4,
      });
      const getTimeSlots = vi
        .fn()
        .mockResolvedValue([{ time: "2026-12-19T00:45:00.000Z", available: true }]);
      const { runOffer } = groundedRunner({ getReservation, getTimeSlots });
      const out = await runOffer({
        formId: "editReservation",
        recordId: "res_1",
        patch: { startTime: "00:45" },
        label: "Move to 12:45 AM",
      });
      expect(getTimeSlots).toHaveBeenCalledWith(expect.objectContaining({ date: "2026-12-18" }));
      expect(conversationEventOfResult("offer_form", out)).toMatchObject({
        focusDate: "2026-12-18",
      });
    });

    it("keeps an after-midnight booking on its service date over a supplied focusDate", async () => {
      const getReservation = vi.fn().mockResolvedValue({
        id: "res_1",
        venueId: "venue-1",
        date: "2026-12-18",
        startTime: "2026-12-19T00:30:00.000Z",
        partySize: 4,
      });
      const getTimeSlots = vi.fn().mockResolvedValue([]);
      const { runOffer } = groundedRunner({ getReservation, getTimeSlots });
      const out = await runOffer({
        formId: "editReservation",
        recordId: "res_1",
        focusDate: "2026-12-19",
        patch: { startTime: "00:30", notes: "Window table" },
        label: "Add note",
      });
      expect(getTimeSlots).not.toHaveBeenCalled();
      expect(conversationEventOfResult("offer_form", out)).toMatchObject({
        focusDate: "2026-12-18",
      });
    });

    it("verifies guest recordId belongs to the venue", async () => {
      const getGuest = vi.fn().mockRejectedValue(new Error("404"));
      const { runOffer } = groundedRunner({ getGuest });
      const out = (await runOffer({
        formId: "guest",
        recordId: "guest_missing",
        patch: { notes: "VIP" },
        label: "Edit guest",
      })) as { error: string };
      expect(out.error).toMatch(/Guest was not found/i);
      expect(conversationEventOfResult("offer_form", out)).toBeUndefined();
    });

    it("fails closed if availability lookup fails when verifying startTime", async () => {
      const getTimeSlots = vi.fn().mockRejectedValue(new Error("503"));
      const { runOffer } = groundedRunner({ getTimeSlots });
      const out = (await runOffer({
        formId: "newReservation",
        patch: { guestName: "Lee", partySize: "4", date: "2026-12-18", startTime: "19:00" },
        label: "Book 7 PM",
      })) as { error: string };
      expect(out.error).toMatch(/Could not check open time slots/i);
      expect(conversationEventOfResult("offer_form", out)).toBeUndefined();
    });
  });
});

describe("needsServiceQuestion (#14023)", () => {
  it.each([
    "Do we have room for 4 on Friday night?",
    "Anything open for 2 tomorrow evening?",
    "Can we fit a party of 6 on Saturday afternoon?",
    "Book Lee Example for 4 on Friday night",
    "Do we have room for four on Friday night?",
    "Anything open for Two tomorrow evening?",
    "Can we fit a party of twelve on Saturday afternoon?",
    "Book Lee Example for one on Friday night",
    "Book Trish for 4 on Friday night",
    "Book Lee Parish for four on Friday night",
    "Book Anne-Marie Stone for 4 on Friday night",
  ])("asks before checking when only a part of day is named: %s", (request) => {
    expect(needsServiceQuestion(request)).toBe(true);
  });

  it.each([
    "Do we have room for 4 tomorrow?",
    "Anything open for 2 this Friday?",
    "Do we have room on Friday night?",
    "Can we fit a party of 6 at 7:30pm tonight?",
  ])("leaves a request without the ambiguity alone: %s", (request) => {
    expect(needsServiceQuestion(request)).toBe(false);
  });

  it.each([
    "for dinner",
    "at 8pm",
    "at 20:00",
    "after 8",
    "around eight",
    "at 8 o'clock",
    "7ish",
    "from 7.30",
    "at half past seven",
    "half past",
  ])("does not ask when a time was given: %s", (time) => {
    expect(needsServiceQuestion(`Do we have room for 4 on Friday night ${time}?`)).toBe(false);
    expect(needsServiceQuestion(`Book Lee Example for 4 on Friday night ${time}`)).toBe(false);
  });

  it.each([
    "Can you book Lee at eight for 4 on Friday night",
    "Book Lee half seven for 4 on Friday night",
    "Book Lee at noon for 4 on Friday night",
    "Book seven thirty for 4 on Friday night",
    "Book Lee seven-thirty for 4 on Friday night",
    "Book Lee eightish for 4 on Friday night",
    "Book Lee eight-ish for 4 on Friday night",
    "Book Lee Noonish for four on Friday night",
  ])("does not ask when a time sits where the name goes: %s", (request) => {
    expect(needsServiceQuestion(request)).toBe(false);
  });

  it.each([
    "Cancel the booking for 4 on Friday night",
    "Move the table for 4 on Friday night to Saturday",
    "Change our booking for 4 on Friday night",
    "We booked a table for 4 on Friday night",
    "Was there room for 4 on Friday night?",
    "Were we open for 4 on Friday night?",
    "Who was in the party of 4 on Friday night?",
    "Do we have room for 4 on Friday night? Also cancel the Lee booking.",
    "Do we have room for 4 on Friday night and who is VIP?",
    "Cancel table 5 and book Lee for 4 on Friday night",
  ])("does not ask outside an availability or new-booking request: %s", (request) => {
    expect(needsServiceQuestion(request)).toBe(false);
  });

  it("matches only ask-missing-service among the chat eval requests", () => {
    const file = new URL("../../evals/chat/cases.json", import.meta.url);
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    const cases = (Array.isArray(parsed) ? parsed : (parsed as { cases: unknown[] }).cases) as {
      id: string;
      request: string;
    }[];
    expect(cases.filter((c) => needsServiceQuestion(c.request)).map((c) => c.id)).toEqual([
      "ask-missing-service",
    ]);
  });
});
