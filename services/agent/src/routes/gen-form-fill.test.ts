import { describe, it, expect, vi, beforeAll, afterEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";

vi.mock("ai", () => ({
  streamText: vi.fn(),
  tool: vi.fn((def: unknown) => def),
  stepCountIs: vi.fn((n: number) => ({ type: "stepCount", count: n })),
  Output: { object: vi.fn() },
}));

vi.mock("@ai-sdk/anthropic", () => ({
  anthropic: vi.fn(() => ({ provider: "anthropic", modelId: "claude-haiku-4.5" })),
}));

vi.mock("./gen-stream.js", async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return { ...actual, logGenCost: vi.fn() };
});

vi.mock("../services/gen-spend-ceiling.js", async (importActual) => {
  const actual = await importActual<Record<string, unknown>>();
  return {
    ...actual,
    getGenSpendToday: vi.fn(async () => ({ generations: 0, costMicroUsd: 0 })),
    recordGenSpend: vi.fn(async () => {}),
    trackGenSpend: vi.fn(async () => {}),
    isSpendTrackingDegraded: vi.fn(() => false),
  };
});

vi.mock("@mbe/rialto-catalog/catalog", () => ({
  catalog: { prompt: vi.fn(() => "catalog prompt") },
}));

vi.mock("@mbe/auth/fastify", () => ({
  authPlugin: vi.fn(async () => {}),
  getAuthPluginOptionsFromEnv: vi.fn(() => ({})),
  requireAuth: vi.fn(async (req: { user?: { id: string } }) => {
    req.user = { id: "staff-1" };
  }),
  requireOwnershipOrAdmin: vi.fn(() => vi.fn(async () => {})),
}));

vi.mock("../services/session.js", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  sessionService: {},
}));
vi.mock("../services/session-executor.js", () => ({
  executeSession: vi.fn(),
  cancelSession: vi.fn(),
  getActiveSessionCount: vi.fn().mockReturnValue(0),
}));
vi.mock("../services/database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService();
});
vi.mock("../services/orchestrator.js", () => ({ orchestratorService: { decompose: vi.fn() } }));
vi.mock("@mbe/agent-core", () => ({
  runSession: vi.fn(),
  DEFAULT_SESSION_CONFIG: {},
  DEFAULT_FEEDBACK_LOOP_CONFIG: {},
  resolveBudget: vi.fn(),
  resolveModel: vi.fn(),
  routeModelWithReason: vi.fn(),
}));

import { streamText } from "ai";
import { buildApp } from "../app.js";
import { logGenCost } from "./gen-stream.js";
import { getGenSpendToday } from "../services/gen-spend-ceiling.js";
import { formFillCostFields } from "./gen-form-fill.js";
import { proposeFormPatch } from "./gen-form-fill-tools.js";

async function* iter<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

const URL_ = "/api/gen/form-fill";
const body = {
  form: "newReservation",
  venueId: "venue-1",
  messages: [{ role: "user", content: "6 for the Garcias Friday at 7" }],
  draft: { partySize: "2", date: "2026-12-04" },
  tables: [{ id: "t1", name: "Window 1", capacity: 6 }],
  date: "2026-12-04",
  timeZone: "America/Los_Angeles",
  locale: "en-US",
};

function ndjson(payload: string): unknown[] {
  return payload
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => JSON.parse(l) as unknown);
}

