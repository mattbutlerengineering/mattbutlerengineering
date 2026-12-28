import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import type { AvailabilityBlock, ClosureTargetV2, DateException } from "@mbe/types";
import { createAgentTools } from "./gen-agent-tools.js";
import { GEN_WRITE_TOOL_NAMES } from "./gen-runner.js";
import { closureReadToken } from "./gen-agent-closure-support.js";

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
      getClosureImpactV2: vi.fn(),
      createClosureV2: vi.fn(),
      listClosures: vi.fn(),
      reopenClosureV2: vi.fn(),
      listDays: vi.fn(),
    },
  };
}

function problem(status: number, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail: "Refused.", ...extra },
  });
}

const NOW = new Date("2026-10-28T20:00:00Z");
const NO_IMPACT = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };
const SEATING = { version: 1 as const, interval: 15 };
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function configState(
  overrides: { dateExceptions?: unknown[]; availabilityBlocks?: unknown[] } = {}
) {
  return {
    version: 7,
    source: "rows",
    config: {
      venueServices: [
        { id: "svc-lunch", name: "Lunch", position: 0 },
        { id: "svc-dinner", name: "Dinner", position: 1 },
        { id: "svc-old", name: "Brunch", position: 2, archivedAt: "2026-01-01T00:00:00Z" },
      ],
      weeklySchedules: [{ id: "ws1", name: "Regular", isDefault: true }],
      weeklyScheduleServices: [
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
          lastSeatingAt: 1320,
          closesAt: 1380,
          seating: SEATING,
          bookingTypes: ["online", "phone"],
          rules: { version: 1 as const, bufferMinutes: 15 },
        })),
      ],
      dateExceptions: overrides.dateExceptions ?? [],
      availabilityBlocks: overrides.availabilityBlocks ?? [],
      availabilityBlockTables: [],
    },
  };
}

/** Every night's Dinner runs to 2 AM. */
function lateNightState(overrides: Parameters<typeof configState>[0] = {}) {
  const state = configState(overrides);
  const rows = state.config.weeklyScheduleServices.map((row) =>
    row.venueServiceId === "svc-dinner" ? { ...row, lastSeatingAt: 1500, closesAt: 1560 } : row
  );
  return { ...state, config: { ...state.config, weeklyScheduleServices: rows } };
}

/**
 * The demo week in V2: Lunch Mon-Fri, Dinner Tue-Sun closing later Fri-Sat (explicit weekday rows),
 * Brunch Sat-Sun.
 */
function demoWeekState() {
  const row = (
    id: string,
    venueServiceId: string,
    weekday: number,
    opensAt: number,
    lastSeatingAt: number,
    closesAt: number
  ) => ({
    id,
    weeklyScheduleId: "demo",
    venueServiceId,
    weekday,
    opensAt,
    lastSeatingAt,
    closesAt,
    seating: SEATING,
    bookingTypes: ["online", "phone"],
  });
  return {
    version: 7,
    source: "rows",
    config: {
      venueServices: [
        { id: "svc-lunch", name: "Lunch", position: 0 },
        { id: "svc-dinner", name: "Dinner", position: 1 },
        { id: "svc-brunch", name: "Brunch", position: 2 },
      ],
      weeklySchedules: [{ id: "demo", name: "Regular week", isDefault: true }],
      weeklyScheduleServices: [
        ...[1, 2, 3, 4, 5].map((d) => row(`l-${d}`, "svc-lunch", d, 690, 840, 900)),
        ...[2, 3, 4, 0].map((d) => row(`d-${d}`, "svc-dinner", d, 1020, 1260, 1380)),
        ...[5, 6].map((d) => row(`d-${d}`, "svc-dinner", d, 1020, 1320, 1440)),
        ...[6, 0].map((d) => row(`b-${d}`, "svc-brunch", d, 600, 780, 840)),
      ],
      dateExceptions: [],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    },
  };
}

function day(date: string, fields: Record<string, unknown> = {}) {
  return { serviceDate: date, label: "Regular", scheduleId: "ws1", ...fields };
}

function closedException(id: string, startsOn: string, endsOn: string): DateException {
  return { id, kind: "closed", startsOn, endsOn, source: "manual" };
}

function block(id: string, fields: Record<string, unknown>): AvailabilityBlock {
  return {
    id,
    targetKind: "venue",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    repeatWeekdays: [],
    excludedDates: [],
    window: null,
    source: "manual",
    ...fields,
  } as AvailabilityBlock;
}

