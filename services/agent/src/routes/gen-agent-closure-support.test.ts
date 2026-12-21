import { describe, it, expect, vi } from "vitest";
import type { z } from "zod";
import type { AvailabilityConfigV2, ClosureTargetV2, DateException } from "@mbe/types";
import {
  dayNumber,
  checkSpan,
  spanOf,
  spanText,
  scopeOfTarget,
  scopeOfClosedBy,
  scopeNeedsService,
  affectedResult,
  closureFailure,
  closedDays,
  closureOnDay,
  hasSpecialHours,
  findReopenable,
  closureReadToken,
  checkHours,
  UNTIL_REOPENED,
} from "./gen-agent-closure-support.js";

function problem(status: number, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(`${status} refused`), {
    problemDetails: { type: "about:blank", title: "Refused", status, detail: "Refused.", ...extra },
  });
}

function config(overrides: Partial<AvailabilityConfigV2> = {}): AvailabilityConfigV2 {
  return {
    venueServices: [],
    weeklySchedules: [],
    weeklyScheduleServices: [],
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
    ...overrides,
  };
}

describe("dayNumber", () => {
  it("reads a real date as days since the epoch", () => {
    expect(dayNumber("2026-12-24")).toBe(dayNumber("2026-12-25")! - 1);
    expect(typeof dayNumber("2026-12-24")).toBe("number");
  });

  it("rejects a calendar date that doesn't exist", () => {
    expect(dayNumber("2026-02-30")).toBeUndefined();
  });

  it("rejects text that isn't a date", () => {
    expect(dayNumber("next friday")).toBeUndefined();
  });
});