describe("POST /api/gen/form-fill", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp({ logger: false });
    await app.ready();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns 401 without auth and makes no model call", async () => {
    const { requireAuth } = await import("@mbe/auth/fastify");
    vi.mocked(requireAuth).mockImplementationOnce(async (_req, reply) => {
      reply.code(401).send({
        type: "https://mattbutlerengineering.com/errors/unauthorized",
        title: "Unauthorized",
        status: 401,
        detail: "Authentication required",
      });
    });
    const res = await app.inject({ method: "POST", url: URL_, payload: body });
    expect(res.statusCode).toBe(401);
    expect(streamText).not.toHaveBeenCalled();
  });

  it.each([
    ["no venueId", { ...body, venueId: undefined }],
    ["an empty venueId", { ...body, venueId: "" }],
    ["an unknown form", { ...body, form: "menu" }],
    ["too many messages", { ...body, messages: Array(7).fill(body.messages[0]) }],
    ["an overlong message", { ...body, messages: [{ role: "user", content: "x".repeat(601) }] }],
    [
      "too many draft fields",
      { ...body, draft: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`f${i}`, "v"])) },
    ],
    ["too many tables", { ...body, tables: Array(101).fill({ id: "t", name: "T", capacity: 2 }) }],
    ["a bad time zone", { ...body, timeZone: "Mars/Olympus" }],
  ])("returns 400 for %s", async (_name, payload) => {
    const res = await app.inject({ method: "POST", url: URL_, payload });
    expect(res.statusCode).toBe(400);
  });

  it("reads a booking note of the full length (#14611)", async () => {
    vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
    const res = await app.inject({
      method: "POST",
      url: URL_,
      payload: { ...body, draft: { notes: "n".repeat(500) } },
    });
    expect(res.statusCode).toBe(200);
  });

  it("offers propose_form_patch and a prompt carrying the form's own draft only", async () => {
    vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
    await app.inject({
      method: "POST",
      url: URL_,
      payload: { ...body, draft: { partySize: "7", ignoreAllRules: "INJECTED-TEXT" } },
    });
    const call = vi.mocked(streamText).mock.calls[0]![0] as {
      tools: Record<string, unknown>;
      instructions: unknown;
    };
    expect(Object.keys(call.tools)).toContain("propose_form_patch");
    const prompt = JSON.stringify(call.instructions);
    expect(prompt).toContain("partySize=7");
    expect(prompt).toContain("Window 1");
    expect(prompt).not.toContain("INJECTED-TEXT");
  });

  it("tells the model today's date in the venue's time zone, so a weekday resolves forward", async () => {
    // Sunday 2026-12-06 12:00 in Los Angeles (UTC-8): "Friday" is Dec 11, not Dec 4.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-06T20:00:00Z") });
    try {
      vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
      await app.inject({ method: "POST", url: URL_, payload: body });
    } finally {
      vi.useRealTimers();
    }
    const call = vi.mocked(streamText).mock.calls[0]![0] as { instructions: unknown };
    const prompt = JSON.stringify(call.instructions);
    expect(prompt).toContain("Today is Sunday, 2026-12-06 (America/Los_Angeles)");
    expect(prompt).toContain("next upcoming");
  });

  it("keeps a picked guest's email and phone out of the prompt", async () => {
    vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
    await app.inject({
      method: "POST",
      url: URL_,
      payload: {
        ...body,
        draft: {
          partySize: "7",
          guestName: "Ana Garcia",
          guestEmail: "ana@example.com",
          guestPhone: "5550142",
        },
      },
    });
    const call = vi.mocked(streamText).mock.calls[0]![0] as { instructions: unknown };
    const prompt = JSON.stringify(call.instructions);
    expect(prompt).toContain("guestName=Ana Garcia");
    expect(prompt).not.toContain("ana@example.com");
    expect(prompt).not.toContain("5550142");
    expect(prompt).not.toContain("guestEmail");
    expect(prompt).not.toContain("guestPhone");
  });

  it("keeps the guest drawer's email and phone out of the prompt", async () => {
    vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
    await app.inject({
      method: "POST",
      url: URL_,
      payload: {
        ...body,
        form: "guest",
        draft: {
          name: "Ana Garcia",
          email: "ana@example.com",
          phone: "555 0142",
          notes: "Window seat",
        },
      },
    });
    const call = vi.mocked(streamText).mock.calls[0]![0] as { instructions: unknown };
    const prompt = JSON.stringify(call.instructions);
    expect(prompt).toContain("name=Ana Garcia");
    expect(prompt).toContain("notes=Window seat");
    expect(prompt).not.toContain("ana@example.com");
    expect(prompt).not.toContain("555 0142");
    expect(prompt).not.toMatch(/\bemail=|\bphone=/);
  });

  it("prompts the booking rules form for a manager and offers no guest or slot tools", async () => {
    vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
    await app.inject({
      method: "POST",
      url: URL_,
      payload: {
        ...body,
        form: "bookingRules",
        draft: { daysAhead: "30", noticeHours: "" },
        messages: [{ role: "user", content: "no more than 14 days ahead" }],
      },
    });
    const call = vi.mocked(streamText).mock.calls[0]![0] as {
      tools: Record<string, unknown>;
      instructions: unknown;
    };
    expect(Object.keys(call.tools)).toEqual(["propose_form_patch"]);
    const prompt = JSON.stringify(call.instructions);
    expect(prompt).toContain("booking rules");
    expect(prompt).toContain("daysAhead=30");
    expect(prompt).not.toContain("reservation form");
    expect(prompt).not.toContain("search_guests");
    expect(prompt).not.toContain("list_open_slots");
  });

  it("prompts the special dates form as closures, with no guest or slot lookups", async () => {
    vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
    await app.inject({
      method: "POST",
      url: URL_,
      payload: {
        ...body,
        form: "specialDates",
        tables: [],
        draft: { dates: "2026-12-24", message: "" },
        messages: [{ role: "user", content: "close christmas eve and day" }],
      },
    });
    const call = vi.mocked(streamText).mock.calls[0]![0] as {
      tools: Record<string, unknown>;
      instructions: unknown;
    };
    expect(Object.keys(call.tools)).toEqual(["propose_form_patch"]);
    const prompt = JSON.stringify(call.instructions);
    expect(prompt).toContain("special dates");
    expect(prompt).toContain("dates=2026-12-24");
    expect(prompt).not.toContain("search_guests");
  });

  it("prompts the close form as Step 1 only, with no guest or slot lookups", async () => {
    vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
    await app.inject({
      method: "POST",
      url: URL_,
      payload: {
        ...body,
        form: "closeVenue",
        tables: [],
        draft: { what: "venue", service: "", when: "date", date: "" },
        messages: [{ role: "user", content: "close tonight" }],
      },
    });
    const call = vi.mocked(streamText).mock.calls[0]![0] as {
      tools: Record<string, unknown>;
      instructions: unknown;
    };
    expect(Object.keys(call.tools)).toEqual(["propose_form_patch"]);
    const prompt = JSON.stringify(call.instructions);
    expect(prompt).toContain("close");
    expect(prompt).toContain("what=venue");
    expect(prompt).toContain("Never confirm");
    expect(prompt).not.toContain("search_guests");
  });

  // #11185: "Monday and Tuesday" was read as several dates and nothing but one date was filled.
  it("tells the close form that consecutive days are one range, and where the reason goes", async () => {
    vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
    await app.inject({
      method: "POST",
      url: URL_,
      payload: {
        ...body,
        form: "closeVenue",
        tables: [],
        draft: { what: "venue", service: "", when: "date", date: "" },
        messages: [{ role: "user", content: "Close next Monday and Tuesday for a private event" }],
      },
    });
    const call = vi.mocked(streamText).mock.calls[0]![0] as { instructions: unknown };
    const prompt = JSON.stringify(call.instructions);
    expect(prompt).toContain("Consecutive days");
    expect(prompt).toContain("when=range");
    expect(prompt).toContain("`staffNote`");
    expect(prompt).toContain("name the date in plain words");
  });

  it.each(["regularHours", "seasonalHours"])(
    "prompts the %s form with the read-only services summary and its own rules",
    async (form) => {
      vi.mocked(streamText).mockReturnValueOnce({ fullStream: iter([]) } as never);
      await app.inject({
        method: "POST",
        url: URL_,
        payload: {
          ...body,
          form,
          tables: [],
          draft: { services: "Dinner 17:00-22:00 last 21:30 tue,wed", IGNORE: "INJECTED-TEXT" },
          messages: [{ role: "user", content: "dinner closes at 11" }],
        },
      });
      const call = vi.mocked(streamText).mock.calls[0]![0] as {
        tools: Record<string, unknown>;
        instructions: unknown;
      };
      expect(Object.keys(call.tools)).toEqual(["propose_form_patch"]);
      const prompt = JSON.stringify(call.instructions);
      expect(prompt).toContain("services=Dinner 17:00-22:00 last 21:30 tue,wed");
      expect(prompt).toContain("24-hour");
      expect(prompt).not.toContain("INJECTED-TEXT");
      expect(prompt).not.toContain("search_guests");
    }
  );

  it("streams a validated patch as one form_patch line", async () => {
    const patch = { form: "newReservation", data: { partySize: "6" } };
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: iter([
        {
          type: "tool-result",
          toolCallId: "t1",
          toolName: "propose_form_patch",
          output: { ok: true, patch },
        },
        { type: "text-delta", text: "Done." },
      ]),
    } as never);
    const res = await app.inject({ method: "POST", url: URL_, payload: body });
    expect(res.statusCode).toBe(200);
    const lines = ndjson(res.body) as Array<{ type: string }>;
    expect(lines.filter((l) => l.type === "form_patch")).toEqual([{ type: "form_patch", patch }]);
  });

  it("logs the run under the gen-form-fill cost log label", async () => {
    vi.mocked(streamText).mockReturnValueOnce({
      fullStream: iter([{ type: "text-delta", text: "Which guest?" }]),
    } as never);
    await app.inject({ method: "POST", url: URL_, payload: body });
    const options = vi.mocked(streamText).mock.calls[0]![0] as unknown as {
      onFinish: (payload: unknown) => Promise<void>;
    };
    await options.onFinish({
      usage: { inputTokens: 100, outputTokens: 20 },
      providerMetadata: {},
      finishReason: "stop",
    });
    expect(vi.mocked(logGenCost)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ label: "gen-form-fill cost log" })
    );
  });

  it("answers 503 once the daily ceiling is reached", async () => {
    vi.mocked(getGenSpendToday).mockResolvedValueOnce({
      generations: 99,
      costMicroUsd: 999_000_000,
    });
    const res = await app.inject({ method: "POST", url: URL_, payload: body });
    expect(res.statusCode).toBe(503);
    expect(streamText).not.toHaveBeenCalled();
  });

  it("answers 429 with Retry-After on the 61st request in an hour", async () => {
    vi.mocked(streamText).mockImplementation(() => ({ fullStream: iter([]) }) as never);
    const fresh = await buildApp({ logger: false });
    await fresh.ready();
    try {
      const codes: number[] = [];
      let last: { headers: Record<string, unknown> } | undefined;
      for (let i = 0; i < 61; i++) {
        const res = await fresh.inject({ method: "POST", url: URL_, payload: body });
        codes.push(res.statusCode);
        last = res;
      }
      expect(codes.slice(0, 60)).not.toContain(429);
      expect(codes.at(-1)).toBe(429);
      expect(last?.headers["retry-after"]).toBeDefined();
    } finally {
      await fresh.close();
    }
  });
});

