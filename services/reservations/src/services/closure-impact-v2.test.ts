import { describe, it, expect, vi } from "vitest";
import type { AvailabilityConfigV2, ClosureTargetV2 } from "@mbe/types";
import type { ConfigStateV2 } from "./availability-config-v2.js";
import { impactInTransactionV2 } from "./closure-impact-v2.js";

const VENUE_ID = "venue-1";
const NOW = new Date("2026-11-01T12:00:00.000Z");
const SERVICE_DATE = new Date("2026-11-01T00:00:00.000Z");
const PROPOSED_START = "2026-11-01T17:30:00.000Z";

function makeConfig(): AvailabilityConfigV2 {
  return {
    venueServices: [{ id: "vs-dinner", name: "Dinner", position: 0 }],
    weeklySchedules: [{ id: "ws-default", name: "Regular", isDefault: true }],
    weeklyScheduleServices: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      id: `wss-${weekday}`,
      weeklyScheduleId: "ws-default",
      venueServiceId: "vs-dinner",
      weekday,
      opensAt: 1020,
      lastSeatingAt: 1260,
      closesAt: 1380,
      seating: { version: 1 as const, interval: 15 },
      bookingTypes: ["online", "phone"],
    })),
    dateExceptions: [],
    availabilityBlocks: [],
    availabilityBlockTables: [],
  };
}

function makeState(): ConfigStateV2 {
  const config = makeConfig();
  return {
    stored: config,
    effective: config,
    sectionMembership: new Map(),
    source: "rows",
    version: 1,
    timezone: "UTC",
    operatingHours: null,
    venueMaxPartySize: null,
  };
}

const SHORTENED_TARGET: ClosureTargetV2 = {
  kind: "exception",
  exception: {
    id: "exc-shorten",
    kind: "different_hours",
    source: "manual",
    startsOn: "2026-11-01",
    endsOn: "2026-11-01",
    services: {
      version: 1,
      services: [
        {
          venueServiceId: "vs-dinner",
          opensAt: 1020,
          lastSeatingAt: 1050,
          closesAt: 1140,
          seating: { version: 1, interval: 15 },
          bookingTypes: ["online", "phone"],
        },
      ],
    },
  },
};

function makeBookingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "r1",
    tableId: "table-1",
    combination: null,
    date: SERVICE_DATE,
    startTime: new Date("2026-11-01T19:00:00.000Z"),
    endTime: new Date("2026-11-01T20:30:00.000Z"),
    partySize: 2,
    guestName: "Alex",
    originHost: null,
    locale: "en-US",
    deposit: null,
    ...overrides,
  };
}

function makeTx(input: {
  bookings: ReturnType<typeof makeBookingRow>[];
  occupancyReservations?: Record<string, unknown>[];
  occupancyHolds?: Record<string, unknown>[];
}) {
  return {
    table: {
      findMany: vi.fn().mockResolvedValue([{ id: "table-1" }, { id: "table-2" }]),
    },
    floorPlanSection: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    reservation: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce(input.bookings)
        .mockResolvedValueOnce(input.occupancyReservations ?? []),
    },
    reservationHold: {
      findMany: vi.fn().mockResolvedValue(input.occupancyHolds ?? []),
    },
  };
}

