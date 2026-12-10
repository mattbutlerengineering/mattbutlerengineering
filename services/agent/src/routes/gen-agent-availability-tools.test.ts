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
      getConfig: vi.fn(),
      setTonight: vi.fn(),
      endTonight: vi.fn(),
      listChanges: vi.fn(),
      revertChange: vi.fn(),
    },
    tables: { list: vi.fn() },
    floorPlanSections: { list: vi.fn() },
  };
}

/** What `ApiClientError` looks like to the tools: a status-bearing ProblemDetails. */
function problem(status: number, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail: "Refused.", ...extra },
  });
}

const NOW = new Date("2026-10-28T20:00:00Z");
const TODAY = "2026-10-28";
const NO_SCOPE = { weekdays: [], dayHours: { version: 1, sets: [] } };

/** Lunch opens 11:30 and dinner runs to midnight, so 01:00 is after midnight (minute 1500). */
function configState(dateRules: unknown[] = []) {
  return {
    version: 7,
    source: "rows",
    config: {
      schedules: [],
      venueServices: [
        { id: "svc-lunch", name: "Lunch", position: 0 },
        { id: "svc-dinner", name: "Dinner", position: 1 },
      ],
      scheduleServices: [
        {
          id: "ss1",
          scheduleId: "s1",
          venueServiceId: "svc-lunch",
          opensAt: 690,
          closesAt: 900,
          ...NO_SCOPE,
        },
        {
          id: "ss2",
          scheduleId: "s1",
          venueServiceId: "svc-dinner",
          opensAt: 1020,
          closesAt: 1440,
          ...NO_SCOPE,
        },
      ],
      assignments: [],
      dateRules,
    },
  };
}