describe("checkSpan", () => {
  const TODAY = "2026-10-28";

  it("reads a one-day span with no end date", () => {
    expect(checkSpan("2026-12-24", undefined, TODAY)).toEqual({
      from: "2026-12-24",
      to: "2026-12-24",
    });
  });

  it("reads a multi-day span", () => {
    expect(checkSpan("2026-12-24", "2026-12-26", TODAY)).toEqual({
      from: "2026-12-24",
      to: "2026-12-26",
    });
  });

  it("refuses an unreadable date", () => {
    expect(checkSpan("next friday", undefined, TODAY)).toEqual({
      error: expect.stringMatching(/can't be read.*YYYY-MM-DD/),
    });
  });

  it("refuses a date in the past", () => {
    expect(checkSpan("2026-10-01", undefined, TODAY)).toEqual({
      error: expect.stringMatching(/in the past.*2026-10-28/),
    });
  });

  it("refuses today and points at the Tonight tool", () => {
    expect(checkSpan(TODAY, undefined, TODAY)).toEqual({
      error: expect.stringMatching(/Today.*change_tonight_availability/),
    });
  });

  it("refuses an end date before the start", () => {
    expect(checkSpan("2026-12-24", "2026-12-20", TODAY)).toEqual({
      error: expect.stringMatching(/before/),
    });
  });

  it("refuses a span longer than the API allows", () => {
    expect(checkSpan("2026-11-01", "2028-01-01", TODAY)).toEqual({
      error: expect.stringMatching(/366 days/),
    });
  });

  it("allows a span of exactly the maximum length", () => {
    expect(checkSpan("2026-11-01", "2027-11-01", TODAY)).toEqual({
      from: "2026-11-01",
      to: "2027-11-01",
    });
  });
});

describe("spanOf / spanText", () => {
  it("reads a real end date", () => {
    const item = { startsOn: "2026-12-24", endsOn: "2026-12-26" };
    expect(spanOf(item)).toEqual({ from: "2026-12-24", to: "2026-12-26" });
    expect(spanText(item)).toBe("from 2026-12-24 to 2026-12-26");
  });

  it("reads no end date as until reopened", () => {
    const item = { startsOn: "2026-12-24", endsOn: null };
    expect(spanOf(item)).toEqual({ from: "2026-12-24", to: UNTIL_REOPENED });
    expect(spanText(item)).toBe("from 2026-12-24 until reopened");
  });
});

describe("scopeOfTarget / scopeOfClosedBy (ADR-041 V2)", () => {
  const cfg = config({ venueServices: [{ id: "svc-dinner", name: "Dinner", position: 0 }] });

  it("names a DateException as the whole venue", () => {
    const target: ClosureTargetV2 = {
      kind: "exception",
      exception: {
        id: "e1",
        kind: "closed",
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
        source: "manual",
      },
    };
    expect(scopeOfTarget(target, cfg)).toBe("the whole venue");
  });

  it("names a service, channel, section, table, and venue block", () => {
    const base = {
      id: "b1",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      repeatWeekdays: [] as number[],
      excludedDates: [] as string[],
      window: null,
      source: "manual" as const,
    };
    expect(
      scopeOfTarget(
        { kind: "block", block: { ...base, targetKind: "service", venueServiceId: "svc-dinner" } },
        cfg
      )
    ).toBe("Dinner");
    expect(
      scopeOfTarget(
        { kind: "block", block: { ...base, targetKind: "service", venueServiceId: "missing" } },
        cfg
      )
    ).toBe("a service");
    expect(
      scopeOfTarget(
        { kind: "block", block: { ...base, targetKind: "channel", channels: ["online", "phone"] } },
        cfg
      )
    ).toBe("online and phone booking");
    expect(
      scopeOfTarget(
        { kind: "block", block: { ...base, targetKind: "section", sectionId: "sec-1" } },
        cfg
      )
    ).toBe("some tables");
    expect(
      scopeOfTarget(
        { kind: "block", block: { ...base, targetKind: "table", tableIds: ["t1"] } },
        cfg
      )
    ).toBe("some tables");
    expect(scopeOfTarget({ kind: "block", block: { ...base, targetKind: "venue" } }, cfg)).toBe(
      "the whole venue"
    );
  });

  it("names ClosedByRule entries from ReopenResult", () => {
    expect(scopeOfClosedBy({ targetKind: "service", venueServiceId: "svc-dinner" }, cfg)).toBe(
      "Dinner"
    );
    expect(scopeOfClosedBy({ targetKind: "booking", bookingTypes: ["online", "phone"] }, cfg)).toBe(
      "online and phone booking"
    );
    expect(scopeOfClosedBy({ targetKind: "tables" }, cfg)).toBe("some tables");
    expect(scopeOfClosedBy({ targetKind: "venue" }, cfg)).toBe("the whole venue");
  });
});

describe("scopeNeedsService", () => {
  function ctx() {
    return { addIssue: vi.fn() } as unknown as z.RefinementCtx;
  }

  it("requires a service when the scope is service", () => {
    const c = ctx();
    scopeNeedsService({ scope: "service", service: undefined }, c);
    expect(c.addIssue).toHaveBeenCalledWith(
      expect.objectContaining({ path: ["service"], message: expect.stringContaining("needs") })
    );
  });

  it("allows scope service with a service named", () => {
    const c = ctx();
    scopeNeedsService({ scope: "service", service: "Dinner" }, c);
    expect(c.addIssue).not.toHaveBeenCalled();
  });

  it("refuses a service named alongside whole_venue", () => {
    const c = ctx();
    scopeNeedsService({ scope: "whole_venue", service: "Dinner" }, c);
    expect(c.addIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        path: ["service"],
        message: expect.stringContaining("only applies"),
      })
    );
  });

  it("allows whole_venue with no service", () => {
    const c = ctx();
    scopeNeedsService({ scope: "whole_venue", service: undefined }, c);
    expect(c.addIssue).not.toHaveBeenCalled();
  });
});

describe("affectedResult", () => {
  it("summarizes the affected bookings and dates", () => {
    const result = affectedResult({
      reservations: 3,
      covers: 11,
      groups: [{ date: "2026-12-24" }, { date: "2026-12-24" }, { date: "2026-12-25" }] as never,
    });

    expect(result).toEqual({
      refused: true,
      needsDecisions: true,
      error: expect.stringMatching(
        /3 bookings \(11 covers\) on 2026-12-24, 2026-12-25.*Nothing was changed/s
      ),
    });
  });

  it("uses the singular for exactly one booking and cover", () => {
    const result = affectedResult({
      reservations: 1,
      covers: 1,
      groups: [{ date: "2026-12-24" }] as never,
    });

    expect(result.error).toMatch(/1 booking \(1 cover\) on 2026-12-24/);
  });
});

