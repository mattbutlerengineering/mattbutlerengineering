import { describe, expect, it } from "vitest";
import type { AvailabilityConfigV2 } from "@mbe/types";
import { computePreServiceNudges, type NudgeReservation } from "./pre-service-nudges.js";

// Every day: one Dinner service 17:00-23:00, pacing 20 covers per 60 minutes.
const config: AvailabilityConfigV2 = {
  venueServices: [{ id: "v1", name: "Dinner", position: 0 }],
  weeklySchedules: [{ id: "s1", name: "Regular", isDefault: true }],
  weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    id: `wss-${weekday}`,
    weeklyScheduleId: "s1",
    venueServiceId: "v1",
    weekday,
    opensAt: 1020,
    lastSeatingAt: 1320,
    closesAt: 1380,
    seating: { version: 1, interval: 15 },
    bookingTypes: ["online", "phone"],
    rules: { pacing: { covers: 20, windowMinutes: 60 } },
  })),
  dateExceptions: [],
  availabilityBlocks: [],
  availabilityBlockTables: [],
};

const BEFORE_SERVICE = new Date("2026-12-19T15:00:00.000Z");
const DURING_SERVICE = new Date("2026-12-19T18:00:00.000Z");
const KEY = "2026-12-19:v1";

function booking(over: Partial<NudgeReservation> = {}): NudgeReservation {
  return {
    startTime: "2026-12-19T18:00:00.000Z",
    partySize: 4,
    status: "CONFIRMED",
    guest: null,
    ...over,
  };
}

const quiet = {
  timezone: "UTC",
  config,
  reservations: [] as NudgeReservation[],
  soldOutItemCount: 0,
  suppressed: new Set<never>(),
  dismissed: new Set<never>(),
};

