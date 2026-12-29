import { describe, it, expect, vi, beforeEach } from "vitest";
import { getCurrentVenueId } from "./venue-context-store.js";

const mockVenueMembershipFindMany = vi.hoisted(() => vi.fn());
const mockVenueFindUnique = vi.hoisted(() => vi.fn());
const mockReservationGroupBy = vi.hoisted(() => vi.fn());
const mockReservationAggregate = vi.hoisted(() => vi.fn());
const mockReservationFindMany = vi.hoisted(() => vi.fn());
const mockTableFindMany = vi.hoisted(() => vi.fn());
const mockTableEventFindMany = vi.hoisted(() => vi.fn());
const mockWaitlistAggregate = vi.hoisted(() => vi.fn());
const mockDepositAggregate = vi.hoisted(() => vi.fn());
const mockNoSlotSearchAggregate = vi.hoisted(() => vi.fn());
const mockListWaiting = vi.hoisted(() => vi.fn());
const mockWithLiveEstimates = vi.hoisted(() => vi.fn());

vi.mock("./database.js", () => ({
  prisma: {
    venueMembership: {
      findMany: mockVenueMembershipFindMany,
    },
    venue: {
      findUnique: mockVenueFindUnique,
    },
    reservation: {
      groupBy: mockReservationGroupBy,
      aggregate: mockReservationAggregate,
      findMany: mockReservationFindMany,
    },
    table: { findMany: mockTableFindMany },
    tableEvent: { findMany: mockTableEventFindMany },
    waitlistEntry: {
      aggregate: mockWaitlistAggregate,
    },
    deposit: {
      aggregate: mockDepositAggregate,
    },
    noSlotSearch: {
      aggregate: mockNoSlotSearchAggregate,
    },
  },
}));

const mockCurrentServiceDay = vi.hoisted(() => vi.fn());
const LIST_BEGAN = new Date("2026-06-01T04:00:00Z");
vi.mock("./current-service-day.js", () => ({
  currentServiceDay: mockCurrentServiceDay,
  serviceDayStart: vi.fn(async () => LIST_BEGAN),
}));

import { venueLocalDateString } from "./slot-rules.js";
vi.mock("./waitlist.js", () => ({
  waitlistService: { listWaiting: mockListWaiting, withLiveEstimates: mockWithLiveEstimates },
}));

import { venueGroupTonightService } from "./venue-group-tonight.js";

interface MockVenueRow {
  id: string;
  venueGroupId: string | null;
  name: string;
  slug: string;
  ianaTimezone: string;
  currencyCode: string;
  hostEmergencyClose: boolean;
}

const VENUE_ALPHA: MockVenueRow = {
  id: "venue-alpha",
  venueGroupId: "group-1",
  name: "Alpha Bistro",
  slug: "alpha-bistro",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  hostEmergencyClose: false,
};

const VENUE_BETA: MockVenueRow = {
  id: "venue-beta",
  venueGroupId: "group-1",
  name: "Beta Kitchen",
  slug: "beta-kitchen",
  ianaTimezone: "Europe/London",
  currencyCode: "GBP",
  hostEmergencyClose: true,
};

const VENUE_OTHER_GROUP: MockVenueRow = {
  id: "venue-other-group",
  venueGroupId: "group-2",
  name: "Other Group Diner",
  slug: "other-group-diner",
  ianaTimezone: "America/Chicago",
  currencyCode: "USD",
  hostEmergencyClose: false,
};

const VENUE_UNAUTHORIZED: MockVenueRow = {
  id: "venue-gamma-secret",
  venueGroupId: "group-1",
  name: "Gamma Secret",
  slug: "gamma-secret",
  ianaTimezone: "America/Los_Angeles",
  currencyCode: "USD",
  hostEmergencyClose: true,
};

const PII_KEYS = [
  "guestName",
  "guestEmail",
  "guestPhone",
  "email",
  "phone",
  "notes",
  "reservationId",
  "guestId",
  "userId",
] as const;

