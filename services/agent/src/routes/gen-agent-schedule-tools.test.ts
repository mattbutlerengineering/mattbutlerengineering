import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { FastifyBaseLogger } from "fastify";
import { createAgentTools } from "./gen-agent-tools.js";
import { resolveDayV2, validateConfigV2 } from "@mbe/availability";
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
      getClosureImpactV2: vi.fn(),
      createClosureV2: vi.fn(),
      saveConfigV2: vi.fn(),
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

function lunchRows(weekdays: number[] = ALL_DAYS, extra: Record<string, unknown> = {}) {
  return weekdays.map((weekday) => ({
    id: `wss-lunch-${weekday}`,
    weeklyScheduleId: "ws1",
    venueServiceId: "svc-lunch",
    weekday,
    opensAt: 690,
    lastSeatingAt: 840,
    closesAt: 900,
    seating: SEATING,
    bookingTypes: ["online"],
    rules: { version: 1 as const, bufferMinutes: 10 },
    ...extra,
  }));
}

function configState(rows: unknown[] = lunchRows()) {
  return {
    version: 7,
    source: "rows",
    config: {
      venueServices: [
        { id: "svc-lunch", name: "Lunch", position: 0 },
        { id: "svc-dinner", name: "Dinner", position: 1 },
        { id: "svc-brunch", name: "Brunch", position: 2 },
      ],
      weeklySchedules: [{ id: "ws1", name: "Default", isDefault: true }],
      weeklyScheduleServices: rows,
      dateExceptions: [],
      availabilityBlocks: [],
      availabilityBlockTables: [],
    },
  };
}

