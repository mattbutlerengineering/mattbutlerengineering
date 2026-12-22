import { describe, expect, it } from "vitest";
import {
  AVAILABILITY_BLOCK_SOURCES,
  AVAILABILITY_BLOCK_TARGETS,
  AvailabilityBlockSchema,
  AvailabilityBlockSourceSchema,
  AvailabilityBlockTableSchema,
  AvailabilityBlockTargetSchema,
  AvailabilityConfigV2Schema,
  BlockWindowV2Schema,
  DATE_EXCEPTION_KINDS,
  DATE_EXCEPTION_SOURCES,
  DateExceptionKindSchema,
  DateExceptionSchema,
  DateExceptionServicesPayloadV2Schema,
  DateExceptionSourceSchema,
  SeatingV2Schema,
  ServiceRulesV2Schema,
  WeeklyScheduleSchema,
  WeeklyScheduleServiceSchema,
} from "./availability-config-v2.js";

const DINNER_MON = {
  id: "wss-dinner-mon",
  weeklyScheduleId: "ws-default",
  venueServiceId: "vs-dinner",
  weekday: 1,
  opensAt: 1020,
  lastSeatingAt: 1260,
  closesAt: 1380,
  seating: { version: 1 as const, interval: 15 },
  bookingTypes: ["online", "phone"] as const,
  rules: { version: 1 as const, pacing: { covers: 24, windowMinutes: 30 }, bufferMinutes: 15 },
};

const VALID_V2_CONFIG = {
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  weeklySchedules: [
    { id: "ws-default", name: "Regular", isDefault: true },
    { id: "ws-summer", name: "Summer", isDefault: false },
  ],
  weeklyScheduleServices: [DINNER_MON],
  dateExceptions: [
    {
      id: "de-xmas",
      kind: "closed" as const,
      startsOn: "2027-12-25",
      endsOn: "2027-12-25",
      source: "holiday" as const,
      holidayKey: "christmas_day",
      guestMessage: "Closed for Christmas Day.",
    },
    {
      id: "de-summer",
      kind: "use_schedule" as const,
      startsOn: "2027-06-01",
      endsOn: "2027-08-31",
      scheduleId: "ws-summer",
    },
  ],
  availabilityBlocks: [
    {
      id: "ab-patio",
      targetKind: "section" as const,
      sectionId: "sec-patio",
      startsOn: "2027-07-01",
      endsOn: null,
      repeatWeekdays: [1, 2],
      excludedDates: ["2027-07-05"],
      window: { version: 1 as const, from: 1020, to: 1200 },
      source: "manual" as const,
    },
    {
      id: "ab-t4",
      targetKind: "table" as const,
      tableIds: ["tbl-4"],
      startsOn: "2027-07-10",
      endsOn: "2027-07-10",
    },
  ],
  availabilityBlockTables: [{ blockId: "ab-t4", tableId: "tbl-4" }],
};

describe("V2 enum schemas", () => {
  it("exports the exact ADR-041 enum vocabularies", () => {
    expect(DATE_EXCEPTION_KINDS).toEqual(["closed", "different_hours", "use_schedule"]);
    expect(DATE_EXCEPTION_SOURCES).toEqual(["manual", "holiday", "tonight"]);
    expect(AVAILABILITY_BLOCK_TARGETS).toEqual(["venue", "service", "channel", "section", "table"]);
    expect(AVAILABILITY_BLOCK_SOURCES).toEqual(["manual", "holiday", "tonight", "pause"]);

    expect(DateExceptionKindSchema.safeParse("different_hours").success).toBe(true);
    expect(DateExceptionKindSchema.safeParse("special_hours").success).toBe(false);
    expect(DateExceptionSourceSchema.safeParse("tonight").success).toBe(true);
    expect(DateExceptionSourceSchema.safeParse("pause").success).toBe(false);
    expect(AvailabilityBlockTargetSchema.safeParse("section").success).toBe(true);
    expect(AvailabilityBlockTargetSchema.safeParse("tables").success).toBe(false);
    expect(AvailabilityBlockSourceSchema.safeParse("pause").success).toBe(true);
    expect(AvailabilityBlockSourceSchema.safeParse("auto").success).toBe(false);
  });
});

