import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";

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

function createMockApiClient() {
  return {
    availability: {
      getConfigV2: vi.fn(),
      setTonight: vi.fn(),
      endTonight: vi.fn(),
      listChanges: vi.fn(),
      revertChange: vi.fn(),
    },
    tables: { list: vi.fn() },
    floorPlanSections: { list: vi.fn() },
  };
}

function problem(status: number, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail: "Refused.", ...extra },
  });
}

const NOW = new Date("2026-10-28T20:00:00Z");
const TODAY = "2026-10-28";
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const SEATING = { version: 1 as const, interval: 15 };

function configState(
  overrides: {
    dateExceptions?: unknown[];
    availabilityBlocks?: unknown[];
    weeklySchedules?: unknown[];
    weeklyScheduleServices?: unknown[];
    venueServices?: unknown[];
  } = {}
) {
  const defaultRows = [
    ...ALL_DAYS.map((weekday) => ({
      id: `wss-l-${weekday}`,
      weeklyScheduleId: "ws1",
      venueServiceId: "svc-lunch",
      weekday,
      opensAt: 690,
      lastSeatingAt: 840,
      closesAt: 900,
      seating: SEATING,
      bookingTypes: ["online"],
    })),
    ...ALL_DAYS.map((weekday) => ({
      id: `wss-d-${weekday}`,
      weeklyScheduleId: "ws1",
      venueServiceId: "svc-dinner",
      weekday,
      opensAt: 1020,
      lastSeatingAt: 1380,
      closesAt: 1440,
      seating: SEATING,
      bookingTypes: ["online", "phone"],
    })),
  ];
  return {
    version: 7,
    source: "rows",
    config: {
      venueServices: overrides.venueServices ?? [
        { id: "svc-lunch", name: "Lunch", position: 0 },
        { id: "svc-dinner", name: "Dinner", position: 1 },
      ],
      weeklySchedules: overrides.weeklySchedules ?? [
        { id: "ws1", name: "Default", isDefault: true },
      ],
      weeklyScheduleServices: overrides.weeklyScheduleServices ?? defaultRows,
      dateExceptions: overrides.dateExceptions ?? [],
      availabilityBlocks: overrides.availabilityBlocks ?? [],
      availabilityBlockTables: [],
    },
  };
}

function tonightBlock(id: string, fields: Record<string, unknown>) {
  return {
    id,
    targetKind: "venue",
    startsOn: TODAY,
    endsOn: TODAY,
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "tonight",
    expiresAt: "2026-10-29T10:00:00Z",
    ...fields,
  };
}

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