describe("closureFailure", () => {
  const UNSURE = "Couldn't confirm. Check list_closures.";

  it("falls back to unsure text for a non-refusal error", () => {
    expect(closureFailure(new Error("timeout"), UNSURE)).toEqual({ error: UNSURE, unsure: true });
  });

  it("explains a decision-required refusal", () => {
    expect(closureFailure(problem(422, { code: "decision-required" }), UNSURE)).toMatchObject({
      refused: true,
      code: "decision-required",
      needsDecisions: true,
      error: expect.stringMatching(/decision.*Nothing was changed/s),
    });
  });

  it("explains a version-conflict refusal", () => {
    expect(closureFailure(problem(409, { code: "version-conflict" }), UNSURE)).toMatchObject({
      refused: true,
      error: expect.stringMatching(/changed since it was read/),
    });
  });

  it("explains a closure-exists refusal", () => {
    expect(closureFailure(problem(422, { code: "closure-exists" }), UNSURE)).toMatchObject({
      refused: true,
      error: "That closure was already saved. Nothing more was changed.",
    });
  });

  it("explains a forbidden refusal by status alone", () => {
    expect(closureFailure(problem(403), UNSURE)).toMatchObject({
      refused: true,
      error: expect.stringMatching(/permission.*manager/is),
    });
  });

  it("passes on the server's detail and issue messages for an unrecognised code", () => {
    const err = problem(422, {
      code: "invalid-config",
      detail: "The rule is invalid.",
      issues: [{ message: "exception_conflict on 2026-12-24." }],
    });

    expect(closureFailure(err, UNSURE)).toMatchObject({
      refused: true,
      code: "invalid-config",
      error: "The rule is invalid. exception_conflict on 2026-12-24. Nothing was changed.",
    });
  });
});