describe("impactInTransactionV2 table-combination occupancy (#13449)", () => {
  it.each([
    ["is free once its party has left", "COMPLETED", true],
    ["stays taken while its party is still there", "CONFIRMED", false],
  ])("a table %s (#14288)", async (_, status, free) => {
    const tx = makeTx({
      bookings: [makeBookingRow({ id: "r1", tableId: "table-1" })],
      occupancyReservations: [
        {
          id: "earlier",
          tableId: "table-1",
          combination: null,
          startTime: new Date("2026-11-01T16:00:00.000Z"),
          endTime: new Date("2026-11-01T19:00:00.000Z"),
          partySize: 2,
          status,
          updatedAt: new Date("2026-11-01T16:40:00.000Z"),
        },
      ],
    });

    const outcome = await impactInTransactionV2(
      tx as never,
      VENUE_ID,
      makeState(),
      SHORTENED_TARGET,
      NOW
    );

    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") {
      expect(outcome.impact.groups[0]?.reservations[0]?.proposedStart != null).toBe(free);
    }
  });

  it("blocks a single-table move when an overlapping combination reservation includes it as a member", async () => {
    const tx = makeTx({
      bookings: [makeBookingRow({ id: "r1", tableId: "table-1" })],
      occupancyReservations: [
        {
          id: "combo-res",
          tableId: "table-2",
          combination: { members: [{ tableId: "table-1" }, { tableId: "table-2" }] },
          startTime: new Date("2026-11-01T17:30:00.000Z"),
          endTime: new Date("2026-11-01T19:00:00.000Z"),
          partySize: 6,
        },
      ],
    });

    const outcome = await impactInTransactionV2(
      tx as never,
      VENUE_ID,
      makeState(),
      SHORTENED_TARGET,
      NOW
    );

    const expectedTableFilter = {
      OR: [
        { tableId: { in: ["table-1"] } },
        { combination: { members: { some: { tableId: { in: ["table-1"] } } } } },
      ],
    };
    expect(tx.reservation.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining(expectedTableFilter),
      })
    );
    expect(tx.reservationHold.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining(expectedTableFilter),
      })
    );
    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") {
      expect(outcome.impact.groups[0]?.reservations[0]?.proposedStart).toBeNull();
    }
  });

  it("blocks a combination booking move when an active hold occupies a non-primary member table", async () => {
    const tx = makeTx({
      bookings: [
        makeBookingRow({
          id: "r1",
          tableId: "table-1",
          combination: { members: [{ tableId: "table-1" }, { tableId: "table-2" }] },
          partySize: 6,
        }),
      ],
      occupancyHolds: [
        {
          id: "hold-2",
          tableId: "table-2",
          combination: null,
          startTime: new Date("2026-11-01T17:30:00.000Z"),
          endTime: new Date("2026-11-01T19:00:00.000Z"),
          partySize: 2,
          expiresAt: new Date("2026-11-01T12:15:00.000Z"),
        },
      ],
    });

    const outcome = await impactInTransactionV2(
      tx as never,
      VENUE_ID,
      makeState(),
      SHORTENED_TARGET,
      NOW
    );

    const expectedTableFilter = {
      OR: [
        { tableId: { in: ["table-1", "table-2"] } },
        { combination: { members: { some: { tableId: { in: ["table-1", "table-2"] } } } } },
      ],
    };
    expect(tx.reservation.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining(expectedTableFilter),
      })
    );
    expect(tx.reservationHold.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining(expectedTableFilter),
      })
    );
    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") {
      expect(outcome.impact.groups[0]?.reservations[0]?.proposedStart).toBeNull();
    }
  });

  it("proposes a start time for a combination booking when all member tables are free", async () => {
    const tx = makeTx({
      bookings: [
        makeBookingRow({
          id: "r1",
          tableId: "table-1",
          combination: { members: [{ tableId: "table-1" }, { tableId: "table-2" }] },
          partySize: 6,
        }),
      ],
    });

    const outcome = await impactInTransactionV2(
      tx as never,
      VENUE_ID,
      makeState(),
      SHORTENED_TARGET,
      NOW
    );

    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") {
      expect(outcome.impact.groups[0]?.reservations[0]?.proposedStart).toBe(PROPOSED_START);
    }
  });

  it("prevents two moving bookings sharing a table via combination from proposing the same slot", async () => {
    const comboBooking = makeBookingRow({
      id: "r1",
      tableId: "table-1",
      combination: { members: [{ tableId: "table-1" }, { tableId: "table-2" }] },
      startTime: new Date("2026-11-01T19:00:00.000Z"),
      endTime: new Date("2026-11-01T20:30:00.000Z"),
      partySize: 6,
    });
    const singleBooking = makeBookingRow({
      id: "r2",
      tableId: "table-2",
      startTime: new Date("2026-11-01T19:15:00.000Z"),
      endTime: new Date("2026-11-01T20:45:00.000Z"),
      partySize: 2,
    });
    const tx = makeTx({
      bookings: [comboBooking, singleBooking],
      occupancyReservations: [
        {
          id: "r1",
          tableId: "table-1",
          combination: { members: [{ tableId: "table-1" }, { tableId: "table-2" }] },
          startTime: comboBooking.startTime,
          endTime: comboBooking.endTime,
          partySize: 6,
        },
        {
          id: "r2",
          tableId: "table-2",
          combination: null,
          startTime: singleBooking.startTime,
          endTime: singleBooking.endTime,
          partySize: 2,
        },
      ],
    });

    const outcome = await impactInTransactionV2(
      tx as never,
      VENUE_ID,
      makeState(),
      SHORTENED_TARGET,
      NOW
    );

    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") {
      const byId = new Map(
        (outcome.impact.groups[0]?.reservations ?? []).map((r) => [r.id, r.proposedStart])
      );
      expect(byId.get("r1")).toBe(PROPOSED_START);
      expect(byId.get("r2")).toBeNull();
    }
  });
});

