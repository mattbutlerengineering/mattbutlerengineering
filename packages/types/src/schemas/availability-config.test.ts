import { describe, expect, it } from "vitest";
import {
  AvailabilityConfigSchema,
  DayHoursSchema,
  DateRuleSchema,
  ScheduleAssignmentSchema,
  ScheduleServiceSchema,
  SeatingSchema,
  ServiceRulesSchema,
  TonightPayloadSchema,
  WindowSchema,
} from "./availability-config.js";

const DINNER = {
  id: "ss-dinner",
  scheduleId: "sch-regular",
  venueServiceId: "vs-dinner",
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1380,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
};

const VALID_CONFIG = {
  schedules: [{ id: "sch-regular", name: "Regular", kind: "regular", isRegular: true }],
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  scheduleServices: [DINNER],
  assignments: [
    { id: "as-1", scheduleId: "sch-regular", weekdays: [0, 1, 2, 3, 4, 5, 6], precedence: 0 },
  ],
  dateRules: [
    {
      id: "dr-xmas",
      kind: "closure",
      targetKind: "venue",
      startsOn: "2026-12-25",
      endsOn: "2026-12-25",
    },
  ],
};

describe("SeatingSchema", () => {
  it("accepts an interval and a fixed list of seating times", () => {
    expect(SeatingSchema.safeParse({ version: 1, interval: 15 }).success).toBe(true);
    expect(SeatingSchema.safeParse({ version: 1, fixed: [1080, 1245] }).success).toBe(true);
  });

  it("rejects an unknown payload version", () => {
    expect(SeatingSchema.safeParse({ version: 2, interval: 15 }).success).toBe(false);
  });

  it("rejects a zero interval and an empty fixed list", () => {
    expect(SeatingSchema.safeParse({ version: 1, interval: 0 }).success).toBe(false);
    expect(SeatingSchema.safeParse({ version: 1, fixed: [] }).success).toBe(false);
  });
});

describe("WindowSchema", () => {
  it("accepts minutes past the service day's midnight, including past midnight", () => {
    expect(WindowSchema.safeParse({ version: 1, from: 1320, to: 1500 }).success).toBe(true);
  });

  it("rejects a minute beyond two days", () => {
    expect(WindowSchema.safeParse({ version: 1, from: 0, to: 2881 }).success).toBe(false);
  });
});

describe("TonightPayloadSchema", () => {
  it("accepts each Tonight change", () => {
    expect(TonightPayloadSchema.safeParse({ version: 1, pacing: { covers: 20 } }).success).toBe(
      true
    );
    expect(TonightPayloadSchema.safeParse({ version: 1, closeAt: 1260 }).success).toBe(true);
    expect(
      TonightPayloadSchema.safeParse({ version: 1, stop: { from: 1140, to: 1200 } }).success
    ).toBe(true);
  });

  it("rejects an unknown payload version", () => {
    expect(TonightPayloadSchema.safeParse({ version: 3, closeAt: 1260 }).success).toBe(false);
  });
});

describe("ScheduleServiceSchema", () => {
  it("accepts a service that runs past midnight", () => {
    expect(
      ScheduleServiceSchema.safeParse({ ...DINNER, lastSeatingAt: 1440, closesAt: 1560 }).success
    ).toBe(true);
  });

  it("rejects an opening at or after the service day's end", () => {
    expect(ScheduleServiceSchema.safeParse({ ...DINNER, opensAt: 1440 }).success).toBe(false);
  });

  it("rejects an unknown booking type", () => {
    expect(ScheduleServiceSchema.safeParse({ ...DINNER, bookingTypes: ["waitlist"] }).success).toBe(
      false
    );
  });
});

describe("ScheduleAssignmentSchema", () => {
  it("rejects a weekday outside 0–6", () => {
    expect(
      ScheduleAssignmentSchema.safeParse({
        id: "as-1",
        scheduleId: "sch-regular",
        weekdays: [7],
        precedence: 0,
      }).success
    ).toBe(false);
  });

  it("rejects a malformed date", () => {
    expect(
      ScheduleAssignmentSchema.safeParse({
        id: "as-1",
        scheduleId: "sch-regular",
        weekdays: [1],
        startsOn: "2026-6-1",
        precedence: 0,
      }).success
    ).toBe(false);
  });
});