describe("computePreServiceNudges", () => {
  it("is quiet when nothing needs a heads-up", () => {
    expect(computePreServiceNudges({ ...quiet, now: BEFORE_SERVICE })).toEqual({
      serviceKey: KEY,
      nudges: [],
    });
  });

  it("returns an empty list with no service key during active service", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: DURING_SERVICE,
      reservations: [booking({ partySize: 30 })],
      soldOutItemCount: 5,
    });
    expect(result).toEqual({ serviceKey: null, nudges: [] });
  });

  it("flags covers over the pacing cap as overbooking, by the number over", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: BEFORE_SERVICE,
      reservations: [
        booking({ partySize: 12 }),
        booking({ startTime: "2026-12-19T18:30:00.000Z", partySize: 12 }),
      ],
    });
    expect(result.nudges).toEqual([
      {
        signal: "overbooking",
        serviceKey: KEY,
        count: 4,
        action: { kind: "pause_online_booking", path: "/availability?pause=1" },
      },
    ]);
  });

  it("adds up bookings less than a pacing window apart wherever the window starts", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: BEFORE_SERVICE,
      reservations: [
        booking({ startTime: "2026-12-19T18:00:00.000Z", partySize: 12 }),
        booking({ startTime: "2026-12-19T17:45:00.000Z", partySize: 12 }),
      ],
    });
    expect(result.nudges.map((n) => [n.signal, n.count])).toEqual([["overbooking", 4]]);
  });

  it("keeps bookings a whole pacing window apart separate", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: BEFORE_SERVICE,
      reservations: [
        booking({ startTime: "2026-12-19T17:00:00.000Z", partySize: 12 }),
        booking({ startTime: "2026-12-19T18:00:00.000Z", partySize: 12 }),
      ],
    });
    expect(result.nudges).toEqual([]);
  });

  it("measures the pacing window in elapsed time across a clock change", () => {
    // New York falls back at 02:00 on 2026-11-01: 01:45 EDT and 02:00 EST are 75 minutes apart.
    const lateNight: AvailabilityConfigV2 = {
      ...config,
      weeklyScheduleServices: config.weeklyScheduleServices.map((s) => ({
        ...s,
        closesAt: 1620,
        lastSeatingAt: 1560,
      })),
    };
    const result = computePreServiceNudges({
      ...quiet,
      timezone: "America/New_York",
      config: lateNight,
      now: new Date("2026-10-31T16:00:00.000Z"),
      reservations: [
        booking({ startTime: "2026-11-01T05:45:00.000Z", partySize: 12 }),
        booking({ startTime: "2026-11-01T07:00:00.000Z", partySize: 12 }),
      ],
    });
    expect(result).toEqual({ serviceKey: "2026-10-31:v1", nudges: [] });
  });

  it("ignores a later service's bookings while the next service is an earlier one", () => {
    const withLunch: AvailabilityConfigV2 = {
      ...config,
      venueServices: [...config.venueServices, { id: "v0", name: "Lunch", position: 1 }],
      weeklyScheduleServices: [
        ...config.weeklyScheduleServices,
        ...config.weeklyScheduleServices.map((s) => ({
          ...s,
          id: `lunch-${s.weekday}`,
          venueServiceId: "v0",
          opensAt: 660,
          lastSeatingAt: 780,
          closesAt: 840,
          rules: { pacing: { covers: 10, windowMinutes: 60 } },
        })),
      ],
    };
    const result = computePreServiceNudges({
      ...quiet,
      config: withLunch,
      now: new Date("2026-12-19T08:00:00.000Z"),
      reservations: [booking({ partySize: 16, guest: { tags: ["vip"] } })],
    });
    expect(result).toEqual({ serviceKey: "2026-12-19:v0", nudges: [] });
  });

  it("counts the after-midnight bookings of a service that runs past midnight", () => {
    const late: AvailabilityConfigV2 = {
      ...config,
      weeklyScheduleServices: config.weeklyScheduleServices.map((s) => ({
        ...s,
        closesAt: 1560,
      })),
    };
    const result = computePreServiceNudges({
      ...quiet,
      config: late,
      now: BEFORE_SERVICE,
      reservations: [booking({ startTime: "2026-12-20T00:30:00.000Z", partySize: 24 })],
    });
    expect(result.nudges).toEqual([expect.objectContaining({ signal: "overbooking", count: 4 })]);
  });

  it("does not count cancelled or no-show bookings toward overbooking", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: BEFORE_SERVICE,
      reservations: [
        booking({ partySize: 12 }),
        booking({ partySize: 12, status: "CANCELLED" }),
        booking({ partySize: 12, status: "NO_SHOW" }),
      ],
    });
    expect(result.nudges).toEqual([]);
  });

  it("counts VIP-tagged guests, any letter case, skipping cancelled bookings", () => {
    const vip = { tags: ["Vip"] };
    const result = computePreServiceNudges({
      ...quiet,
      now: BEFORE_SERVICE,
      reservations: [
        booking({ guest: vip }),
        booking({ guest: { tags: ["regular", "VIP"] } }),
        booking({ guest: vip, status: "CANCELLED" }),
        booking({ guest: { tags: null } }),
      ],
    });
    expect(result.nudges).toEqual([
      {
        signal: "vip_arrivals",
        serviceKey: KEY,
        count: 2,
        action: { kind: "view_vip_arrivals", path: "/briefing" },
      },
    ]);
  });

  it("flags 86'd items", () => {
    const result = computePreServiceNudges({ ...quiet, now: BEFORE_SERVICE, soldOutItemCount: 3 });
    expect(result.nudges).toEqual([
      {
        signal: "eighty_sixed_items",
        serviceKey: KEY,
        count: 3,
        action: { kind: "open_menu_items", path: "/menus" },
      },
    ]);
  });

  it("orders by priority: overbooking, then VIP arrivals, then 86'd items", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: BEFORE_SERVICE,
      soldOutItemCount: 1,
      reservations: [booking({ partySize: 25, guest: { tags: ["vip"] } })],
    });
    expect(result.nudges.map((n) => n.signal)).toEqual([
      "overbooking",
      "vip_arrivals",
      "eighty_sixed_items",
    ]);
  });

  it("leaves out a dismissed signal for this service and a suppressed signal", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: BEFORE_SERVICE,
      soldOutItemCount: 1,
      reservations: [booking({ partySize: 25, guest: { tags: ["vip"] } })],
      dismissed: new Set(["overbooking"] as const),
      suppressed: new Set(["eighty_sixed_items"] as const),
    });
    expect(result.nudges.map((n) => n.signal)).toEqual(["vip_arrivals"]);
  });

  it("links vip_arrivals and eighty_sixed_items directly to the target record when ids are known", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: BEFORE_SERVICE,
      reservations: [booking({ id: "res-vip-1", guest: { tags: ["VIP"] } })],
      soldOutItemCount: 2,
      soldOutMenuId: "menu-dinner",
    });
    expect(result.nudges).toEqual([
      {
        signal: "vip_arrivals",
        serviceKey: KEY,
        count: 1,
        action: { kind: "view_vip_arrivals", path: "/timeline?selected=res-vip-1" },
      },
      {
        signal: "eighty_sixed_items",
        serviceKey: KEY,
        count: 2,
        action: { kind: "open_menu_items", path: "/menus/menu-dinner" },
      },
    ]);
  });

  it("has no service key when the venue has no service left today", () => {
    const result = computePreServiceNudges({
      ...quiet,
      now: new Date("2026-12-19T23:30:00.000Z"),
      soldOutItemCount: 2,
    });
    expect(result).toEqual({ serviceKey: null, nudges: [] });
  });
});