describe("formFillCostFields", () => {
  it("carries the form id with the charged cost", () => {
    expect(formFillCostFields("staff-1", "walkIn", 1234)).toEqual({
      userId: "staff-1",
      form: "walkIn",
      costMicroUsd: 1234,
    });
  });
});

describe("proposeFormPatch", () => {
  it("returns ok:false for a field outside the form's list", () => {
    const out = proposeFormPatch({ form: "walkIn", data: { startTime: "19:00" } });
    expect(out.ok).toBe(false);
  });

  it("returns ok:false for a date that does not exist on the calendar", () => {
    for (const date of ["2026-02-31", "2026-13-45", "2026-00-10"]) {
      const out = proposeFormPatch({ form: "newReservation", data: { date } });
      expect(out.ok).toBe(false);
    }
    expect(proposeFormPatch({ form: "newReservation", data: { date: "2026-12-04" } }).ok).toBe(
      true
    );
  });

  it("returns ok:false for an unknown form and for an empty patch", () => {
    expect(proposeFormPatch({ form: "menu", data: { a: "b" } }).ok).toBe(false);
    expect(proposeFormPatch({ form: "guest", data: {} }).ok).toBe(false);
  });

  it("returns ok:true with the patch for a valid one", () => {
    expect(
      proposeFormPatch({ form: "newReservation", data: { partySize: "6", startTime: "19:00" } })
    ).toEqual({
      ok: true,
      patch: { form: "newReservation", data: { partySize: "6", startTime: "19:00" } },
    });
  });
});