describe("DateRuleSchema", () => {
  it("requires a special-hours payload on a special_hours rule", () => {
    const rule = {
      id: "dr-1",
      kind: "special_hours",
      targetKind: "venue",
      startsOn: "2026-12-24",
    };
    expect(DateRuleSchema.safeParse(rule).success).toBe(false);
    expect(
      DateRuleSchema.safeParse({
        ...rule,
        payload: {
          version: 1,
          services: [
            {
              venueServiceId: "vs-dinner",
              opensAt: 960,
              lastSeatingAt: 1140,
              closesAt: 1260,
              seating: { version: 1, interval: 30 },
              bookingTypes: ["online"],
            },
          ],
        },
      }).success
    ).toBe(true);
  });

  it("requires the schedule on a use_schedule rule", () => {
    const rule = { id: "dr-2", kind: "use_schedule", targetKind: "venue", startsOn: "2026-07-01" };
    expect(DateRuleSchema.safeParse(rule).success).toBe(false);
    expect(DateRuleSchema.safeParse({ ...rule, useScheduleId: "sch-summer" }).success).toBe(true);
  });

  it("accepts an open-ended closure of online booking with a guest message", () => {
    expect(
      DateRuleSchema.safeParse({
        id: "dr-3",
        kind: "closure",
        targetKind: "booking",
        bookingTypes: ["online"],
        startsOn: "2026-11-01",
        endsOn: null,
        guestMessage: "Online booking is paused — call us.",
      }).success
    ).toBe(true);
  });

  it("carries the pause origin a Pause dialog closure is marked with, and refuses any other", () => {
    const closure = {
      id: "dr-5",
      kind: "closure",
      targetKind: "booking",
      bookingTypes: ["online"],
      startsOn: "2026-11-01",
      endsOn: "2026-11-03",
    };
    expect(DateRuleSchema.parse({ ...closure, origin: "pause" })).toMatchObject({
      origin: "pause",
    });
    expect(DateRuleSchema.parse(closure)).not.toHaveProperty("origin");
    expect(DateRuleSchema.safeParse({ ...closure, origin: "holiday" }).success).toBe(false);
  });

  it("rejects a guest message over 200 characters", () => {
    expect(
      DateRuleSchema.safeParse({
        id: "dr-4",
        kind: "closure",
        targetKind: "venue",
        startsOn: "2026-11-01",
        guestMessage: "x".repeat(201),
      }).success
    ).toBe(false);
  });

  it("rejects an unknown kind", () => {
    expect(
      DateRuleSchema.safeParse({
        id: "dr-5",
        kind: "holiday",
        targetKind: "venue",
        startsOn: "2026-11-01",
      }).success
    ).toBe(false);
  });

  it("keeps an optional sectionId on a closure and accepts its absence", () => {
    const rule = { id: "dr-1", kind: "closure", targetKind: "tables", startsOn: "2026-12-24" };
    expect(DateRuleSchema.parse(rule)).not.toHaveProperty("sectionId");
    expect(DateRuleSchema.parse({ ...rule, sectionId: "sec-bar" })).toMatchObject({
      sectionId: "sec-bar",
    });
    expect(DateRuleSchema.parse({ ...rule, sectionId: null })).toMatchObject({ sectionId: null });
  });
});

describe("AvailabilityConfigSchema", () => {
  it("accepts a whole venue configuration", () => {
    expect(AvailabilityConfigSchema.safeParse(VALID_CONFIG).success).toBe(true);
  });

  it("reports an unknown payload version at its field path", () => {
    const result = AvailabilityConfigSchema.safeParse({
      ...VALID_CONFIG,
      scheduleServices: [{ ...DINNER, seating: { version: 9, interval: 15 } }],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.slice(0, 3))).toContainEqual([
      "scheduleServices",
      0,
      "seating",
    ]);
  });
});

describe("ScheduleServiceSchema day scope", () => {
  const SET = {
    weekdays: [5, 6],
    opensAt: 1020,
    lastSeatingAt: 1320,
    closesAt: 1440,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online", "phone"],
  };

  it("reads a row without the two fields as no scope", () => {
    const row = ScheduleServiceSchema.parse(DINNER);
    expect(row.weekdays).toEqual([]);
    expect(row.dayHours).toEqual({ version: 1, sets: [] });
  });

  it("keeps a row's own days and hour sets", () => {
    const row = ScheduleServiceSchema.parse({
      ...DINNER,
      weekdays: [2, 3, 4],
      dayHours: { version: 1, sets: [SET] },
    });
    expect(row.weekdays).toEqual([2, 3, 4]);
    expect(row.dayHours.sets).toEqual([SET]);
  });

  it("rejects a dayHours version other than 1", () => {
    expect(DayHoursSchema.safeParse({ version: 2, sets: [] }).success).toBe(false);
    expect(
      ScheduleServiceSchema.safeParse({ ...DINNER, dayHours: { version: 2, sets: [] } }).success
    ).toBe(false);
  });

  it("rejects a set with no weekdays", () => {
    expect(DayHoursSchema.safeParse({ version: 1, sets: [{ ...SET, weekdays: [] }] }).success).toBe(
      false
    );
  });
});

