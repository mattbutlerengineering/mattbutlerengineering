import { describe, expect, it, vi } from "vitest";
import { resolveDayV2 } from "@mbe/availability";
import type { AvailabilityConfigV2 } from "@mbe/types";
import {
  findStrandedReservationsV2,
  strandReasonV2,
  summarizeDayV2,
} from "./availability-config-checks.js";
import { futureBookings } from "./availability-config-shared.js";

const TZ = "America/Los_Angeles";

const CONFIG: AvailabilityConfigV2 = {
  venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "ws-1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: "ws-1",
    venueServiceId: "vs-dinner",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1260,
    closesAt: 1320,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online", "phone"],
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const closedOn = (date: string): AvailabilityConfigV2 => ({
  ...CONFIG,
  availabilityBlocks: [
    {
      id: "blk-c",
      targetKind: "venue",
      startsOn: date,
      endsOn: date,
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual",
    },
  ],
});

// 2026-11-06 19:00 in Los Angeles (PST, UTC-8).
const BOOKING = {
  id: "res-1",
  tableId: "t-1",
  startTime: new Date("2026-11-07T03:00:00.000Z"),
  partySize: 2,
};

describe("findStrandedReservationsV2", () => {
  it("reports a booking the change closes", () => {
    const stranded = findStrandedReservationsV2(
      { timezone: TZ, config: CONFIG },
      { timezone: TZ, config: closedOn("2026-11-06") },
      [BOOKING]
    );

    expect(stranded).toEqual([
      { id: "res-1", startTime: "2026-11-07T03:00:00.000Z", partySize: 2, reason: "closed" },
    ]);
  });

  it("names the guest and the service date, so a refusal can list and link each booking", () => {
    const stranded = findStrandedReservationsV2(
      { timezone: TZ, config: CONFIG },
      { timezone: TZ, config: closedOn("2026-11-06") },
      [{ ...BOOKING, guestName: "Okafor", date: new Date("2026-11-06T00:00:00.000Z") }]
    );

    expect(stranded).toEqual([
      {
        id: "res-1",
        startTime: "2026-11-07T03:00:00.000Z",
        partySize: 2,
        reason: "closed",
        guestName: "Okafor",
        serviceDate: "2026-11-06",
      },
    ]);
  });

  it("reports a booking on a table the change blocks, though the snapshot lists no tables", () => {
    const blocked: AvailabilityConfigV2 = {
      ...CONFIG,
      availabilityBlocks: [
        {
          id: "blk-t",
          targetKind: "table",
          tableIds: ["t-1"],
          startsOn: "2026-11-06",
          endsOn: "2026-11-06",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    };

    const stranded = findStrandedReservationsV2(
      { timezone: TZ, config: CONFIG },
      { timezone: TZ, config: blocked },
      [BOOKING]
    );

    expect(stranded.map((s) => s.reason)).toEqual(["table_blocked"]);
  });

  it("reports a booking left outside shortened hours", () => {
    const shortened: AvailabilityConfigV2 = {
      ...CONFIG,
      weeklyScheduleServices: CONFIG.weeklyScheduleServices.map((s) => ({
        ...s,
        lastSeatingAt: 1080,
        closesAt: 1110,
      })),
    };

    const stranded = findStrandedReservationsV2(
      { timezone: TZ, config: CONFIG },
      { timezone: TZ, config: shortened },
      [BOOKING]
    );

    expect(stranded.map((s) => s.reason)).toEqual(["outside_service"]);
  });

  it("reports a past-midnight booking against the service day it belongs to", () => {
    // Dinner runs 17:00 – 02:00; 00:30 on Sat 7 Nov is Friday's service day.
    const late: AvailabilityConfigV2 = {
      ...CONFIG,
      weeklyScheduleServices: CONFIG.weeklyScheduleServices.map((s) => ({
        ...s,
        lastSeatingAt: 1530,
        closesAt: 1560,
      })),
    };
    const booking = { ...BOOKING, startTime: new Date("2026-11-07T08:30:00.000Z") };

    const stranded = findStrandedReservationsV2(
      { timezone: TZ, config: late },
      {
        timezone: TZ,
        config: { ...late, availabilityBlocks: closedOn("2026-11-06").availabilityBlocks },
      },
      [booking]
    );

    expect(stranded.map((s) => s.reason)).toEqual(["closed"]);
  });

  it("ignores a booking that was already outside service before the change", () => {
    const closed = { timezone: TZ, config: closedOn("2026-11-06") };
    expect(findStrandedReservationsV2(closed, closed, [BOOKING])).toEqual([]);
  });

  it("ignores a booking the change leaves bookable", () => {
    const later: AvailabilityConfigV2 = {
      ...CONFIG,
      weeklyScheduleServices: CONFIG.weeklyScheduleServices.map((s) => ({
        ...s,
        closesAt: 1380,
      })),
    };
    expect(
      findStrandedReservationsV2(
        { timezone: TZ, config: CONFIG },
        { timezone: TZ, config: later },
        [BOOKING]
      )
    ).toEqual([]);
  });

  it("reports a combination booking when a change blocks a secondary member table", () => {
    const blockedSecondary: AvailabilityConfigV2 = {
      ...CONFIG,
      availabilityBlocks: [
        {
          id: "blk-t2",
          targetKind: "table",
          tableIds: ["t-2"],
          startsOn: "2026-11-06",
          endsOn: "2026-11-06",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    };
    const comboBooking = { ...BOOKING, tableId: "t-1", occupiedTableIds: ["t-1", "t-2"] };

    expect(strandReasonV2({ timezone: TZ, config: blockedSecondary }, comboBooking)).toBe(
      "table_blocked"
    );
    const stranded = findStrandedReservationsV2(
      { timezone: TZ, config: CONFIG },
      { timezone: TZ, config: blockedSecondary },
      [comboBooking]
    );
    expect(stranded.map((s) => s.reason)).toEqual(["table_blocked"]);
  });

  it("ignores a combination booking whose secondary member table was already blocked before the change", () => {
    const blockedSecondary: AvailabilityConfigV2 = {
      ...CONFIG,
      availabilityBlocks: [
        {
          id: "blk-t2",
          targetKind: "table",
          tableIds: ["t-2"],
          startsOn: "2026-11-06",
          endsOn: "2026-11-06",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    };
    const comboBooking = { ...BOOKING, tableId: "t-1", occupiedTableIds: ["t-1", "t-2"] };

    expect(
      findStrandedReservationsV2(
        { timezone: TZ, config: blockedSecondary },
        { timezone: TZ, config: blockedSecondary },
        [comboBooking]
      )
    ).toEqual([]);
  });
});

describe("futureBookings", () => {
  it("selects combination members and returns occupiedTableIds", async () => {
    const findMany = vi.fn().mockResolvedValueOnce([
      {
        id: "res-combo",
        tableId: "t-1",
        startTime: new Date("2026-11-07T03:00:00.000Z"),
        partySize: 6,
        date: new Date("2026-11-06T00:00:00.000Z"),
        guestName: "Rivera",
        combination: { members: [{ tableId: "t-1" }, { tableId: "t-2" }] },
      },
    ]);

    const result = await futureBookings(
      { reservation: { findMany } } as never,
      "venue-1",
      "2026-11-06",
      new Date("2026-11-06T12:00:00.000Z")
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          combination: { select: { members: { select: { tableId: true } } } },
        }),
      })
    );
    expect(result).toEqual([
      {
        id: "res-combo",
        tableId: "t-1",
        startTime: new Date("2026-11-07T03:00:00.000Z"),
        partySize: 6,
        date: new Date("2026-11-06T00:00:00.000Z"),
        guestName: "Rivera",
        occupiedTableIds: ["t-1", "t-2"],
      },
    ]);
  });
});

describe("summarizeDayV2", () => {
  it("labels a regular day with its schedule name", () => {
    const day = resolveDayV2({ timezone: TZ, config: CONFIG }, "2026-11-06");
    expect(summarizeDayV2(CONFIG, day)).toMatchObject({
      serviceDate: "2026-11-06",
      label: "Regular",
      serviceCount: 1,
      closures: [],
      services: [
        {
          venueServiceId: "vs-dinner",
          name: "Dinner",
          opensAt: 1020,
          lastSeatingAt: 1260,
          closesAt: 1320,
        },
      ],
    });
  });

  it("names the service a service block is for, so a client can tell which one it closes", () => {
    const config: AvailabilityConfigV2 = {
      ...CONFIG,
      availabilityBlocks: [
        {
          id: "blk-s",
          targetKind: "service",
          venueServiceId: "vs-dinner",
          startsOn: "2026-11-06",
          endsOn: "2026-11-06",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    };
    const day = resolveDayV2({ timezone: TZ, config }, "2026-11-06");
    expect(summarizeDayV2(config, day).closures).toEqual([
      expect.objectContaining({
        ruleId: "blk-s",
        targetKind: "service",
        venueServiceId: "vs-dinner",
      }),
    ]);
  });

  it("labels a whole-day closure Closed, keeps its band and returns no services", () => {
    const config = closedOn("2026-11-06");
    const day = resolveDayV2({ timezone: TZ, config }, "2026-11-06");
    expect(summarizeDayV2(config, day)).toMatchObject({
      label: "Closed",
      closures: [{ ruleId: "blk-c", targetKind: "venue", from: 0, to: 2880 }],
      services: [],
    });
  });

  it("names the paused channels of a channel block and omits them elsewhere", () => {
    const config: AvailabilityConfigV2 = {
      ...CONFIG,
      availabilityBlocks: [
        {
          id: "blk-b",
          targetKind: "channel",
          channels: ["online"],
          startsOn: "2026-11-06",
          endsOn: "2026-11-06",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
        {
          id: "blk-v",
          targetKind: "venue",
          startsOn: "2026-11-06",
          endsOn: "2026-11-06",
          repeatWeekdays: [],
          excludedDates: [],
          window: null,
          source: "manual",
        },
      ],
    };
    const day = resolveDayV2({ timezone: TZ, config }, "2026-11-06");
    const { closures } = summarizeDayV2(config, day);
    expect(closures.find((c) => c.ruleId === "blk-b")?.bookingTypes).toEqual(["online"]);
    expect(closures.find((c) => c.ruleId === "blk-v")).not.toHaveProperty("bookingTypes");
  });

  it("labels special hours", () => {
    const closedSpecial: AvailabilityConfigV2 = {
      ...CONFIG,
      dateExceptions: [
        {
          id: "exc-s",
          kind: "different_hours",
          startsOn: "2026-11-06",
          endsOn: "2026-11-06",
          services: { version: 1, services: [] },
          source: "manual",
        },
      ],
    };
    const day = resolveDayV2({ timezone: TZ, config: closedSpecial }, "2026-11-06");
    expect(summarizeDayV2(closedSpecial, day).label).toBe("Closed");

    const open: AvailabilityConfigV2 = {
      ...CONFIG,
      dateExceptions: [
        {
          id: "exc-s",
          kind: "different_hours",
          startsOn: "2026-11-06",
          endsOn: "2026-11-06",
          services: {
            version: 1,
            services: [
              {
                venueServiceId: "vs-dinner",
                opensAt: 1080,
                lastSeatingAt: 1200,
                closesAt: 1260,
                seating: { version: 1, interval: 15 },
                bookingTypes: ["online"],
              },
            ],
          },
          source: "manual",
        },
      ],
    };
    const openDay = resolveDayV2({ timezone: TZ, config: open }, "2026-11-06");
    expect(summarizeDayV2(open, openDay).label).toBe("Special hours");
  });

  it("keeps a schedule named 'Closed' its own services, not the closed-day empty list", () => {
    const config: AvailabilityConfigV2 = {
      ...CONFIG,
      weeklySchedules: [{ id: "ws-1", name: "Closed", isDefault: true }],
    };
    const day = resolveDayV2({ timezone: TZ, config }, "2026-11-06");
    const result = summarizeDayV2(config, day);
    expect(result.label).toBe("Closed");
    expect(result.services).toEqual([
      {
        venueServiceId: "vs-dinner",
        name: "Dinner",
        opensAt: 1020,
        lastSeatingAt: 1260,
        closesAt: 1320,
      },
    ]);
  });
});
