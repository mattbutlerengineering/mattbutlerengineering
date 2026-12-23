import { describe, expect, it } from "vitest";
import {
  AvailabilityBlockSchema,
  AvailabilityConfigSchema,
  AvailabilityConfigV2Schema,
  BlockWindowV2Schema,
  DateExceptionSchema,
  SeatingSchema,
  ServiceRulesSchema,
  WeeklyScheduleSchema,
  WeeklyScheduleServiceSchema,
  WindowSchema,
} from "./availability-config.js";

const DINNER_SVC = {
  id: "wss-dinner-fri",
  weeklyScheduleId: "ws-default",
  venueServiceId: "vs-dinner",
  weekday: 5,
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1380,
  seating: { version: 1, interval: 15 },
  bookingTypes: ["online", "phone"],
};

const VALID_CONFIG = {
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws-default", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [DINNER_SVC],
  dateExceptions: [
    {
      id: "de-xmas",
      kind: "closed",
      startsOn: "2026-12-25",
      endsOn: "2026-12-25",
      source: "manual",
    },
  ],
  availabilityBlocks: [
    {
      id: "ab-bar",
      targetKind: "section",
      sectionId: "sec-bar",
      startsOn: "2026-12-26",
      endsOn: "2026-12-26",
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

describe("WindowSchema / BlockWindowV2Schema", () => {
  it("accepts minutes past the service day's midnight, including past midnight", () => {
    expect(WindowSchema.safeParse({ version: 1, from: 1320, to: 1500 }).success).toBe(true);
    expect(BlockWindowV2Schema.safeParse({ version: 1, from: 1320, to: 1500 }).success).toBe(true);
  });

  it("rejects a minute beyond two days", () => {
    expect(WindowSchema.safeParse({ version: 1, from: 0, to: 2881 }).success).toBe(false);
  });
});

describe("WeeklyScheduleSchema & WeeklyScheduleServiceSchema", () => {
  it("accepts a default weekly schedule", () => {
    expect(
      WeeklyScheduleSchema.safeParse({ id: "ws-1", name: "Regular", isDefault: true }).success
    ).toBe(true);
  });

  it("accepts a service that runs past midnight", () => {
    expect(
      WeeklyScheduleServiceSchema.safeParse({
        ...DINNER_SVC,
        lastSeatingAt: 1440,
        closesAt: 1560,
      }).success
    ).toBe(true);
  });

  it("rejects weekday outside 0..6 and opening at or after 1440", () => {
    expect(WeeklyScheduleServiceSchema.safeParse({ ...DINNER_SVC, weekday: 7 }).success).toBe(
      false
    );
    expect(WeeklyScheduleServiceSchema.safeParse({ ...DINNER_SVC, opensAt: 1440 }).success).toBe(
      false
    );
  });

  it("rejects an unknown booking type", () => {
    expect(
      WeeklyScheduleServiceSchema.safeParse({ ...DINNER_SVC, bookingTypes: ["waitlist"] }).success
    ).toBe(false);
  });
});

describe("DateExceptionSchema", () => {
  it("accepts closed, different_hours, and use_schedule exceptions", () => {
    expect(
      DateExceptionSchema.safeParse({
        id: "de-1",
        kind: "closed",
        startsOn: "2026-12-25",
        endsOn: "2026-12-25",
      }).success
    ).toBe(true);
    expect(
      DateExceptionSchema.safeParse({
        id: "de-2",
        kind: "different_hours",
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
        services: null,
        pacingCap: 20,
        source: "tonight",
      }).success
    ).toBe(true);
    expect(
      DateExceptionSchema.safeParse({
        id: "de-3",
        kind: "use_schedule",
        startsOn: "2027-06-01",
        endsOn: null,
        scheduleId: "ws-summer",
      }).success
    ).toBe(true);
  });

  it("rejects a guest message over 200 characters", () => {
    expect(
      DateExceptionSchema.safeParse({
        id: "de-4",
        kind: "closed",
        startsOn: "2026-11-01",
        endsOn: "2026-11-01",
        guestMessage: "x".repeat(201),
      }).success
    ).toBe(false);
  });
});

describe("AvailabilityBlockSchema", () => {
  it("accepts all five target kinds", () => {
    const base = { id: "ab-1", startsOn: "2026-12-24" };
    expect(AvailabilityBlockSchema.safeParse({ ...base, targetKind: "venue" }).success).toBe(true);
    expect(
      AvailabilityBlockSchema.safeParse({
        ...base,
        targetKind: "service",
        venueServiceId: "vs-dinner",
      }).success
    ).toBe(true);
    expect(
      AvailabilityBlockSchema.safeParse({
        ...base,
        targetKind: "channel",
        channels: ["online"],
      }).success
    ).toBe(true);
    expect(
      AvailabilityBlockSchema.safeParse({
        ...base,
        targetKind: "section",
        sectionId: "sec-bar",
      }).success
    ).toBe(true);
    expect(
      AvailabilityBlockSchema.safeParse({
        ...base,
        targetKind: "table",
        tableIds: ["t-1"],
      }).success
    ).toBe(true);
  });

  it("rejects channel blocks with empty channels", () => {
    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-ch",
        targetKind: "channel",
        channels: [],
        startsOn: "2026-12-24",
      }).success
    ).toBe(false);
  });
});

describe("AvailabilityConfigSchema / AvailabilityConfigV2Schema", () => {
  it("accepts a whole folded configuration via both canonical and V2 names", () => {
    expect(AvailabilityConfigSchema.safeParse(VALID_CONFIG).success).toBe(true);
    expect(AvailabilityConfigV2Schema.safeParse(VALID_CONFIG).success).toBe(true);
  });

  it("reports an unknown payload version at its field path", () => {
    const result = AvailabilityConfigSchema.safeParse({
      ...VALID_CONFIG,
      weeklyScheduleServices: [{ ...DINNER_SVC, seating: { version: 9, interval: 15 } }],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path.slice(0, 3))).toContainEqual([
      "weeklyScheduleServices",
      0,
      "seating",
    ]);
  });
});

describe("ServiceRulesSchema", () => {
  it("reads a row with no rules, or the column's `{}` default, unchanged", () => {
    expect(WeeklyScheduleServiceSchema.parse(DINNER_SVC).rules).toBeUndefined();
    expect(WeeklyScheduleServiceSchema.parse({ ...DINNER_SVC, rules: {} }).rules).toEqual({});
  });

  it("accepts pacing, bufferMinutes, partyRange, and durationRules", () => {
    const rules = {
      version: 1,
      pacing: { covers: 20, windowMinutes: 30 },
      bufferMinutes: 15,
      partyRange: { min: 2, max: 6 },
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 90 }],
    };
    expect(ServiceRulesSchema.safeParse(rules).success).toBe(true);
  });

  it("rejects inverted partyRange and bufferMinutes over 120", () => {
    expect(ServiceRulesSchema.safeParse({ partyRange: { min: 6, max: 2 } }).success).toBe(false);
    expect(ServiceRulesSchema.safeParse({ bufferMinutes: 121 }).success).toBe(false);
  });
});
