import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  InvalidActivityCursorError,
  InvalidActivityFilterError,
  decodeActivityCursor,
  encodeActivityCursor,
  listActivity,
} from "./activity.js";

const mockGetMemberVenueIds = vi.hoisted(() => vi.fn());
const mockRunWithVenueContext = vi.hoisted(() => vi.fn());
const mockVenueList = vi.hoisted(() => vi.fn());
const mockPrisma = vi.hoisted(() => ({
  venue: { findUnique: vi.fn() },
  reservationEvent: { findMany: vi.fn() },
  tableEvent: { findMany: vi.fn() },
  table: { findMany: vi.fn() },
  availabilityChange: { findMany: vi.fn(), findFirst: vi.fn() },
}));

vi.mock("./member-venues.js", () => ({
  getMemberVenueIds: mockGetMemberVenueIds,
}));

vi.mock("./venue-context-store.js", () => ({
  runWithVenueContext: mockRunWithVenueContext,
}));

vi.mock("./venue.js", () => ({
  venueService: { list: mockVenueList },
}));

vi.mock("./database.js", () => ({
  prisma: mockPrisma,
}));

const VENUE_A = {
  id: "venue-a",
  name: "Bistro Alpha",
  venueGroupId: "group-1",
  venueGroup: { id: "group-1", name: "Alpha Group" },
};

const VENUE_B = {
  id: "venue-b",
  name: "Osteria Beta",
  venueGroupId: "group-1",
  venueGroup: { id: "group-1", name: "Alpha Group" },
};

describe("activity cursor helpers", () => {
  it("round-trips a valid cursor", () => {
    const encoded = encodeActivityCursor({
      occurredAt: "2026-12-25T20:00:00.000Z",
      id: "reservation:rev-1",
    });
    const decoded = decodeActivityCursor(encoded);
    expect(decoded.id).toBe("reservation:rev-1");
    expect(decoded.occurredAt.toISOString()).toBe("2026-12-25T20:00:00.000Z");
  });

  it("rejects malformed cursors", () => {
    expect(() => decodeActivityCursor("not-valid-base64!")).toThrow(InvalidActivityCursorError);
    expect(() =>
      decodeActivityCursor(
        Buffer.from(JSON.stringify({ t: "bad", id: "reservation:1" })).toString("base64url")
      )
    ).toThrow(InvalidActivityCursorError);
    expect(() =>
      decodeActivityCursor(
        Buffer.from(JSON.stringify({ t: "2026-12-25T20:00:00.000Z", id: "bad:1" })).toString(
          "base64url"
        )
      )
    ).toThrow(InvalidActivityCursorError);
  });
});

/** Answers `tableEvent.findMany` from `rows` (newest first), honouring the keyset and `take`. */
function serveTableEvents(rows: Array<{ id: string; createdAt: Date }>) {
  type Range = { lt?: Date; lte?: Date } | Date;
  const inRange = (at: Date, range: Range | undefined) => {
    if (!range) return true;
    if (range instanceof Date) return at.getTime() === range.getTime();
    return (!range.lt || at < range.lt) && (!range.lte || at <= range.lte);
  };
  type Where = { createdAt?: Range; id?: { lt: string }; OR?: Where[] };
  const matches = (row: (typeof rows)[number], where: Where): boolean =>
    inRange(row.createdAt, where.createdAt) &&
    (!where.id || row.id < where.id.lt) &&
    (!where.OR || where.OR.some((w) => matches(row, w)));
  mockPrisma.tableEvent.findMany.mockImplementation(
    async ({ where, take }: { where: Where; take: number }) =>
      rows.filter((row) => matches(row, where)).slice(0, take)
  );
}