describe("ServiceRulesSchema", () => {
  const DINNER = {
    id: "ss-1",
    scheduleId: "s-1",
    venueServiceId: "vs-1",
    opensAt: 1020,
    lastSeatingAt: 1320,
    closesAt: 1440,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online"],
  };

  it("reads a row with no rules, or the column's `{}` default, unchanged", () => {
    expect(ScheduleServiceSchema.parse(DINNER).rules).toBeUndefined();
    expect(ScheduleServiceSchema.parse({ ...DINNER, rules: {} }).rules).toEqual({});
  });

  it("keeps a service's pacing", () => {
    const rules = { version: 1, pacing: { covers: 12, windowMinutes: 30 } };
    expect(ScheduleServiceSchema.parse({ ...DINNER, rules }).rules).toEqual(rules);
  });

  it("keeps a service's buffer between seatings", () => {
    const rules = { version: 1, bufferMinutes: 15 };
    expect(ScheduleServiceSchema.parse({ ...DINNER, rules }).rules).toEqual(rules);
    expect(ServiceRulesSchema.safeParse({ bufferMinutes: 0 }).success).toBe(true);
  });

  it("keeps a service's partyRange and durationRules (#12842)", () => {
    const rules = {
      version: 1,
      partyRange: { min: 2, max: 6 },
      durationRules: [
        { minPartySize: 1, maxPartySize: 4, durationMinutes: 90 },
        { minPartySize: 5, maxPartySize: 6, durationMinutes: 120 },
      ],
    };
    expect(ScheduleServiceSchema.parse({ ...DINNER, rules }).rules).toEqual(rules);
    expect(ServiceRulesSchema.safeParse({ partyRange: { min: 2 } }).success).toBe(true);
    expect(ServiceRulesSchema.safeParse({ partyRange: { max: 4 } }).success).toBe(true);
    expect(ServiceRulesSchema.safeParse({ partyRange: {} }).success).toBe(true);
    expect(ServiceRulesSchema.safeParse({ durationRules: [] }).success).toBe(true);
    expect(
      ServiceRulesSchema.safeParse({
        durationRules: Array.from({ length: 20 }, (_, i) => ({
          minPartySize: i + 1,
          maxPartySize: i + 1,
          durationMinutes: 90,
        })),
      }).success
    ).toBe(true);
  });

  it.each([
    ["a negative buffer", { version: 1, bufferMinutes: -1 }],
    ["a buffer over the maximum", { version: 1, bufferMinutes: 121 }],
    ["a fractional buffer", { version: 1, bufferMinutes: 7.5 }],
    ["a later version", { version: 2 }],
    ["zero covers", { version: 1, pacing: { covers: 0, windowMinutes: 30 } }],
    ["a missing window", { version: 1, pacing: { covers: 4 } }],
    ["partyRange.min < 1", { version: 1, partyRange: { min: 0 } }],
    ["partyRange.max < 1", { version: 1, partyRange: { max: 0 } }],
    ["partyRange.min > partyRange.max", { version: 1, partyRange: { min: 6, max: 4 } }],
    ["fractional partyRange.min", { version: 1, partyRange: { min: 2.5 } }],
    ["unknown partyRange key", { version: 1, partyRange: { min: 2, extra: 3 } }],
    [
      "durationRules minPartySize > maxPartySize",
      { version: 1, durationRules: [{ minPartySize: 5, maxPartySize: 2, durationMinutes: 90 }] },
    ],
    [
      "durationRules durationMinutes < 1",
      { version: 1, durationRules: [{ minPartySize: 1, maxPartySize: 2, durationMinutes: 0 }] },
    ],
    [
      "durationRules durationMinutes > 480",
      { version: 1, durationRules: [{ minPartySize: 1, maxPartySize: 2, durationMinutes: 481 }] },
    ],
    [
      "durationRules fractional durationMinutes",
      { version: 1, durationRules: [{ minPartySize: 1, maxPartySize: 2, durationMinutes: 75.5 }] },
    ],
    [
      "durationRules exceeding MAX_DURATION_RULES (21 entries)",
      {
        version: 1,
        durationRules: Array.from({ length: 21 }, (_, i) => ({
          minPartySize: i + 1,
          maxPartySize: i + 1,
          durationMinutes: 90,
        })),
      },
    ],
    ["an unknown key", { version: 1, turnTimes: {} }],
  ])("rejects %s", (_name, rules) => {
    expect(ServiceRulesSchema.safeParse(rules).success).toBe(false);
  });
});