function tonightRule(id: string, fields: Record<string, unknown>) {
  return {
    id,
    kind: "tonight",
    targetKind: "venue",
    startsOn: TODAY,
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

describe("availability chat tools", () => {
  let log: FastifyBaseLogger;
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    log = createMockLogger();
    api = createMockApiClient();
    api.availability.getConfig.mockResolvedValue(configState());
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
      api.availability.getConfig.mockRejectedValue(problem(403));

      await expect(list()).resolves.toEqual({
        refused: true,
        error: "The user doesn't have permission to see tonight's availability.",
      });
    });

    it("describes each Tonight change in force in venue-local terms", async () => {
      api.availability.getConfig.mockResolvedValue(
        configState([
          tonightRule("r1", {
            targetKind: "booking",
            payload: { version: 1, stop: { from: 0, to: 2880 } },
          }),
          tonightRule("r2", {
            venueServiceId: "svc-dinner",
            payload: { version: 1, closeAt: 1500 },
          }),
          tonightRule("r3", { payload: { version: 1, stop: { from: 1170, to: 1200 } } }),
          tonightRule("r4", { payload: { version: 1, pacing: { covers: 20 } } }),
          tonightRule("r5", {
            targetKind: "tables",
            tableIds: ["t1"],
            payload: { version: 1, stop: { from: 0, to: 2880 } },
          }),
        ])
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
          { change: "pacing", covers: 20 },
          { change: "block_tables", tables: ["Patio 2"] },
        ],
      });
      // "Rest of tonight" is the whole two-day scale: no times to state.
      expect((result as { changes: object[] }).changes[4]).not.toHaveProperty("from");
    });

    it("leaves out expired Tonight changes and other date rules", async () => {
      api.availability.getConfig.mockResolvedValue(
        configState([
          tonightRule("old", {
            expiresAt: "2026-10-28T10:00:00Z",
            payload: { version: 1, pacing: { covers: 9 } },
          }),
          { id: "c1", kind: "closure", targetKind: "venue", startsOn: TODAY },
        ])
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
      // After a lock-wait race the newest row by time is the save; Undo is on the reopen.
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

    function withRules(dateRules: unknown[]) {
      const state = configState(dateRules);
      return {
        ...state,
        config: {
          ...state.config,
          schedules: [{ id: "s-winter", name: "Winter", kind: "alternate", isRegular: false }],
        },
      };
    }

    const closure = (id: string, fields: Record<string, unknown>) => ({
      id,
      kind: "closure",
      targetKind: "venue",
      ...fields,
    });

    it("reads the seven days after the current service day, and says when nothing changes", async () => {
      await expect(upcoming()).resolves.toEqual({
        from: "2026-10-29",
        to: "2026-11-04",
        changes: [],
      });
      expect(api.floorPlanSections.list).not.toHaveBeenCalled();
    });

    it("lists closures, one reopening per date, and a schedule start, by name", async () => {
      api.availability.getConfig.mockResolvedValue(
        withRules([
          // Back-to-back venue closures: each yields a reopen row on 11-01.
          closure("c1", { startsOn: "2026-10-30", endsOn: "2026-10-30" }),
          closure("c2", { startsOn: "2026-10-31", endsOn: "2026-10-31" }),
          {
            id: "u1",
            kind: "use_schedule",
            targetKind: "venue",
            startsOn: "2026-11-02",
            endsOn: "2026-11-20",
            useScheduleId: "s-winter",
          },
          closure("c3", {
            targetKind: "service",
            venueServiceId: "svc-dinner",
            startsOn: "2026-11-03",
            endsOn: "2026-11-03",
          }),
          closure("c4", {
            targetKind: "tables",
            sectionId: "sec1",
            startsOn: "2026-11-04",
            endsOn: "2026-11-04",
            window: { version: 1, from: 1080, to: 1260 },
          }),
        ])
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
      api.availability.getConfig.mockResolvedValue(
        withRules([
          {
            id: "sh1",
            kind: "special_hours",
            targetKind: "venue",
            startsOn: "2026-10-30",
            endsOn: "2026-10-30",
            payload: {
              version: 1,
              services: [
                {
                  venueServiceId: "svc-dinner",
                  opensAt: 960,
                  lastSeatingAt: 1260,
                  closesAt: 1320,
                  seating: { version: 1, intervalMinutes: 15 },
                  bookingTypes: ["online"],
                },
              ],
            },
          },
        ])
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
      api.availability.getConfig.mockRejectedValue(problem(500));

      const result = await upcoming();

      expect(result).toMatchObject({
        unknown: true,
        error: expect.stringContaining("Couldn't read"),
      });
      expect(result).not.toHaveProperty("changes");
    });

    it("never reports an empty week when the section names can't be read", async () => {
      api.availability.getConfig.mockResolvedValue(
        withRules([
          closure("c4", {
            targetKind: "tables",
            sectionId: "sec1",
            startsOn: "2026-11-04",
            endsOn: "2026-11-04",
          }),
        ])
      );
      api.floorPlanSections.list.mockRejectedValue(problem(500));

      const result = await upcoming();

      expect(result).toMatchObject({ unknown: true });
      expect(result).not.toHaveProperty("changes");
    });

    it("starts the day after a service still open past midnight, not the day after tomorrow", async () => {
      // 01:00 on Oct 29 in New York; Dinner runs 17:00 to 02:00, so it is still Oct 28's service.
      vi.setSystemTime(new Date("2026-10-29T05:00:00Z"));
      const state = configState();
      api.availability.getConfig.mockResolvedValue({
        ...state,
        config: {
          ...state.config,
          schedules: [{ id: "s1", name: "Regular", kind: "regular", isRegular: true }],
          assignments: [
            { id: "a1", scheduleId: "s1", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
          ],
          scheduleServices: [
            {
              id: "ss2",
              scheduleId: "s1",
              venueServiceId: "svc-dinner",
              opensAt: 1020,
              lastSeatingAt: 1500,
              closesAt: 1560,
              seating: { kind: "interval", minutes: 15 },
              bookingTypes: ["online"],
              ...NO_SCOPE,
            },
          ],
        },
      });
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
      /** Brunch opens 10:00 on Sat-Sun only; Lunch opens 11:30 Mon-Fri. */
      function variedState() {
        const hours = (opensAt: number, closesAt: number) => ({ opensAt, closesAt });
        return {
          version: 7,
          source: "rows",
          config: {
            ...configState().config,
            venueServices: [
              { id: "svc-lunch", name: "Lunch", position: 0 },
              { id: "svc-brunch", name: "Brunch", position: 1 },
            ],
            scheduleServices: [
              {
                id: "ss-lunch",
                scheduleId: "s1",
                venueServiceId: "svc-lunch",
                ...hours(690, 900),
                weekdays: [1, 2, 3, 4, 5],
                dayHours: { version: 1, sets: [] },
              },
              {
                id: "ss-brunch",
                scheduleId: "s1",
                venueServiceId: "svc-brunch",
                ...hours(600, 840),
                weekdays: [6, 0],
                dayHours: { version: 1, sets: [] },
              },
            ],
          },
        };
      }
      const window = { change: "stop_window", from: "10:30", to: "11:15" };

      it("reads a time before the earliest opening that runs today as after midnight", async () => {
        api.availability.getConfig.mockResolvedValue(variedState());
        vi.setSystemTime(new Date("2026-11-02T20:00:00Z")); // a Monday: Brunch does not run

        await run("change_tonight_availability", window);

        expect(api.availability.setTonight).toHaveBeenCalledWith("v1", {
          expectedVersion: 7,
          ruleId: expect.any(String),
          change: { type: "stop_window", from: 2070, to: 2115 },
        });
      });

      it("reads the same times on the day Brunch runs as that day's own hours", async () => {
        api.availability.getConfig.mockResolvedValue(variedState());
        vi.setSystemTime(new Date("2026-11-07T20:00:00Z")); // a Saturday: Brunch opens at 10:00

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
      api.availability.getConfig.mockRejectedValue(problem(502));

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
      api.availability.getConfig.mockResolvedValue(
        configState([
          tonightRule("r1", {
            targetKind: "booking",
            payload: { version: 1, stop: { from: 0, to: 2880 } },
          }),
        ])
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
      api.availability.getConfig.mockResolvedValue(
        configState([
          tonightRule("r1", {
            targetKind: "booking",
            payload: { version: 1, stop: { from: 0, to: 2880 } },
          }),
          tonightRule("r2", { payload: { version: 1, pacing: { covers: 20 } } }),
        ])
      );

      const result = await run("end_tonight_change", { change: "pause_online" });

      expect(api.availability.endTonight).toHaveBeenCalledWith("v1", "r1", { maxRetries: 0 });
      expect(result).toMatchObject({ ended: true });
    });

    it("picks a stop window by its start time when there are several", async () => {
      api.availability.getConfig.mockResolvedValue(
        configState([
          tonightRule("r1", { payload: { version: 1, stop: { from: 1080, to: 1110 } } }),
          tonightRule("r2", { payload: { version: 1, stop: { from: 1170, to: 1200 } } }),
        ])
      );

      await run("end_tonight_change", { change: "stop_window", from: "19:30" });

      expect(api.availability.endTonight).toHaveBeenCalledWith("v1", "r2", { maxRetries: 0 });
    });

    it("asks which one when several match", async () => {
      api.availability.getConfig.mockResolvedValue(
        configState([
          tonightRule("r1", { payload: { version: 1, stop: { from: 1080, to: 1110 } } }),
          tonightRule("r2", { payload: { version: 1, stop: { from: 1170, to: 1200 } } }),
        ])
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

    it("keeps a stranded guest's name out of the log and the model's answer", async () => {
      api.availability.listChanges.mockResolvedValue({ total: 1, offset: 0, items: [entry] });
      api.availability.revertChange.mockRejectedValue(
        problem(409, {
          code: "stranded-bookings",
          reservations: [{ id: "res-1", guestName: "Okafor", partySize: 2 }],
        })
      );

      const result = await run("undo_availability_change", { summary: entry.summary });

      // What pino writes: an error's enumerable fields, `problemDetails` among them.
      const logged = JSON.stringify(vi.mocked(log.error).mock.calls);
      expect(logged).not.toContain("Okafor");
      expect(logged).toContain("stranded-bookings");
      expect(logged).toContain("409");
      expect(JSON.stringify(result)).not.toContain("Okafor");
    });
  });

  it("logs a server failure without its problem details, whatever they carry", async () => {
    api.availability.getConfig.mockRejectedValue(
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