describe("availability chat tools (ADR-041 V2)", () => {
  let log: FastifyBaseLogger;
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    log = createMockLogger();
    api = createMockApiClient();
    api.availability.getConfigV2.mockResolvedValue(configState());
    api.availability.listChanges.mockResolvedValue({ total: 0, offset: 0, items: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function confirmed(toolName: string, toolInput: Record<string, unknown>) {
    return createAgentTools(log, api as never, {
      venueId: "v1",
      confirmedAction: { actionId: "call-1", toolName, toolInput },
    });
  }

  function run(toolName: string, input: Record<string, unknown>) {
    return confirmed(toolName, input)[toolName]!.execute!(input as never, toolCtx);
  }

  describe("list_tonight_changes", () => {
    function list() {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      return tools.list_tonight_changes!.execute!({} as never, toolCtx);
    }

    it("says the user can't see tonight's availability on a 403, rather than to try again", async () => {
      api.availability.getConfigV2.mockRejectedValue(problem(403));

      await expect(list()).resolves.toEqual({
        refused: true,
        error: "The user doesn't have permission to see tonight's availability.",
      });
    });

    it("describes each V2 Tonight change (blocks + pacing DateException) in venue-local terms", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          availabilityBlocks: [
            tonightBlock("b1", { targetKind: "channel", channels: ["online"], window: null }),
            tonightBlock("b2", {
              targetKind: "service",
              venueServiceId: "svc-dinner",
              window: { version: 1, from: 1500, to: 2880 },
            }),
            tonightBlock("b3", {
              targetKind: "venue",
              window: { version: 1, from: 1170, to: 1200 },
            }),
            tonightBlock("b5", { targetKind: "table", tableIds: ["t1"], window: null }),
          ],
          dateExceptions: [
            {
              id: "e4",
              kind: "different_hours",
              startsOn: TODAY,
              endsOn: TODAY,
              services: null,
              pacingCap: 20,
              source: "tonight",
              expiresAt: "2026-10-29T10:00:00Z",
            },
          ],
        })
      );
      api.tables.list.mockResolvedValue({
        data: [{ id: "t1", name: "Patio 2", tableNumber: "12" }],
      });

      const result = await list();

      expect(result).toMatchObject({
        changes: [
          { change: "pause_online" },
          { change: "close_early", closeAt: "01:00", service: "Dinner" },
          { change: "stop_window", from: "19:30", to: "20:00" },
          { change: "block_tables", tables: ["Patio 2"] },
          { change: "pacing", covers: 20 },
        ],
      });
      expect((result as { changes: object[] }).changes[3]).not.toHaveProperty("from");
    });

    it("leaves out expired Tonight changes and non-tonight closures", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          dateExceptions: [
            {
              id: "old",
              kind: "different_hours",
              startsOn: TODAY,
              endsOn: TODAY,
              services: null,
              pacingCap: 9,
              source: "tonight",
              expiresAt: "2026-10-28T10:00:00Z",
            },
            { id: "c1", kind: "closed", startsOn: TODAY, endsOn: TODAY, source: "manual" },
          ],
          availabilityBlocks: [tonightBlock("expired-blk", { expiresAt: "2026-10-28T10:00:00Z" })],
        })
      );

      await expect(list()).resolves.toMatchObject({ changes: [] });
    });

    it("offers the newest change only when it can still be undone", async () => {
      api.availability.listChanges.mockResolvedValue({
        total: 1,
        offset: 0,
        items: [
          {
            id: "ch1",
            summary: "Paused online booking tonight",
            at: "2026-10-28T19:00:00Z",
            revertible: true,
          },
        ],
      });

      const result = await list();

      expect(api.availability.listChanges).toHaveBeenCalledWith("v1", { limit: 1 });
      expect(result).toMatchObject({ undoable: { summary: "Paused online booking tonight" } });
    });

    it("offers the change the server names as undoable, not the newest row of the page (#8120)", async () => {
      api.availability.listChanges.mockResolvedValue({
        total: 2,
        offset: 0,
        items: [{ id: "save", summary: "Renamed", at: "2026-10-28T19:05:00Z", revertible: false }],
        undoable: {
          id: "reopen",
          actorId: "a",
          kind: "reopen",
          summary: "Closure reopened (2026-12-24)",
          at: "2026-10-28T19:00:00Z",
        },
      });

      await expect(list()).resolves.toMatchObject({
        undoable: { summary: "Closure reopened (2026-12-24)" },
      });
    });

    it("trusts a null undoable from the server over a revertible row", async () => {
      api.availability.listChanges.mockResolvedValue({
        total: 1,
        offset: 0,
        items: [{ id: "x", summary: "s", at: "2026-10-28T19:00:00Z", revertible: true }],
        undoable: null,
      });

      await expect(list()).resolves.toMatchObject({ undoable: null });
    });

    it("reports no undoable change when the newest one can't be undone", async () => {
      api.availability.listChanges.mockResolvedValue({
        total: 1,
        offset: 0,
        items: [
          { id: "ch1", summary: "Closed Dec 24", at: "2026-10-28T19:00:00Z", revertible: false },
        ],
      });

      await expect(list()).resolves.toMatchObject({ undoable: null });
    });
  });

  describe("list_upcoming_changes", () => {
    function upcoming() {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      return tools.list_upcoming_changes!.execute!({} as never, toolCtx);
    }

    it("reads the seven days after the current service day, and says when nothing changes", async () => {
      await expect(upcoming()).resolves.toEqual({
        from: "2026-10-29",
        to: "2026-11-04",
        changes: [],
      });
      expect(api.floorPlanSections.list).not.toHaveBeenCalled();
    });

    it("lists closures, one reopening per date, and a schedule start, by name", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          weeklySchedules: [
            { id: "ws1", name: "Default", isDefault: true },
            { id: "ws-winter", name: "Winter", isDefault: false },
          ],
          dateExceptions: [
            {
              id: "c1",
              kind: "closed",
              startsOn: "2026-10-30",
              endsOn: "2026-10-30",
              source: "manual",
            },
            {
              id: "c2",
              kind: "closed",
              startsOn: "2026-10-31",
              endsOn: "2026-10-31",
              source: "manual",
            },
            {
              id: "u1",
              kind: "use_schedule",
              startsOn: "2026-11-02",
              endsOn: "2026-11-20",
              scheduleId: "ws-winter",
              source: "manual",
            },
          ],
          availabilityBlocks: [
            {
              id: "c3",
              targetKind: "service",
              venueServiceId: "svc-dinner",
              startsOn: "2026-11-03",
              endsOn: "2026-11-03",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
            {
              id: "c4",
              targetKind: "section",
              sectionId: "sec1",
              startsOn: "2026-11-04",
              endsOn: "2026-11-04",
              repeatWeekdays: [],
              excludedDates: [],
              window: { version: 1, from: 1080, to: 1260 },
              source: "manual",
            },
          ],
        })
      );
      api.floorPlanSections.list.mockResolvedValue([{ id: "sec1", name: "Patio" }]);

      await expect(upcoming()).resolves.toEqual({
        from: "2026-10-29",
        to: "2026-11-04",
        changes: [
          { change: "closure", dates: ["2026-10-30"], scope: "whole_venue" },
          { change: "closure", dates: ["2026-10-31"], scope: "whole_venue" },
          { change: "reopen", date: "2026-11-01" },
          { change: "schedule_starts", date: "2026-11-02", schedule: "Winter" },
          { change: "closure", dates: ["2026-11-03"], scope: "service", service: "Dinner" },
          {
            change: "closure",
            dates: ["2026-11-04"],
            scope: "section",
            section: "Patio",
            from: "18:00",
            to: "21:00",
          },
        ],
      });
      expect(api.floorPlanSections.list).toHaveBeenCalledWith("v1");
    });

    it("lists special hours with each service's times", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          dateExceptions: [
            {
              id: "sh1",
              kind: "different_hours",
              startsOn: "2026-10-30",
              endsOn: "2026-10-30",
              services: {
                version: 1,
                services: [
                  {
                    venueServiceId: "svc-dinner",
                    opensAt: 960,
                    lastSeatingAt: 1260,
                    closesAt: 1320,
                    seating: SEATING,
                    bookingTypes: ["online"],
                  },
                ],
              },
              source: "manual",
            },
          ],
        })
      );

      await expect(upcoming()).resolves.toMatchObject({
        changes: [
          {
            change: "special_hours",
            dates: ["2026-10-30"],
            services: [{ service: "Dinner", opens: "16:00", closes: "22:00" }],
          },
        ],
      });
    });

    it("never reports an empty week when the read failed", async () => {
      api.availability.getConfigV2.mockRejectedValue(problem(500));

      const result = await upcoming();

      expect(result).toMatchObject({
        unknown: true,
        error: expect.stringContaining("Couldn't read"),
      });
      expect(result).not.toHaveProperty("changes");
    });

    it("never reports an empty week when the section names can't be read", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          availabilityBlocks: [
            {
              id: "c4",
              targetKind: "section",
              sectionId: "sec1",
              startsOn: "2026-11-04",
              endsOn: "2026-11-04",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            },
          ],
        })
      );
      api.floorPlanSections.list.mockRejectedValue(problem(500));

      const result = await upcoming();

      expect(result).toMatchObject({ unknown: true });
      expect(result).not.toHaveProperty("changes");
    });

    it("starts the day after a service still open past midnight, not the day after tomorrow", async () => {
      // 01:00 on Oct 29 in New York; Dinner runs 17:00 to 02:00, so it is still Oct 28's service.
      vi.setSystemTime(new Date("2026-10-29T05:00:00Z"));
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          weeklyScheduleServices: ALL_DAYS.map((weekday) => ({
            id: `wss-d-${weekday}`,
            weeklyScheduleId: "ws1",
            venueServiceId: "svc-dinner",
            weekday,
            opensAt: 1020,
            lastSeatingAt: 1500,
            closesAt: 1560,
            seating: SEATING,
            bookingTypes: ["online"],
          })),
        })
      );
      const tools = createAgentTools(log, api as never, {
        venueId: "v1",
        timeZone: "America/New_York",
      });

      await expect(
        tools.list_upcoming_changes!.execute!({} as never, toolCtx)
      ).resolves.toMatchObject({ from: "2026-10-29", to: "2026-11-04" });
    });

    it("is a read, never held for confirmation", () => {
      expect(GEN_WRITE_TOOL_NAMES).not.toContain("list_upcoming_changes");
    });
  });

  describe("after midnight, while last night's service still runs", () => {
    /** Saturday dinner 17:00 to 02:00; closed on Sunday. */
    const saturdayOnly = {
      weeklyScheduleServices: [
        {
          id: "wss-sat",
          weeklyScheduleId: "ws1",
          venueServiceId: "svc-dinner",
          weekday: 6,
          opensAt: 1020,
          lastSeatingAt: 1500,
          closesAt: 1560,
          seating: SEATING,
          bookingTypes: ["online"],
        },
      ],
    };

    beforeEach(() => {
      vi.setSystemTime(new Date("2026-11-08T08:30:00Z")); // Sunday, 00:30 in Los Angeles
    });

    function venueTools(toolName: string, toolInput: Record<string, unknown>) {
      return createAgentTools(log, api as never, {
        venueId: "v1",
        timeZone: "America/Los_Angeles",
        confirmedAction: { actionId: "call-1", toolName, toolInput },
      });
    }

    it("closes only the end of the night, not all of it (#14388)", async () => {
      api.availability.getConfigV2.mockResolvedValue(configState(saturdayOnly));
      const input = { change: "close_early", closeAt: "01:00" };

      await venueTools("change_tonight_availability", input).change_tonight_availability!.execute!(
        input as never,
        toolCtx
      );

      expect(api.availability.setTonight).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({ change: { type: "close_early", closeAt: 1500 } })
      );
    });

    it("still finds and ends the pacing cap set earlier that night (#14388)", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          ...saturdayOnly,
          dateExceptions: [
            {
              id: "e1",
              kind: "different_hours",
              startsOn: "2026-11-07",
              endsOn: "2026-11-07",
              services: null,
              pacingCap: 20,
              source: "tonight",
              expiresAt: "2026-11-08T10:00:00Z",
            },
          ],
        })
      );
      api.availability.endTonight.mockResolvedValue({ version: 8, changeId: "ch9" });
      const input = { change: "pacing" };

      await venueTools("end_tonight_change", input).end_tonight_change!.execute!(
        input as never,
        toolCtx
      );

      expect(api.availability.endTonight).toHaveBeenCalledWith("v1", "e1", expect.anything());
    });
  });

  describe("change_tonight_availability", () => {
    beforeEach(() => {
      api.availability.setTonight.mockResolvedValue({
        ruleId: "rule",
        serviceDate: TODAY,
        expiresAt: "2026-10-29T10:00:00Z",
      });
    });

    it("holds the change for the user's confirmation and writes nothing", async () => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });

      const result = await tools.change_tonight_availability!.execute!(
        { change: "pause_online" } as never,
        toolCtx
      );

      expect(result).toMatchObject({ pendingConfirmation: true });
      expect(api.availability.setTonight).not.toHaveBeenCalled();
    });

    it.each([
      [{ change: "pause_online" }, { type: "pause_online" }],
      [
        { change: "pacing", covers: 20 },
        { type: "pacing", covers: 20 },
      ],
      [
        { change: "close_early", closeAt: "22:00" },
        { type: "close_early", closeAt: 1320 },
      ],
      [
        { change: "close_early", closeAt: "01:00" },
        { type: "close_early", closeAt: 1500 },
      ],
      [
        { change: "close_early", closeAt: "21:00", service: "dinner" },
        { type: "close_early", closeAt: 1260, venueServiceId: "svc-dinner" },
      ],
      [
        { change: "stop_window", from: "19:30", to: "20:00" },
        { type: "stop_window", from: 1170, to: 1200 },
      ],
    ])("sends %o as the Tonight change %o against the version it read", async (input, change) => {
      const result = await run("change_tonight_availability", input);

      expect(api.availability.setTonight).toHaveBeenCalledWith("v1", {
        expectedVersion: 7,
        ruleId: expect.any(String),
        change,
      });
      expect(result).toMatchObject({ applied: true, serviceDate: TODAY });
    });

    describe("on a varied week", () => {
      function variedState() {
        return configState({
          venueServices: [
            { id: "svc-lunch", name: "Lunch", position: 0 },
            { id: "svc-brunch", name: "Brunch", position: 1 },
          ],
          weeklyScheduleServices: [
            ...[1, 2, 3, 4, 5].map((weekday) => ({
              id: `wss-lunch-${weekday}`,
              weeklyScheduleId: "ws1",
              venueServiceId: "svc-lunch",
              weekday,
              opensAt: 690,
              lastSeatingAt: 840,
              closesAt: 900,
              seating: SEATING,
              bookingTypes: ["online"],
            })),
            ...[6, 0].map((weekday) => ({
              id: `wss-brunch-${weekday}`,
              weeklyScheduleId: "ws1",
              venueServiceId: "svc-brunch",
              weekday,
              opensAt: 600,
              lastSeatingAt: 780,
              closesAt: 840,
              seating: SEATING,
              bookingTypes: ["online"],
            })),
          ],
        });
      }
      const window = { change: "stop_window", from: "10:30", to: "11:15" };

      it("reads a time before the earliest opening that runs today as after midnight", async () => {
        api.availability.getConfigV2.mockResolvedValue(variedState());
        vi.setSystemTime(new Date("2026-11-02T20:00:00Z")); // Monday: Brunch does not run

        await run("change_tonight_availability", window);

        expect(api.availability.setTonight).toHaveBeenCalledWith("v1", {
          expectedVersion: 7,
          ruleId: expect.any(String),
          change: { type: "stop_window", from: 2070, to: 2115 },
        });
      });

      it("reads the same times on the day Brunch runs as that day's own hours", async () => {
        api.availability.getConfigV2.mockResolvedValue(variedState());
        vi.setSystemTime(new Date("2026-11-07T20:00:00Z")); // Saturday: Brunch opens at 10:00

        await run("change_tonight_availability", window);

        expect(api.availability.setTonight).toHaveBeenCalledWith("v1", {
          expectedVersion: 7,
          ruleId: expect.any(String),
          change: { type: "stop_window", from: 630, to: 675 },
        });
      });
    });

    it("blocks tables by the names staff use", async () => {
      api.tables.list.mockResolvedValue({
        data: [
          { id: "t1", name: "Patio 2", tableNumber: "12" },
          { id: "t2", name: "Bar", tableNumber: "3" },
        ],
      });

      await run("change_tonight_availability", {
        change: "block_tables",
        tables: ["Patio 2", "3"],
      });

      expect(api.tables.list).toHaveBeenCalledWith({
        venueId: "v1",
        limit: 100,
        activeOnly: true,
      });
      expect(api.availability.setTonight).toHaveBeenCalledWith("v1", {
        expectedVersion: 7,
        ruleId: expect.any(String),
        change: { type: "block_tables", tableIds: ["t1", "t2"] },
      });
    });

    it("refuses an unknown table rather than guessing", async () => {
      api.tables.list.mockResolvedValue({ data: [{ id: "t1", name: "Patio 2" }] });

      const result = await run("change_tonight_availability", {
        change: "block_tables",
        tables: ["Patio 9"],
      });

      expect(result).toMatchObject({ error: expect.stringContaining("Patio 9") });
      expect(api.availability.setTonight).not.toHaveBeenCalled();
    });

    it("refuses an unknown service rather than closing every service", async () => {
      const result = await run("change_tonight_availability", {
        change: "close_early",
        closeAt: "21:00",
        service: "Brunch",
      });

      expect(result).toMatchObject({ error: expect.stringContaining("Brunch") });
      expect(api.availability.setTonight).not.toHaveBeenCalled();
    });

    it("refuses a stop window that ends before it starts", async () => {
      const result = await run("change_tonight_availability", {
        change: "stop_window",
        from: "20:00",
        to: "19:30",
      });

      expect(result).toHaveProperty("error");
      expect(api.availability.setTonight).not.toHaveBeenCalled();
    });

    it("rejects fields a change type does not take before anything is confirmed", () => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const schema = tools.change_tonight_availability!.inputSchema as unknown as {
        safeParse: (v: unknown) => { success: boolean };
      };

      expect(schema.safeParse({ change: "pacing" }).success).toBe(false);
      expect(schema.safeParse({ change: "pause_online", covers: 3 }).success).toBe(false);
      expect(schema.safeParse({ change: "stop_window", from: "19:30" }).success).toBe(false);
      expect(schema.safeParse({ change: "close_early", closeAt: "9pm" }).success).toBe(false);
      expect(schema.safeParse({ change: "close_early", closeAt: "21:00" }).success).toBe(true);
    });

    it("sends a close-early that affects bookings to the Availability page", async () => {
      api.availability.setTonight.mockRejectedValue(problem(422, { code: "decision-required" }));

      const result = await run("change_tonight_availability", {
        change: "close_early",
        closeAt: "21:00",
      });

      expect(result).toMatchObject({
        needsDecisions: true,
        error: expect.stringContaining("Availability page"),
      });
    });

    it("says availability changed meanwhile on a version conflict", async () => {
      api.availability.setTonight.mockRejectedValue(problem(409, { code: "version-conflict" }));

      const result = await run("change_tonight_availability", { change: "pause_online" });

      expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/changed/i) });
    });

    it("says the user's role can't make the change on a 403", async () => {
      api.availability.setTonight.mockRejectedValue(problem(403));

      const result = await run("change_tonight_availability", { change: "pause_online" });

      expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/permission/i) });
    });

    it.each([
      ["a 502", () => problem(502)],
      ["a timeout", () => new DOMException("The operation timed out.", "TimeoutError")],
      ["a lost response", () => new TypeError("fetch failed")],
    ])(
      "after %s, may have saved: says to check list_tonight_changes first",
      async (_n, failure) => {
        api.availability.setTonight.mockRejectedValue(failure());

        const result = await run("change_tonight_availability", { change: "pause_online" });

        expect(result).toMatchObject({
          error: expect.stringMatching(
            /Couldn't confirm.*list_tonight_changes before trying again/
          ),
        });
        expect(result).not.toHaveProperty("applied");
      }
    );

    it("says to try again when the read before the write fails", async () => {
      api.availability.getConfigV2.mockRejectedValue(problem(502));

      const result = await run("change_tonight_availability", { change: "pause_online" });

      expect(result).toMatchObject({ error: expect.stringMatching(/try again shortly/) });
      expect(api.availability.setTonight).not.toHaveBeenCalled();
    });
  });

  describe("end_tonight_change", () => {
    beforeEach(() => {
      api.availability.endTonight.mockResolvedValue({ version: 8, changeId: "ch9" });
    });

    it("after no answer, may have saved: says to check list_tonight_changes first", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          availabilityBlocks: [
            tonightBlock("b1", { targetKind: "channel", channels: ["online"], window: null }),
          ],
        })
      );
      api.availability.endTonight.mockRejectedValue(problem(502));

      const result = await run("end_tonight_change", { change: "pause_online" });

      expect(result).toEqual({
        error:
          "Couldn't confirm the change was saved. Check list_tonight_changes before trying again.",
        unsure: true,
        outcome: "unsure",
      });
    });

    it("ends the one Tonight change of that kind", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          availabilityBlocks: [
            tonightBlock("b1", { targetKind: "channel", channels: ["online"], window: null }),
          ],
          dateExceptions: [
            {
              id: "e2",
              kind: "different_hours",
              startsOn: TODAY,
              endsOn: TODAY,
              services: null,
              pacingCap: 20,
              source: "tonight",
              expiresAt: "2026-10-29T10:00:00Z",
            },
          ],
        })
      );

      const result = await run("end_tonight_change", { change: "pause_online" });

      expect(api.availability.endTonight).toHaveBeenCalledWith("v1", "b1", { maxRetries: 0 });
      expect(result).toMatchObject({ ended: true });
    });

    it("picks a stop window by its start time when there are several", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          availabilityBlocks: [
            tonightBlock("b1", { window: { version: 1, from: 1080, to: 1110 } }),
            tonightBlock("b2", { window: { version: 1, from: 1170, to: 1200 } }),
          ],
        })
      );

      await run("end_tonight_change", { change: "stop_window", from: "19:30" });

      expect(api.availability.endTonight).toHaveBeenCalledWith("v1", "b2", { maxRetries: 0 });
    });

    it("asks which one when several match", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          availabilityBlocks: [
            tonightBlock("b1", { window: { version: 1, from: 1080, to: 1110 } }),
            tonightBlock("b2", { window: { version: 1, from: 1170, to: 1200 } }),
          ],
        })
      );

      const result = await run("end_tonight_change", { change: "stop_window" });

      expect(result).toHaveProperty("error");
      expect(api.availability.endTonight).not.toHaveBeenCalled();
    });

    it("says nothing is in force when no change of that kind is", async () => {
      const result = await run("end_tonight_change", { change: "pacing" });

      expect(result).toMatchObject({ error: expect.stringMatching(/no/i) });
      expect(api.availability.endTonight).not.toHaveBeenCalled();
    });
  });

  describe("undo_availability_change", () => {
    const entry = {
      id: "ch1",
      summary: "Paused online booking tonight",
      at: "2026-10-28T19:00:00Z",
      revertible: true,
    };

    it("after no answer, may have saved: says to check list_tonight_changes first", async () => {
      api.availability.listChanges.mockResolvedValue({ total: 1, offset: 0, items: [entry] });
      api.availability.revertChange.mockRejectedValue(problem(502));

      const result = await run("undo_availability_change", { summary: entry.summary });

      expect(result).toEqual({
        error:
          "Couldn't confirm the change was saved. Check list_tonight_changes before trying again.",
        unsure: true,
        outcome: "unsure",
      });
    });

    it("undoes the newest change when it is the one the user confirmed", async () => {
      api.availability.listChanges.mockResolvedValue({ total: 1, offset: 0, items: [entry] });
      api.availability.revertChange.mockResolvedValue({ version: 8, changeId: "ch2" });

      const result = await run("undo_availability_change", { summary: entry.summary });

      expect(api.availability.revertChange).toHaveBeenCalledWith("v1", "ch1", 7);
      expect(result).toMatchObject({ undone: true });
    });

    it("undoes the change the server names as undoable, though the page's newest row is another (#8120)", async () => {
      api.availability.listChanges.mockResolvedValue({
        total: 2,
        offset: 0,
        items: [{ ...entry, id: "save", summary: "Renamed", revertible: false }],
        undoable: {
          id: "reopen",
          actorId: "a",
          kind: "reopen",
          summary: "Closure reopened",
          at: entry.at,
        },
      });
      api.availability.revertChange.mockResolvedValue({ version: 8, changeId: "ch2" });

      const result = await run("undo_availability_change", { summary: "Closure reopened" });

      expect(api.availability.revertChange).toHaveBeenCalledWith("v1", "reopen", 7);
      expect(result).toMatchObject({ undone: true });
    });

    it("refuses when the server names nothing undoable, whatever the page's rows say", async () => {
      api.availability.listChanges.mockResolvedValue({
        total: 1,
        offset: 0,
        items: [entry],
        undoable: null,
      });

      const result = await run("undo_availability_change", { summary: entry.summary });

      expect(result).toHaveProperty("error");
      expect(api.availability.revertChange).not.toHaveBeenCalled();
    });

    it("refuses when the newest change is no longer the confirmed one", async () => {
      api.availability.listChanges.mockResolvedValue({
        total: 1,
        offset: 0,
        items: [{ ...entry, id: "ch5", summary: "Set pacing to 20 covers" }],
      });

      const result = await run("undo_availability_change", { summary: entry.summary });

      expect(result).toMatchObject({ error: expect.stringContaining("Set pacing to 20 covers") });
      expect(api.availability.revertChange).not.toHaveBeenCalled();
    });

    it("refuses when nothing can be undone", async () => {
      api.availability.listChanges.mockResolvedValue({
        total: 1,
        offset: 0,
        items: [{ ...entry, revertible: false }],
      });

      const result = await run("undo_availability_change", { summary: entry.summary });

      expect(result).toHaveProperty("error");
      expect(api.availability.revertChange).not.toHaveBeenCalled();
    });

    it("explains a change that already told guests can't be undone", async () => {
      api.availability.listChanges.mockResolvedValue({ total: 1, offset: 0, items: [entry] });
      api.availability.revertChange.mockRejectedValue(problem(409, { code: "guests-notified" }));

      const result = await run("undo_availability_change", { summary: entry.summary });

      expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/guests/i) });
    });

    it("explains pre-fold read-only rows on not-revertable", async () => {
      api.availability.listChanges.mockResolvedValue({ total: 1, offset: 0, items: [entry] });
      api.availability.revertChange.mockRejectedValue(problem(409, { code: "not-revertable" }));

      const result = await run("undo_availability_change", { summary: entry.summary });

      expect(result).toMatchObject({
        refused: true,
        code: "not-revertable",
        error: expect.stringMatching(/before the schedule fold/),
      });
    });

    it("keeps a stranded guest's name out of the log and the model's answer", async () => {
      api.availability.listChanges.mockResolvedValue({ total: 1, offset: 0, items: [entry] });
      api.availability.revertChange.mockRejectedValue(
        problem(409, {
          code: "stranded-bookings",
          reservations: [{ id: "res-1", guestName: "Okafor", partySize: 2 }],
        })
      );

      const result = await run("undo_availability_change", { summary: entry.summary });

      const logged = JSON.stringify(vi.mocked(log.error).mock.calls);
      expect(logged).not.toContain("Okafor");
      expect(logged).toContain("stranded-bookings");
      expect(logged).toContain("409");
      expect(JSON.stringify(result)).not.toContain("Okafor");
    });
  });

  it("logs a server failure without its problem details, whatever they carry", async () => {
    api.availability.getConfigV2.mockRejectedValue(
      problem(500, { code: "boom", reservations: [{ guestName: "Okafor" }] })
    );

    await run("change_tonight_availability", { change: "pacing", covers: 2 });

    const logged = JSON.stringify(vi.mocked(log.error).mock.calls);
    expect(logged).not.toContain("Okafor");
    expect(logged).toContain("500");
  });

  it.each([
    "list_tonight_changes",
    "list_upcoming_changes",
    "change_tonight_availability",
    "end_tonight_change",
    "undo_availability_change",
  ])("%s never asks the model for a venue and needs one selected", async (name) => {
    const tools = createAgentTools(log, api as never, {
      confirmedAction: {
        actionId: "call-1",
        toolName: name,
        toolInput: { change: "pacing", covers: 2, summary: "x" },
      },
    });
    const schema = tools[name]!.inputSchema as unknown as { shape: Record<string, unknown> };
    expect(Object.keys(schema.shape)).not.toContain("venueId");

    const input =
      name === "undo_availability_change" ? { summary: "x" } : { change: "pacing", covers: 2 };
    await expect(tools[name]!.execute!(input as never, toolCtx)).resolves.toMatchObject({
      error: expect.stringContaining("No venue"),
    });
  });
});