describe("listActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRunWithVenueContext.mockImplementation(
      async (_venueId: string, fn: () => Promise<unknown>) => fn()
    );
    mockPrisma.reservationEvent.findMany.mockResolvedValue([]);
    mockPrisma.tableEvent.findMany.mockResolvedValue([]);
    mockPrisma.availabilityChange.findMany.mockResolvedValue([]);
    mockPrisma.venue.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => {
      if (where.id === "venue-a") return VENUE_A;
      if (where.id === "venue-b") return VENUE_B;
      return null;
    });
    mockGetMemberVenueIds.mockResolvedValue(["venue-a", "venue-b"]);
    mockVenueList.mockResolvedValue({
      data: [VENUE_A, VENUE_B],
      pagination: { page: 1, limit: 100, total: 2, totalPages: 1 },
    });
  });

  it("throws InvalidActivityFilterError when neither venueGroupId nor venueId is provided", async () => {
    await expect(listActivity({ userSub: "user-1", isAdmin: false })).rejects.toThrow(
      InvalidActivityFilterError
    );
  });

  it("throws InvalidActivityFilterError for invalid categories or calendar-invalid dates", async () => {
    await expect(
      listActivity({
        venueId: "venue-a",
        categories: "reservation,bogus",
        userSub: "user-1",
        isAdmin: false,
      })
    ).rejects.toThrow(InvalidActivityFilterError);

    await expect(
      listActivity({ venueId: "venue-a", from: "2026-02-31", userSub: "user-1", isAdmin: false })
    ).rejects.toThrow(InvalidActivityFilterError);
  });

  it("forbids non-admin callers with no memberships or unauthorized venueId", async () => {
    mockGetMemberVenueIds.mockResolvedValueOnce([]);
    const empty = await listActivity({
      venueGroupId: "group-1",
      userSub: "user-1",
      isAdmin: false,
    });
    expect(empty).toEqual({ kind: "forbidden" });

    const wrongVenue = await listActivity({
      venueGroupId: "group-1",
      venueId: "venue-c",
      userSub: "user-1",
      isAdmin: false,
    });
    expect(wrongVenue).toEqual({ kind: "forbidden" });
  });

  it("returns not_found for admin when group has no venues or venueId is outside group", async () => {
    mockVenueList.mockResolvedValueOnce({ data: [] });
    expect(
      await listActivity({ venueGroupId: "missing", userSub: "admin-1", isAdmin: true })
    ).toEqual({ kind: "not_found" });

    expect(
      await listActivity({
        venueGroupId: "group-1",
        venueId: "venue-other",
        userSub: "admin-1",
        isAdmin: true,
      })
    ).toEqual({ kind: "not_found" });
  });

  it("merges events from all three models inside per-venue RLS context without guest PII", async () => {
    const t3 = new Date("2026-12-25T21:00:00.000Z");
    const t2 = new Date("2026-12-25T20:30:00.000Z");
    const t1 = new Date("2026-12-25T20:00:00.000Z");

    mockPrisma.reservationEvent.findMany.mockImplementation(
      async ({ where }: { where: { venueId: string } }) =>
        where.venueId === "venue-a"
          ? [
              {
                id: "rev-1",
                reservationId: "res-1",
                kind: "created",
                actorType: "guest",
                actorId: "guest-1",
                actedVia: null,
                fromState: null,
                toState: {
                  status: "CONFIRMED",
                  partySize: 4,
                  date: "2026-12-25T00:00:00.000Z",
                  startTime: "2026-12-25T22:00:00.000Z",
                },
                createdAt: t3,
                reservation: {
                  date: new Date("2026-12-25T00:00:00.000Z"),
                  startTime: new Date("2026-12-25T22:00:00.000Z"),
                  partySize: 4,
                  tableId: "tbl-1",
                  table: { name: "Table 12", tableNumber: "12", floorPlanId: "fp-1" },
                },
              },
            ]
          : []
    );

    mockPrisma.tableEvent.findMany.mockImplementation(
      async ({ where }: { where: { venueId: string } }) =>
        where.venueId === "venue-b"
          ? [
              {
                id: "tev-1",
                tableId: "tbl-2",
                fromStatus: "AVAILABLE",
                toStatus: "OCCUPIED",
                actorType: "staff",
                actorId: "staff-1",
                reservationId: "res-2",
                actedVia: "agent",
                createdAt: t2,
                table: { name: "Booth 4", tableNumber: "B4", floorPlanId: "fp-2" },
              },
            ]
          : []
    );

    mockPrisma.availabilityChange.findMany.mockImplementation(
      async ({ where }: { where: { venueId: string } }) =>
        where.venueId === "venue-a"
          ? [
              {
                id: "chg-1",
                actorId: "staff-2",
                actorName: "Sam Manager",
                actedVia: null,
                at: t1,
                kind: "closure",
                summary: "Closed patio for rain",
                affectedFrom: new Date("2026-12-25T00:00:00.000Z"),
                notifiedGuests: true,
                revertedById: null,
              },
            ]
          : []
    );

    const result = await listActivity({
      venueGroupId: "group-1",
      userSub: "user-1",
      isAdmin: false,
    });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;

    expect(result.data.venueGroup).toEqual({ id: "group-1", name: "Alpha Group" });
    expect(result.data.venues).toEqual([
      { id: "venue-a", name: "Bistro Alpha" },
      { id: "venue-b", name: "Osteria Beta" },
    ]);
    expect(result.data.items.map((item) => item.id)).toEqual([
      "reservation:rev-1",
      "table:tev-1",
      "availability:chg-1",
    ]);
    expect(result.data.items[0]?.summary).toBe("Reservation created for party of 4 · 12");
    expect(result.data.items[1]?.actedVia).toBe("agent");
    expect(result.data.items[2]?.detail).toEqual({
      serviceDate: "2026-12-25",
      change: expect.objectContaining({
        id: "chg-1",
        notifiedGuests: true,
        revertedById: null,
        revertible: false,
      }),
    });

    // Verify runWithVenueContext was called for both venues
    const calledVenues = new Set(mockRunWithVenueContext.mock.calls.map((c) => c[0]));
    expect(calledVenues).toEqual(new Set(["venue-a", "venue-b"]));

    // Ensure reservation query never selects guest PII
    const resQuery = mockPrisma.reservationEvent.findMany.mock.calls[0]?.[0];
    expect(resQuery?.select?.reservation?.select).not.toHaveProperty("guestName");
    expect(resQuery?.select?.reservation?.select).not.toHaveProperty("guestEmail");
    expect(resQuery?.select?.reservation?.select).not.toHaveProperty("guestPhone");
  });

  it("labels each past reservation event with the table it happened on", async () => {
    const event = (id: string, minute: number, kind: string, from: unknown, to: unknown) => ({
      id,
      reservationId: "res-1",
      kind,
      actorType: "staff",
      actorId: "staff-1",
      actedVia: null,
      fromState: from,
      toState: to,
      createdAt: new Date(Date.UTC(2026, 11, 25, 20, minute)),
      reservation: {
        date: new Date("2026-12-25T00:00:00.000Z"),
        startTime: new Date("2026-12-25T22:00:00.000Z"),
        partySize: 2,
        tableId: "tbl-5",
        table: { name: "Table 5", tableNumber: "5", floorPlanId: "fp-1" },
      },
    });
    const on = (tableId: string) => ({ tableId, partySize: 2 });
    mockPrisma.reservationEvent.findMany.mockResolvedValue([
      event("rev-4", 4, "guest_signal", null, { signal: "running-late", minutes: 15 }),
      event("rev-3", 3, "moved", on("tbl-5"), on("tbl-5")),
      event("rev-2", 2, "moved", on("tbl-1"), on("tbl-5")),
      event("rev-1", 1, "created", null, on("tbl-1")),
    ]);
    mockPrisma.table.findMany.mockResolvedValue([
      { id: "tbl-1", name: "Table 1", tableNumber: "1", floorPlanId: "fp-2" },
    ]);

    const result = await listActivity({ venueId: "venue-a", userSub: "user-1", isAdmin: false });

    expect(result.kind).toBe("ok");
    if (result.kind !== "ok") return;
    expect(result.data.items.map((item) => item.summary)).toEqual([
      "Guest signaled running 15 min late · 5",
      "Reservation moved (party of 2) · 5",
      "Reservation moved to 5",
      "Reservation created for party of 2 · 1",
    ]);
    // The app words an entry in its reader's language from these, not from `summary` (#14846).
    expect(result.data.items[0]?.detail).toMatchObject({
      signal: "running-late",
      signalMinutes: 15,
    });
    expect(result.data.items.map((item) => item.detail?.movedTable)).toEqual([
      undefined,
      false,
      true,
      undefined,
    ]);
    expect(result.data.items[3]?.detail).toMatchObject({
      tableId: "tbl-1",
      tableNumber: "1",
      floorPlanId: "fp-2",
    });
    expect(mockPrisma.table.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { venueId: "venue-a", id: { in: ["tbl-1"] } } })
    );
  });

  it("tells a table upgrade fee charged after a visit from a refund (#14805)", async () => {
    mockPrisma.reservationEvent.findMany.mockResolvedValue([
      {
        id: "rev-1",
        reservationId: "res-1",
        kind: "deposit_transition",
        actorType: "system",
        actorId: "completed-visit-sweep",
        actedVia: null,
        fromState: { depositStatus: "held" },
        toState: { depositStatus: "partial_refunded", upgradeFeeChargedCents: 2_500 },
        createdAt: new Date("2026-12-25T23:00:00.000Z"),
        reservation: null,
      },
      {
        id: "rev-0",
        reservationId: "res-1",
        kind: "deposit_transition",
        actorType: "system",
        actorId: "completed-visit-sweep",
        actedVia: null,
        fromState: { depositStatus: "partial_refunded", upgradeFeeChargedCents: 2_500 },
        toState: { depositStatus: "held" },
        createdAt: new Date("2026-12-25T22:00:00.000Z"),
        reservation: null,
      },
      {
        id: "rev-late-cancel",
        reservationId: "res-2",
        kind: "deposit_transition",
        actorType: "staff",
        actorId: "staff-1",
        actedVia: null,
        fromState: { depositStatus: "held" },
        toState: { depositStatus: "partial_refunded" },
        createdAt: new Date("2026-12-25T21:00:00.000Z"),
        reservation: null,
      },
    ]);

    const result = await listActivity({ venueId: "venue-a", userSub: "user-1", isAdmin: false });

    expect(result.kind === "ok" && result.data.items.map((item) => item.detail)).toMatchObject([
      { fromStatus: "held", toStatus: "upgrade_fee_charged" },
      // A charge that failed is undone, not refunded (#14930).
      { fromStatus: "upgrade_fee_charged", toStatus: "held" },
      // A late cancel that kept part of the deposit really did refund the rest.
      { fromStatus: "held", toStatus: "partial_refunded" },
    ]);
  });

  it("paginates deterministically with exact keyset tie-breaking on (occurredAt, id)", async () => {
    const sameTime = new Date("2026-12-25T21:00:00.000Z");
    mockPrisma.tableEvent.findMany.mockResolvedValue([
      {
        id: "b",
        tableId: "t1",
        fromStatus: "AVAILABLE",
        toStatus: "OCCUPIED",
        actorType: "staff",
        actorId: "s1",
        reservationId: null,
        actedVia: null,
        createdAt: sameTime,
        table: { name: "T1", tableNumber: "1", floorPlanId: null },
      },
      {
        id: "a",
        tableId: "t2",
        fromStatus: "OCCUPIED",
        toStatus: "DIRTY",
        actorType: "staff",
        actorId: "s1",
        reservationId: null,
        actedVia: null,
        createdAt: sameTime,
        table: { name: "T2", tableNumber: "2", floorPlanId: null },
      },
    ]);

    const page1 = await listActivity({
      venueId: "venue-a",
      categories: "table",
      limit: 1,
      userSub: "user-1",
      isAdmin: false,
    });
    expect(page1.kind).toBe("ok");
    if (page1.kind !== "ok") return;
    expect(page1.data.items.map((i) => i.id)).toEqual(["table:b"]);
    expect(page1.data.nextCursor).not.toBeNull();

    const page2 = await listActivity({
      venueId: "venue-a",
      categories: "table",
      limit: 1,
      cursor: page1.data.nextCursor!,
      userSub: "user-1",
      isAdmin: false,
    });
    expect(page2.kind).toBe("ok");
    if (page2.kind !== "ok") return;
    expect(page2.data.items.map((i) => i.id)).toEqual(["table:a"]);
    expect(page2.data.nextCursor).toBeNull();
  });

  it("reaches every event of one category, whatever the page size or shared timestamps", async () => {
    // 11 events over 4 instants: more share an instant than fit on a page.
    const rows = Array.from({ length: 11 }, (_, i) => ({
      id: `e${String(i).padStart(2, "0")}`,
      tableId: "t1",
      fromStatus: "AVAILABLE",
      toStatus: "OCCUPIED",
      actorType: "staff",
      actorId: "s1",
      reservationId: null,
      actedVia: null,
      createdAt: new Date(Date.UTC(2026, 11, 25, 21, Math.floor(i / 3))),
      table: { name: "T1", tableNumber: "1", floorPlanId: null },
    })).reverse();
    serveTableEvents(rows);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listActivity({
        venueId: "venue-a",
        categories: "table",
        limit: 2,
        cursor,
        userSub: "user-1",
        isAdmin: false,
      });
      if (page.kind !== "ok") throw new Error(page.kind);
      seen.push(...page.data.items.map((item) => item.id));
      cursor = page.data.nextCursor ?? undefined;
    } while (cursor);

    expect(seen).toEqual(rows.map((row) => `table:${row.id}`));
  });

  it("skips availabilityChange when actorType is guest/system and filters actedVia for agent", async () => {
    await listActivity({
      venueId: "venue-a",
      actorType: "guest",
      userSub: "user-1",
      isAdmin: false,
    });
    expect(mockPrisma.availabilityChange.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.reservationEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ actorType: "guest" }),
      })
    );

    vi.clearAllMocks();
    mockPrisma.venue.findUnique.mockResolvedValue(VENUE_A);
    mockGetMemberVenueIds.mockResolvedValue(["venue-a"]);
    mockPrisma.reservationEvent.findMany.mockResolvedValue([]);
    mockPrisma.tableEvent.findMany.mockResolvedValue([]);
    mockPrisma.availabilityChange.findMany.mockResolvedValue([]);

    await listActivity({
      venueId: "venue-a",
      actorType: "agent",
      userSub: "user-1",
      isAdmin: false,
    });
    expect(mockPrisma.availabilityChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ actedVia: "agent" }),
      })
    );
    expect(mockPrisma.reservationEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ actedVia: "agent" }),
      })
    );
  });

  it("offers undo on the newest change in force only, as the change list does (#15351)", async () => {
    const row = (id: string, minute: number) => ({
      id,
      actorId: "s1",
      actorName: "Jordan",
      actedVia: null,
      at: new Date(Date.UTC(2026, 11, 25, 20, minute)),
      kind: "config",
      summary: "Availability updated",
      summaryDetail: { code: "config_saved", added: 1, changed: 0, removed: 0 },
      affectedFrom: null,
      affectedTo: null,
      notifiedGuests: false,
      revertedById: null,
      inverse: { version: 2 },
    });
    mockPrisma.availabilityChange.findMany.mockResolvedValue([row("new", 2), row("old", 1)]);
    mockPrisma.availabilityChange.findFirst.mockResolvedValue(row("new", 2));

    const res = await listActivity({
      venueId: "venue-a",
      categories: "availability",
      userSub: "user-1",
      isAdmin: false,
    });

    expect(res.kind).toBe("ok");
    if (res.kind !== "ok") return;
    const changes = res.data.items.map((item) => item.detail?.change);
    expect(changes.map((change) => [change?.id, change?.revertible])).toEqual([
      ["new", true],
      ["old", false],
    ]);
    expect(changes[0]?.detail).toMatchObject({ code: "config_saved", added: 1 });
  });

  it("filters case-insensitively with q and uses bounded search scan", async () => {
    mockPrisma.availabilityChange.findMany.mockResolvedValue([
      {
        id: "chg-1",
        actorId: "s1",
        actorName: "Jordan",
        actedVia: null,
        at: new Date("2026-12-25T20:00:00.000Z"),
        kind: "closure",
        summary: "Closed rooftop for wind",
        affectedFrom: null,
        notifiedGuests: false,
        revertedById: null,
      },
      {
        id: "chg-2",
        actorId: "s2",
        actorName: "Alex",
        actedVia: null,
        at: new Date("2026-12-25T19:00:00.000Z"),
        kind: "config",
        summary: "Updated dinner pacing",
        affectedFrom: null,
        notifiedGuests: false,
        revertedById: null,
      },
    ]);

    const res = await listActivity({
      venueId: "venue-a",
      categories: "availability",
      q: "ROOFTOP",
      limit: 10,
      userSub: "user-1",
      isAdmin: false,
    });
    expect(res.kind).toBe("ok");
    if (res.kind !== "ok") return;
    expect(res.data.items.map((i) => i.id)).toEqual(["availability:chg-1"]);
    expect(mockPrisma.availabilityChange.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 44 })
    );
  });

  it("finds an entry by the words the reader's page shows for it (#14846)", async () => {
    const row = (id: string, fromStatus: string, toStatus: string, minute: number) => ({
      id,
      tableId: "t1",
      fromStatus,
      toStatus,
      actorType: "staff",
      actorId: "s1",
      reservationId: null,
      actedVia: null,
      createdAt: new Date(Date.UTC(2026, 11, 25, 19, minute)),
      table: { name: "T", tableNumber: "1", floorPlanId: null },
    });
    mockPrisma.tableEvent.findMany.mockResolvedValue([
      row("e2", "OCCUPIED", "DIRTY", 2),
      row("e1", "AVAILABLE", "OCCUPIED", 1),
    ]);
    const res = await listActivity({
      venueId: "venue-a",
      categories: "table",
      q: "por limpiar",
      shown: "table:DIRTY",
      limit: 10,
      userSub: "user-1",
      isAdmin: false,
    });
    expect(res.kind === "ok" && res.data.items.map((i) => i.id)).toEqual(["table:e2"]);
  });

  it("finds a nameless row by the actor the reader's page shows on it (#15472)", async () => {
    const row = (id: string, actorType: string, minute: number) => ({
      id,
      tableId: "t1",
      fromStatus: "AVAILABLE",
      toStatus: "OCCUPIED",
      actorType,
      actorId: "a1",
      reservationId: null,
      actedVia: null,
      createdAt: new Date(Date.UTC(2026, 11, 25, 19, minute)),
      table: { name: "T", tableNumber: "1", floorPlanId: null },
    });
    mockPrisma.tableEvent.findMany.mockResolvedValue([
      row("e2", "system", 2),
      row("e1", "staff", 1),
    ]);
    const res = await listActivity({
      venueId: "venue-a",
      categories: "table",
      q: "staff",
      shown: "actor:staff",
      limit: 10,
      userSub: "user-1",
      isAdmin: false,
    });
    expect(res.kind === "ok" && res.data.items.map((i) => i.id)).toEqual(["table:e1"]);
  });

  it("finds an availability change by the code of the words shown for it", async () => {
    const row = (id: string, code: string, reverted?: boolean) => ({
      id,
      actorId: "s1",
      actorName: "Sam",
      actedVia: null,
      at: new Date("2026-12-25T19:00:00.000Z"),
      kind: "tonight",
      summary: "Tonight",
      affectedFrom: null,
      affectedTo: null,
      notifiedGuests: false,
      revertedById: null,
      summaryDetail: { code, ...(reverted ? { reverted } : {}) },
    });
    mockPrisma.availabilityChange.findMany.mockResolvedValue([
      row("c3", "tonight_ended"),
      row("c2", "tonight_pause_online"),
      row("c1", "tonight_close_early", true),
    ]);
    const found = async (shown: string) => {
      const res = await listActivity({
        venueId: "venue-a",
        categories: "availability",
        q: "words only the screen has",
        shown,
        limit: 10,
        userSub: "user-1",
        isAdmin: false,
      });
      return res.kind === "ok" && res.data.items.map((i) => i.id);
    };
    expect(await found("change:tonight_pause_online")).toEqual(["availability:c2"]);
    expect(await found("change:reverted")).toEqual(["availability:c1"]);
  });

  describe("search further back than one scan", () => {
    /** `count` seatings, one a minute, newest first; only the oldest is at table "Patio". */
    const seatings = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `e${String(count - i).padStart(5, "0")}`,
        tableId: "t1",
        fromStatus: "AVAILABLE",
        toStatus: "OCCUPIED",
        actorType: "staff",
        actorId: "s1",
        reservationId: null,
        actedVia: null,
        createdAt: new Date(Date.UTC(2026, 11, 25) - i * 60_000),
        table: { name: "T", tableNumber: i === count - 1 ? "Patio" : "1", floorPlanId: null },
      }));
    const search = (cursor?: string) =>
      listActivity({
        venueId: "venue-a",
        categories: "table",
        q: "patio",
        limit: 10,
        cursor,
        userSub: "user-1",
        isAdmin: false,
      });

    it("finds a match older than the newest events", async () => {
      serveTableEvents(seatings(500));
      const page = await search();
      if (page.kind !== "ok") throw new Error(page.kind);
      expect(page.data.items.map((item) => item.id)).toEqual(["table:e00001"]);
      expect(page.data.nextCursor).toBeNull();
    });

    it("offers to keep looking when it stops before the end", async () => {
      serveTableEvents(seatings(3000));
      const first = await search();
      if (first.kind !== "ok") throw new Error(first.kind);
      expect(first.data.items).toEqual([]);
      expect(first.data.nextCursor).not.toBeNull();

      const second = await search(first.data.nextCursor!);
      if (second.kind !== "ok") throw new Error(second.kind);
      expect(second.data.items.map((item) => item.id)).toEqual(["table:e00001"]);
    });
  });
});