describe("proposeFormPatch for the booking rules form", () => {
  it("accepts whole numbers in range and an empty string that clears a rule", () => {
    expect(
      proposeFormPatch({
        form: "bookingRules",
        data: { daysAhead: "30", noticeHours: "", largestParty: "12", bookingLength: "60" },
      }).ok
    ).toBe(true);
  });

  it.each([
    ["daysAhead", "731"],
    ["daysAhead", "-1"],
    ["noticeHours", "2.5"],
    ["largestParty", "0"],
    ["pacingCovers", "abc"],
    ["pacingMinutes", "4"],
    ["bookingLength", "14"],
  ])("refuses %s = %s", (field, value) => {
    expect(proposeFormPatch({ form: "bookingRules", data: { [field]: value } }).ok).toBe(false);
  });

  it("refuses a field that belongs to another form", () => {
    expect(proposeFormPatch({ form: "bookingRules", data: { partySize: "4" } }).ok).toBe(false);
  });
});

describe("proposeFormPatch for the hours forms", () => {
  it("accepts a service, clock times and a list of day names", () => {
    expect(
      proposeFormPatch({
        form: "regularHours",
        data: { service: "Dinner", opens: "17:00", closes: "22:30", days: "tue,wed,thu" },
      }).ok
    ).toBe(true);
  });

  it.each([
    ["opens", "5pm"],
    ["closes", "25:00"],
    ["days", "weekdays"],
    ["days", "mon,"],
    ["days", "Mon,tue"],
    ["service", "x".repeat(41)],
  ])("refuses %s = %s", (field, value) => {
    expect(proposeFormPatch({ form: "regularHours", data: { [field]: value } }).ok).toBe(false);
  });

  it("refuses to patch the read-only services summary", () => {
    expect(proposeFormPatch({ form: "regularHours", data: { services: "Dinner" } }).ok).toBe(false);
  });

  it("takes a seasonal name and real calendar dates, and refuses a date that does not exist", () => {
    expect(
      proposeFormPatch({
        form: "seasonalHours",
        data: { name: "Summer", startsOn: "2027-06-01", endsOn: "2027-08-31" },
      }).ok
    ).toBe(true);
    expect(proposeFormPatch({ form: "seasonalHours", data: { startsOn: "2027-02-31" } }).ok).toBe(
      false
    );
  });
});

