import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import { UNTRUSTED_NOTICE, unwrapMcpResult } from "../lib/mcp-result.js";

function createMockLogger(): FastifyBaseLogger {
  return {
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
}

function problem(status: number, detail = "Refused.") {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail },
  });
}

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

function entry(fields: Record<string, unknown> = {}) {
  return {
    id: "r1",
    date: "2026-11-02",
    startTime: "2026-11-02T02:30:00.000Z",
    endTime: "2026-11-02T04:30:00.000Z",
    partySize: 4,
    status: "CONFIRMED",
    notes: "Window seat",
    guestName: "Ada Lovelace",
    guestId: "g1",
    occasion: "Birthday",
    seatingPreference: "Booth",
    tableId: "t1",
    table: { id: "t1", name: "Booth 2", tableNumber: "12" },
    guest: {
      id: "g1",
      name: "Ada Lovelace",
      visitCount: 7,
      lastVisit: "2026-09-02T01:00:00.000Z",
      dietaryRestrictions: ["nuts"],
      notes: "Likes quiet",
      staffNotes: [{ text: "Regular", createdBy: "u1", createdAt: "" }],
      tags: ["VIP"],
      communicationPreference: "email",
    },
    ...fields,
  };
}

// Every day: one Dinner service 22:00 to 02:00 (past midnight).
const lateConfig = {
  venueServices: [{ id: "v1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws1", name: "Default", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: "ws1",
    venueServiceId: "v1",
    weekday,
    opensAt: 1320,
    lastSeatingAt: 1500,
    closesAt: 1560,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online", "phone"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

describe("get_night_summary chat tool", () => {
  let log: FastifyBaseLogger;
  let api: {
    reservations: { getEndOfServiceSummary: ReturnType<typeof vi.fn> };
    availability: { getConfigV2: ReturnType<typeof vi.fn> };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    // Nov 1 23:00 PST, inside that evening's service.
    vi.setSystemTime(new Date("2026-11-02T07:00:00.000Z"));
    log = createMockLogger();
    api = {
      availability: { getConfigV2: vi.fn().mockResolvedValue({ config: lateConfig, version: 1 }) },
      reservations: {
        getEndOfServiceSummary: vi.fn().mockResolvedValue({
          date: "2026-11-01",
          venueId: "v1",
          covers: 84,
          tableTurns: 31,
          noShows: 2,
          turnedAway: null,
        }),
      },
    };
  });

  afterEach(() => vi.useRealTimers());

  function run(
    input: Record<string, unknown>,
    options: { venueId?: string; timeZone?: string } = { venueId: "v1" }
  ) {
    const tools = createAgentTools(log, api as never, options);
    return tools.get_night_summary!.execute!(input as never, toolCtx);
  }

  it("is a read: not confirm-gated", () => {
    expect(GEN_WRITE_TOOL_NAMES).not.toContain("get_night_summary");
  });

  it("reads the service day after midnight, not the calendar day", async () => {
    // 09:00Z on Nov 7 is Sat 01:00 PST: Friday's 22:00-02:00 service is still on.
    vi.setSystemTime(new Date("2026-11-07T09:00:00.000Z"));

    await run({}, { venueId: "v1", timeZone: "America/Los_Angeles" });

    expect(api.reservations.getEndOfServiceSummary).toHaveBeenCalledWith({
      venueId: "v1",
      date: "2026-11-06",
    });
  });

  it("reads the last night when asked before tonight opens", async () => {
    // Sat 10:00 PST: Friday's service has closed, tonight's has not opened.
    vi.setSystemTime(new Date("2026-11-07T18:00:00.000Z"));

    await run({}, { venueId: "v1", timeZone: "America/Los_Angeles" });

    expect(api.reservations.getEndOfServiceSummary).toHaveBeenCalledWith({
      venueId: "v1",
      date: "2026-11-06",
    });
  });

  it("never guesses the calendar day when the hours can't be read", async () => {
    api.availability.getConfigV2.mockRejectedValue(new Error("boom"));

    const result = await run({}, { venueId: "v1", timeZone: "America/Los_Angeles" });

    expect(result).toMatchObject({ unknown: true, error: expect.stringMatching(/couldn't/i) });
    expect(api.reservations.getEndOfServiceSummary).not.toHaveBeenCalled();
  });

  it("does not read the hours when the user names the date", async () => {
    await run({ date: "2026-10-30" }, { venueId: "v1", timeZone: "America/Los_Angeles" });

    expect(api.availability.getConfigV2).not.toHaveBeenCalled();
  });

  it("reads the venue's own service day and returns the figures", async () => {
    const result = await run({}, { venueId: "v1", timeZone: "America/Los_Angeles" });

    // Nov 1 23:00 PST is inside that evening's service.
    expect(api.reservations.getEndOfServiceSummary).toHaveBeenCalledWith({
      venueId: "v1",
      date: "2026-11-01",
    });
    expect(result).toEqual({
      date: "2026-11-01",
      covers: 84,
      tableTurns: 31,
      noShows: 2,
    });
  });

  it("reads a given date and never takes the venue from the model", async () => {
    await run({ date: "2026-10-30", venueId: "other" });

    expect(api.reservations.getEndOfServiceSummary).toHaveBeenCalledWith({
      venueId: "v1",
      date: "2026-10-30",
    });
  });

  it("includes turned away only once the server reports it", async () => {
    api.reservations.getEndOfServiceSummary.mockResolvedValue({
      date: "2026-11-01",
      venueId: "v1",
      covers: 10,
      tableTurns: 4,
      noShows: 0,
      turnedAway: 3,
    });

    expect(await run({ date: "2026-11-01" })).toMatchObject({ turnedAway: 3 });
  });

  it("needs a selected venue", async () => {
    const result = await run({}, {});

    expect(result).toMatchObject({ error: expect.stringContaining("No venue") });
    expect(api.reservations.getEndOfServiceSummary).not.toHaveBeenCalled();
  });

  it("refuses an unreadable date without calling the API", async () => {
    const result = await run({ date: "last night" });

    expect(result).toMatchObject({ rejected: true });
    expect(api.reservations.getEndOfServiceSummary).not.toHaveBeenCalled();
  });

  it("never turns a failed read into zeros", async () => {
    api.reservations.getEndOfServiceSummary.mockRejectedValue(new Error("boom"));

    const result = await run({ date: "2026-11-01" });

    expect(result).toMatchObject({ unknown: true, error: expect.stringMatching(/couldn't/i) });
    expect(result).not.toHaveProperty("covers");
  });
});

describe("get_turned_away_demand chat tool", () => {
  let log: FastifyBaseLogger;
  let api: { reservations: { getLostDemand: ReturnType<typeof vi.fn> } };

  const report = {
    venueId: "v1",
    from: "2026-10-05",
    to: "2026-11-01",
    total: 14,
    cells: [
      { weekday: 5, hour: 19, searches: 6 },
      { weekday: 6, hour: 20, searches: 4 },
      { weekday: 5, hour: 20, searches: 1 },
    ],
    anyTime: [{ weekday: 0, searches: 3 }],
  };

  beforeEach(() => {
    log = createMockLogger();
    api = { reservations: { getLostDemand: vi.fn().mockResolvedValue(report) } };
  });

  function run(
    input: Record<string, unknown>,
    options: { venueId?: string; timeZone?: string } = { venueId: "v1" }
  ) {
    const tools = createAgentTools(log, api as never, options);
    return tools.get_turned_away_demand!.execute!(input as never, toolCtx);
  }

  it("is a read: not confirm-gated", () => {
    expect(GEN_WRITE_TOOL_NAMES).not.toContain("get_turned_away_demand");
  });

  it("pins the venue and passes only a valid window", async () => {
    await run({ venueId: "other", from: "2026-10-05", to: "2026-11-01" });

    expect(api.reservations.getLostDemand).toHaveBeenCalledWith({
      venueId: "v1",
      from: "2026-10-05",
      to: "2026-11-01",
    });
  });

  it("names the busiest weekday and hour, busiest first, with any-time misses apart", async () => {
    const result = await run({});

    expect(api.reservations.getLostDemand).toHaveBeenCalledWith({ venueId: "v1" });
    expect(result).toEqual({
      from: "2026-10-05",
      to: "2026-11-01",
      total: 14,
      busiest: [
        { weekday: "Friday", hour: "19:00", searches: 6 },
        { weekday: "Saturday", hour: "20:00", searches: 4 },
        { weekday: "Friday", hour: "20:00", searches: 1 },
      ],
      noTimeNamed: [{ weekday: "Sunday", searches: 3 }],
    });
  });

  it("says plainly when nobody was turned away", async () => {
    api.reservations.getLostDemand.mockResolvedValue({
      ...report,
      total: 0,
      cells: [],
      anyTime: [],
    });

    expect(await run({})).toMatchObject({ total: 0, busiest: [], noTimeNamed: [] });
  });

  it("needs a selected venue", async () => {
    expect(await run({}, {})).toMatchObject({ error: expect.stringContaining("No venue") });
    expect(api.reservations.getLostDemand).not.toHaveBeenCalled();
  });

  it("refuses an unreadable date without calling the API", async () => {
    expect(await run({ from: "last week" })).toMatchObject({ rejected: true });
    expect(api.reservations.getLostDemand).not.toHaveBeenCalled();
  });

  it("never turns a failed read into zeros", async () => {
    api.reservations.getLostDemand.mockRejectedValue(new Error("boom"));

    const result = await run({});

    expect(result).toMatchObject({ unknown: true, error: expect.stringMatching(/couldn't/i) });
    expect(result).not.toHaveProperty("total");
  });
});

describe("estimate_added_seating chat tool", () => {
  let log: FastifyBaseLogger;
  let api: { reservations: { getLostDemandWhatIf: ReturnType<typeof vi.fn> } };

  const answer = {
    venueId: "v1",
    from: "2026-10-05",
    to: "2026-11-01",
    weekday: 5,
    minute: 21 * 60 + 30,
    outcome: "estimated",
    searches: 8,
    windowStart: 1260,
    windowEnd: 1320,
    minParty: null,
    maxParty: null,
    anyTimeSearches: 3,
    nights: 4,
    perNight: 2,
  };

  beforeEach(() => {
    log = createMockLogger();
    api = { reservations: { getLostDemandWhatIf: vi.fn().mockResolvedValue(answer) } };
  });

  function run(
    input: Record<string, unknown>,
    options: { venueId?: string; timeZone?: string } = { venueId: "v1" }
  ) {
    const tools = createAgentTools(log, api as never, options);
    return tools.estimate_added_seating!.execute!(input as never, toolCtx);
  }

  it("is a read: not confirm-gated", () => {
    expect(GEN_WRITE_TOOL_NAMES).not.toContain("estimate_added_seating");
  });

  it("asks the same endpoint as the card, pinned to the selected venue", async () => {
    const result = await run({ weekday: "Friday", time: "21:30" });

    expect(api.reservations.getLostDemandWhatIf).toHaveBeenCalledWith({
      venueId: "v1",
      weekday: 5,
      time: "21:30",
    });
    expect(result).toEqual({
      estimate: true,
      outcome: "estimated",
      weekday: "Friday",
      time: "21:30",
      from: "2026-10-05",
      to: "2026-11-01",
      searches: 8,
      nights: 4,
      perNight: 2,
      noTimeNamed: 3,
    });
  });

  it.each(["closed", "already_offered", "blocked"])("gives no number when %s", async (outcome) => {
    api.reservations.getLostDemandWhatIf.mockResolvedValue({ ...answer, outcome, searches: 0 });

    const result = await run({ weekday: "Friday", time: "21:30" });

    expect(result).toMatchObject({ outcome });
    expect(result).not.toHaveProperty("searches");
    expect(result).not.toHaveProperty("perNight");
  });

  it("refuses a weekday or time it cannot read without calling the API", async () => {
    expect(await run({ weekday: "Someday", time: "21:30" })).toMatchObject({ rejected: true });
    expect(await run({ weekday: "Friday", time: "9:30 at night" })).toMatchObject({
      rejected: true,
    });
    expect(api.reservations.getLostDemandWhatIf).not.toHaveBeenCalled();
  });

  it("needs a selected venue", async () => {
    expect(await run({ weekday: "Friday", time: "21:30" }, {})).toMatchObject({
      error: expect.stringContaining("No venue"),
    });
  });

  it("never turns a failed read into zeros", async () => {
    api.reservations.getLostDemandWhatIf.mockRejectedValue(new Error("boom"));

    const result = await run({ weekday: "Friday", time: "21:30" });

    expect(result).toMatchObject({ unknown: true });
    expect(result).not.toHaveProperty("searches");
  });
});

describe("get_briefing chat tool", () => {
  let log: FastifyBaseLogger;
  let api: { briefing: { list: ReturnType<typeof vi.fn> } };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-02T03:00:00.000Z"));
    log = createMockLogger();
    api = { briefing: { list: vi.fn().mockResolvedValue([entry()]) } };
  });

  afterEach(() => vi.useRealTimers());

  function run(
    input: Record<string, unknown>,
    options: { venueId?: string; timeZone?: string } = { venueId: "v1" }
  ) {
    const tools = createAgentTools(log, api as never, options);
    return tools.get_briefing!.execute!(input as never, toolCtx);
  }

  it("is a read: not confirm-gated", () => {
    expect(GEN_WRITE_TOOL_NAMES).not.toContain("get_briefing");
  });

  it("reads the venue's own today, pinned to the selected venue", async () => {
    const result = await run({}, { venueId: "v1", timeZone: "America/Los_Angeles" });

    // 03:00Z on Nov 2 is still Nov 1 in Los Angeles.
    expect(api.briefing.list).toHaveBeenCalledWith({ venueId: "v1", date: "2026-11-01" });
    expect(result).toMatchObject({ date: "2026-11-01", count: 1, covers: 4 });
  });

  it("reads a given date and never takes the venue from the model", async () => {
    await run({ date: "2026-11-05", venueId: "other" });

    expect(api.briefing.list).toHaveBeenCalledWith({ venueId: "v1", date: "2026-11-05" });
  });

  it("gives each seating with local time, table, guest notes and dietary needs", async () => {
    const result = (await run({}, { venueId: "v1", timeZone: "America/Los_Angeles" })) as {
      entries: Record<string, unknown>[];
    };

    expect(result.entries[0]).toMatchObject({
      localTime: "18:30", // PST after the Nov 1 change
      partySize: 4,
      status: "CONFIRMED",
      guestName: "Ada Lovelace",
      table: "Booth 2",
      occasion: "Birthday",
      seatingPreference: "Booth",
      notes: "Window seat",
      visitCount: 7,
      lastVisit: "2026-09-01", // 01:00Z on Sep 2 is still Sep 1 there
      dietaryRestrictions: ["nuts"],
      tags: ["VIP"],
      staffNotes: ["Regular"],
    });
    expect(JSON.stringify(result)).not.toContain("email");
  });

  it("names every table of a party on joined tables (#14467)", async () => {
    api.briefing.list.mockResolvedValue([entry({ joinedTableNames: ["Booth 2", "Booth 3"] })]);

    const result = (await run({})) as { entries: Record<string, unknown>[] };

    expect(result.entries[0]).toMatchObject({ table: "Booth 2 + Booth 3" });
  });

  it("says plainly when the briefing is empty", async () => {
    api.briefing.list.mockResolvedValue([]);

    const result = await run({});

    expect(result).toMatchObject({ entries: [], count: 0, covers: 0 });
  });

  it("needs a selected venue", async () => {
    const result = await run({}, {});

    expect(result).toMatchObject({ error: expect.stringContaining("No venue") });
    expect(api.briefing.list).not.toHaveBeenCalled();
  });

  it("refuses an unreadable date without calling the API", async () => {
    const result = await run({ date: "next friday" });

    expect(result).toMatchObject({ rejected: true });
    expect(api.briefing.list).not.toHaveBeenCalled();
  });

  it("passes on a permission refusal", async () => {
    api.briefing.list.mockRejectedValue(problem(403));

    const result = await run({});

    expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/permission/i) });
    expect(result).not.toHaveProperty("entries");
  });

  it("passes on another refusal's reason, with no entries", async () => {
    api.briefing.list.mockRejectedValue(problem(400, "Bad date."));

    const result = await run({});

    expect(result).toMatchObject({ refused: true, error: "Bad date." });
    expect(result).not.toHaveProperty("entries");
  });

  it("never turns a failed read into an empty briefing", async () => {
    api.briefing.list.mockRejectedValue(new Error("boom"));

    const result = await run({});

    expect(result).toMatchObject({ unknown: true, error: expect.stringMatching(/couldn't/i) });
    expect(result).not.toHaveProperty("entries");
    expect(result).not.toHaveProperty("count");
  });
});

describe("get_tonight_overview chat tool (#12945)", () => {
  let log: FastifyBaseLogger;
  let api: {
    briefing: { list: ReturnType<typeof vi.fn> };
    reservations: { list: ReturnType<typeof vi.fn> };
    tables: { list: ReturnType<typeof vi.fn> };
    waitlist: { list: ReturnType<typeof vi.fn> };
    availability: { getConfigV2: ReturnType<typeof vi.fn> };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    // Nov 1 19:00 PST (2026-11-02T03:00:00Z).
    vi.setSystemTime(new Date("2026-11-02T03:00:00.000Z"));
    log = createMockLogger();
    api = {
      briefing: {
        list: vi.fn().mockResolvedValue([entry({ id: "r1", partySize: 4 })]),
      },
      reservations: {
        list: vi.fn().mockResolvedValue({
          data: [
            {
              id: "r1",
              venueId: "v1",
              guestId: "g1",
              guestName: "Ada Lovelace",
              startTime: "2026-11-02T02:30:00.000Z",
              partySize: 4,
              status: "CONFIRMED",
            },
            {
              id: "r2",
              venueId: "v1",
              guestName: "Walk In",
              startTime: "2026-11-02T03:00:00.000Z",
              partySize: 2,
              status: "PENDING",
            },
            {
              id: "r3",
              venueId: "v1",
              guestName: "Cancelled Guest",
              startTime: "2026-11-02T01:00:00.000Z",
              partySize: 6,
              status: "CANCELLED",
            },
          ],
        }),
      },
      tables: {
        list: vi.fn().mockResolvedValue({
          data: [
            { id: "t1", name: "T1", tableNumber: "1", capacity: 4, status: "AVAILABLE" },
            { id: "t2", name: "T2", tableNumber: "2", capacity: 2, status: "OCCUPIED" },
            { id: "t3", name: "T3", tableNumber: "3", capacity: 4, status: "DIRTY" },
            { id: "t4", name: "T4", tableNumber: "4", capacity: 6, status: "READY" },
          ],
        }),
      },
      waitlist: {
        list: vi.fn().mockResolvedValue([
          {
            id: "w1",
            guestName: "Grace Hopper",
            guestPhone: "+15555550199",
            partySize: 3,
            position: 1,
            estimatedWaitMinutes: 25,
            status: "waiting",
            createdAt: "2026-11-02T02:45:00.000Z",
          },
          {
            id: "w2",
            guestName: "Already Seated",
            guestPhone: "+15555550188",
            partySize: 2,
            position: 2,
            estimatedWaitMinutes: 10,
            status: "seated",
            createdAt: "2026-11-02T02:00:00.000Z",
          },
        ]),
      },
      availability: {
        getConfigV2: vi.fn().mockResolvedValue({
          version: 1,
          config: {
            ...lateConfig,
            availabilityBlocks: [
              {
                id: "blk-1",
                targetKind: "channel",
                channels: ["online"],
                startsOn: "2026-11-01",
                endsOn: "2026-11-01",
                repeatWeekdays: [],
                excludedDates: [],
                window: null,
                source: "tonight",
              },
            ],
          },
        }),
      },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function run(
    input: Record<string, unknown>,
    opts: { venueId?: string; timeZone?: string } = {
      venueId: "v1",
      timeZone: "America/Los_Angeles",
    }
  ) {
    const tools = createAgentTools(log, api as never, opts);
    return tools.get_tonight_overview!.execute!(input as never, toolCtx);
  }

  it("aggregates briefing, active bookings, table counts, waitlist, and tonight changes in one parallel call", async () => {
    const result = (await run({})) as Record<string, unknown>;

    expect(api.briefing.list).toHaveBeenCalledWith({ venueId: "v1", date: "2026-11-01" });
    expect(api.reservations.list).toHaveBeenCalledWith({
      venueId: "v1",
      date: "2026-11-01",
      page: 1,
      limit: 100,
    });
    expect(api.tables.list).toHaveBeenCalledWith({ venueId: "v1", limit: 100, activeOnly: true });
    expect(api.waitlist.list).toHaveBeenCalledWith("v1");
    expect(api.availability.getConfigV2).toHaveBeenCalledWith("v1");

    expect(result).toMatchObject({
      date: "2026-11-01",
      bookings: {
        activeCount: 2,
        activeCovers: 6,
        byStatus: { CONFIRMED: 1, PENDING: 1, CANCELLED: 1 },
      },
      tables: {
        total: 4,
        totalCapacity: 16,
        byStatus: { AVAILABLE: 1, OCCUPIED: 1, DIRTY: 1, READY: 1 },
      },
      waitlist: {
        waitingCount: 1,
        waitingCovers: 3,
        longestWaitMinutes: 25,
      },
      tonightChanges: [{ change: "pause_online" }],
    });
    // Never exposes contact PII (phone/email).
    expect(JSON.stringify(result)).not.toContain("+15555550199");
    expect(JSON.stringify(result)).not.toContain("email");
    expect(result).not.toHaveProperty("unavailable");
  });

  it("handles partial upstream failures gracefully without fabricating zeros", async () => {
    api.waitlist.list.mockRejectedValue(new Error("waitlist down"));
    api.availability.getConfigV2.mockRejectedValue(new Error("avail down"));

    const result = (await run({})) as Record<string, unknown>;

    expect(result).toMatchObject({
      date: "2026-11-01",
      bookings: { activeCount: 2, activeCovers: 6 },
      tables: { total: 4 },
      unavailable: ["waitlist", "tonightChanges"],
    });
    expect(result).not.toHaveProperty("waitlist");
    expect(result).not.toHaveProperty("tonightChanges");
  });

  it("returns a read failure when every upstream source fails", async () => {
    api.briefing.list.mockRejectedValue(new Error("down"));
    api.reservations.list.mockRejectedValue(new Error("down"));
    api.tables.list.mockRejectedValue(new Error("down"));
    api.waitlist.list.mockRejectedValue(new Error("down"));
    api.availability.getConfigV2.mockRejectedValue(new Error("down"));

    const result = await run({});

    expect(result).toMatchObject({ error: expect.stringMatching(/couldn't/i) });
  });

  it("requires a selected venue and rejects invalid dates without calling any API", async () => {
    const noVenue = await run({}, {});
    expect(noVenue).toMatchObject({ error: expect.stringContaining("No venue") });

    const badDate = await run({ date: "2026-02-30" });
    expect(badDate).toMatchObject({ rejected: true });
    expect(api.briefing.list).not.toHaveBeenCalled();
    expect(api.reservations.list).not.toHaveBeenCalled();
  });
});

describe("get_group_tonight_overview chat tool (#13705)", () => {
  const snapshot = {
    groupId: "g1",
    asOf: "2026-11-02T03:00:00.000Z",
    totals: { venueCount: 2, bookedCovers: 40, seatedCovers: 12 },
    venues: [{ venueId: "v1", name: "Ada's" }],
  };
  let log: FastifyBaseLogger;
  let api: {
    venues: { get: ReturnType<typeof vi.fn> };
    venueGroups: { getVenueGroupTonight: ReturnType<typeof vi.fn> };
  };

  beforeEach(() => {
    log = createMockLogger();
    api = {
      venues: { get: vi.fn().mockResolvedValue({ id: "v1", venueGroupId: "g1" }) },
      venueGroups: { getVenueGroupTonight: vi.fn().mockResolvedValue(snapshot) },
    };
  });

  function run(opts: { venueId?: string } = { venueId: "v1" }) {
    const tools = createAgentTools(log, api as never, { ...opts, timeZone: "America/Los_Angeles" });
    return tools.get_group_tonight_overview!.execute!({} as never, toolCtx);
  }

  it("returns the counts-only portfolio snapshot inside mcpResult boundary fences", async () => {
    const result = (await run()) as { snapshot: string };

    expect(api.venues.get).toHaveBeenCalledWith("v1");
    expect(api.venueGroups.getVenueGroupTonight).toHaveBeenCalledWith("g1");
    expect(result.snapshot).toContain(UNTRUSTED_NOTICE);
    expect(unwrapMcpResult(result.snapshot)).toEqual(snapshot);
  });

  it("falls back to get_tonight_overview without throwing when the venue has no group", async () => {
    api.venues.get.mockResolvedValue({ id: "v1", venueGroupId: null });

    const result = (await run()) as Record<string, unknown>;

    expect(api.venueGroups.getVenueGroupTonight).not.toHaveBeenCalled();
    expect(result).toMatchObject({ grouped: false });
    expect(JSON.stringify(result)).toContain("get_tonight_overview");
    expect(result).not.toHaveProperty("error");
  });

  it("reports a read failure instead of throwing when the group read fails", async () => {
    api.venueGroups.getVenueGroupTonight.mockRejectedValue(problem(500, "Boom."));

    const result = (await run()) as Record<string, unknown>;

    expect(result).toHaveProperty("error");
    expect(result).not.toHaveProperty("snapshot");
  });

  it("passes on a permission refusal, with no snapshot", async () => {
    api.venueGroups.getVenueGroupTonight.mockRejectedValue(problem(403));

    const result = await run();

    expect(result).toEqual({
      refused: true,
      error: "The user doesn't have permission to see the group's overview.",
    });
  });

  it("refuses without a venue", async () => {
    const result = (await run({})) as Record<string, unknown>;
    expect(api.venues.get).not.toHaveBeenCalled();
    expect(result).toHaveProperty("error");
  });
});

describe("tonight after midnight (#14248)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Sat 01:00 PST: Friday's 22:00-02:00 service is still on.
    vi.setSystemTime(new Date("2026-11-07T09:00:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  function lateNightApi() {
    return {
      availability: { getConfigV2: vi.fn().mockResolvedValue({ config: lateConfig, version: 1 }) },
      briefing: { list: vi.fn().mockResolvedValue([]) },
      reservations: { list: vi.fn().mockResolvedValue({ data: [] }) },
      tables: { list: vi.fn().mockResolvedValue({ data: [] }) },
      waitlist: { list: vi.fn().mockResolvedValue([]) },
    };
  }
  const run = (name: string, api: ReturnType<typeof lateNightApi>) =>
    createAgentTools(createMockLogger(), api as never, {
      venueId: "v1",
      timeZone: "America/Los_Angeles",
    })[name]!.execute!({} as never, toolCtx);

  it.each(["get_tonight_overview", "get_briefing"])(
    "%s reads the service still open, not the calendar day",
    async (name) => {
      const api = lateNightApi();
      const result = await run(name, api);
      expect(result).toMatchObject({ date: "2026-11-06" });
      expect(api.briefing.list).toHaveBeenCalledWith({ venueId: "v1", date: "2026-11-06" });
    }
  );

  it("list_today_reservations reads the service still open", async () => {
    const api = lateNightApi();
    await run("list_today_reservations", api);
    expect(api.reservations.list).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-11-06" })
    );
  });

  it("falls back to the calendar day when the hours can't be read", async () => {
    const api = lateNightApi();
    api.availability.getConfigV2.mockRejectedValue(new Error("boom"));
    expect(await run("get_briefing", api)).toMatchObject({ date: "2026-11-07" });
  });

  it("counts every booking of a busy night", async () => {
    const api = lateNightApi();
    const booking = (id: string) => ({
      id,
      venueId: "v1",
      startTime: "2026-11-07T06:30:00.000Z",
      partySize: 2,
      status: "CONFIRMED",
    });
    api.reservations.list.mockImplementation(async ({ page = 1 }: { page?: number }) => ({
      data: [booking(`r${page}`)],
      pagination: { hasNext: page < 3 },
    }));

    const list = await run("list_today_reservations", api);
    expect((list as { reservations: unknown[] }).reservations).toHaveLength(3);
    api.reservations.list.mockClear();
    await run("get_tonight_overview", api);
    expect(api.reservations.list).toHaveBeenCalledTimes(3);
  });
});