function zeroAggregates() {
  mockReservationGroupBy.mockResolvedValue([]);
  mockReservationAggregate.mockResolvedValue({ _sum: { partySize: null } });
  mockReservationFindMany.mockResolvedValue([]);
  mockWaitlistAggregate.mockResolvedValue({ _count: 0 });
  mockListWaiting.mockResolvedValue([]);
  mockWithLiveEstimates.mockImplementation(async (entries: unknown[]) => entries);
  mockDepositAggregate.mockResolvedValue({
    _count: 0,
    _sum: { amountCents: null },
  });
  mockNoSlotSearchAggregate.mockResolvedValue({ _sum: { searches: null } });
}

function setupVenueLookup(venues: MockVenueRow[]) {
  const byId = new Map(venues.map((v) => [v.id, v]));
  mockVenueFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
    return byId.get(where.id) ?? null;
  });
}

describe("venueGroupTonightService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    zeroAggregates();
    const zones = new Map(
      [VENUE_ALPHA, VENUE_BETA, VENUE_OTHER_GROUP, VENUE_UNAUTHORIZED].map((v) => [
        v.id,
        v.ianaTimezone,
      ])
    );
    mockCurrentServiceDay.mockImplementation(async (venueId: string, now: Date) =>
      venueLocalDateString(now, zones.get(venueId)!)
    );
  });

  it("keeps counting the service still open after midnight", async () => {
    mockVenueMembershipFindMany.mockResolvedValueOnce([{ venueId: VENUE_ALPHA.id }]);
    setupVenueLookup([VENUE_ALPHA]);
    let contextVenueId: string | undefined;
    mockCurrentServiceDay.mockImplementationOnce(async () => {
      contextVenueId = getCurrentVenueId() ?? undefined;
      return "2026-07-10";
    });

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|owner",
      now: new Date("2026-07-11T04:30:00.000Z"), // 12:30 AM EDT on the 11th
    });

    expect(result.kind === "ok" && result.data.venues[0]?.serviceDate).toBe("2026-07-10");
    expect(contextVenueId).toBe(VENUE_ALPHA.id);
    expect(mockReservationGroupBy.mock.calls[0]![0].where.date).toEqual(
      new Date("2026-07-10T00:00:00.000Z")
    );
  });

  it("counts a party that stays past its booked end (#14828)", async () => {
    const now = new Date("2026-06-15T22:20:00.000Z");
    const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    mockVenueMembershipFindMany.mockResolvedValueOnce([{ venueId: VENUE_ALPHA.id }]);
    setupVenueLookup([VENUE_ALPHA]);
    mockReservationAggregate.mockResolvedValue({ _sum: { partySize: 2 } });
    const over = { startTime: inMinutes(-100), endTime: inMinutes(-10), combination: null };
    mockReservationFindMany.mockResolvedValue([
      { ...over, id: "sat", tableId: "t1", partySize: 4 },
    ]);
    mockTableFindMany.mockResolvedValue([{ id: "t1", status: "OCCUPIED" }]);
    mockTableEventFindMany.mockResolvedValue([
      { tableId: "t1", reservationId: "sat", toStatus: "OCCUPIED", createdAt: inMinutes(-98) },
    ]);

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|owner",
      now,
    });

    expect(result.kind === "ok" && result.data.venues[0]?.seatedCovers).toBe(6);
  });

  it("counts a party seated well before its time, not one whose table others have (#14427)", async () => {
    const now = new Date("2026-06-15T22:20:00.000Z");
    const inMinutes = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    mockVenueMembershipFindMany.mockResolvedValueOnce([{ venueId: VENUE_ALPHA.id }]);
    setupVenueLookup([VENUE_ALPHA]);
    mockReservationAggregate.mockResolvedValue({ _sum: { partySize: 2 } });
    const early = { startTime: inMinutes(40), endTime: inMinutes(130), combination: null };
    mockReservationFindMany.mockResolvedValue([
      { ...early, id: "sat", tableId: "t1", partySize: 6 },
      { ...early, id: "due", tableId: "t2", partySize: 3 },
    ]);
    mockTableFindMany.mockResolvedValue([
      { id: "t1", status: "OCCUPIED" },
      { id: "t2", status: "OCCUPIED" },
    ]);
    mockTableEventFindMany.mockResolvedValue([
      { tableId: "t1", reservationId: "sat", toStatus: "OCCUPIED", createdAt: inMinutes(-1) },
      { tableId: "t2", reservationId: null, toStatus: "OCCUPIED", createdAt: inMinutes(-5) },
    ]);

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|owner",
      now,
    });

    expect(result.kind === "ok" && result.data.venues[0]?.seatedCovers).toBe(8);
    expect(mockReservationFindMany.mock.calls[0]![0].where).toMatchObject({
      venueId: VENUE_ALPHA.id,
      status: "CONFIRMED",
      table: { status: "OCCUPIED" },
      OR: [{ startTime: { gt: inMinutes(15) } }, { endTime: { lt: now } }],
    });
  });

  it("returns forbidden without touching RLS tables when caller has zero venue memberships", async () => {
    mockVenueMembershipFindMany.mockResolvedValueOnce([]);

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|no-venues",
      now: new Date("2026-06-15T18:00:00.000Z"),
    });

    expect(result).toEqual({ kind: "forbidden" });
    expect(mockVenueFindUnique).not.toHaveBeenCalled();
    expect(mockReservationGroupBy).not.toHaveBeenCalled();
  });

  it("returns forbidden when caller holds memberships only in a different group", async () => {
    mockVenueMembershipFindMany.mockResolvedValueOnce([{ venueId: VENUE_OTHER_GROUP.id }]);
    setupVenueLookup([VENUE_OTHER_GROUP, VENUE_ALPHA]);

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|other-group-user",
      now: new Date("2026-06-15T18:00:00.000Z"),
    });

    expect(result).toEqual({ kind: "forbidden" });
    expect(mockReservationGroupBy).not.toHaveBeenCalled();
    expect(mockWaitlistAggregate).not.toHaveBeenCalled();
    expect(mockDepositAggregate).not.toHaveBeenCalled();
    expect(mockNoSlotSearchAggregate).not.toHaveBeenCalled();
  });

  it("returns only the 2 authorized venues out of 3 in the group and never reveals the 3rd", async () => {
    mockVenueMembershipFindMany.mockResolvedValueOnce([
      { venueId: VENUE_BETA.id },
      { venueId: VENUE_ALPHA.id },
      { venueId: VENUE_OTHER_GROUP.id },
    ]);
    setupVenueLookup([VENUE_ALPHA, VENUE_BETA, VENUE_OTHER_GROUP, VENUE_UNAUTHORIZED]);

    const now = new Date("2026-06-15T18:00:00.000Z");
    const observedContexts: Array<{ op: string; venueId: string | null; queryVenueId: string }> =
      [];

    mockVenueFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      observedContexts.push({
        op: "venue.findUnique",
        venueId: getCurrentVenueId(),
        queryVenueId: where.id,
      });
      const map = new Map([
        [VENUE_ALPHA.id, VENUE_ALPHA],
        [VENUE_BETA.id, VENUE_BETA],
        [VENUE_OTHER_GROUP.id, VENUE_OTHER_GROUP],
        [VENUE_UNAUTHORIZED.id, VENUE_UNAUTHORIZED],
      ]);
      return map.get(where.id) ?? null;
    });

    mockReservationGroupBy.mockImplementation(async ({ where }: { where: { venueId: string } }) => {
      observedContexts.push({
        op: "reservation.groupBy",
        venueId: getCurrentVenueId(),
        queryVenueId: where.venueId,
      });
      if (where.venueId === VENUE_ALPHA.id) {
        return [
          { status: "PENDING", _sum: { partySize: 4 } },
          { status: "CONFIRMED", _sum: { partySize: 12 } },
          { status: "COMPLETED", _sum: { partySize: 6 } },
        ];
      }
      return [
        { status: "CONFIRMED", _sum: { partySize: 10 } },
        { status: "COMPLETED", _sum: { partySize: 8 } },
      ];
    });

    mockReservationAggregate.mockImplementation(
      async ({ where }: { where: { venueId: string } }) => {
        observedContexts.push({
          op: "reservation.aggregate",
          venueId: getCurrentVenueId(),
          queryVenueId: where.venueId,
        });
        // Seated as the Timeline means it (#14345): at an occupied table, up to 15 minutes early.
        expect(where).toMatchObject({
          status: "CONFIRMED",
          table: { status: "OCCUPIED" },
          startTime: { lte: expect.any(Date) },
          endTime: { gte: expect.any(Date) },
        });
        const { startTime, endTime } = where as never as Record<string, { lte: Date; gte: Date }>;
        expect(startTime!.lte.getTime() - endTime!.gte.getTime()).toBe(15 * 60_000);
        return { _sum: { partySize: where.venueId === VENUE_ALPHA.id ? 8 : 4 } };
      }
    );

    mockWaitlistAggregate.mockImplementation(async ({ where }: { where: { venueId: string } }) => {
      expect(where).toMatchObject({ createdAt: { gte: LIST_BEGAN } });
      observedContexts.push({
        op: "waitlistEntry.aggregate",
        venueId: getCurrentVenueId(),
        queryVenueId: where.venueId,
      });
      return where.venueId === VENUE_ALPHA.id ? { _count: 3 } : { _count: 5 };
    });
    mockListWaiting.mockImplementation(async (venueId: string) => {
      observedContexts.push({
        op: "waitlist.listWaiting",
        venueId: getCurrentVenueId(),
        queryVenueId: venueId,
      });
      const minutes = venueId === VENUE_ALPHA.id ? [10, 25] : [40, null];
      return minutes.map((estimatedWaitMinutes) => ({ estimatedWaitMinutes }));
    });

    mockDepositAggregate.mockImplementation(
      async ({ where }: { where: { reservation: { venueId: string } } }) => {
        observedContexts.push({
          op: "deposit.aggregate",
          venueId: getCurrentVenueId(),
          queryVenueId: where.reservation.venueId,
        });
        // An unpaid deposit is open only while its booking is on; held money is until settled (#14378).
        expect(where).toMatchObject({
          OR: [
            { status: "held" },
            { status: "pending", reservation: { status: { in: ["PENDING", "CONFIRMED"] } } },
          ],
        });
        return where.reservation.venueId === VENUE_ALPHA.id
          ? { _count: 2, _sum: { amountCents: 10000 } }
          : { _count: 1, _sum: { amountCents: 5000 } };
      }
    );

    mockNoSlotSearchAggregate.mockImplementation(
      async ({ where }: { where: { venueId: string } }) => {
        observedContexts.push({
          op: "noSlotSearch.aggregate",
          venueId: getCurrentVenueId(),
          queryVenueId: where.venueId,
        });
        return { _sum: { searches: where.venueId === VENUE_ALPHA.id ? 7 : 2 } };
      }
    );

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|two-of-three",
      now,
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;

    // Never reveals the 3rd venue or the venue from another group
    const returnedIds = result.data.venues.map((v) => v.venueId);
    expect(returnedIds).toEqual([VENUE_ALPHA.id, VENUE_BETA.id]);
    expect(JSON.stringify(result.data)).not.toContain(VENUE_UNAUTHORIZED.id);
    expect(JSON.stringify(result.data)).not.toContain(VENUE_UNAUTHORIZED.name);
    expect(JSON.stringify(result.data)).not.toContain(VENUE_OTHER_GROUP.id);

    // Every single RLS-protected query ran inside its own matching venue context
    expect(observedContexts.length).toBeGreaterThan(0);
    for (const entry of observedContexts) {
      expect(entry.venueId, `${entry.op} ran outside matching venue context`).toBe(
        entry.queryVenueId
      );
      expect(entry.queryVenueId).not.toBe(VENUE_UNAUTHORIZED.id);
    }

    // Aggregates match exactly across the 2 authorized venues
    expect(result.data).toEqual({
      groupId: "group-1",
      asOf: now.toISOString(),
      totals: {
        venueCount: 2,
        bookedCovers: 40,
        seatedCovers: 12,
        completedCovers: 14,
        activeWaitlistCount: 8,
        maxEstimatedWaitMinutes: 40,
        openDepositExposureCents: 15000,
        openDepositCount: 3,
        lostDemandMissesToday: 9,
      },
      venues: [
        {
          venueId: VENUE_ALPHA.id,
          name: VENUE_ALPHA.name,
          slug: VENUE_ALPHA.slug,
          ianaTimezone: "America/New_York",
          currencyCode: "USD",
          serviceDate: "2026-06-15",
          bookedCovers: 22,
          seatedCovers: 8,
          completedCovers: 6,
          activeWaitlistCount: 3,
          maxEstimatedWaitMinutes: 25,
          openDepositExposureCents: 10000,
          openDepositCount: 2,
          lostDemandMissesToday: 7,
        },
        {
          venueId: VENUE_BETA.id,
          name: VENUE_BETA.name,
          slug: VENUE_BETA.slug,
          ianaTimezone: "Europe/London",
          currencyCode: "GBP",
          serviceDate: "2026-06-15",
          bookedCovers: 18,
          seatedCovers: 4,
          completedCovers: 8,
          activeWaitlistCount: 5,
          maxEstimatedWaitMinutes: 40,
          openDepositExposureCents: 5000,
          openDepositCount: 1,
          lostDemandMissesToday: 2,
        },
      ],
    });

    // Zero guest PII keys anywhere in payload
    const serialized = JSON.stringify(result.data);
    for (const piiKey of PII_KEYS) {
      expect(serialized).not.toContain(`"${piiKey}"`);
    }
  });

  it("reports the longest live estimate, not the figure quoted when a party joined", async () => {
    mockVenueMembershipFindMany.mockResolvedValueOnce([{ venueId: VENUE_ALPHA.id }]);
    setupVenueLookup([VENUE_ALPHA]);
    mockWaitlistAggregate.mockResolvedValue({ _count: 1, _max: { estimatedWaitMinutes: 45 } });
    mockListWaiting.mockResolvedValue([{ estimatedWaitMinutes: 45 }]);
    mockWithLiveEstimates.mockResolvedValue([{ estimatedWaitMinutes: 0 }]);

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|user",
    });

    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.data.totals.maxEstimatedWaitMinutes).toBe(0);
    expect(mockListWaiting).toHaveBeenCalledWith(VENUE_ALPHA.id);
  });

  it("still answers, with no longest wait, when a venue's estimate fails", async () => {
    mockVenueMembershipFindMany.mockResolvedValueOnce([{ venueId: VENUE_ALPHA.id }]);
    setupVenueLookup([VENUE_ALPHA]);
    mockWaitlistAggregate.mockResolvedValue({ _count: 2 });
    mockWithLiveEstimates.mockRejectedValue(new Error("no duration rules"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|user",
    });

    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.data.venues[0]).toMatchObject({
      activeWaitlistCount: 2,
      maxEstimatedWaitMinutes: null,
    });
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("computes each venue's own local service date near midnight across timezones", async () => {
    // 2026-06-15T02:30:00Z is:
    // - 2026-06-14 22:30 EDT in America/New_York
    // - 2026-06-15 03:30 BST in Europe/London
    const nearMidnightUtc = new Date("2026-06-15T02:30:00.000Z");

    mockVenueMembershipFindMany.mockResolvedValueOnce([
      { venueId: VENUE_ALPHA.id },
      { venueId: VENUE_BETA.id },
    ]);
    setupVenueLookup([VENUE_ALPHA, VENUE_BETA]);

    const queriedDates = new Map<string, string>();
    mockReservationGroupBy.mockImplementation(
      async ({ where }: { where: { venueId: string; date: Date } }) => {
        queriedDates.set(where.venueId, where.date.toISOString().slice(0, 10));
        return [];
      }
    );

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|multi-tz",
      now: nearMidnightUtc,
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;

    expect(queriedDates.get(VENUE_ALPHA.id)).toBe("2026-06-14");
    expect(queriedDates.get(VENUE_BETA.id)).toBe("2026-06-15");

    expect(result.data.venues.find((v) => v.venueId === VENUE_ALPHA.id)?.serviceDate).toBe(
      "2026-06-14"
    );
    expect(result.data.venues.find((v) => v.venueId === VENUE_BETA.id)?.serviceDate).toBe(
      "2026-06-15"
    );

    // Every venue-level query uses the venue's own service date
    for (const call of mockReservationAggregate.mock.calls) {
      const where = call[0].where as {
        venueId: string;
        date: Date;
        startTime?: { lte: Date };
        endTime?: { gte: Date };
      };
      const expected = where.venueId === VENUE_ALPHA.id ? "2026-06-14" : "2026-06-15";
      expect(where.date.toISOString().slice(0, 10)).toBe(expected);
      expect(where.startTime).toEqual({
        lte: new Date(nearMidnightUtc.getTime() + 15 * 60_000),
      });
      expect(where.endTime).toEqual({ gte: nearMidnightUtc });
    }
    for (const call of mockDepositAggregate.mock.calls) {
      const where = call[0].where as { reservation: { venueId: string; date: Date } };
      const expected = where.reservation.venueId === VENUE_ALPHA.id ? "2026-06-14" : "2026-06-15";
      expect(where.reservation.date.toISOString().slice(0, 10)).toBe(expected);
    }
    for (const call of mockNoSlotSearchAggregate.mock.calls) {
      const where = call[0].where as { venueId: string; date: Date };
      const expected = where.venueId === VENUE_ALPHA.id ? "2026-06-14" : "2026-06-15";
      expect(where.date.toISOString().slice(0, 10)).toBe(expected);
    }
  });

  it("returns clean zeroed counts without errors for an empty venue", async () => {
    mockVenueMembershipFindMany.mockResolvedValueOnce([{ venueId: VENUE_ALPHA.id }]);
    setupVenueLookup([VENUE_ALPHA]);

    const result = await venueGroupTonightService.getGroupTonight({
      groupId: "group-1",
      userSub: "auth0|empty-venue-owner",
      now: new Date("2026-06-15T18:00:00.000Z"),
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;

    expect(result.data.totals).toEqual({
      venueCount: 1,
      bookedCovers: 0,
      seatedCovers: 0,
      completedCovers: 0,
      activeWaitlistCount: 0,
      maxEstimatedWaitMinutes: null,
      openDepositExposureCents: 0,
      openDepositCount: 0,
      lostDemandMissesToday: 0,
    });
    expect(result.data.venues).toEqual([
      {
        venueId: VENUE_ALPHA.id,
        name: VENUE_ALPHA.name,
        slug: VENUE_ALPHA.slug,
        ianaTimezone: "America/New_York",
        currencyCode: "USD",
        serviceDate: "2026-06-15",
        bookedCovers: 0,
        seatedCovers: 0,
        completedCovers: 0,
        activeWaitlistCount: 0,
        maxEstimatedWaitMinutes: null,
        openDepositExposureCents: 0,
        openDepositCount: 0,
        lostDemandMissesToday: 0,
      },
    ]);
  });
});