const AFFECTED = {
  reservations: 3,
  covers: 11,
  depositsHeld: 1,
  groups: [
    {
      groupKey: "2026-12-24:closed",
      date: "2026-12-24",
      kind: "closed",
      covers: 11,
      depositsHeld: 1,
      reservations: [],
    },
  ],
};

const toolCtx = {
  toolCallId: "call-1",
  messages: [],
  abortSignal: undefined as never,
  context: undefined as never,
};

describe("closure chat tools (ADR-041 V2)", () => {
  let log: FastifyBaseLogger;
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    log = createMockLogger();
    api = createMockApiClient();
    api.availability.getConfigV2.mockResolvedValue(configState());
    api.availability.getClosureImpactV2.mockResolvedValue(NO_IMPACT);
    api.availability.createClosureV2.mockResolvedValue({
      ruleId: "rule-1",
      version: 8,
      changeId: "ch1",
      outcomes: { cancel: 0, move: 0, keep_notify: 0, keep_silent: 0 },
    });
    api.availability.listDays.mockResolvedValue([day("2026-12-24")]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function read(toolName: string, input: Record<string, unknown> = {}, timeZone?: string) {
    const tools = createAgentTools(log, api as never, {
      venueId: "v1",
      ...(timeZone ? { timeZone } : {}),
    });
    return tools[toolName]!.execute!(input as never, toolCtx);
  }

  function run(
    toolName: string,
    input: Record<string, unknown>,
    options: { venueId?: string | null; timeZone?: string } = {}
  ) {
    const venueId = options.venueId === undefined ? "v1" : options.venueId;
    const tools = createAgentTools(log, api as never, {
      ...(venueId ? { venueId } : {}),
      ...(options.timeZone ? { timeZone: options.timeZone } : {}),
      confirmedAction: { actionId: "call-1", toolName, toolInput: input },
    });
    return tools[toolName]!.execute!(input as never, toolCtx);
  }

  it("registers the writes as confirm-gated and the reads as not", () => {
    expect(GEN_WRITE_TOOL_NAMES).toEqual(
      expect.arrayContaining(["close_dates", "set_special_hours", "reopen_closure"])
    );
    expect(GEN_WRITE_TOOL_NAMES).not.toContain("list_closures");
  });

  describe("close_dates", () => {
    it("holds the closure for confirmation and checks nothing until then", async () => {
      const result = await read("close_dates", { scope: "whole_venue", date: "2026-12-24" });

      expect(result).toMatchObject({ pendingConfirmation: true });
      expect(api.availability.getClosureImpactV2).not.toHaveBeenCalled();
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("saves a whole-venue closure as DateException(kind: closed) after impact check", async () => {
      const result = await run("close_dates", { scope: "whole_venue", date: "2026-12-24" });

      const target = {
        kind: "exception",
        exception: expect.objectContaining({
          kind: "closed",
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          source: "manual",
        }),
      };
      expect(api.availability.getClosureImpactV2).toHaveBeenCalledWith("v1", target);
      expect(api.availability.createClosureV2).toHaveBeenCalledWith(
        "v1",
        { expectedVersion: 7, target, decisions: [] },
        expect.any(String)
      );
      expect(api.availability.getClosureImpactV2.mock.invocationCallOrder[0]).toBeLessThan(
        api.availability.createClosureV2.mock.invocationCallOrder[0]!
      );
      expect(result).toMatchObject({ saved: true, from: "2026-12-24", scope: "the whole venue" });
    });

    it("closes one service over a range as AvailabilityBlock(targetKind: service)", async () => {
      const result = await run("close_dates", {
        scope: "service",
        date: "2026-12-24",
        endDate: "2026-12-26",
        service: "dinner",
      });

      expect(api.availability.createClosureV2).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({
          target: {
            kind: "block",
            block: expect.objectContaining({
              targetKind: "service",
              venueServiceId: "svc-dinner",
              startsOn: "2026-12-24",
              endsOn: "2026-12-26",
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: "manual",
            }),
          },
        }),
        expect.any(String)
      );
      expect(result).toMatchObject({ saved: true, to: "2026-12-26", scope: "Dinner" });
    });

    it("refuses and links to the Availability page when bookings are affected", async () => {
      api.availability.getClosureImpactV2.mockResolvedValue(AFFECTED);

      const result = await run("close_dates", { scope: "whole_venue", date: "2026-12-24" });

      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        refused: true,
        needsDecisions: true,
        error: expect.stringMatching(
          /3 bookings.*11 covers.*Availability page.*Nothing was changed/s
        ),
      });
    });

    it("never saves when the impact can't be read", async () => {
      api.availability.getClosureImpactV2.mockRejectedValue(new Error("network"));

      const result = await run("close_dates", { scope: "whole_venue", date: "2026-12-24" });

      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringMatching(/Nothing was changed/) });
    });

    it("never saves on an impact it can't read as empty", async () => {
      api.availability.getClosureImpactV2.mockResolvedValue({ reservations: 0 });

      const result = await run("close_dates", { scope: "whole_venue", date: "2026-12-24" });

      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
      expect(result).toHaveProperty("error");
    });

    it("explains a refused impact check as missing permission", async () => {
      api.availability.getClosureImpactV2.mockRejectedValue(problem(403));

      const result = await run("close_dates", { scope: "whole_venue", date: "2026-12-24" });

      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        refused: true,
        error: expect.stringMatching(/permission.*manager.*Availability page/is),
      });
    });

    it("still refuses a booking made between the confirm and the save", async () => {
      api.availability.createClosureV2.mockRejectedValue(
        problem(422, { code: "decision-required", groupKeys: ["2026-12-24:closed"] })
      );

      const result = await run("close_dates", { scope: "whole_venue", date: "2026-12-24" });

      expect(result).toMatchObject({
        refused: true,
        needsDecisions: true,
        error: expect.stringMatching(/Availability page.*Nothing was changed/s),
      });
    });

    it("says when availability changed under it", async () => {
      api.availability.createClosureV2.mockRejectedValue(
        problem(409, { code: "version-conflict" })
      );

      const result = await run("close_dates", { scope: "whole_venue", date: "2026-12-24" });

      expect(result).toMatchObject({ refused: true, error: expect.stringMatching(/changed/) });
    });

    it("refuses a past date in the venue's time zone, not UTC's", async () => {
      const result = await run(
        "close_dates",
        { scope: "whole_venue", date: "2026-10-28" },
        { timeZone: "Pacific/Auckland" }
      );

      expect(result).toMatchObject({ error: expect.stringMatching(/in the past.*2026-10-29/s) });
      expect(api.availability.getClosureImpactV2).not.toHaveBeenCalled();
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("refuses today in the venue's time zone and points to the Tonight tool", async () => {
      const result = await run(
        "close_dates",
        { scope: "whole_venue", date: "2026-10-28" },
        { timeZone: "America/Chicago" }
      );

      expect(result).toMatchObject({
        error: expect.stringMatching(/today.*change_tonight_availability/is),
      });
      expect(api.availability.getClosureImpactV2).not.toHaveBeenCalled();
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    // 00:30 on Thursday Oct 29: Wednesday's Dinner is still running (#14394).
    it("changes neither night after midnight while last night runs, and says which is which", async () => {
      vi.setSystemTime(new Date("2026-10-29T05:30:00Z"));
      api.availability.getConfigV2.mockResolvedValue(lateNightState());
      const options = { timeZone: "America/Chicago" };

      const running = await run(
        "close_dates",
        { scope: "whole_venue", date: "2026-10-28" },
        options
      );
      expect(running).toMatchObject({
        error: expect.stringMatching(/today.*change_tonight_availability/is),
      });

      // "Close tonight" reaches the tool as the calendar date, so it could mean either night.
      const coming = await run(
        "close_dates",
        { scope: "whole_venue", date: "2026-10-29" },
        options
      );
      expect(coming).toMatchObject({
        error: expect.stringMatching(
          /night of 2026-10-28 is still running.*change_tonight_availability.*Availability page/s
        ),
      });
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();

      await run("close_dates", { scope: "whole_venue", date: "2026-10-30" }, options);
      expect(api.availability.createClosureV2).toHaveBeenCalledTimes(1);
    });

    it("refuses a closure that an existing exception already covers", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({ dateExceptions: [closedException("c9", "2026-12-20", "2026-12-31")] })
      );

      const result = await run("close_dates", {
        scope: "whole_venue",
        date: "2026-12-24",
        endDate: "2026-12-26",
      });

      expect(result).toMatchObject({ error: expect.stringMatching(/already closed/) });
      expect(api.availability.getClosureImpactV2).not.toHaveBeenCalled();
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("refuses closing a service covered by an open-ended whole-venue block", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({ availabilityBlocks: [block("c9", { startsOn: "2026-12-24", endsOn: null })] })
      );

      const result = await run("close_dates", {
        scope: "service",
        service: "Dinner",
        date: "2026-12-25",
      });

      expect(result).toMatchObject({ error: expect.stringMatching(/already closed/) });
    });

    it("allows a closure that only partly overlaps an existing one", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({ dateExceptions: [closedException("c9", "2026-12-24", "2026-12-26")] })
      );

      const result = await run("close_dates", {
        scope: "whole_venue",
        date: "2026-12-26",
        endDate: "2026-12-28",
      });

      expect(result).toMatchObject({ saved: true });
    });

    describe("dates already closed (#8006)", () => {
      const christmas = closedException("c9", "2026-12-25", "2026-12-25");
      const wholeVenue = (date: string, endDate?: string) =>
        run("close_dates", { scope: "whole_venue", date, ...(endDate ? { endDate } : {}) });

      it("says which date of a range was already closed, naming the closure, and saves", async () => {
        api.availability.getConfigV2.mockResolvedValue(
          configState({ dateExceptions: [christmas] })
        );

        expect(await wholeVenue("2026-12-24", "2026-12-26")).toMatchObject({
          saved: true,
          alreadyClosed: [{ date: "2026-12-25", by: expect.stringContaining("the whole venue") }],
          note: expect.stringMatching(/2026-12-25 was already closed.*reopened too/s),
        });
      });

      it("refuses a date a repeating block already closes, and honours excludedDates", async () => {
        const fridays = block("s1", {
          startsOn: "2026-12-04",
          endsOn: "2027-01-29",
          repeatWeekdays: [5],
        });
        api.availability.getConfigV2.mockResolvedValue(
          configState({ availabilityBlocks: [fridays] })
        );
        expect(await wholeVenue("2026-12-25")).toMatchObject({
          error: expect.stringMatching(/already closed/),
        });
        expect(api.availability.createClosureV2).not.toHaveBeenCalled();

        const withExcluded = { ...fridays, excludedDates: ["2026-12-25"] };
        api.availability.getConfigV2.mockResolvedValue(
          configState({ availabilityBlocks: [withExcluded] })
        );
        expect(await wholeVenue("2026-12-25")).toMatchObject({ saved: true });
      });

      it("does not read a service or windowed block as closing the whole venue", async () => {
        api.availability.getConfigV2.mockResolvedValue(
          configState({
            availabilityBlocks: [
              block("d1", {
                targetKind: "service",
                venueServiceId: "svc-dinner",
                startsOn: "2026-12-25",
                endsOn: "2026-12-25",
              }),
              block("w1", {
                startsOn: "2026-12-25",
                endsOn: "2026-12-25",
                window: { version: 1, from: 1080, to: 2880 },
              }),
            ],
          })
        );

        const result = await wholeVenue("2026-12-25");

        expect(result).toMatchObject({ saved: true });
        expect(result).not.toHaveProperty("alreadyClosed");
      });
    });

    it("requires a service exactly when the scope is a service", async () => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const schema = tools.close_dates!.inputSchema as unknown as {
        safeParse: (v: unknown) => { success: boolean };
      };

      expect(schema.safeParse({ scope: "service", date: "2026-12-24" }).success).toBe(false);
      expect(
        schema.safeParse({ scope: "whole_venue", date: "2026-12-24", service: "Dinner" }).success
      ).toBe(false);
      expect(schema.safeParse({ date: "2026-12-24" }).success).toBe(false);
      expect(schema.safeParse({ scope: "whole_venue", date: "2026-12-24" }).success).toBe(true);
      expect(
        schema.safeParse({ scope: "service", date: "2026-12-24", service: "Dinner" }).success
      ).toBe(true);
    });

    it.each(["next friday", "2026-02-30", "2026-13-01", "12/24/2026"])(
      "refuses %s as an unreadable date",
      async (date) => {
        const result = await run("close_dates", { scope: "whole_venue", date });

        expect(result).toMatchObject({ error: expect.stringMatching(/can't be read.*YYYY-MM-DD/) });
        expect(api.availability.getClosureImpactV2).not.toHaveBeenCalled();
      }
    );

    it("refuses a range longer than 366 days and allows exactly 366", async () => {
      const tooLong = await run("close_dates", {
        scope: "whole_venue",
        date: "2026-11-01",
        endDate: "2028-01-01",
      });
      expect(tooLong).toMatchObject({ error: expect.stringMatching(/366 days/) });

      const exact = await run("close_dates", {
        scope: "whole_venue",
        date: "2026-11-01",
        endDate: "2027-11-01",
      });
      expect(exact).toMatchObject({ saved: true });
    });

    it("needs a selected venue", async () => {
      const result = await run(
        "close_dates",
        { scope: "whole_venue", date: "2026-12-24" },
        { venueId: null }
      );

      expect(result).toMatchObject({ error: expect.stringContaining("No venue") });
      expect(api.availability.getConfigV2).not.toHaveBeenCalled();
    });
  });

  describe("set_special_hours", () => {
    const input = {
      date: "2026-12-24",
      service: "Dinner",
      opensAt: "17:00",
      lastSeating: "21:00",
      closesAt: "23:00",
    };

    it("holds the change for confirmation", async () => {
      const result = await read("set_special_hours", input);

      expect(result).toMatchObject({ pendingConfirmation: true });
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("reads WeeklyScheduleService rows directly and preserves rules on DateException(different_hours)", async () => {
      const result = await run("set_special_hours", input);

      expect(api.availability.listDays).toHaveBeenCalledWith("v1", {
        from: "2026-12-24",
        to: "2026-12-24",
      });
      const target = {
        kind: "exception",
        exception: expect.objectContaining({
          kind: "different_hours",
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          source: "manual",
          services: {
            version: 1,
            services: [
              {
                venueServiceId: "svc-lunch",
                opensAt: 690,
                lastSeatingAt: 840,
                closesAt: 900,
                seating: SEATING,
                bookingTypes: ["online"],
              },
              {
                venueServiceId: "svc-dinner",
                opensAt: 1020,
                lastSeatingAt: 1260,
                closesAt: 1380,
                seating: SEATING,
                bookingTypes: ["online", "phone"],
                rules: { version: 1, bufferMinutes: 15 },
              },
            ],
          },
        }),
      };
      expect(api.availability.getClosureImpactV2).toHaveBeenCalledWith("v1", target);
      expect(api.availability.createClosureV2).toHaveBeenCalledWith(
        "v1",
        { expectedVersion: 7, target, decisions: [] },
        expect.any(String)
      );
      expect(result).toMatchObject({ saved: true, date: "2026-12-24", service: "Dinner" });
    });

    it("does not guess which night after midnight while last night runs (#14394)", async () => {
      vi.setSystemTime(new Date("2026-10-29T05:30:00Z"));
      api.availability.getConfigV2.mockResolvedValue(lateNightState());
      api.availability.listDays.mockResolvedValue([day("2026-10-29")]);

      const result = await run(
        "set_special_hours",
        { ...input, date: "2026-10-29" },
        { timeZone: "America/Chicago" }
      );

      expect(result).toMatchObject({
        error: expect.stringMatching(/night of 2026-10-28 is still running/),
      });
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    describe("on a varied week", () => {
      const lunchHours = { opensAt: "11:00", lastSeating: "13:30", closesAt: "14:30" };

      it("seeds a Friday from the weekday=5 rows directly", async () => {
        api.availability.getConfigV2.mockResolvedValue(demoWeekState());
        api.availability.listDays.mockResolvedValue([day("2026-10-30", { scheduleId: "demo" })]);

        await run("set_special_hours", { date: "2026-10-30", service: "Lunch", ...lunchHours });

        const exc = api.availability.createClosureV2.mock.calls[0]![1].target.exception;
        expect(exc.services.services).toEqual([
          {
            venueServiceId: "svc-lunch",
            opensAt: 660,
            lastSeatingAt: 810,
            closesAt: 870,
            seating: SEATING,
            bookingTypes: ["online", "phone"],
          },
          {
            venueServiceId: "svc-dinner",
            opensAt: 1020,
            lastSeatingAt: 1320,
            closesAt: 1440,
            seating: SEATING,
            bookingTypes: ["online", "phone"],
          },
        ]);
      });

      it("leaves a service that does not run that weekday out, and refuses to base hours on it", async () => {
        api.availability.getConfigV2.mockResolvedValue(demoWeekState());
        api.availability.listDays.mockResolvedValue([day("2026-11-02", { scheduleId: "demo" })]);

        const monday = await run("set_special_hours", {
          date: "2026-11-02",
          service: "Lunch",
          ...lunchHours,
        });
        expect(
          api.availability.createClosureV2.mock.calls[0]![1].target.exception.services.services.map(
            (s: { venueServiceId: string }) => s.venueServiceId
          )
        ).toEqual(["svc-lunch"]);
        expect(monday).toMatchObject({ saved: true });

        const dinner = await run("set_special_hours", {
          date: "2026-11-02",
          service: "Dinner",
          opensAt: "17:00",
          lastSeating: "21:00",
          closesAt: "23:00",
        });
        expect(dinner).toMatchObject({
          error: expect.stringMatching(/isn't one of the regular services on 2026-11-02/),
        });
      });
    });

    it("reads a closing time after midnight on the two-day scale", async () => {
      await run("set_special_hours", { ...input, lastSeating: "00:30", closesAt: "01:00" });

      const exc = api.availability.createClosureV2.mock.calls[0]![1].target.exception as {
        services: {
          services: { venueServiceId: string; closesAt: number; lastSeatingAt: number }[];
        };
      };
      const dinner = exc.services.services.find((s) => s.venueServiceId === "svc-dinner");
      expect(dinner).toMatchObject({ closesAt: 1500, lastSeatingAt: 1470 });
    });

    it("refuses a date that already has special hours or a closure on that service", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          dateExceptions: [
            {
              id: "sh1",
              kind: "different_hours",
              startsOn: "2026-12-24",
              endsOn: "2026-12-24",
              services: { version: 1, services: [] },
              source: "manual",
            },
          ],
        })
      );
      expect(await run("set_special_hours", input)).toMatchObject({
        error: expect.stringMatching(/already has special hours/),
      });

      api.availability.getConfigV2.mockResolvedValue(
        configState({
          availabilityBlocks: [
            block("c1", {
              targetKind: "service",
              venueServiceId: "svc-dinner",
              startsOn: "2026-12-20",
              endsOn: "2026-12-31",
            }),
          ],
        })
      );
      expect(await run("set_special_hours", input)).toMatchObject({
        error: expect.stringMatching(/Dinner is closed/),
      });
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("refuses a date with no regular hours to build on", async () => {
      api.availability.listDays.mockResolvedValue([day("2026-12-24", { scheduleId: null })]);

      const result = await run("set_special_hours", input);

      expect(result).toMatchObject({ error: expect.stringMatching(/Availability page/) });
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("refuses when bookings are affected and passes on validation issues", async () => {
      api.availability.getClosureImpactV2.mockResolvedValue(AFFECTED);
      expect(await run("set_special_hours", input)).toMatchObject({
        refused: true,
        needsDecisions: true,
      });

      api.availability.getClosureImpactV2.mockResolvedValue(NO_IMPACT);
      api.availability.createClosureV2.mockRejectedValue(
        problem(422, {
          code: "invalid-config",
          issues: [
            { path: "target", code: "exception_conflict", message: "Conflicts with dec24." },
          ],
        })
      );
      expect(await run("set_special_hours", input)).toMatchObject({
        error: expect.stringContaining("Conflicts with dec24."),
      });
    });
  });

  describe("list_closures", () => {
    const c1 = closedException("c1", "2026-12-24", "2026-12-26");
    const c2 = block("c2", {
      targetKind: "service",
      venueServiceId: "svc-dinner",
      startsOn: "2026-11-02",
      endsOn: null,
    });
    const sh1: DateException = {
      id: "sh1",
      kind: "different_hours",
      startsOn: "2026-12-31",
      endsOn: "2026-12-31",
      services: {
        version: 1,
        services: [
          {
            venueServiceId: "svc-dinner",
            opensAt: 1020,
            lastSeatingAt: 1260,
            closesAt: 1500,
            seating: SEATING,
            bookingTypes: ["online"],
          },
        ],
      },
      source: "manual",
    };
    const oldExc = closedException("old", "2026-09-01", "2026-09-02");
    const tonightBlk = block("t", {
      startsOn: "2026-10-28",
      endsOn: "2026-10-28",
      source: "tonight",
    });

    it("still lists a pause for tonight after midnight while that night runs (#14394)", async () => {
      vi.setSystemTime(new Date("2026-10-29T05:30:00Z"));
      const pause = block("pause-1", {
        targetKind: "channel",
        channels: ["online"],
        startsOn: "2026-10-28",
        endsOn: "2026-10-28",
        source: "pause",
      });
      api.availability.getConfigV2.mockResolvedValue(
        lateNightState({ availabilityBlocks: [pause] })
      );
      api.availability.listClosures.mockResolvedValue([]);

      const result = await read("list_closures", {}, "America/Chicago");

      expect(result).toMatchObject({ closures: [{ from: "2026-10-28" }] });
    });

    it("lists upcoming exceptions and blocks in plain terms, excluding tonight and past", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          dateExceptions: [c1, sh1, oldExc],
          availabilityBlocks: [c2, tonightBlk],
        })
      );
      api.availability.listClosures.mockResolvedValue([
        { ruleId: "c1", total: 4, cancelled: 2, sent: 2, rebooked: 0, unreachable: 0 },
      ]);

      const result = await read("list_closures");

      expect(result).toEqual({
        closures: [
          {
            type: "closed",
            from: "2026-11-02",
            to: "until reopened",
            scope: "Dinner",
            cancelledGuests: 0,
            readAs: closureReadToken({ kind: "block", block: c2 }),
          },
          {
            type: "closed",
            from: "2026-12-24",
            to: "2026-12-26",
            scope: "the whole venue",
            cancelledGuests: 2,
            readAs: closureReadToken({ kind: "exception", exception: c1 }),
          },
          {
            type: "special hours",
            from: "2026-12-31",
            to: "2026-12-31",
            cancelledGuests: 0,
            hours: [
              { service: "Dinner", opensAt: "17:00", lastSeating: "21:00", closesAt: "01:00" },
            ],
          },
        ],
      });
    });

    it("flags unknown guest counts instead of reporting zero when counts fail", async () => {
      api.availability.getConfigV2.mockResolvedValue(configState({ dateExceptions: [c1, sh1] }));
      api.availability.listClosures.mockRejectedValue(new Error("boom"));

      const result = (await read("list_closures")) as {
        countsUnavailable: boolean;
        closures: object[];
      };

      expect(result.countsUnavailable).toBe(true);
      expect(result.closures).toHaveLength(2);
      for (const closure of result.closures) {
        expect(closure).not.toHaveProperty("cancelledGuests");
      }
    });

    it("says it couldn't read on failure and handles 403 explicitly", async () => {
      api.availability.getConfigV2.mockRejectedValue(new Error("boom"));
      const failed = await read("list_closures");
      expect(failed).toMatchObject({ error: expect.stringMatching(/Couldn't read/) });

      api.availability.getConfigV2.mockRejectedValue(problem(403));
      api.availability.listClosures.mockResolvedValue([]);
      await expect(read("list_closures")).resolves.toEqual({
        refused: true,
        error: "The user doesn't have permission to see the closures.",
      });
    });
  });

  describe("reopen_closure", () => {
    const closure = closedException("c1", "2026-12-24", "2026-12-26");
    const SEEN: ClosureTargetV2 = { kind: "exception", exception: closure };
    const input = {
      from: "2026-12-24",
      to: "2026-12-26",
      scope: "whole_venue",
      tellCancelledGuests: false,
      readAs: closureReadToken(SEEN),
    };

    beforeEach(() => {
      api.availability.getConfigV2.mockResolvedValue(configState({ dateExceptions: [closure] }));
      api.availability.reopenClosureV2.mockResolvedValue({ version: 9, changeId: "ch2" });
      api.availability.listClosures.mockResolvedValue([]);
    });

    it("holds the reopen for confirmation", async () => {
      const result = await read("reopen_closure", input);

      expect(result).toMatchObject({ pendingConfirmation: true });
      expect(api.availability.reopenClosureV2).not.toHaveBeenCalled();
    });

    it("reopens a closure whose confirmed span is exactly its own", async () => {
      const result = await run("reopen_closure", input);

      expect(api.availability.reopenClosureV2).toHaveBeenCalledWith(
        "v1",
        "c1",
        false,
        { maxRetries: 0 },
        SEEN
      );
      expect(result).toMatchObject({ reopened: true, from: "2026-12-24", to: "2026-12-26" });
    });

    it("handles stillClosed when every date stays closed by another closure", async () => {
      api.availability.reopenClosureV2.mockResolvedValue({
        version: 9,
        changeId: "ch2",
        notified: 0,
        stillClosed: {
          everyDate: true,
          by: [
            {
              ruleId: "c2",
              targetKind: "venue",
              startsOn: "2026-12-24",
              endsOn: "2026-12-26",
              dates: ["2026-12-24"],
            },
          ],
        },
      });

      const result = await run("reopen_closure", input);

      expect(result).toMatchObject({
        reopened: false,
        closureRemoved: true,
        noticeRequested: false,
        stillClosed: [{ dates: ["2026-12-24"], by: expect.stringContaining("the whole venue") }],
      });
    });

    it("matches an open-ended block by 'until reopened'", async () => {
      const openBlock = block("c1", { startsOn: "2026-12-24", endsOn: null });
      const seenBlock: ClosureTargetV2 = { kind: "block", block: openBlock };
      api.availability.getConfigV2.mockResolvedValue(
        configState({ availabilityBlocks: [openBlock] })
      );

      const ok = await run("reopen_closure", {
        ...input,
        to: "until reopened",
        readAs: closureReadToken(seenBlock),
      });
      expect(ok).toMatchObject({ reopened: true });
      expect(api.availability.reopenClosureV2).toHaveBeenCalledWith(
        "v1",
        "c1",
        false,
        { maxRetries: 0 },
        seenBlock
      );
    });

    it("refuses special hours and repeating blocks", async () => {
      api.availability.getConfigV2.mockResolvedValue(
        configState({
          dateExceptions: [
            {
              id: "sh1",
              kind: "different_hours",
              startsOn: "2026-12-24",
              endsOn: "2026-12-26",
              services: { version: 1, services: [] },
              source: "manual",
            },
          ],
        })
      );
      expect(await run("reopen_closure", input)).toMatchObject({
        refused: true,
        error: expect.stringMatching(/Availability page/),
      });

      api.availability.getConfigV2.mockResolvedValue(
        configState({
          availabilityBlocks: [
            block("b-rep", {
              startsOn: "2026-12-24",
              endsOn: "2026-12-26",
              repeatWeekdays: [4, 5, 6],
            }),
          ],
        })
      );
      expect(await run("reopen_closure", input)).toMatchObject({
        refused: true,
        error: expect.stringMatching(/repeats.*Availability page/s),
      });
      expect(api.availability.reopenClosureV2).not.toHaveBeenCalled();
    });

    it("tells cancelled guests only when upcoming cancelled guests exist", async () => {
      api.availability.listClosures.mockResolvedValue([
        {
          ruleId: "c1",
          total: 5,
          cancelled: 5,
          upcomingCancelled: 2,
          sent: 0,
          rebooked: 0,
          unreachable: 0,
        },
      ]);
      api.availability.reopenClosureV2.mockResolvedValue({
        version: 9,
        changeId: "ch2",
        notified: 2,
      });

      const result = await run("reopen_closure", { ...input, tellCancelledGuests: true });
      expect(api.availability.reopenClosureV2).toHaveBeenCalledWith(
        "v1",
        "c1",
        true,
        { maxRetries: 0 },
        SEEN
      );
      expect(result).toMatchObject({
        guestsCancelled: 5,
        noticeRequested: true,
        note: expect.stringMatching(/asked to notify the 2 guests/i),
      });
    });

    it("does not claim nothing changed when the reopen times out", async () => {
      api.availability.reopenClosureV2.mockRejectedValue(new Error("timeout"));

      const result = await run("reopen_closure", input);

      expect(result).toMatchObject({
        error: expect.stringMatching(/Couldn't confirm.*list_closures/),
      });
      expect(result).not.toMatchObject({ error: expect.stringMatching(/Nothing was changed/) });
    });

    it("keeps a guest's name out of logs and tool output on stranded refusal", async () => {
      api.availability.reopenClosureV2.mockRejectedValue(
        problem(422, {
          code: "invalid-config",
          detail: "The closure is not valid.",
          issues: [
            {
              path: "reservations.r1",
              code: "strands_booking",
              message: "Removing this would leave this booking without service.",
              reservation: { id: "r1", guestName: "Okafor-Zielinski", partySize: 4 },
            },
          ],
        })
      );

      const result = await run("reopen_closure", input);

      expect(JSON.stringify(result)).not.toContain("Okafor-Zielinski");
      expect(JSON.stringify(vi.mocked(log.error).mock.calls)).not.toContain("Okafor-Zielinski");
    });

    it("needs a selected venue", async () => {
      const result = await run("reopen_closure", input, { venueId: null });
      expect(result).toMatchObject({ error: expect.stringContaining("No venue") });
    });
  });

  it.each(["list_closures", "close_dates", "set_special_hours", "reopen_closure"])(
    "%s never asks the model for a venue",
    (name) => {
      const tools = createAgentTools(log, api as never, { venueId: "v1" });
      const schema = tools[name]!.inputSchema as unknown as { shape: Record<string, unknown> };
      expect(Object.keys(schema.shape)).not.toContain("venueId");
    }
  );
});