describe("SeatingV2Schema & BlockWindowV2Schema", () => {
  it("accepts interval and fixed seating payloads and rejects unknown versions", () => {
    expect(SeatingV2Schema.safeParse({ version: 1, interval: 15 }).success).toBe(true);
    expect(SeatingV2Schema.safeParse({ version: 1, fixed: [1080, 1245] }).success).toBe(true);
    expect(SeatingV2Schema.safeParse({ version: 2, interval: 15 }).success).toBe(false);
    expect(SeatingV2Schema.safeParse({ version: 1, interval: 0 }).success).toBe(false);
    expect(SeatingV2Schema.safeParse({ version: 1, fixed: [] }).success).toBe(false);
  });

  it("accepts past-midnight block windows and rejects unknown versions or out-of-range minutes", () => {
    expect(BlockWindowV2Schema.safeParse({ version: 1, from: 1320, to: 1560 }).success).toBe(true);
    expect(BlockWindowV2Schema.safeParse({ version: 1, from: 0, to: 2880 }).success).toBe(true);
    expect(BlockWindowV2Schema.safeParse({ version: 2, from: 1020, to: 1200 }).success).toBe(false);
    expect(BlockWindowV2Schema.safeParse({ version: 1, from: -1, to: 1200 }).success).toBe(false);
    expect(BlockWindowV2Schema.safeParse({ version: 1, from: 0, to: 2881 }).success).toBe(false);
  });
});

describe("ServiceRulesV2Schema", () => {
  it("accepts empty {}, pacing, and #10482 bufferMinutes across 0..120", () => {
    expect(ServiceRulesV2Schema.safeParse({}).success).toBe(true);
    expect(ServiceRulesV2Schema.safeParse({ version: 1, bufferMinutes: 0 }).success).toBe(true);
    expect(ServiceRulesV2Schema.safeParse({ version: 1, bufferMinutes: 120 }).success).toBe(true);
    expect(
      ServiceRulesV2Schema.safeParse({
        version: 1,
        pacing: { covers: 16, windowMinutes: 30 },
        bufferMinutes: 15,
      }).success
    ).toBe(true);
  });

  it("accepts valid partyRange and durationRules (#12842)", () => {
    const parsed = ServiceRulesV2Schema.safeParse({
      version: 1,
      partyRange: { min: 2, max: 6 },
      durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 90 }],
    });
    expect(parsed.success).toBe(true);
    expect(ServiceRulesV2Schema.safeParse({ partyRange: { min: 1 } }).success).toBe(true);
    expect(ServiceRulesV2Schema.safeParse({ partyRange: { max: 8 } }).success).toBe(true);
    expect(ServiceRulesV2Schema.safeParse({ durationRules: [] }).success).toBe(true);
    expect(
      ServiceRulesV2Schema.safeParse({
        durationRules: Array.from({ length: 20 }, (_, i) => ({
          minPartySize: i + 1,
          maxPartySize: i + 1,
          durationMinutes: 90,
        })),
      }).success
    ).toBe(true);
  });

  it.each([
    ["bufferMinutes < 0", { version: 1, bufferMinutes: -1 }],
    ["bufferMinutes > 120", { version: 1, bufferMinutes: 121 }],
    ["fractional bufferMinutes", { version: 1, bufferMinutes: 12.5 }],
    ["unknown JSONB version", { version: 2, bufferMinutes: 15 }],
    ["pacing.covers < 1", { version: 1, pacing: { covers: 0, windowMinutes: 30 } }],
    ["partyRange min > max", { version: 1, partyRange: { min: 5, max: 2 } }],
    ["partyRange min < 1", { version: 1, partyRange: { min: 0, max: 4 } }],
    [
      "durationRules minPartySize > maxPartySize",
      { version: 1, durationRules: [{ minPartySize: 6, maxPartySize: 4, durationMinutes: 90 }] },
    ],
    [
      "durationRules durationMinutes > 480",
      { version: 1, durationRules: [{ minPartySize: 1, maxPartySize: 4, durationMinutes: 500 }] },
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
    ["unknown property", { version: 1, turnMinutes: 90 }],
  ])("rejects %s", (_label, input) => {
    expect(ServiceRulesV2Schema.safeParse(input).success).toBe(false);
  });
});