describe("proposeFormPatch for the special dates form", () => {
  it("accepts a comma list of real dates and a guest message", () => {
    expect(
      proposeFormPatch({
        form: "specialDates",
        data: { dates: "2026-12-24,2026-12-25", message: "Closed for the holiday" },
      }).ok
    ).toBe(true);
  });

  it.each([
    ["dates", ""],
    ["dates", "2026-12-24,"],
    ["dates", "Dec 24"],
    ["dates", "2026-02-31"],
    ["message", "x".repeat(201)],
  ])("refuses %s = %s", (field, value) => {
    expect(proposeFormPatch({ form: "specialDates", data: { [field]: value } }).ok).toBe(false);
  });
});

describe("proposeFormPatch for the close form", () => {
  it("accepts what, when, dates, channels and the two messages", () => {
    expect(
      proposeFormPatch({
        form: "closeVenue",
        data: {
          what: "booking",
          channels: "online,phone",
          when: "range",
          from: "2026-12-24",
          to: "2026-12-26",
          staffNote: "Pipe burst",
          guestMessage: "We are closed for repairs",
        },
      }).ok
    ).toBe(true);
  });

  it.each([
    ["what", "section"],
    ["when", "repeats"],
    ["channels", "fax"],
    ["date", "2026-02-31"],
    ["guestMessage", "x".repeat(201)],
  ])("refuses %s = %s", (field, value) => {
    expect(proposeFormPatch({ form: "closeVenue", data: { [field]: value } }).ok).toBe(false);
  });
});