describe("bookings an earlier, milder stop already covered (#14350)", () => {
  const block = (over: Record<string, unknown>) =>
    ({
      id: "b",
      targetKind: "venue",
      startsOn: "2026-11-01",
      endsOn: "2026-11-01",
      repeatWeekdays: [],
      excludedDates: [],
      window: null,
      source: "manual",
      ...over,
    }) as AvailabilityConfigV2["availabilityBlocks"][number];
  const closedDay: ClosureTargetV2 = {
    kind: "exception",
    exception: {
      id: "closed",
      kind: "closed",
      source: "manual",
      startsOn: "2026-11-01",
      endsOn: "2026-11-01",
    } as never,
  };
  const early = { version: 1, from: 1080, to: 2880 };
  const asked = async (earlier: Record<string, unknown>, target: ClosureTargetV2 = closedDay) => {
    const state = makeState();
    const config = { ...state.stored, availabilityBlocks: [block({ id: "earlier", ...earlier })] };
    const outcome = await impactInTransactionV2(
      makeTx({ bookings: [makeBookingRow()] }) as never,
      VENUE_ID,
      { ...state, stored: config, effective: config },
      target,
      NOW
    );
    return outcome.kind === "ok" ? outcome.impact.reservations : outcome.kind;
  };
  const stopWindow = { version: 1, from: 18 * 60 + 30, to: 19 * 60 + 30 };

  it.each([
    ["a blocked table", { targetKind: "table", tableIds: ["table-1"] }],
    ["a stop to new bookings", { window: stopWindow, source: "tonight" }],
    [
      "a stop to new bookings until close",
      { window: { version: 1, from: 1080, to: 1380 }, source: "tonight" },
    ],
    ["a closed hour", { window: stopWindow }],
  ])("asks about them when the venue closes for the night, after %s", async (_, earlier) => {
    expect(await asked(earlier)).toBe(1);
  });

  it("asks when the venue closes early, before a guest on a blocked table arrives", async () => {
    const target: ClosureTargetV2 = { kind: "block", block: block({ id: "n", window: early }) };
    expect(await asked({ targetKind: "table", tableIds: ["table-1"] }, target)).toBe(1);
  });

  it.each([
    ["all day", {}],
    ["from before they arrive", { window: early }],
    ["for their service", { targetKind: "service", venueServiceId: "vs-dinner" }],
  ])("does not ask again when it was already closed %s", async (_, earlier) => {
    expect(await asked(earlier)).toBe(0);
  });

  it("does not ask about another milder stop", async () => {
    const target: ClosureTargetV2 = {
      kind: "block",
      block: block({ id: "n", window: stopWindow }),
    };
    expect(await asked({ targetKind: "table", tableIds: ["table-1"] }, target)).toBe(0);
  });
});

describe("a move never lands on a blocked table (#14352)", () => {
  const proposed = async (tableIds: string[], combination: unknown = null) => {
    const state = makeState();
    const config = {
      ...state.stored,
      availabilityBlocks: [
        {
          id: "patio",
          targetKind: "table",
          tableIds,
          startsOn: "2026-11-01",
          endsOn: "2026-11-01",
          repeatWeekdays: [],
          excludedDates: [],
          window: { version: 1, from: 1020, to: 1080 },
          source: "manual",
        },
      ],
    } as AvailabilityConfigV2;
    const outcome = await impactInTransactionV2(
      makeTx({ bookings: [makeBookingRow({ combination })] }) as never,
      VENUE_ID,
      { ...state, stored: config, effective: config },
      SHORTENED_TARGET,
      NOW
    );
    return outcome.kind === "ok" && outcome.impact.groups[0]?.reservations[0]?.proposedStart;
  };

  it("offers no move to a time its own table is blocked", async () => {
    expect(await proposed(["table-1"])).toBeNull();
  });

  it("checks every table of a joined booking", async () => {
    const joined = { members: [{ tableId: "table-1" }, { tableId: "table-2" }] };
    expect(await proposed(["table-2"], joined)).toBeNull();
  });

  it("still offers it when only other tables are blocked", async () => {
    expect(await proposed(["table-2"])).toBe(PROPOSED_START);
  });
});