describe("WeeklyScheduleSchema & WeeklyScheduleServiceSchema", () => {
  it("accepts valid weekly schedules and per-weekday service rows", () => {
    expect(
      WeeklyScheduleSchema.safeParse({ id: "ws-1", name: "Default", isDefault: true }).success
    ).toBe(true);
    expect(WeeklyScheduleServiceSchema.safeParse(DINNER_MON).success).toBe(true);
    expect(
      WeeklyScheduleServiceSchema.safeParse({ ...DINNER_MON, weekday: 0, closesAt: 1560 }).success
    ).toBe(true);
    expect(WeeklyScheduleServiceSchema.safeParse({ ...DINNER_MON, weekday: 6 }).success).toBe(true);
  });

  it("rejects weekday outside 0..6, invalid opensAt, or invalid rules", () => {
    expect(WeeklyScheduleServiceSchema.safeParse({ ...DINNER_MON, weekday: -1 }).success).toBe(
      false
    );
    expect(WeeklyScheduleServiceSchema.safeParse({ ...DINNER_MON, weekday: 7 }).success).toBe(
      false
    );
    expect(WeeklyScheduleServiceSchema.safeParse({ ...DINNER_MON, opensAt: 1440 }).success).toBe(
      false
    );
    expect(
      WeeklyScheduleServiceSchema.safeParse({
        ...DINNER_MON,
        rules: { version: 1, bufferMinutes: 121 },
      }).success
    ).toBe(false);
    expect(
      WeeklyScheduleServiceSchema.safeParse({
        ...DINNER_MON,
        seating: { version: 9, interval: 15 },
      }).success
    ).toBe(false);
  });
});

describe("DateExceptionSchema", () => {
  it("accepts valid closed, different_hours (with services or pacingCap-only), and use_schedule rows", () => {
    expect(
      DateExceptionSchema.safeParse({
        id: "de-1",
        kind: "closed",
        startsOn: "2027-12-25",
        endsOn: "2027-12-25",
        guestMessage: "x".repeat(200),
      }).success
    ).toBe(true);

    expect(
      DateExceptionSchema.safeParse({
        id: "de-2",
        kind: "different_hours",
        startsOn: "2027-12-24",
        endsOn: "2027-12-24",
        services: {
          version: 1,
          services: [
            {
              venueServiceId: "vs-dinner",
              opensAt: 960,
              lastSeatingAt: 1140,
              closesAt: 1260,
              seating: { version: 1, interval: 30 },
              bookingTypes: ["online"],
              rules: { version: 1, bufferMinutes: 20, pacing: { covers: 10, windowMinutes: 15 } },
            },
          ],
        },
        bookingOpensAt: "2027-11-01T14:00:00.000Z",
      }).success
    ).toBe(true);

    // Tonight pacing-only overlay (services: null)
    expect(
      DateExceptionSchema.safeParse({
        id: "de-3",
        kind: "different_hours",
        startsOn: "2027-07-04",
        endsOn: "2027-07-04",
        services: null,
        pacingCap: 12,
        source: "tonight",
        expiresAt: "2027-07-05T04:00:00.000Z",
      }).success
    ).toBe(true);

    // Open-ended future regular-hours switch
    expect(
      DateExceptionSchema.safeParse({
        id: "de-4",
        kind: "use_schedule",
        startsOn: "2027-09-01",
        endsOn: null,
        scheduleId: "ws-fall",
      }).success
    ).toBe(true);
  });

  it("rejects pacingCap < 1, guestMessage > 200 chars, unknown services version, or missing required fields", () => {
    expect(
      DateExceptionSchema.safeParse({
        id: "de-bad-cap",
        kind: "different_hours",
        startsOn: "2027-07-04",
        endsOn: "2027-07-04",
        services: null,
        pacingCap: 0,
      }).success
    ).toBe(false);

    expect(
      DateExceptionSchema.safeParse({
        id: "de-neg-cap",
        kind: "different_hours",
        startsOn: "2027-07-04",
        endsOn: "2027-07-04",
        services: null,
        pacingCap: -2,
      }).success
    ).toBe(false);

    expect(
      DateExceptionSchema.safeParse({
        id: "de-long-msg",
        kind: "closed",
        startsOn: "2027-12-25",
        endsOn: "2027-12-25",
        guestMessage: "x".repeat(201),
      }).success
    ).toBe(false);

    expect(
      DateExceptionServicesPayloadV2Schema.safeParse({ version: 2, services: [] }).success
    ).toBe(false);

    expect(
      DateExceptionSchema.safeParse({
        id: "de-bad-svc-ver",
        kind: "different_hours",
        startsOn: "2027-12-24",
        endsOn: "2027-12-24",
        services: { version: 2, services: [] },
      }).success
    ).toBe(false);

    expect(
      DateExceptionSchema.safeParse({
        id: "de-open-closed",
        kind: "closed",
        startsOn: "2027-12-25",
        endsOn: null,
      }).success
    ).toBe(false);

    expect(
      DateExceptionSchema.safeParse({
        id: "de-no-sched",
        kind: "use_schedule",
        startsOn: "2027-06-01",
      }).success
    ).toBe(false);
  });
});