describe("listActivity date-only bounds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRunWithVenueContext.mockImplementation(
      async (_venueId: string, fn: () => Promise<unknown>) => fn()
    );
    mockPrisma.reservationEvent.findMany.mockResolvedValue([]);
    mockPrisma.availabilityChange.findMany.mockResolvedValue([]);
    mockGetMemberVenueIds.mockResolvedValue(["venue-a"]);
  });

  it.each([
    [
      "America/Los_Angeles",
      "2026-12-28",
      "2026-12-28",
      "2026-12-28T08:00:00.000Z",
      "2026-12-29T07:59:59.999Z",
    ],
    [
      "Asia/Tokyo",
      "2026-12-28",
      "2026-12-28",
      "2026-12-27T15:00:00.000Z",
      "2026-12-28T14:59:59.999Z",
    ],
    // DST starts: a 23-hour day.
    [
      "America/Los_Angeles",
      "2027-03-14",
      "2027-03-14",
      "2027-03-14T08:00:00.000Z",
      "2027-03-15T06:59:59.999Z",
    ],
    // A full timestamp passes through, even when it is past the UTC end of the other bound's day.
    [
      "America/Los_Angeles",
      "2026-12-29T05:00:00.000Z",
      "2026-12-28",
      "2026-12-29T05:00:00.000Z",
      "2026-12-29T07:59:59.999Z",
    ],
    ["UTC", "9999-12-31", "9999-12-31", "9999-12-31T00:00:00.000Z", "9999-12-31T23:59:59.999Z"],
  ])("in %s, %s to %s covers the venue's days", async (ianaTimezone, from, to, start, end) => {
    mockPrisma.venue.findUnique.mockResolvedValue({ ...VENUE_A, ianaTimezone });
    mockPrisma.tableEvent.findMany.mockResolvedValue([]);

    await listActivity({ venueId: "venue-a", from, to, userSub: "user-1", isAdmin: false });

    expect(mockPrisma.tableEvent.findMany.mock.calls[0]?.[0].where.createdAt).toEqual({
      gte: new Date(start),
      lte: new Date(end),
    });
  });
});