describe("closedDays / closureOnDay (ADR-041 V2)", () => {
  const closedExc: DateException = {
    id: "e1",
    kind: "closed",
    startsOn: "2026-12-24",
    endsOn: "2026-12-26",
    source: "manual",
  };

  it("finds the closed exception covering each day in a span", () => {
    const cfg = config({ dateExceptions: [closedExc] });
    expect(closedDays(cfg, undefined, "2026-12-24", "2026-12-26")).toEqual([
      { date: "2026-12-24", target: { kind: "exception", exception: closedExc } },
      { date: "2026-12-25", target: { kind: "exception", exception: closedExc } },
      { date: "2026-12-26", target: { kind: "exception", exception: closedExc } },
    ]);
  });

  it("returns nothing when no closure covers the span", () => {
    const cfg = config({ dateExceptions: [closedExc] });
    expect(closedDays(cfg, undefined, "2026-12-27", "2026-12-28")).toEqual([]);
  });

  it("does not read a windowed venue block as closing the whole day", () => {
    const cfg = config({
      availabilityBlocks: [
        {
          id: "b1",
          targetKind: "venue",
          startsOn: "2026-12-24",
          endsOn: "2026-12-24",
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, from: 1080, to: 2880 },
          source: "manual",
        },
      ],
    });
    expect(closureOnDay(cfg, undefined, "2026-12-24")).toBeUndefined();
  });

  it("does not read a service block as closing the whole venue", () => {
    const cfg = config({
      availabilityBlocks: [
        {
          id: "b-dinner",
          targetKind: "service",
          venueServiceId: "svc-dinner",
          startsOn: "2026-12-24",
          endsOn: "2026-12-26",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });
    expect(closureOnDay(cfg, undefined, "2026-12-24")).toBeUndefined();
    expect(closureOnDay(cfg, "svc-dinner", "2026-12-24")).toMatchObject({
      kind: "block",
      block: { id: "b-dinner" },
    });
  });
});

describe("hasSpecialHours (ADR-041 V2)", () => {
  const sh: DateException = {
    id: "sh1",
    kind: "different_hours",
    startsOn: "2026-12-24",
    endsOn: "2026-12-24",
    services: { version: 1, services: [] },
    source: "manual",
  };

  it("finds different_hours exception with custom services on a date", () => {
    expect(hasSpecialHours(config({ dateExceptions: [sh] }), "2026-12-24")).toBe(true);
    expect(hasSpecialHours(config({ dateExceptions: [sh] }), "2026-12-27")).toBe(false);
  });

  it("ignores pacing-only different_hours exceptions with services: null", () => {
    const pacingOnly: DateException = {
      id: "p1",
      kind: "different_hours",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      services: null,
      pacingCap: 10,
      source: "tonight",
    };
    expect(hasSpecialHours(config({ dateExceptions: [pacingOnly] }), "2026-12-24")).toBe(false);
  });
});

describe("findReopenable (ADR-041 V2)", () => {
  const closedExc: DateException = {
    id: "c1",
    kind: "closed",
    startsOn: "2026-12-24",
    endsOn: "2026-12-26",
    source: "manual",
  };
  const want = {
    from: "2026-12-24",
    to: "2026-12-26",
    scope: "whole_venue" as const,
    serviceId: undefined,
  };

  it("finds the one closed exception whose scope and span match exactly", () => {
    expect(findReopenable(config({ dateExceptions: [closedExc] }), want)).toEqual({
      target: { kind: "exception", exception: closedExc },
      id: "c1",
    });
  });

  it("refuses when no closed rules are there", () => {
    expect(findReopenable(config(), want)).toEqual({
      error: expect.stringMatching(/No closure or special hours cover 2026-12-24/),
    });
  });

  it("refuses when a block covers the dates but not that scope", () => {
    const cfg = config({
      availabilityBlocks: [
        {
          id: "b1",
          targetKind: "service",
          venueServiceId: "svc-dinner",
          startsOn: "2026-12-24",
          endsOn: "2026-12-26",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });
    expect(findReopenable(cfg, want)).toEqual({
      error: expect.stringMatching(/not for that scope/),
    });
  });

  it("refuses when only part of the span matches", () => {
    expect(
      findReopenable(config({ dateExceptions: [closedExc] }), { ...want, to: "2026-12-25" })
    ).toEqual({
      error: expect.stringMatching(/runs from 2026-12-24 to 2026-12-26/),
    });
  });

  it("refuses when more than one closure shares the scope and span", () => {
    expect(
      findReopenable(config({ dateExceptions: [closedExc, { ...closedExc, id: "c2" }] }), want)
    ).toEqual({
      error: expect.stringMatching(/can't be told apart/),
    });
  });

  it("refuses special hours, which can't be reopened from the chat", () => {
    const sh: DateException = {
      id: "sh1",
      kind: "different_hours",
      startsOn: "2026-12-24",
      endsOn: "2026-12-26",
      services: { version: 1, services: [] },
      source: "manual",
    };
    expect(findReopenable(config({ dateExceptions: [sh] }), want)).toEqual({
      error: expect.stringMatching(/Special hours can't be removed from the chat/),
    });
  });

  it("refuses a repeating block", () => {
    const cfg = config({
      availabilityBlocks: [
        {
          id: "b-rep",
          targetKind: "venue",
          startsOn: "2026-12-24",
          endsOn: "2026-12-26",
          repeatWeekdays: [4],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    });
    expect(findReopenable(cfg, want)).toEqual({
      error: expect.stringMatching(/repeats/),
    });
  });

  it("produces stable read tokens that change on mutation", () => {
    const t1: ClosureTargetV2 = { kind: "exception", exception: closedExc };
    const t2: ClosureTargetV2 = { kind: "exception", exception: { ...closedExc, staffNote: "x" } };
    expect(closureReadToken(t1)).toBe(
      closureReadToken({ kind: "exception", exception: { ...closedExc } })
    );
    expect(closureReadToken(t1)).not.toBe(closureReadToken(t2));
  });
});

describe("checkHours", () => {
  it("reads normal same-day hours", () => {
    expect(checkHours({ opensAt: "17:00", lastSeating: "21:00", closesAt: "23:00" })).toEqual({
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1380,
    });
  });

  it("wraps a close after midnight onto the two-day scale", () => {
    expect(checkHours({ opensAt: "17:00", lastSeating: "00:30", closesAt: "01:00" })).toEqual({
      opensAt: 1020,
      lastSeatingAt: 1470,
      closesAt: 1500,
    });
  });

  it("refuses closing at the same time as opening", () => {
    expect(checkHours({ opensAt: "17:00", lastSeating: "17:00", closesAt: "17:00" })).toEqual({
      error: expect.stringMatching(/opening and closing/),
    });
  });

  it("refuses a last seating after the close", () => {
    expect(checkHours({ opensAt: "17:00", lastSeating: "23:30", closesAt: "23:00" })).toEqual({
      error: expect.stringMatching(/last seating/),
    });
  });
});