describe("AvailabilityBlockSchema & AvailabilityBlockTableSchema", () => {
  it("accepts all five target kinds with valid options", () => {
    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-1",
        targetKind: "venue",
        startsOn: "2027-07-04",
        endsOn: null,
        window: { version: 1, from: 1200, to: 1440 },
        source: "tonight",
        expiresAt: "2027-07-05T04:00:00.000Z",
      }).success
    ).toBe(true);

    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-2",
        targetKind: "service",
        venueServiceId: "vs-dinner",
        startsOn: "2027-07-04",
        endsOn: "2027-07-04",
      }).success
    ).toBe(true);

    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-3",
        targetKind: "channel",
        channels: ["online"],
        startsOn: "2027-07-04",
        endsOn: null,
        source: "pause",
      }).success
    ).toBe(true);

    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-4",
        targetKind: "section",
        sectionId: "sec-patio",
        startsOn: "2027-07-01",
        endsOn: "2027-07-31",
        repeatWeekdays: [0, 6],
        excludedDates: ["2027-07-04"],
      }).success
    ).toBe(true);

    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-5",
        targetKind: "table",
        tableIds: ["tbl-1", "tbl-2"],
        startsOn: "2027-07-04",
        endsOn: "2027-07-04",
      }).success
    ).toBe(true);

    expect(
      AvailabilityBlockTableSchema.safeParse({ blockId: "ab-5", tableId: "tbl-1" }).success
    ).toBe(true);
  });

  it("rejects out-of-range repeatWeekdays, unknown window version, guestMessage > 200, and empty channels", () => {
    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-bad-wd",
        targetKind: "venue",
        startsOn: "2027-07-01",
        repeatWeekdays: [7],
      }).success
    ).toBe(false);

    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-bad-win",
        targetKind: "venue",
        startsOn: "2027-07-01",
        window: { version: 3, from: 1020, to: 1200 },
      }).success
    ).toBe(false);

    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-bad-msg",
        targetKind: "venue",
        startsOn: "2027-07-01",
        guestMessage: "x".repeat(201),
      }).success
    ).toBe(false);

    expect(
      AvailabilityBlockSchema.safeParse({
        id: "ab-empty-ch",
        targetKind: "channel",
        channels: [],
        startsOn: "2027-07-01",
      }).success
    ).toBe(false);
  });
});

describe("AvailabilityConfigV2Schema", () => {
  it("accepts a complete V2 venue configuration", () => {
    const parsed = AvailabilityConfigV2Schema.safeParse(VALID_V2_CONFIG);
    expect(parsed.success).toBe(true);
  });

  it("reports nested validation errors at their field path", () => {
    const result = AvailabilityConfigV2Schema.safeParse({
      ...VALID_V2_CONFIG,
      weeklyScheduleServices: [{ ...DINNER_MON, rules: { version: 1, bufferMinutes: 150 } }],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((i) => i.path)).toContainEqual([
      "weeklyScheduleServices",
      0,
      "rules",
      "bufferMinutes",
    ]);
  });
});