const AFFECTED = {
  reservations: 2,
  covers: 6,
  depositsHeld: 0,
  groups: [
    {
      groupKey: "2027-01-05:closed",
      date: "2027-01-05",
      kind: "closed",
      covers: 6,
      depositsHeld: 0,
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

describe("schedule chat tools (ADR-041 V2)", () => {
  let api: ReturnType<typeof createMockApiClient>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    api = createMockApiClient();
    api.availability.getConfigV2.mockResolvedValue(configState());
    api.availability.getClosureImpactV2.mockResolvedValue(NO_IMPACT);
    api.availability.createClosureV2.mockResolvedValue({ ruleId: "b1", version: 8 });
    api.availability.saveConfigV2.mockResolvedValue({ version: 8 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function proposed(toolName: string, input: Record<string, unknown>) {
    const tools = createAgentTools(createMockLogger(), api as never, { venueId: "v1" });
    return tools[toolName]!.execute!(input as never, toolCtx) as Promise<Record<string, unknown>>;
  }

  function confirmed(
    toolName: string,
    input: Record<string, unknown>,
    venueId: string | null = "v1"
  ) {
    const tools = createAgentTools(createMockLogger(), api as never, {
      ...(venueId ? { venueId } : {}),
      confirmedAction: { actionId: "call-1", toolName, toolInput: input },
    });
    return tools[toolName]!.execute!(input as never, toolCtx) as Promise<Record<string, unknown>>;
  }

  it("registers both tools as confirm-gated writes", () => {
    expect(GEN_WRITE_TOOL_NAMES).toEqual(
      expect.arrayContaining(["close_repeating_days", "set_regular_hours"])
    );
  });

  describe("close_repeating_days", () => {
    const input = {
      scope: "whole_venue",
      weekdays: ["Monday"],
      from: "2027-01-05",
      to: "2027-01-26",
    };

    it("holds the closure for confirmation (cancel path writes nothing)", async () => {
      const result = await proposed("close_repeating_days", input);

      expect(result).toMatchObject({ pendingConfirmation: true });
      expect(api.availability.getConfigV2).not.toHaveBeenCalled();
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("saves one repeating AvailabilityBlock once confirmed, after the impact check", async () => {
      const result = await confirmed("close_repeating_days", input);

      const target = {
        kind: "block",
        block: expect.objectContaining({
          targetKind: "venue",
          startsOn: "2027-01-05",
          endsOn: "2027-01-26",
          repeatWeekdays: [1],
          excludedDates: [],
          window: null,
          source: "manual",
        }),
      };
      expect(api.availability.getClosureImpactV2).toHaveBeenCalledWith("v1", target);
      expect(api.availability.createClosureV2).toHaveBeenCalledWith(
        "v1",
        { expectedVersion: 7, target, decisions: [] },
        expect.any(String)
      );
      expect(result).toMatchObject({
        saved: true,
        summary: "Closed every Monday from 2027-01-05 to 2027-01-26",
      });
    });

    it("closes one service on several weekdays, found by name", async () => {
      const result = await confirmed("close_repeating_days", {
        scope: "service",
        service: "dinner",
        weekdays: ["Friday", "Monday", "Monday"],
        from: "2027-01-05",
        to: "2027-02-26",
      });

      expect(api.availability.createClosureV2).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({
          target: {
            kind: "block",
            block: expect.objectContaining({
              targetKind: "service",
              venueServiceId: "svc-dinner",
              repeatWeekdays: [1, 5],
            }),
          },
        }),
        expect.any(String)
      );
      expect(result).toMatchObject({
        saved: true,
        summary: expect.stringContaining("Monday and Friday"),
      });
    });

    it("refuses when bookings are affected and saves nothing", async () => {
      api.availability.getClosureImpactV2.mockResolvedValue(AFFECTED);

      const result = await confirmed("close_repeating_days", input);

      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        refused: true,
        needsDecisions: true,
        error: expect.stringMatching(/2 bookings.*Availability page.*Nothing was changed/s),
      });
    });

    it("rejects a weekday that never falls in the dates", async () => {
      const result = await confirmed("close_repeating_days", {
        ...input,
        weekdays: ["Wednesday"],
        to: "2027-01-05",
      });

      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringMatching(/nothing would close/) });
    });

    it("rejects dates in the past, today and out of order", async () => {
      for (const [from, to] of [
        ["2026-10-01", "2026-12-01"],
        ["2026-10-28", "2026-12-01"],
        ["2027-01-26", "2027-01-05"],
      ]) {
        const result = await confirmed("close_repeating_days", { ...input, from, to });
        expect(result).toHaveProperty("error");
      }
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("may start on the coming evening after midnight (#14394)", async () => {
      // 00:30 on Thursday Oct 29, with Wednesday's service running to 2 AM.
      vi.setSystemTime(new Date("2026-10-29T00:30:00Z"));
      api.availability.getConfigV2.mockResolvedValue(
        configState(lunchRows(ALL_DAYS, { lastSeatingAt: 1500, closesAt: 1560 }))
      );

      await confirmed("close_repeating_days", {
        ...input,
        weekdays: ["Thursday"],
        from: "2026-10-29",
        to: "2026-11-30",
      });

      expect(api.availability.createClosureV2).toHaveBeenCalledWith(
        "v1",
        expect.objectContaining({
          target: expect.objectContaining({
            block: expect.objectContaining({ startsOn: "2026-10-29", repeatWeekdays: [4] }),
          }),
        }),
        expect.any(String)
      );
    });

    it("rejects an unknown service and an unknown weekday", async () => {
      const unknownService = await confirmed("close_repeating_days", {
        ...input,
        scope: "service",
        service: "Dessert",
      });
      expect(unknownService).toMatchObject({ error: expect.stringMatching(/no service called/) });

      const badDay = await confirmed("close_repeating_days", { ...input, weekdays: ["Funday"] });
      expect(badDay).toMatchObject({ error: expect.stringMatching(/invalid/i) });
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("needs the service exactly when the scope is service", async () => {
      const result = await confirmed("close_repeating_days", { ...input, scope: "service" });

      expect(result).toMatchObject({ error: expect.stringMatching(/invalid/i) });
      expect(api.availability.createClosureV2).not.toHaveBeenCalled();
    });

    it("needs a venue", async () => {
      const result = await confirmed("close_repeating_days", input, null);

      expect(result).toMatchObject({ error: expect.stringMatching(/No venue/) });
    });

    it("runs once per confirmation", async () => {
      const tools = createAgentTools(createMockLogger(), api as never, {
        venueId: "v1",
        confirmedAction: { actionId: "call-1", toolName: "close_repeating_days", toolInput: input },
      });
      await tools.close_repeating_days!.execute!(input as never, toolCtx);
      await tools.close_repeating_days!.execute!(input as never, toolCtx);

      expect(api.availability.createClosureV2).toHaveBeenCalledTimes(1);
    });
  });

  describe("set_regular_hours", () => {
    const input = { service: "Lunch", opensAt: "11:00", lastSeating: "14:30", closesAt: "15:30" };

    it("holds the change for confirmation (cancel path writes nothing)", async () => {
      const result = await proposed("set_regular_hours", input);

      expect(result).toMatchObject({ pendingConfirmation: true });
      expect(api.availability.saveConfigV2).not.toHaveBeenCalled();
    });

    it("updates every weekday row on the default WeeklySchedule, preserving rules", async () => {
      const result = await confirmed("set_regular_hours", input);

      expect(api.availability.saveConfigV2).toHaveBeenCalledTimes(1);
      const body = api.availability.saveConfigV2.mock.calls[0]![1] as {
        expectedVersion: number;
        changes: { upsert: { weeklyScheduleServices: Array<Record<string, unknown>> } };
      };
      expect(body.expectedVersion).toBe(7);
      expect(body.changes.upsert.weeklyScheduleServices).toHaveLength(7);
      expect(body.changes.upsert.weeklyScheduleServices[0]).toMatchObject({
        id: "wss-lunch-0",
        weekday: 0,
        opensAt: 660,
        lastSeatingAt: 870,
        closesAt: 930,
        seating: SEATING,
        bookingTypes: ["online"],
        rules: { version: 1, bufferMinutes: 10 },
      });
      expect(result).toMatchObject({ saved: true, service: "Lunch", opensAt: "11:00" });
    });

    it("changes the week in force once a dated change has taken over (#14492)", async () => {
      const state = configState([
        ...lunchRows(),
        ...lunchRows(ALL_DAYS).map((r) => ({
          ...r,
          id: `next-${r.weekday}`,
          weeklyScheduleId: "ws2",
        })),
      ]);
      const change = (startsOn: string) => ({
        ...state,
        config: {
          ...state.config,
          weeklySchedules: [
            ...state.config.weeklySchedules,
            { id: "ws2", name: "From October", isDefault: false },
          ],
          dateExceptions: [
            {
              id: "ex1",
              kind: "use_schedule",
              startsOn,
              endsOn: null,
              scheduleId: "ws2",
              source: "manual",
            },
          ],
        },
      });
      const savedIds = async (startsOn: string) => {
        api.availability.saveConfigV2.mockClear();
        api.availability.getConfigV2.mockResolvedValue(change(startsOn));
        await confirmed("set_regular_hours", { ...input, weekdays: ["Friday"] });
        const body = api.availability.saveConfigV2.mock.calls[0]![1] as {
          changes: { upsert: { weeklyScheduleServices: Array<{ id: string }> } };
        };
        return body.changes.upsert.weeklyScheduleServices.map((r) => r.id);
      };

      expect(await savedIds("2026-10-01")).toEqual(["next-5"]);
      expect(await savedIds("2026-12-01")).toEqual(["wss-lunch-5"]);
    });

    it("updates only the chosen weekday rows", async () => {
      await confirmed("set_regular_hours", { ...input, weekdays: ["Saturday", "Friday"] });

      const body = api.availability.saveConfigV2.mock.calls[0]![1] as {
        changes: {
          upsert: { weeklyScheduleServices: Array<{ weekday: number; opensAt: number }> };
        };
      };
      expect(body.changes.upsert.weeklyScheduleServices.map((r) => r.weekday)).toEqual([5, 6]);
      expect(body.changes.upsert.weeklyScheduleServices.every((r) => r.opensAt === 660)).toBe(true);
    });

    it("edits services whose hours already differ across weekdays directly (no dayHours refusal!)", async () => {
      const variedRows = lunchRows().map((r) =>
        r.weekday === 6 ? { ...r, opensAt: 600, lastSeatingAt: 700, closesAt: 800 } : r
      );
      api.availability.getConfigV2.mockResolvedValue(configState(variedRows));

      const result = await confirmed("set_regular_hours", input);

      expect(result).toMatchObject({ saved: true, service: "Lunch" });
      expect(api.availability.saveConfigV2).toHaveBeenCalledTimes(1);
      const body = api.availability.saveConfigV2.mock.calls[0]![1] as {
        changes: {
          upsert: { weeklyScheduleServices: Array<{ weekday: number; opensAt: number }> };
        };
      };
      expect(body.changes.upsert.weeklyScheduleServices).toHaveLength(7);
      expect(body.changes.upsert.weeklyScheduleServices.every((r) => r.opensAt === 660)).toBe(true);
    });

    it("reads a closing time after midnight as the next day", async () => {
      await confirmed("set_regular_hours", {
        service: "Lunch",
        opensAt: "17:00",
        lastSeating: "23:00",
        closesAt: "01:00",
      });

      const body = api.availability.saveConfigV2.mock.calls[0]![1] as {
        changes: { upsert: { weeklyScheduleServices: Array<Record<string, unknown>> } };
      };
      expect(body.changes.upsert.weeklyScheduleServices[0]).toMatchObject({
        opensAt: 1020,
        lastSeatingAt: 1380,
        closesAt: 1500,
      });
    });

    it("rejects hours that don't fit", async () => {
      const result = await confirmed("set_regular_hours", { ...input, closesAt: "11:00" });

      expect(api.availability.saveConfigV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringMatching(/last seating/) });
    });

    it("rejects a malformed time", async () => {
      const result = await confirmed("set_regular_hours", { ...input, opensAt: "9am" });

      expect(api.availability.saveConfigV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringMatching(/invalid/i) });
    });

    it("says so when the hours are already those", async () => {
      const result = await confirmed("set_regular_hours", {
        service: "Lunch",
        opensAt: "11:30",
        lastSeating: "14:00",
        closesAt: "15:00",
      });

      expect(api.availability.saveConfigV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringMatching(/already has those hours/) });
    });

    it("refuses weekdays the service doesn't run on", async () => {
      api.availability.getConfigV2.mockResolvedValue(configState(lunchRows([1, 2, 3])));

      const result = await confirmed("set_regular_hours", { ...input, weekdays: ["Sunday"] });

      expect(api.availability.saveConfigV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({ error: expect.stringMatching(/doesn't run on Sunday/) });
    });

    it("validates updated V2 config and resolves the new hours on the named weekday", async () => {
      const state = configState(lunchRows());
      api.availability.getConfigV2.mockResolvedValue(state);
      const result = await confirmed("set_regular_hours", {
        service: "Lunch",
        weekdays: ["Friday"],
        opensAt: "11:00",
        lastSeating: "13:00",
        closesAt: "15:00",
      });

      expect(result).toMatchObject({ saved: true });
      const body = api.availability.saveConfigV2.mock.calls[0]![1] as {
        changes: { upsert: { weeklyScheduleServices: Array<{ id: string }> } };
      };
      const updated = new Map(body.changes.upsert.weeklyScheduleServices.map((r) => [r.id, r]));
      const nextConfig = {
        ...state.config,
        weeklyScheduleServices: state.config.weeklyScheduleServices.map(
          (r) => updated.get((r as { id: string }).id) ?? r
        ),
      };
      expect(validateConfigV2(nextConfig as never)).toEqual([]);
      const friday = resolveDayV2({ timezone: "UTC", config: nextConfig as never }, "2027-01-08");
      const thursday = resolveDayV2({ timezone: "UTC", config: nextConfig as never }, "2027-01-07");
      expect(friday.services[0]).toMatchObject({ opensAt: 660, closesAt: 900 });
      expect(thursday.services[0]).toMatchObject({ opensAt: 690, closesAt: 900 });
    });

    it("refuses a service that isn't on the default schedule", async () => {
      const result = await confirmed("set_regular_hours", { ...input, service: "Dinner" });

      expect(api.availability.saveConfigV2).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        error: expect.stringMatching(/isn't on the regular schedule/),
      });
    });

    it("refuses and points to the page when bookings would be stranded", async () => {
      api.availability.saveConfigV2.mockRejectedValue(problem(409, { code: "stranded-bookings" }));

      const result = await confirmed("set_regular_hours", input);

      expect(result).toMatchObject({
        refused: true,
        needsDecisions: true,
        error: expect.stringMatching(/existing bookings.*Availability page.*Nothing was changed/s),
      });
    });

    it("asks to confirm again after a version conflict", async () => {
      api.availability.saveConfigV2.mockRejectedValue(problem(409, { code: "version-conflict" }));

      const result = await confirmed("set_regular_hours", input);

      expect(result).toMatchObject({
        refused: true,
        error: expect.stringMatching(/confirm again/),
      });
    });

    it("never claims nothing changed when the save may have gone through", async () => {
      api.availability.saveConfigV2.mockRejectedValue(new Error("socket hang up"));

      const result = await confirmed("set_regular_hours", input);

      expect(result).toMatchObject({ error: expect.stringMatching(/Couldn't confirm/) });
      expect(result).not.toHaveProperty("error", expect.stringMatching(/Nothing was changed/));
    });
  });
});
