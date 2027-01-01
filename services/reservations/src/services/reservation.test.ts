import { refusalDetail, type Refused } from "./booking-refusal.js";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type * as SlotRules from "./slot-rules.js";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: {
        findUnique: vi.fn(),
      },
      table: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
      },
      reservation: {
        findMany: vi.fn(),
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
        count: vi.fn(),
      },
      waitlistEntry: { findFirst: vi.fn().mockResolvedValue(null) },
      tableEvent: { findMany: vi.fn().mockResolvedValue([]) },
      reservationTimeUpgradeAuthorization: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: vi.fn(),
      $queryRaw: vi.fn(),
    },
  });
});

vi.mock("./availability-config-v2.js", () => ({ loadConfigStateV2: vi.fn(async () => null) }));
vi.mock("./current-service-day.js", { spy: true });
vi.mock("./availability.js", () => ({
  availabilityService: {
    fetchConflictData: vi.fn(),
    estimateDuration: vi.fn(),
    findBestTable: vi.fn(),
    turnMinutes: vi.fn(async () => 90),
  },
}));

vi.mock("./slot-rules.js", async (importOriginal) => {
  const actual = await importOriginal<typeof SlotRules>();
  return { ...actual, checkTableConflict: vi.fn(), checkPacingForSlot: vi.fn() };
});

vi.mock("./guest-link.js", () => ({ resolveGuestLink: vi.fn() }));

vi.mock("./assert-bookable.js", () => ({
  assertBookable: vi.fn().mockReturnValue(undefined),
  judgeBooking: vi.fn().mockResolvedValue({ kind: "ok" }),
}));

import { reservationService } from "./reservation.js";
import { EVENT_HOLD_RELEASE_REASONS, type ReservationStatus } from "@mbe/types";
import { guestService } from "./guest.js";
import { currentServiceDay } from "./current-service-day.js";
import { resolveGuestLink } from "./guest-link.js";
import { prisma } from "./database.js";
import { availabilityService } from "./availability.js";
import { checkTableConflict, checkPacingForSlot } from "./slot-rules.js";
import { assertBookable, judgeBooking, type GateRejection } from "./assert-bookable.js";
import { ReservationTransitionError } from "./reservation-state-machine.js";
import { tableCombinationService } from "./table-combination.js";
import { getCurrentVenueId } from "./venue-context-store.js";
import { ROOMY_TABLE_ROW } from "./table-fit-row.test-support.js";

/** Role statements from `listByUserId`'s venue-id transaction. */
let roleStatements: string[] = [];

/** Mocks the `app_reservation_venue_ids_for_user` SECURITY DEFINER call. */
function mockUserVenueIds(venueIds: string[]): void {
  roleStatements = [];
  vi.mocked(prisma.$queryRaw).mockResolvedValueOnce(
    venueIds.map((venueId) => ({ app_reservation_venue_ids_for_user: venueId })) as never
  );
  vi.mocked(prisma.$transaction).mockImplementationOnce((async (
    fn: (tx: unknown) => Promise<unknown>
  ) =>
    fn({
      $executeRawUnsafe: vi.fn(async (sql: string) => {
        roleStatements.push(sql);
        return 0;
      }),
      $queryRaw: prisma.$queryRaw,
    })) as never);
}

const NOW = new Date("2026-05-05T18:00:00Z");

function makePrismaTable() {
  return {
    id: "table-1",
    name: "Table 1",
    tableNumber: "1",
    capacity: 4,
    minCovers: 1,
    maxCovers: 6,
    location: "Main Floor",
    isActive: true,
    priority: 0,
    status: "AVAILABLE",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function makePrismaReservation(overrides: Record<string, unknown> = {}) {
  return {
    id: "res-1",
    date: new Date("2026-05-05"),
    startTime: new Date("2026-05-05T18:00:00Z"),
    endTime: new Date("2026-05-05T19:30:00Z"),
    partySize: 2,
    status: "PENDING",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "John Doe",
    guestEmail: "john@example.com",
    guestPhone: "+15551234567",
    guestId: null,
    userId: "user-1",
    tableId: "table-1",
    table: makePrismaTable(),
    venueId: "venue-1",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/**
 * Queues one passthrough transaction on prisma.$transaction for the bookSlot
 * seam: the advisory-lock $executeRaw is a no-op, conflict re-checks default to
 * "free", and create/update return the given row.
 */
function useSlotTxOnce(reservationRow: unknown = makePrismaReservation()) {
  const tx = {
    $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
    reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
    reservationTimeUpgradeAuthorization: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    venue: { findUnique: vi.fn().mockResolvedValue({ settings: null }) },
    reservation: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(reservationRow),
      update: vi.fn().mockResolvedValue(reservationRow),
    },
    reservationHold: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  vi.mocked(prisma.$transaction).mockImplementationOnce(((
    fn: (client: unknown) => Promise<unknown>
  ) => fn(tx)) as never);
  return tx;
}

/**
 * Default transaction client: a passthrough whose model delegates are the
 * `prisma` mocks, so a test written against `prisma.reservation.*` still
 * observes writes that now run inside an explicit transaction. Tests that need
 * to assert on the transaction client itself queue their own via
 * `useSlotTxOnce` or `mockImplementationOnce`.
 */
const defaultTx = {
  $executeRawUnsafe: vi.fn().mockResolvedValue(0),
  $executeRaw: vi.fn().mockResolvedValue(0),
  $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
  reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
  reservationTimeUpgradeAuthorization: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
};

const detailOf = (result: object) =>
  refusalDetail((result as Refused).refusal as Parameters<typeof refusalDetail>[0]);

const ok = <T extends { success: boolean }>(result: T) => result as Extract<T, { success: true }>;

describe("reservationService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.$transaction).mockImplementation(((
      fn: (client: unknown) => Promise<unknown>
    ) => fn(Object.assign(defaultTx, prisma, { $transaction: undefined }))) as never);
    // Default before-state for the in-transaction read `update` now does.
    vi.mocked(prisma.reservation.findUnique).mockResolvedValue(makePrismaReservation() as never);
    // Default: empty pre-fetched slices; individual tests override as needed.
    vi.mocked(availabilityService.fetchConflictData).mockResolvedValue({
      reservations: [],
      holds: [],
    });
    vi.mocked(checkTableConflict).mockReturnValue(false);
    vi.mocked(checkPacingForSlot).mockReturnValue(true);
    // assertBookable: slot is bookable by default (returns undefined = no error).
    vi.mocked(assertBookable).mockReturnValue(undefined);
    vi.mocked(judgeBooking).mockResolvedValue({ kind: "ok" });
    // Default: every table the suite names belongs to venue-1, the venue every
    // fixture books at. The cross-venue suite below overrides this.
    vi.mocked(prisma.table.findUnique).mockResolvedValue({
      venueId: "venue-1",
      capacity: 8,
      minCovers: 1,
      maxCovers: null,
    } as never);
  });

  describe("list", () => {
    it("returns paginated reservations", async () => {
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
        makePrismaReservation(),
      ] as never);

      const result = await reservationService.list({
        page: 1,
        limit: 10,
      });

      expect(result.data).toHaveLength(1);
      const [reservation] = result.data;
      if (!reservation) throw new Error("expected a reservation");
      expect(reservation.id).toBe("res-1");
      expect(reservation.status).toBe("PENDING");
      expect(typeof reservation.startTime).toBe("string");
      expect(typeof reservation.date).toBe("string");
      expect(reservation.table?.id).toBe("table-1");
      expect(result.pagination.total).toBe(1);
      expect(prisma.reservation.count).not.toHaveBeenCalled();
    });

    it("names the tables a party has left while its booking still runs (#14357)", async () => {
      const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
      const underway = { status: "CONFIRMED", startTime: ago(30), endTime: ago(-60) };
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
        makePrismaReservation({ ...underway, id: "left" }),
        makePrismaReservation({ ...underway, id: "late", tableId: "table-2" }),
      ] as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([
        { id: "table-1", status: "AVAILABLE" },
        { id: "table-2", status: "AVAILABLE" },
      ] as never);
      vi.mocked(prisma.tableEvent.findMany).mockResolvedValueOnce([
        { tableId: "table-1", reservationId: "left", toStatus: "OCCUPIED", createdAt: ago(28) },
        { tableId: "table-1", reservationId: null, toStatus: "DIRTY", createdAt: ago(5) },
      ] as never);

      const { data } = await reservationService.list({ page: 1, limit: 10, venueId: "venue-1" });

      expect(data.map((r) => r.leftTableIds)).toEqual([["table-1"], undefined]);
    });

    it("names the tables a party seated early is sitting at (#14427)", async () => {
      const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
      const soon = { status: "CONFIRMED", startTime: ago(-40), endTime: ago(-130) };
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
        makePrismaReservation({ ...soon, id: "early" }),
        makePrismaReservation({ ...soon, id: "due", tableId: "table-2" }),
      ] as never);
      vi.mocked(prisma.table.findMany).mockResolvedValueOnce([
        { id: "table-1", status: "OCCUPIED" },
        { id: "table-2", status: "OCCUPIED" },
      ] as never);
      vi.mocked(prisma.tableEvent.findMany).mockResolvedValueOnce([
        { tableId: "table-1", reservationId: "early", toStatus: "OCCUPIED", createdAt: ago(3) },
      ] as never);

      const { data } = await reservationService.list({ page: 1, limit: 10, venueId: "venue-1" });

      expect(data.map((r) => r.seatedTableIds)).toEqual([["table-1"], undefined]);
      expect(data.map((r) => r.leftTableIds)).toEqual([undefined, undefined]);
    });

    it("filters by date", async () => {
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);

      await reservationService.list({ page: 1, limit: 10, date: "2026-05-05" });

      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            date: new Date("2026-05-05"),
          }),
        })
      );
    });

    it("filters by status", async () => {
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);

      await reservationService.list({
        page: 1,
        limit: 10,
        status: "CONFIRMED",
      });

      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: "CONFIRMED" }),
        })
      );
    });

    it("filters by tableId and venueId", async () => {
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);

      await reservationService.list({
        page: 1,
        limit: 10,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tableId: "table-1",
            venueId: "venue-1",
          }),
        })
      );
    });

    it("lists one guest's bookings newest first, and a day's in time order", async () => {
      vi.mocked(prisma.reservation.findMany).mockResolvedValue([] as never);

      await reservationService.list({ page: 1, limit: 5, guestId: "guest-1" });
      await reservationService.list({ page: 1, limit: 5, date: "2026-05-05" });

      const orders = vi
        .mocked(prisma.reservation.findMany)
        .mock.calls.map(([args]) => args?.orderBy);
      expect(orders).toEqual([
        [{ date: "desc" }, { startTime: "desc" }, { id: "asc" }],
        [{ date: "asc" }, { startTime: "asc" }, { id: "asc" }],
      ]);
    });

    it("finds bookings by part of the guest's name, newest first (#14249)", async () => {
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([{ id: "accented" }]);

      await reservationService.list({ page: 1, limit: 5, venueId: "venue-1", guestName: "park" });

      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            venueId: "venue-1",
            OR: [
              { guestName: { contains: "park", mode: "insensitive" } },
              { guestName: { contains: "park", mode: "insensitive" } },
              { id: { in: ["accented"] } },
            ],
          },
          orderBy: [{ date: "desc" }, { startTime: "desc" }, { id: "asc" }],
        })
      );
    });

    it("filters by guestId (#4865)", async () => {
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);

      await reservationService.list({
        page: 1,
        limit: 10,
        guestId: "guest-1",
      });

      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ guestId: "guest-1" }),
        })
      );
    });

    it("calculates pagination correctly", async () => {
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.reservation.count).mockResolvedValueOnce(25 as never);

      const result = await reservationService.list({ page: 2, limit: 10 });

      expect(result.pagination).toEqual({
        page: 2,
        limit: 10,
        total: 25,
        totalPages: 3,
        hasNext: true,
        hasPrev: true,
      });
    });

    it("runs inside a single transaction and skips count on a partial first page (#13043)", async () => {
      const tx = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        $executeRaw: vi.fn().mockResolvedValue(0),
        reservation: {
          findMany: vi.fn().mockResolvedValue([makePrismaReservation()]),
          count: vi.fn().mockResolvedValue(99),
        },
      };
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) => fn(tx)) as never);

      const result = await reservationService.list({ page: 1, limit: 10, venueId: "venue-1" });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(
        tx.reservation.findMany.mock.invocationCallOrder[0]!
      );
      expect(tx.reservation.findMany).toHaveBeenCalledTimes(1);
      expect(tx.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.objectContaining({
            table: true,
            combination: { select: { members: { select: { tableId: true } } } },
            guest: {
              select: { visitCount: true, communicationPreference: true, unsubscribed: true },
            },
            invites: { select: { revokedAt: true, rsvps: { select: { status: true } } } },
          }),
        })
      );
      expect(tx.reservation.count).not.toHaveBeenCalled();
      expect(prisma.reservation.findMany).not.toHaveBeenCalled();
      expect(prisma.reservation.count).not.toHaveBeenCalled();
      expect(result.pagination.total).toBe(1);
    });

    it("runs findMany and count inside the same single transaction when page 1 is full (#13043)", async () => {
      const tx = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        $executeRaw: vi.fn().mockResolvedValue(0),
        reservation: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              makePrismaReservation({ id: "res-1" }),
              makePrismaReservation({ id: "res-2" }),
            ]),
          count: vi.fn().mockResolvedValue(5),
        },
      };
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) => fn(tx)) as never);

      const result = await reservationService.list({ page: 1, limit: 2, venueId: "venue-1" });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.reservation.findMany).toHaveBeenCalledTimes(1);
      expect(tx.reservation.count).toHaveBeenCalledTimes(1);
      expect(prisma.reservation.findMany).not.toHaveBeenCalled();
      expect(prisma.reservation.count).not.toHaveBeenCalled();
      expect(result.pagination).toEqual({
        page: 1,
        limit: 2,
        total: 5,
        totalPages: 3,
        hasNext: true,
        hasPrev: false,
      });
    });

    it("runs findMany and count inside the same single transaction when page > 1 (#13043)", async () => {
      const tx = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        $executeRaw: vi.fn().mockResolvedValue(0),
        reservation: {
          findMany: vi.fn().mockResolvedValue([makePrismaReservation({ id: "res-11" })]),
          count: vi.fn().mockResolvedValue(11),
        },
      };
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) => fn(tx)) as never);

      const result = await reservationService.list({ page: 2, limit: 10, venueId: "venue-1" });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.reservation.findMany).toHaveBeenCalledTimes(1);
      expect(tx.reservation.count).toHaveBeenCalledTimes(1);
      expect(prisma.reservation.findMany).not.toHaveBeenCalled();
      expect(prisma.reservation.count).not.toHaveBeenCalled();
      expect(result.pagination).toEqual({
        page: 2,
        limit: 10,
        total: 11,
        totalPages: 2,
        hasNext: false,
        hasPrev: true,
      });
    });
  });

  describe("listByUserId", () => {
    it("resolves the user's venue ids via app_reservation_venue_ids_for_user, never an unscoped reservation.findMany (#5369)", async () => {
      mockUserVenueIds(["venue-1"]);
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
        makePrismaReservation(),
      ] as never);

      const result = await reservationService.listByUserId("user-1", 1, 10);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(roleStatements).toEqual(['SET LOCAL ROLE "app_reservations"']);
      expect(result.data).toHaveLength(1);
      expect(prisma.reservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: "user-1", venueId: "venue-1" },
          orderBy: [{ date: "desc" }, { startTime: "desc" }],
        })
      );
    });

    it("reads each venue inside its own runWithVenueContext (one venue at a time)", async () => {
      // `venueRows.map(...)` invokes `runWithVenueContext` synchronously in
      // array order (`AsyncLocalStorage.run` calls its callback synchronously
      // before any `await` inside it), so the two mocked calls below fire in
      // the same order as `mockUserVenueIds`'s list.
      mockUserVenueIds(["venue-1", "venue-2"]);
      const observedVenueIds: Array<string | null> = [];
      vi.mocked(prisma.reservation.findMany)
        .mockImplementationOnce((async () => {
          observedVenueIds.push(getCurrentVenueId());
          return [makePrismaReservation({ venueId: "venue-1" })];
        }) as never)
        .mockImplementationOnce((async () => {
          observedVenueIds.push(getCurrentVenueId());
          return [makePrismaReservation({ venueId: "venue-2" })];
        }) as never);

      await reservationService.listByUserId("user-1", 1, 10);

      expect(observedVenueIds).toEqual(["venue-1", "venue-2"]);
      // The context must not leak past listByUserId's own execution.
      expect(getCurrentVenueId()).toBeNull();
    });

    it("merges reservations from every venue the user booked at, sorted by date/startTime descending", async () => {
      mockUserVenueIds(["venue-1", "venue-2"]);
      vi.mocked(prisma.reservation.findMany)
        .mockResolvedValueOnce([
          makePrismaReservation({
            id: "res-early",
            date: new Date("2026-05-01"),
            venueId: "venue-1",
          }),
        ] as never)
        .mockResolvedValueOnce([
          makePrismaReservation({
            id: "res-late",
            date: new Date("2026-05-10"),
            venueId: "venue-2",
          }),
        ] as never);

      const result = await reservationService.listByUserId("user-1", 1, 10);

      expect(result.data.map((r) => r.id)).toEqual(["res-late", "res-early"]);
      expect(result.pagination.total).toBe(2);
    });

    it("paginates the merged, cross-venue result set", async () => {
      mockUserVenueIds(["venue-1", "venue-2"]);
      vi.mocked(prisma.reservation.findMany)
        .mockResolvedValueOnce([
          makePrismaReservation({ id: "res-a", date: new Date("2026-05-02"), venueId: "venue-1" }),
        ] as never)
        .mockResolvedValueOnce([
          makePrismaReservation({ id: "res-b", date: new Date("2026-05-01"), venueId: "venue-2" }),
        ] as never);

      const result = await reservationService.listByUserId("user-1", 1, 1);

      expect(result.data).toHaveLength(1);
      expect(result.data[0]?.id).toBe("res-a");
      expect(result.pagination.total).toBe(2);
      expect(result.pagination.totalPages).toBe(2);
    });

    it("returns an empty page when the user has no reservations at any venue", async () => {
      mockUserVenueIds([]);

      const result = await reservationService.listByUserId("user-1", 1, 10);

      expect(result.data).toEqual([]);
      expect(result.pagination.total).toBe(0);
      expect(prisma.reservation.findMany).not.toHaveBeenCalled();
    });
  });

  describe("getById", () => {
    it("returns mapped reservation when found", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );

      const result = await reservationService.getById("res-1");

      expect(result).not.toBeNull();
      expect(result!.guestName).toBe("John Doe");
      expect(result!.table).toBeDefined();
    });

    it("returns null when not found", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(null as never);

      expect(await reservationService.getById("missing")).toBeNull();
    });
  });

  describe("created events (reservation-event-log)", () => {
    const request = {
      date: "2026-05-05",
      startTime: "2026-05-05T18:00:00Z",
      endTime: "2026-05-05T19:30:00Z",
      partySize: 2,
      tableId: "table-1",
      venueId: "venue-1",
    };

    function expectOneCreatedEvent(tx: ReturnType<typeof useSlotTxOnce>, actor: object) {
      expect(tx.reservationEvent.create).toHaveBeenCalledTimes(1);
      expect(tx.reservationEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          reservationId: "res-1",
          venueId: "venue-1",
          kind: "created",
          actorType: (actor as { type: string }).type,
          actorId: (actor as { id: string }).id,
          fromState: undefined,
          toState: expect.objectContaining({ tableId: "table-1", partySize: 2 }),
        }),
      });
    }

    it("a staff create runs in an explicit transaction that sets the venue context first", async () => {
      const tx = useSlotTxOnce();
      await reservationService.createWithConflictCheck(request, "user-1");
      expect(tx.$executeRawUnsafe.mock.invocationCallOrder[0]).toBeLessThan(
        tx.reservation.create.mock.invocationCallOrder[0]!
      );
    });

    it("createWithConflictCheck writes one created event", async () => {
      const tx = useSlotTxOnce();
      await reservationService.createWithConflictCheck(request, "user-1", {
        type: "staff",
        id: "user-1",
      });
      expect(tx.reservationEvent.create).toHaveBeenCalledTimes(1);
      expectOneCreatedEvent(tx, { type: "staff", id: "user-1" });
    });

    it("createWalkIn writes one created event", async () => {
      const tx = useSlotTxOnce(makePrismaReservation({ status: "CONFIRMED" }));
      Object.assign(tx, {
        tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
        table: {
          findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
          update: vi.fn().mockResolvedValue(makePrismaTable()),
        },
      });
      await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });
      expect(tx.reservationEvent.create).toHaveBeenCalledTimes(1);
      expectOneCreatedEvent(tx, { type: "system", id: "unattributed" });
    });

    it("a rejected create (conflict) writes no event", async () => {
      vi.mocked(assertBookable).mockReturnValueOnce({ code: "CONFLICT", message: "taken" });
      const result = await reservationService.createWithConflictCheck(request, "user-1");
      expect(result.success).toBe(false);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("a conflict found under the lock writes no event", async () => {
      const tx = useSlotTxOnce();
      tx.reservation.findFirst.mockResolvedValue(makePrismaReservation({ id: "other" }));
      vi.mocked(checkTableConflict).mockReturnValue(true);
      const result = await reservationService.createWithConflictCheck(request, "user-1");
      expect(result.success).toBe(false);
      expect(tx.reservationEvent.create).not.toHaveBeenCalled();
    });

    it("a reservation with venueId null still creates, without an event", async () => {
      const tx = useSlotTxOnce(makePrismaReservation({ venueId: null }));
      const result = await reservationService.createWithConflictCheck({
        ...request,
        venueId: undefined,
      });
      expect(result.success).toBe(true);
      expect(tx.reservationEvent.create).not.toHaveBeenCalled();
    });
  });

  describe("occasion and seatingPreference persistence (#6597)", () => {
    const base = {
      date: "2026-05-05",
      startTime: "2026-05-05T18:00:00Z",
      endTime: "2026-05-05T19:30:00Z",
      partySize: 2,
      tableId: "table-1",
      venueId: "venue-1",
      occasion: "anniversary" as const,
      seatingPreference: "window" as const,
    };
    const persisted = expect.objectContaining({
      data: expect.objectContaining({ occasion: "anniversary", seatingPreference: "window" }),
    });

    it("createWithConflictCheck writes null when the fields are omitted", async () => {
      const tx = useSlotTxOnce();
      await reservationService.createWithConflictCheck({
        ...base,
        occasion: undefined,
        seatingPreference: undefined,
      });
      expect(tx.reservation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ occasion: null, seatingPreference: null }),
        })
      );
    });

    it("createWithConflictCheck writes both fields", async () => {
      const tx = useSlotTxOnce(makePrismaReservation({ status: "PENDING" }));
      await reservationService.createWithConflictCheck(base, "user-1");
      expect(tx.reservation.create).toHaveBeenCalledWith(persisted);
    });

    it("createWalkIn writes both fields", async () => {
      const tx = useSlotTxOnce(makePrismaReservation({ status: "CONFIRMED" }));
      Object.assign(tx, {
        tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
        table: {
          findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
          update: vi.fn().mockResolvedValue(makePrismaTable()),
        },
      });
      await reservationService.createWalkIn({
        partySize: 4,
        tableId: "table-1",
        venueId: "venue-1",
        occasion: "anniversary",
        seatingPreference: "window",
      });
      expect(tx.reservation.create).toHaveBeenCalledWith(persisted);
    });

    it("update writes both fields", async () => {
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(makePrismaReservation() as never);
      await reservationService.update("res-1", {
        occasion: "anniversary",
        seatingPreference: "window",
      });
      expect(prisma.reservation.update).toHaveBeenCalledWith(persisted);
    });

    it("updateWithConflictCheck writes both fields", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(makePrismaReservation() as never);
      await reservationService.updateWithConflictCheck("res-1", {
        occasion: "anniversary",
        seatingPreference: "window",
      });
      expect(prisma.reservation.update).toHaveBeenCalledWith(persisted);
    });
  });

  describe("createWithConflictCheck", () => {
    it("returns success when the slot is bookable", async () => {
      // assertBookable returns undefined (bookable) by default in beforeEach.
      useSlotTxOnce(makePrismaReservation({ status: "PENDING" }));

      const result = await reservationService.createWithConflictCheck(
        {
          date: "2026-05-05",
          startTime: "2026-05-05T18:00:00Z",
          endTime: "2026-05-05T19:30:00Z",
          partySize: 2,
          tableId: "table-1",
          venueId: "venue-1",
        },
        "user-1"
      );

      expect(result.success).toBe(true);
      expect(ok(result).reservation).toBeDefined();
      expect(assertBookable).toHaveBeenCalledTimes(1);
    });

    it("writes to a known guest in the language of their earlier bookings (#14807)", async () => {
      const tx = useSlotTxOnce(makePrismaReservation({ status: "PENDING" }));
      vi.mocked(prisma.reservation.findFirst).mockResolvedValueOnce({ locale: "es-MX" } as never);

      await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
        guestId: "guest-1",
      });

      expect(tx.reservation.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ locale: "es-MX" }) })
      );
    });

    it("judges the slot on the phone channel and returns the gate's rejection", async () => {
      const rejection: GateRejection = { code: "soft-limit", limits: ["after_last_seating"] };
      vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "rejected", rejection });
      const tx = useSlotTxOnce();

      const result = await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result).toMatchObject({
        success: false,
        refusal: { kind: "gate_rejected", rejection },
      });
      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ channel: "phone", tableId: "table-1", partySize: 2 })
      );
      expect(tx.reservation.create).not.toHaveBeenCalled();
    });

    it("returns failure when assertBookable reports CONFLICT", async () => {
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "CONFLICT",
        message: "Table is not available for this time slot",
      });

      const result = await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(false);
      expect(detailOf(result)).toContain("conflict");
      expect(result).toMatchObject({ success: false, refusal: { kind: "unavailable" } });
      expect(availabilityService.fetchConflictData).toHaveBeenCalledTimes(1);
    });

    it("leaves pacing to the booking gate: the pre-check is given no pacing settings", async () => {
      useSlotTxOnce();

      await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(assertBookable).toHaveBeenCalledWith(expect.objectContaining({ settings: null }));
    });

    it("stores a staff override the gate passed, and logs it on the created event", async () => {
      vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "ok", overrideLimits: ["pacing"] });
      const row = makePrismaReservation({
        overrideReason: "Regular, owner approved",
        overrideLimits: ["pacing"],
      });
      const tx = useSlotTxOnce(row);

      const result = await reservationService.createWithConflictCheck(
        {
          date: "2026-05-05",
          startTime: "2026-05-05T18:00:00Z",
          endTime: "2026-05-05T19:30:00Z",
          partySize: 2,
          tableId: "table-1",
          venueId: "venue-1",
          override: { reason: "  Regular, owner approved " },
        },
        "user-1",
        { type: "staff", id: "user-1" }
      );

      expect(result.success).toBe(true);
      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ override: { reason: "  Regular, owner approved " } })
      );
      expect(tx.reservation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            overrideReason: "Regular, owner approved",
            overrideLimits: ["pacing"],
          }),
        })
      );
      expect(tx.reservationEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: "created",
          toState: expect.objectContaining({
            override: { reason: "Regular, owner approved", limits: ["pacing"] },
          }),
        }),
      });
    });

    it("does not store an override when the slot needed none", async () => {
      const tx = useSlotTxOnce();

      await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
        override: { reason: "Just in case" },
      });

      const data = tx.reservation.create.mock.calls[0]![0].data;
      expect(data).not.toHaveProperty("overrideReason");
      expect(data).not.toHaveProperty("overrideLimits");
    });

    it("passes the named table's fit fields to assertBookable and reports a misfit", async () => {
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce({ venueId: "venue-1" } as never)
        .mockResolvedValueOnce({ capacity: 2, minCovers: 1, maxCovers: null } as never);
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "PARTY_DOES_NOT_FIT",
        message: "Party size 12 does not fit this table",
      });

      const result = await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 12,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(assertBookable).toHaveBeenCalledWith(
        expect.objectContaining({ table: { capacity: 2, minCovers: 1, maxCovers: null } })
      );
      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("calls fetchConflictData exactly once — slices reused across the assertBookable check", async () => {
      useSlotTxOnce();

      await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      // Regression guard: fetchConflictData must be called exactly once — the
      // conflict + pacing rules both evaluate over the same pre-fetched slices.
      expect(availabilityService.fetchConflictData).toHaveBeenCalledTimes(1);
      expect(assertBookable).toHaveBeenCalledTimes(1);
    });

    it("resolves venueId from the table when the request omits it", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce({
        id: "table-1",
        venueId: "venue-1",
      } as never);
      useSlotTxOnce();

      const result = await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
      });

      expect(result.success).toBe(true);
      expect(availabilityService.fetchConflictData).toHaveBeenCalledWith("venue-1", "2026-05-05");
      // Pacing is now enforced on this path too: the invariant crosses the single
      // assertBookable seam regardless of where venueId was resolved from.
      expect(assertBookable).toHaveBeenCalledTimes(1);
    });

    it("returns conflict when the no-venueId path reports CONFLICT via assertBookable", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce({
        id: "table-1",
        venueId: "venue-1",
      } as never);
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "CONFLICT",
        message: "Table is not available for this time slot",
      });

      const result = await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
      });

      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "unavailable" } });
    });

    it("two concurrent same-slot bookings: exactly one wins (restored advisory-lock + in-tx re-check)", async () => {
      // #3113 regression: createWithConflictCheck dropped the advisory lock +
      // transaction, so two staff bookings of the same slot could both pass the
      // pre-check and both insert. The write now routes through bookSlot, which
      // re-checks under a per-table advisory lock — exactly one must win.
      const store: Array<{ tableId: string; startTime: Date; endTime: Date }> = [];
      const start = new Date("2026-05-05T18:00:00Z");
      const end = new Date("2026-05-05T19:30:00Z");
      const overlaps = (): boolean =>
        store.some((r) => r.tableId === "table-1" && r.startTime < end && r.endTime > start);
      const pushRow = () => {
        store.push({ tableId: "table-1", startTime: start, endTime: end });
        return makePrismaReservation({ id: `res-${store.length}`, status: "CONFIRMED" });
      };

      // Pre-check passes for both callers (they read the same empty snapshot).
      vi.mocked(checkTableConflict).mockReturnValue(false);
      vi.mocked(checkPacingForSlot).mockReturnValue(true);
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.fetchConflictData).mockResolvedValue({
        reservations: [],
        holds: [],
      });

      // Old, bug path: a bare global create lets both callers insert.
      vi.mocked(prisma.reservation.create).mockImplementation(
        () => Promise.resolve(pushRow()) as never
      );

      // New path: bookSlot's $transaction serializes on the advisory lock and
      // re-checks the shared store in-transaction.
      let chain: Promise<unknown> = Promise.resolve();
      vi.mocked(prisma.$transaction).mockImplementation(((
        fn: (client: unknown) => Promise<unknown>
      ) => {
        const tx = {
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: vi.fn().mockResolvedValue(0),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
          venue: { findUnique: vi.fn().mockResolvedValue({ settings: null }) },
          reservation: {
            findFirst: vi
              .fn()
              .mockImplementation(() => Promise.resolve(overlaps() ? { id: "existing" } : null)),
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockImplementation(() => Promise.resolve(pushRow())),
          },
          reservationHold: {
            findFirst: vi.fn().mockResolvedValue(null),
            findMany: vi.fn().mockResolvedValue([]),
          },
        };
        const run = chain.then(() => fn(tx));
        chain = run.then(
          () => undefined,
          () => undefined
        );
        return run;
      }) as never);

      const request = {
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      };

      const [a, b] = await Promise.all([
        reservationService.createWithConflictCheck(request, "user-1"),
        reservationService.createWithConflictCheck(request, "user-2"),
      ]);

      const successes = [a, b].filter((r) => r.success).length;
      expect(successes).toBe(1);
      expect(store.length).toBe(1);
      // The persistent $transaction implementation above must not leak into
      // later tests (beforeEach only clears call history, not implementations).
      vi.mocked(prisma.$transaction).mockReset();
    });
  });

  describe("update", () => {
    it("updates reservation fields", async () => {
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(
        makePrismaReservation({ notes: "Updated notes" }) as never
      );

      const result = await reservationService.update("res-1", {
        notes: "Updated notes",
      });

      expect(result!.notes).toBe("Updated notes");
    });

    it("returns null for P2025", async () => {
      vi.mocked(prisma.reservation.update).mockRejectedValueOnce({ code: "P2025" } as never);

      expect(await reservationService.update("missing", { notes: "X" })).toBeNull();
    });

    it("re-throws non-P2025 errors", async () => {
      vi.mocked(prisma.reservation.update).mockRejectedValueOnce(new Error("DB error") as never);

      await expect(reservationService.update("res-1", { notes: "X" })).rejects.toThrow("DB error");
    });

    it("updates status to CONFIRMED via a status-guarded CAS", async () => {
      vi.mocked(prisma.reservation.findUnique)
        .mockResolvedValueOnce(makePrismaReservation({ status: "PENDING" }) as never)
        .mockResolvedValueOnce(makePrismaReservation({ status: "CONFIRMED" }) as never);
      vi.mocked(prisma.reservation.updateMany).mockResolvedValueOnce({ count: 1 } as never);

      const result = await reservationService.update("res-1", {
        status: "CONFIRMED",
      });

      expect(result!.status).toBe("CONFIRMED");
      expect(prisma.reservation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "res-1", status: "PENDING" },
          data: expect.objectContaining({ status: "CONFIRMED" }),
        })
      );
      expect(prisma.reservation.update).not.toHaveBeenCalled();
    });

    it("updates status to COMPLETED", async () => {
      vi.mocked(prisma.reservation.findUnique)
        .mockResolvedValueOnce(makePrismaReservation({ status: "CONFIRMED" }) as never)
        .mockResolvedValueOnce(makePrismaReservation({ status: "COMPLETED" }) as never);
      vi.mocked(prisma.reservation.updateMany).mockResolvedValueOnce({ count: 1 } as never);

      const result = await reservationService.update("res-1", {
        status: "COMPLETED",
      });

      expect(result!.status).toBe("COMPLETED");
    });

    it("updates status to NO_SHOW", async () => {
      vi.mocked(prisma.reservation.findUnique)
        .mockResolvedValueOnce(makePrismaReservation({ status: "CONFIRMED" }) as never)
        .mockResolvedValueOnce(makePrismaReservation({ status: "NO_SHOW" }) as never);
      vi.mocked(prisma.reservation.updateMany).mockResolvedValueOnce({ count: 1 } as never);

      const result = await reservationService.update("res-1", {
        status: "NO_SHOW",
      });

      expect(result!.status).toBe("NO_SHOW");
    });

    it("rolls back the status change and rejects when the guest no-show counter write fails (#3231)", async () => {
      // A NO_SHOW transition for a reservation with a guest must record the
      // no-show counter bump in the SAME transaction as the status change —
      // if the guest write fails, the whole thing fails loudly instead of
      // silently under-counting the guest's no-shows.
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "CONFIRMED", guestId: "guest-1" }) as never
      );
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) => {
        const tx = {
          $executeRaw: vi.fn().mockResolvedValue(0),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
          reservationTimeUpgradeAuthorization: {
            updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          reservation: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findUnique: vi.fn().mockResolvedValue(makePrismaReservation({ status: "NO_SHOW" })),
          },
          guest: {
            update: vi.fn().mockRejectedValue(new Error("guest write failed")),
          },
        };
        return fn(tx);
      }) as never);

      await expect(reservationService.update("res-1", { status: "NO_SHOW" })).rejects.toThrow(
        "guest write failed"
      );
    });

    it("bumps the guest no-show counter inside the same transaction as the status CAS", async () => {
      const startTime = new Date("2026-05-05T18:00:00Z");
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "CONFIRMED", guestId: "guest-1", startTime }) as never
      );
      const guestUpdate = vi.fn().mockResolvedValue({
        id: "guest-1",
        venueId: "venue-1",
        email: null,
        phone: null,
        name: "Jane Doe",
        notes: null,
        visitCount: 1,
        noShowCount: 1,
        lastNoShowAt: null,
        lifetimeSpend: null,
        lastVisit: null,
        tags: null,
        dietaryRestrictions: null,
        staffNotes: null,
        communicationPreference: "both",
        createdAt: NOW,
        updatedAt: NOW,
      });
      const txUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) => {
        const tx = {
          $executeRaw: vi.fn().mockResolvedValue(0),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
          reservationTimeUpgradeAuthorization: {
            updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          reservation: {
            updateMany: txUpdateMany,
            findUnique: vi.fn().mockResolvedValue(makePrismaReservation({ status: "NO_SHOW" })),
          },
          guest: { update: guestUpdate },
        };
        return fn(tx);
      }) as never);

      const result = await reservationService.update("res-1", { status: "NO_SHOW" });

      expect(result!.status).toBe("NO_SHOW");
      expect(guestUpdate).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { noShowCount: { increment: 1 } },
      });
      expect(guestUpdate).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { lastNoShowAt: startTime },
      });
      // The status CAS must go through the transaction client, not the
      // top-level prisma client, so both writes commit or roll back together.
      expect(txUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "res-1", status: "CONFIRMED" } })
      );
      expect(prisma.reservation.updateMany).not.toHaveBeenCalled();
    });

    it("records a guest visit inside the same transaction as the COMPLETED status CAS (#6714)", async () => {
      const startTime = new Date("2026-05-05T18:00:00Z");
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "CONFIRMED", guestId: "guest-1", startTime }) as never
      );
      const guestUpdate = vi.fn().mockResolvedValue({
        id: "guest-1",
        venueId: "venue-1",
        email: null,
        phone: null,
        name: "Jane Doe",
        notes: null,
        visitCount: 1,
        noShowCount: 0,
        lastNoShowAt: null,
        lifetimeSpend: null,
        lastVisit: null,
        tags: null,
        dietaryRestrictions: null,
        staffNotes: null,
        communicationPreference: "both",
        createdAt: NOW,
        updatedAt: NOW,
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) =>
        fn({
          $executeRaw: vi.fn().mockResolvedValue(0),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
          reservationTimeUpgradeAuthorization: {
            updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          reservation: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findUnique: vi.fn().mockResolvedValue(makePrismaReservation({ status: "COMPLETED" })),
          },
          guest: { update: guestUpdate },
        })) as never);

      const result = await reservationService.update("res-1", { status: "COMPLETED" });

      expect(result!.status).toBe("COMPLETED");
      expect(guestUpdate).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { visitCount: { increment: 1 } },
      });
      expect(guestUpdate).toHaveBeenCalledWith({
        where: { id: "guest-1" },
        data: { lastVisit: startTime },
      });
      expect(prisma.reservation.updateMany).not.toHaveBeenCalled();
    });

    it("does not record a visit when the COMPLETED CAS loses the race (#6714)", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "CONFIRMED", guestId: "guest-1" }) as never
      );
      const guestUpdate = vi.fn();
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) =>
        fn({
          $executeRaw: vi.fn().mockResolvedValue(0),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
          reservationTimeUpgradeAuthorization: {
            updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          },
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          reservation: { updateMany: vi.fn().mockResolvedValue({ count: 0 }), findUnique: vi.fn() },
          guest: { update: guestUpdate },
        })) as never);

      const result = await reservationService.update("res-1", { status: "COMPLETED" });

      expect(result).toBeNull();
      expect(guestUpdate).not.toHaveBeenCalled();
    });

    it("rejects a second COMPLETED transition before any guest write (#6714)", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "COMPLETED", guestId: "guest-1" }) as never
      );

      await expect(reservationService.update("res-1", { status: "COMPLETED" })).rejects.toThrow();
      expect(prisma.reservation.updateMany).not.toHaveBeenCalled();
    });

    it("persists cancellationReason and cancellationNote when cancelling", async () => {
      vi.mocked(prisma.reservation.findUnique)
        .mockResolvedValueOnce(makePrismaReservation({ status: "PENDING" }) as never)
        .mockResolvedValueOnce(
          makePrismaReservation({
            status: "CANCELLED",
            cancellationReason: "guest_request",
            cancellationNote: "Guest changed plans",
          }) as never
        );
      vi.mocked(prisma.reservation.updateMany).mockResolvedValueOnce({ count: 1 } as never);

      const result = await reservationService.update("res-1", {
        status: "CANCELLED",
        cancellationReason: "guest_request",
        cancellationNote: "Guest changed plans",
      });

      expect(result!.cancellationReason).toBe("guest_request");
      expect(result!.cancellationNote).toBe("Guest changed plans");
      expect(prisma.reservation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "res-1", status: "PENDING" },
          data: expect.objectContaining({
            status: "CANCELLED",
            cancellationReason: "guest_request",
            cancellationNote: "Guest changed plans",
          }),
        })
      );
    });

    it("returns null when the status CAS loses the race (updateMany count 0)", async () => {
      // Another concurrent transition moved the row off the observed status
      // between our read and our write, so the guarded updateMany matches no
      // rows. Returning null lets the caller short-circuit without notifying.
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "CONFIRMED" }) as never
      );
      vi.mocked(prisma.reservation.updateMany).mockResolvedValueOnce({ count: 0 } as never);

      const result = await reservationService.update("res-1", { status: "CANCELLED" });

      expect(result).toBeNull();
      // The post-CAS refetch must never run when the race was lost.
      expect(prisma.reservation.findUnique).toHaveBeenCalledTimes(1);
    });

    it("returns null when the reservation does not exist for a status change", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(null as never);

      const result = await reservationService.update("missing", { status: "CANCELLED" });

      expect(result).toBeNull();
      expect(prisma.reservation.updateMany).not.toHaveBeenCalled();
    });
  });

  describe("update events (reservation-event-log)", () => {
    const eventKinds = () =>
      defaultTx.reservationEvent.create.mock.calls.map(
        (call) => (call[0] as { data: { kind: string } }).data.kind
      );

    function mockStatusChange(from: string, to: string, count = 1) {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: from }) as never
      );
      // A lost CAS returns before the re-read, so queue it only when it runs.
      if (count > 0) {
        vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
          makePrismaReservation({ status: to }) as never
        );
      }
      vi.mocked(prisma.reservation.updateMany).mockResolvedValueOnce({ count } as never);
    }

    it.each([
      ["PENDING", "CONFIRMED", "status_changed"],
      ["CONFIRMED", "COMPLETED", "status_changed"],
      ["CONFIRMED", "CANCELLED", "cancelled"],
      ["CONFIRMED", "NO_SHOW", "no_show"],
    ])("%s -> %s writes exactly one %s event", async (from, to, kind) => {
      mockStatusChange(from, to);

      await reservationService.update(
        "res-1",
        { status: to as never },
        { type: "staff", id: "u1" }
      );

      expect(eventKinds()).toEqual([kind]);
      expect(defaultTx.reservationEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          reservationId: "res-1",
          venueId: "venue-1",
          actorType: "staff",
          actorId: "u1",
          fromState: expect.objectContaining({ status: from }),
          toState: expect.objectContaining({ status: to }),
        }),
      });
    });

    it("a lost CAS writes no event", async () => {
      mockStatusChange("PENDING", "CONFIRMED", 0);

      const result = await reservationService.update("res-1", { status: "CONFIRMED" });

      expect(result).toBeNull();
      expect(defaultTx.reservationEvent.create).not.toHaveBeenCalled();
    });

    it("an invalid transition writes one transition_rejected event and rethrows", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "COMPLETED" }) as never
      );

      await expect(reservationService.update("res-1", { status: "CONFIRMED" })).rejects.toThrow(
        ReservationTransitionError
      );

      expect(eventKinds()).toEqual(["transition_rejected"]);
      expect(defaultTx.reservationEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromState: expect.objectContaining({ status: "COMPLETED" }),
          toState: { status: "CONFIRMED" },
        }),
      });
      expect(prisma.reservation.updateMany).not.toHaveBeenCalled();
    });

    it("a notes-only edit writes one updated event", async () => {
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(
        makePrismaReservation({ notes: "x" }) as never
      );

      await reservationService.update("res-1", { notes: "x" });

      expect(eventKinds()).toEqual(["updated"]);
    });

    it("a slot move writes one moved event on the bookSlot transaction", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      const tx = useSlotTxOnce(makePrismaReservation({ tableId: "table-2" }));

      await reservationService.updateWithConflictCheck(
        "res-1",
        { tableId: "table-2" },
        { type: "staff", id: "u1" }
      );

      expect(tx.reservationEvent.create).toHaveBeenCalledTimes(1);
      expect(tx.reservationEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: "moved",
          actorId: "u1",
          fromState: expect.objectContaining({ tableId: "table-1" }),
          toState: expect.objectContaining({ tableId: "table-2" }),
        }),
      });
      expect(defaultTx.reservationEvent.create).not.toHaveBeenCalled();
    });

    it("the refused status + move combination writes no event (#6882)", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );

      const result = await reservationService.updateWithConflictCheck("res-1", {
        status: "CONFIRMED",
        tableId: "table-2",
      });

      expect(result.success).toBe(false);
      expect(defaultTx.reservationEvent.create).not.toHaveBeenCalled();
    });
  });

  describe("updateWithConflictCheck", () => {
    it("skips conflict check when only notes are updated", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(
        makePrismaReservation({ notes: "New note" }) as never
      );

      const result = await reservationService.updateWithConflictCheck("res-1", {
        notes: "New note",
      });

      expect(result.success).toBe(true);
      expect(availabilityService.fetchConflictData).not.toHaveBeenCalled();
      expect(assertBookable).not.toHaveBeenCalled();
    });

    it.each([
      ["end", { endTime: "2026-05-05T17:30:00Z" }],
      ["start", { startTime: "2026-05-05T22:30:00Z" }],
    ])("refuses a lone %s time that would end the stay before it starts", async (_, patch) => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({
          startTime: new Date("2026-05-05T18:00:00Z"),
          endTime: new Date("2026-05-05T20:00:00Z"),
        }) as never
      );

      const result = await reservationService.updateWithConflictCheck("res-1", patch);

      expect(result).toMatchObject({ success: false, refusal: { kind: "invalid_request" } });
      expect(availabilityService.fetchConflictData).not.toHaveBeenCalled();
    });

    it("keeps a joined booking joined when its party shrinks or only its notes change", async () => {
      const joined = makePrismaReservation({ partySize: 8, combinationId: "combo-1" });
      vi.mocked(prisma.reservation.findUnique).mockResolvedValue(joined as never);
      vi.mocked(prisma.reservation.update).mockResolvedValue(joined as never);
      // The join no longer takes this party, or was retired since.
      const resolve = vi
        .spyOn(tableCombinationService, "resolveActiveCombination")
        .mockResolvedValue(null);

      const smaller = await reservationService.updateWithConflictCheck("res-1", { partySize: 4 });
      const notes = await reservationService.updateWithConflictCheck("res-1", { notes: "Quiet" });
      const larger = await reservationService.updateWithConflictCheck("res-1", { partySize: 9 });

      expect([smaller.success, notes.success]).toEqual([true, true]);
      expect(larger).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
      resolve.mockRestore();
      vi.mocked(prisma.reservation.findUnique).mockReset();
      vi.mocked(prisma.reservation.update).mockReset();
    });

    it("judges a move on the phone channel, excluding itself, and returns the gate's rejection", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      const rejection = { code: "outside-availability", reason: "closed" } as const;
      vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "rejected", rejection });
      const tx = useSlotTxOnce();

      const result = await reservationService.updateWithConflictCheck("res-1", {
        startTime: "2026-05-05T19:00:00Z",
      });

      expect(result).toMatchObject({
        success: false,
        refusal: { kind: "gate_rejected", rejection },
      });
      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ channel: "phone", excludeReservationId: "res-1" })
      );
      expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it("a staff time edit is refused when a closure cancelled the booking meanwhile (status CAS)", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "CONFIRMED" }) as never
      );
      const tx = useSlotTxOnce();
      tx.reservation.update.mockRejectedValueOnce(
        Object.assign(new Error("Record to update not found"), { code: "P2025" })
      );

      const result = await reservationService.updateWithConflictCheck("res-1", {
        startTime: "2026-05-05T19:00:00Z",
      });

      expect(result).toMatchObject({ success: false, refusal: { kind: "unavailable" } });
      expect(tx.reservation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: "res-1", status: "CONFIRMED" }),
        })
      );
      expect(tx.reservationEvent.create).not.toHaveBeenCalled();
    });

    it("a staff time edit on an already-cancelled booking is refused before any write", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "CANCELLED" }) as never
      );

      const result = await reservationService.updateWithConflictCheck("res-1", {
        startTime: "2026-05-05T19:00:00Z",
      });

      expect(result).toMatchObject({ success: false, refusal: { kind: "unavailable" } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("judges a party-size increase on the phone channel and returns the gate's rejection", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      const rejection: GateRejection = { code: "soft-limit", limits: ["party_size"] };
      vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "rejected", rejection });
      const tx = useSlotTxOnce();

      const result = await reservationService.updateWithConflictCheck("res-1", {
        partySize: 4,
        override: { reason: "Regular" },
      });

      expect(result).toMatchObject({
        success: false,
        refusal: { kind: "gate_rejected", rejection },
      });
      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          channel: "phone",
          partySize: 4,
          excludeReservationId: "res-1",
          override: { reason: "Regular" },
        })
      );
      expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it("does not gate a party-size decrease", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ partySize: 4 }) as never
      );
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(
        makePrismaReservation({ partySize: 2 }) as never
      );

      const result = await reservationService.updateWithConflictCheck("res-1", { partySize: 2 });

      expect(result.success).toBe(true);
      expect(judgeBooking).not.toHaveBeenCalled();
    });

    it("tells the gate where a move starts, so a kept booking can move within its closed date", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      const tx = useSlotTxOnce(makePrismaReservation({ tableId: "table-2" }));

      await reservationService.updateWithConflictCheck("res-1", { tableId: "table-2" });

      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ movingFrom: new Date("2026-05-05T18:00:00Z") })
      );
    });

    it("checks the booking invariant via assertBookable when time changes", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      useSlotTxOnce(makePrismaReservation({ startTime: new Date("2026-05-05T19:00:00Z") }));

      const result = await reservationService.updateWithConflictCheck("res-1", {
        startTime: "2026-05-05T19:00:00Z",
      });

      expect(result.success).toBe(true);
      expect(availabilityService.fetchConflictData).toHaveBeenCalledWith("venue-1", "2026-05-05");
      expect(assertBookable).toHaveBeenCalledTimes(1);
    });

    it("checks the booking invariant via assertBookable when tableId changes", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      useSlotTxOnce(makePrismaReservation({ tableId: "table-2" }));

      const result = await reservationService.updateWithConflictCheck("res-1", {
        tableId: "table-2",
      });

      expect(result.success).toBe(true);
      expect(availabilityService.fetchConflictData).toHaveBeenCalledTimes(1);
      expect(assertBookable).toHaveBeenCalledTimes(1);
    });

    it("returns failure when the move creates a CONFLICT (assertBookable)", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "CONFLICT",
        message: "Table is not available for this time slot",
      });

      const result = await reservationService.updateWithConflictCheck("res-1", {
        startTime: "2026-05-05T19:00:00Z",
      });

      expect(result.success).toBe(false);
      expect(detailOf(result)).toContain("conflict");
      expect(result).toMatchObject({ success: false, refusal: { kind: "unavailable" } });
    });

    it("stores a staff override on a move the gate passed, and logs it on the moved event", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      vi.mocked(judgeBooking).mockResolvedValueOnce({
        kind: "ok",
        overrideLimits: ["after_last_seating"],
      });
      const tx = useSlotTxOnce(
        makePrismaReservation({ overrideReason: "VIP", overrideLimits: ["after_last_seating"] })
      );

      const result = await reservationService.updateWithConflictCheck(
        "res-1",
        {
          startTime: "2026-05-05T22:00:00Z",
          endTime: "2026-05-05T23:30:00Z",
          override: { reason: "VIP" },
        },
        { type: "staff", id: "u1" }
      );

      expect(result.success).toBe(true);
      expect(tx.reservation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            overrideReason: "VIP",
            overrideLimits: ["after_last_seating"],
          }),
        })
      );
      expect(tx.reservationEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          kind: "moved",
          toState: expect.objectContaining({
            override: { reason: "VIP", limits: ["after_last_seating"] },
          }),
        }),
      });
    });

    it("re-checks a booking with a stored override against the limits it already overrode (ADR-039)", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ overrideReason: "VIP", overrideLimits: ["pacing"] }) as never
      );
      vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "ok", overrideLimits: ["pacing"] });
      const tx = useSlotTxOnce(makePrismaReservation({ tableId: "table-2" }));

      const result = await reservationService.updateWithConflictCheck("res-1", {
        tableId: "table-2",
      });

      expect(result.success).toBe(true);
      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ priorOverride: { limits: ["pacing"] } })
      );
      // The reason travels with the limits it covered; the move needs no new reason.
      expect(tx.reservation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ overrideReason: "VIP", overrideLimits: ["pacing"] }),
        })
      );
    });

    it("keeps the service buffer off a gated edit that leaves time and table unchanged", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ partySize: 2 }) as never
      );
      const tx = useSlotTxOnce(makePrismaReservation({ partySize: 4 }));

      await reservationService.updateWithConflictCheck("res-1", { partySize: 4 });

      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ ignoreBuffer: true })
      );
    });

    it("respects the service buffer when the table changes", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      const tx = useSlotTxOnce(makePrismaReservation({ tableId: "table-2" }));

      await reservationService.updateWithConflictCheck("res-1", { tableId: "table-2" });

      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.not.objectContaining({ ignoreBuffer: true })
      );
    });

    it("sends no prior override for a booking that carries none", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      const tx = useSlotTxOnce(makePrismaReservation({ tableId: "table-2" }));

      await reservationService.updateWithConflictCheck("res-1", { tableId: "table-2" });

      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.not.objectContaining({ priorOverride: expect.anything() })
      );
    });

    it("clears an earlier override when the new slot needs none", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ overrideReason: "VIP", overrideLimits: ["pacing"] }) as never
      );
      const tx = useSlotTxOnce(makePrismaReservation({ tableId: "table-2" }));

      await reservationService.updateWithConflictCheck("res-1", { tableId: "table-2" });

      expect(tx.reservation.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ overrideReason: null, overrideLimits: [] }),
        })
      );
    });

    it("rejects a table-only move onto a table the party does not fit", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ partySize: 12 }) as never
      );
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce({ venueId: "venue-1" } as never)
        .mockResolvedValueOnce({ capacity: 2, minCovers: 1, maxCovers: null } as never);

      const result = await reservationService.updateWithConflictCheck("res-1", {
        tableId: "table-2",
      });

      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
      expect(assertBookable).not.toHaveBeenCalled();
    });

    it("rejects a party under the target table's minCovers", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ partySize: 2 }) as never
      );
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce({ venueId: "venue-1" } as never)
        .mockResolvedValueOnce({ capacity: 8, minCovers: 6, maxCovers: null } as never);

      const result = await reservationService.updateWithConflictCheck("res-1", {
        tableId: "table-2",
      });

      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
    });

    it("returns failure when reservation not found", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(null as never);

      const result = await reservationService.updateWithConflictCheck("missing", {
        notes: "X",
      });

      expect(result.success).toBe(false);
      expect(detailOf(result)).toBe("Reservation not found");
    });

    it("refuses moving a COMPLETED reservation to another table or time", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ status: "COMPLETED" }) as never
      );

      const result = await reservationService.updateWithConflictCheck("res-1", {
        tableId: "table-2",
      });

      expect(result).toEqual({
        success: false,
        refusal: {
          kind: "unavailable",
          detail: "Reservation changed meanwhile; reload and retry",
          code: "booking-changed",
        },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("rejects a status change combined with a table or time move instead of dropping the status (#6882)", async () => {
      for (const move of [{ tableId: "table-2" }, { startTime: "2026-05-05T19:00:00Z" }]) {
        vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
          makePrismaReservation() as never
        );

        const result = await reservationService.updateWithConflictCheck("res-1", {
          status: "COMPLETED",
          ...move,
        });

        expect(result.success).toBe(false);
        expect(detailOf(result)).toMatch(/status.*separate/i);
        expect(prisma.reservation.update).not.toHaveBeenCalled();
        expect(prisma.reservation.updateMany).not.toHaveBeenCalled();
      }
    });

    it("rejects a partySize-only update that exceeds the assigned table's capacity", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce({
        capacity: 4,
        minCovers: 1,
        maxCovers: null,
      } as never);

      const result = await reservationService.updateWithConflictCheck("res-1", {
        partySize: 10,
      });

      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
      expect(detailOf(result)).toContain("capacity");
      expect(prisma.reservation.update).not.toHaveBeenCalled();
      expect(assertBookable).not.toHaveBeenCalled();
    });

    it("uses the table's maxCovers (not raw capacity) as the party-size ceiling", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce({
        capacity: 4,
        minCovers: 1,
        maxCovers: 2,
      } as never);

      const result = await reservationService.updateWithConflictCheck("res-1", {
        partySize: 3,
      });

      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
    });

    it("allows a partySize-only update within the assigned table's capacity", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce({
        capacity: 4,
        minCovers: 1,
        maxCovers: null,
      } as never);
      // 2 -> 3 is an increase, so it crosses the booking gate's transaction.
      useSlotTxOnce(makePrismaReservation({ partySize: 3 }));

      const result = await reservationService.updateWithConflictCheck("res-1", {
        partySize: 3,
      });

      expect(result.success).toBe(true);
      expect(ok(result).reservation?.partySize).toBe(3);
    });

    it("rejects a slot move whose new partySize exceeds the target table's capacity", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce({
        capacity: 4,
        minCovers: 1,
        maxCovers: null,
      } as never);

      const result = await reservationService.updateWithConflictCheck("res-1", {
        startTime: "2026-05-05T19:00:00Z",
        partySize: 8,
      });

      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
      expect(availabilityService.fetchConflictData).not.toHaveBeenCalled();
    });

    it("excludes the current reservation from the slices passed to assertBookable", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation() as never
      );
      // Return the reservation being moved in the fetched slices so we can verify
      // it is filtered out before the invariant check (no self-conflict/pacing).
      vi.mocked(availabilityService.fetchConflictData).mockResolvedValueOnce({
        reservations: [
          {
            id: "res-1",
            tableId: "table-1",
            startTime: new Date("2026-05-06T18:00:00Z"),
            endTime: new Date("2026-05-06T19:30:00Z"),
            partySize: 2,
          },
        ],
        holds: [],
      });
      useSlotTxOnce();

      await reservationService.updateWithConflictCheck("res-1", {
        date: "2026-05-06",
      });

      const opts = vi.mocked(assertBookable).mock.calls[0]?.[0];
      if (!opts) throw new Error("expected an assertBookable call");
      expect(opts.reservations.some((r) => r.id === "res-1")).toBe(false);
    });
  });

  describe("createWalkIn", () => {
    it("passes the table's fit fields to assertBookable and reports a misfit", async () => {
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce({ venueId: "venue-1" } as never)
        .mockResolvedValueOnce({ capacity: 2, minCovers: 1, maxCovers: null } as never);
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "PARTY_DOES_NOT_FIT",
        message: "Party size 12 does not fit this table",
      });

      const result = await reservationService.createWalkIn({
        partySize: 12,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(assertBookable).toHaveBeenCalledWith(
        expect.objectContaining({ table: { capacity: 2, minCovers: 1, maxCovers: null } })
      );
      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("creates walk-in with CONFIRMED status", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);

      const walkInReservation = makePrismaReservation({
        status: "CONFIRMED",
        guestName: "Walk-in",
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockResolvedValue(walkInReservation),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          };
          return fn(tx);
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 4,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(true);
      expect(ok(result).reservation!.status).toBe("CONFIRMED");
    });

    it.each([
      ["is occupied", "OCCUPIED", null],
      ["is being cleared", "DIRTY", null],
      ["is taken while the walk-in is saved", "AVAILABLE", "P2025"],
    ] as const)("refuses a table that %s (#14731)", async (_when, tableStatus, updateError) => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);
      const tableEvent = vi.fn().mockResolvedValue(undefined);
      const update = updateError
        ? vi.fn().mockRejectedValue(Object.assign(new Error("gone"), { code: updateError }))
        : vi.fn().mockResolvedValue(makePrismaTable());
      let rolledBack = false;
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockResolvedValue(makePrismaReservation({ status: "CONFIRMED" })),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: tableEvent },
            table: {
              findUniqueOrThrow: vi
                .fn()
                .mockResolvedValue({ ...makePrismaTable(), status: tableStatus }),
              update,
            },
          };
          try {
            return await fn(tx);
          } catch (err) {
            rolledBack = true;
            throw err;
          }
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 4,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result).toMatchObject({
        success: false,
        refusal: {
          kind: "unavailable",
          detail: "This table is not free. Pick another table, or clear this one first.",
        },
      });
      expect(rolledBack).toBe(true);
      expect(tableEvent).not.toHaveBeenCalled();
    });

    it("seats the linked waitlist entry in the same transaction as the walk-in (#9606)", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockResolvedValue(makePrismaReservation({ status: "CONFIRMED" })),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
            waitlistEntry: { updateMany },
          };
          return fn(tx);
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 4,
        tableId: "table-1",
        venueId: "venue-1",
        waitlistEntryId: "w1",
      });

      expect(result.success).toBe(true);
      expect(updateMany).toHaveBeenCalledWith({
        where: { id: "w1", venueId: "venue-1", status: { in: ["waiting", "notified"] } },
        data: { status: "seated" },
      });
    });

    describe("a party from the waitlist (#14803)", () => {
      const seatFromWaitlist = async (body: { guestId?: string } = {}) => {
        vi.mocked(checkTableConflict).mockReturnValueOnce(false);
        const create = vi.fn().mockResolvedValue(makePrismaReservation({ status: "CONFIRMED" }));
        vi.mocked(prisma.$transaction).mockImplementationOnce(
          async (fn: (tx: any) => Promise<unknown>) =>
            fn({
              $executeRawUnsafe: vi.fn().mockResolvedValue(0),
              $executeRaw: vi.fn().mockResolvedValue(0),
              $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
              reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
              reservation: { findFirst: vi.fn().mockResolvedValue(null), create },
              reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
              tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
              table: {
                findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
                update: vi.fn().mockResolvedValue({ ...makePrismaTable(), status: "OCCUPIED" }),
              },
              waitlistEntry: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
            })
        );
        await reservationService.createWalkIn({
          partySize: 4,
          tableId: "table-1",
          venueId: "venue-1",
          waitlistEntryId: "w1",
          ...body,
        });
        return create.mock.calls[0]![0].data;
      };

      beforeEach(() => {
        vi.mocked(prisma.waitlistEntry.findFirst).mockResolvedValue({
          guestPhone: "(212) 555-0100",
          guestEmail: "ana@example.com",
          locale: "es-MX",
        } as never);
        vi.mocked(resolveGuestLink).mockResolvedValue({ ok: true, guestId: "guest-ana" });
      });

      it("joins the profile their contact matches, and keeps their language", async () => {
        const saved = await seatFromWaitlist();

        expect(prisma.waitlistEntry.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: "w1", venueId: "venue-1" } })
        );
        expect(resolveGuestLink).toHaveBeenCalledWith({
          venueId: "venue-1",
          guestPhone: "(212) 555-0100",
          guestEmail: "ana@example.com",
        });
        expect(saved).toMatchObject({ guestId: "guest-ana", locale: "es-MX" });
      });

      it("keeps their phone and email on the booking (#14813)", async () => {
        expect(await seatFromWaitlist()).toMatchObject({
          guestPhone: "(212) 555-0100",
          guestEmail: "ana@example.com",
        });
      });

      it("keeps the profile the host picked", async () => {
        const saved = await seatFromWaitlist({ guestId: "guest-picked" });

        expect(saved.guestId).toBe("guest-picked");
        expect(resolveGuestLink).not.toHaveBeenCalled();
      });
    });

    it("refuses, rolling the whole transaction back, when the waitlist entry is no longer waiting (#9606)", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);
      let rolledBack = false;
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockResolvedValue(makePrismaReservation({ status: "CONFIRMED" })),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
            waitlistEntry: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
          };
          try {
            return await fn(tx);
          } catch (err) {
            rolledBack = true;
            throw err;
          }
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 4,
        tableId: "table-1",
        venueId: "venue-1",
        waitlistEntryId: "w1",
      });

      expect(rolledBack).toBe(true);
      expect(result).toEqual({
        success: false,
        refusal: { kind: "waitlist_party_not_waiting" },
      });
    });

    it("is not refused by Tonight's soft limits: walk-ins are counted, never gated (#7765)", async () => {
      // The availability gate is where Tonight's coverCap lives. A walk-in must
      // never cross it, so the door is never turned away by a host's lowered cap.
      vi.mocked(judgeBooking).mockResolvedValue({
        kind: "rejected",
        rejection: { code: "soft-limit", limits: ["pacing"] },
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) =>
          fn({
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockResolvedValue(makePrismaReservation({ status: "CONFIRMED" })),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          })
      );

      const result = await reservationService.createWalkIn({
        partySize: 4,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(true);
      expect(judgeBooking).not.toHaveBeenCalled();
    });

    it("uses default 90 minute duration", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockImplementation((args) => {
                const startTime = args.data.startTime as Date;
                const endTime = args.data.endTime as Date;
                const durationMs = endTime.getTime() - startTime.getTime();
                expect(durationMs).toBe(90 * 60 * 1000);
                return makePrismaReservation({ status: "CONFIRMED" });
              }),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          };
          return fn(tx);
        }
      );

      await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });
    });

    it("uses custom duration when provided", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockImplementation((args) => {
                const startTime = args.data.startTime as Date;
                const endTime = args.data.endTime as Date;
                const durationMs = endTime.getTime() - startTime.getTime();
                expect(durationMs).toBe(60 * 60 * 1000);
                return makePrismaReservation({ status: "CONFIRMED" });
              }),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          };
          return fn(tx);
        }
      );

      await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
        durationMinutes: 60,
      });
    });

    it("persists a supplied guestId and includes the guest relation (booking-guest-reuse M1.5)", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);
      const guest = { visitCount: 12, communicationPreference: "both", unsubscribed: false };
      let createArgs: any;

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockImplementation((args) => {
                createArgs = args;
                return makePrismaReservation({
                  status: "CONFIRMED",
                  guestName: "Walk-in",
                  guestId: "gst_1",
                  guest,
                });
              }),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          };
          return fn(tx);
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
        guestId: "gst_1",
      });

      expect(createArgs.data.guestId).toBe("gst_1");
      expect(createArgs.data.guestEmail).toBeNull();
      expect(createArgs.data.guestPhone).toBeNull();
      expect(createArgs.include.guest.select).toEqual({
        visitCount: true,
        communicationPreference: true,
        unsubscribed: true,
      });
      expect(createArgs.include.table).toBe(true);
      expect(result.success).toBe(true);
      expect(ok(result).reservation!.guestId).toBe("gst_1");
      expect(ok(result).reservation!.guest).toEqual(guest);
    });

    it("writes guestId null and links nothing when no guestId is supplied (SC7)", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);
      let createArgs: any;

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockImplementation((args) => {
                createArgs = args;
                return makePrismaReservation({ status: "CONFIRMED", guestName: "Walk-in" });
              }),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          };
          return fn(tx);
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(createArgs.data.guestId).toBeNull();
      expect(result.success).toBe(true);
      expect(ok(result).reservation).toMatchObject({
        id: "res-1",
        status: "CONFIRMED",
        guestName: "Walk-in",
        guestId: null,
        guest: null,
        tableId: "table-1",
        venueId: "venue-1",
      });
    });

    it("returns failure when assertBookable reports CONFLICT", async () => {
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "CONFLICT",
        message: "Table is not available for this time slot",
      });

      const result = await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(false);
      expect(detailOf(result)).toBe(
        "This table is not available for that long. Pick another table."
      );
      expect(availabilityService.fetchConflictData).toHaveBeenCalledTimes(1);
    });

    it("returns failure when assertBookable reports PACING_EXCEEDED", async () => {
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "PACING_EXCEEDED",
        message: "Pacing limit reached. Maximum 4 covers per time window.",
      });

      const result = await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(false);
      expect(detailOf(result)).toContain("Pacing limit");
    });

    it("returns failure when table has conflict", async () => {
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "CONFLICT",
        message: "Table is not available for this time slot",
      });

      const result = await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(false);
      expect(detailOf(result)).toBe(
        "This table is not available for that long. Pick another table."
      );
      expect(availabilityService.fetchConflictData).toHaveBeenCalledTimes(1);
    });

    it("returns failure when conflicting reservation found in transaction", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue({ id: "conflict" }),
              create: vi.fn(),
            },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          };
          return fn(tx);
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(false);
      expect(detailOf(result)).toBe(
        "This table is not available for that long. Pick another table."
      );
    });

    it("defaults guestName to Walk-in", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: vi.fn().mockImplementation((args) => {
                expect(args.data.guestName).toBe("Walk-in");
                return makePrismaReservation({
                  status: "CONFIRMED",
                  guestName: "Walk-in",
                });
              }),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          };
          return fn(tx);
        }
      );

      await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });
    });

    it("acquires the table advisory lock BEFORE the in-transaction conflict check", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);

      const callOrder: string[] = [];
      const executeRaw = vi.fn().mockImplementation((sql: any) => {
        // The transaction's $executeRaw also carries setVenueContext's
        // set_config call (ADR-026 part 6) as its first invocation — only
        // the advisory-lock call itself is asserted/ordered here.
        const sqlText = sql.sql ?? String(sql);
        if (sqlText.includes("pg_advisory_xact_lock")) {
          callOrder.push("lock");
          // tableId bound as a parameter, never string-interpolated.
          expect(sql.values).toContain("table-1");
        }
        return Promise.resolve(0);
      });

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: executeRaw,
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockImplementation(() => {
                callOrder.push("reservation.findFirst");
                return Promise.resolve(null);
              }),
              create: vi.fn().mockResolvedValue(makePrismaReservation({ status: "CONFIRMED" })),
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: vi.fn().mockResolvedValue(makePrismaTable()),
            },
          };
          return fn(tx);
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(true);
      // Two $executeRaw calls: setVenueContext's set_config (ADR-026 part 6)
      // first, then the advisory lock.
      expect(executeRaw).toHaveBeenCalledTimes(2);
      expect(callOrder[0]).toBe("lock");
      expect(callOrder.indexOf("lock")).toBeLessThan(callOrder.indexOf("reservation.findFirst"));
    });

    it("updates the table to OCCUPIED inside the same transaction and returns it", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);

      const tableUpdate = vi.fn().mockResolvedValue(makePrismaTable());
      const tableEventCreate = vi.fn().mockResolvedValue(undefined);
      const reservationCreate = vi
        .fn()
        .mockResolvedValue(makePrismaReservation({ status: "CONFIRMED" }));

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: reservationCreate,
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: tableEventCreate },
            table: {
              findUniqueOrThrow: vi
                .fn()
                .mockResolvedValue({ status: "AVAILABLE", venueId: "venue-1" }),
              update: tableUpdate,
            },
          };
          return fn(tx);
        }
      );

      const result = await reservationService.createWalkIn(
        {
          partySize: 2,
          tableId: "table-1",
          venueId: "venue-1",
        },
        "user-1",
        { type: "staff", id: "user-1" }
      );

      expect(result.success).toBe(true);
      expect(tableEventCreate).toHaveBeenCalledTimes(1);
      expect(tableEventCreate).toHaveBeenCalledWith({
        data: {
          tableId: "table-1",
          venueId: "venue-1",
          fromStatus: "AVAILABLE",
          toStatus: "OCCUPIED",
          actorType: "staff",
          actorId: "user-1",
          reservationId: expect.any(String),
        },
      });
      expect(tableUpdate).toHaveBeenCalledWith({
        where: { id: "table-1", status: "AVAILABLE" },
        data: { status: "OCCUPIED" },
      });
      expect(ok(result).tables?.map(({ id }) => id)).toEqual(["table-1"]);
    });

    it("rolls back the reservation when the in-transaction table update fails", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);

      const reservationCreate = vi
        .fn()
        .mockResolvedValue(makePrismaReservation({ status: "CONFIRMED" }));
      const tableUpdate = vi.fn().mockRejectedValue(new Error("table update failed"));

      // Real Prisma rolls back the whole transaction when the callback throws.
      // Model that here: if the callback throws, $transaction rejects and NO
      // reservation row is persisted (the create call is part of the same
      // aborted transaction).
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: reservationCreate,
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi
                .fn()
                .mockResolvedValue({ status: "AVAILABLE", venueId: "venue-1" }),
              update: tableUpdate,
            },
          };
          return fn(tx);
        }
      );

      await expect(
        reservationService.createWalkIn({
          partySize: 2,
          tableId: "table-1",
          venueId: "venue-1",
        })
      ).rejects.toThrow("table update failed");

      // create was attempted inside the transaction, but because the callback
      // threw afterwards the whole transaction aborts — no committed row.
      expect(tableUpdate).toHaveBeenCalledTimes(1);
    });

    it("derives the walk-in date from the venue-local date, not the UTC calendar day", async () => {
      // 2026-05-05T06:00:00Z is 2026-05-04T23:00:00 PDT (UTC-7 in May) — the
      // venue-local date is still May 4th, a full UTC calendar day earlier.
      // `Date.UTC(now.getUTCFullYear(), ...)` (the bug) buckets this as May 5th.
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-05-05T06:00:00Z"));

      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: null,
        ianaTimezone: "America/Los_Angeles",
      } as never);
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);
      vi.mocked(prisma.$transaction).mockImplementationOnce(((
        fn: (client: unknown) => Promise<unknown>
      ) => {
        const tx = {
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: vi.fn().mockResolvedValue(0),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
          reservation: {
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi
              .fn()
              .mockResolvedValue(makePrismaReservation({ date: new Date("2026-05-04") })),
          },
          reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
          tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
          table: {
            findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
            update: vi.fn().mockResolvedValue(makePrismaTable()),
          },
        };
        return fn(tx);
      }) as never);

      try {
        await reservationService.createWalkIn({
          partySize: 2,
          tableId: "table-1",
          venueId: "venue-1",
        });
      } finally {
        vi.useRealTimers();
      }

      expect(availabilityService.fetchConflictData).toHaveBeenCalledWith("venue-1", "2026-05-04");
    });

    it("files a walk-in seated after midnight under tonight's service day", async () => {
      vi.mocked(currentServiceDay).mockResolvedValueOnce("2026-05-08");
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);
      const create = vi.fn().mockResolvedValue(makePrismaReservation());
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (client: unknown) => Promise<unknown>
      ) =>
        fn({
          $executeRawUnsafe: vi.fn().mockResolvedValue(0),
          $executeRaw: vi.fn().mockResolvedValue(0),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
          reservation: { findFirst: vi.fn().mockResolvedValue(null), create },
          reservationHold: { findFirst: vi.fn().mockResolvedValue(null) },
          tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
          table: {
            findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
            update: vi.fn().mockResolvedValue(makePrismaTable()),
          },
        })) as never);

      await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(create.mock.calls[0]?.[0].data.date).toEqual(new Date("2026-05-08"));
    });

    it("refuses a walk-in when an active hold conflicts under the table advisory lock", async () => {
      vi.mocked(checkTableConflict).mockReturnValueOnce(false);
      const reservationCreate = vi.fn();
      const tableUpdate = vi.fn();

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
              create: reservationCreate,
            },
            reservationHold: { findFirst: vi.fn().mockResolvedValue({ id: "hold-1" }) },
            tableEvent: { create: vi.fn().mockResolvedValue(undefined) },
            table: {
              findUniqueOrThrow: vi.fn().mockResolvedValue(makePrismaTable()),
              update: tableUpdate,
            },
          };
          return fn(tx);
        }
      );

      const result = await reservationService.createWalkIn({
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(false);
      expect(detailOf(result)).toBe(
        "This table is not available for that long. Pick another table."
      );
      expect(reservationCreate).not.toHaveBeenCalled();
      expect(tableUpdate).not.toHaveBeenCalled();
    });
  });

  // A member of venue A names venue A in the body but a table of venue B. The
  // table must be rejected before any conflict data is read, so the outcome is
  // identical whether venue B's slot is free or taken — a 409 can never be an
  // oracle for another venue's bookings — and nothing is written.
  describe("rejects a table from another venue (cross-tenant)", () => {
    const FOREIGN_TABLE = { venueId: "venue-B" };

    for (const slotTaken of [false, true]) {
      const slot = slotTaken ? "taken" : "free";

      it(`createWithConflictCheck: venue-B table, slot ${slot} → rejected, nothing read or written`, async () => {
        vi.mocked(prisma.table.findUnique).mockResolvedValue(FOREIGN_TABLE as never);
        if (slotTaken) {
          vi.mocked(assertBookable).mockReturnValue({
            code: "CONFLICT",
            message: "Table is not available for this time slot",
          });
        }

        const result = await reservationService.createWithConflictCheck({
          date: "2026-05-05",
          startTime: "2026-05-05T18:00:00Z",
          endTime: "2026-05-05T19:30:00Z",
          partySize: 2,
          tableId: "table-of-venue-B",
          venueId: "venue-1",
        });

        expect(result).toEqual({
          success: false,
          refusal: { kind: "table_not_in_venue" },
        });
        expect(availabilityService.fetchConflictData).not.toHaveBeenCalled();
        expect(assertBookable).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it(`createWalkIn: venue-B table, slot ${slot} → rejected, table not flipped`, async () => {
        vi.mocked(prisma.table.findUnique).mockResolvedValue(FOREIGN_TABLE as never);
        if (slotTaken) {
          vi.mocked(assertBookable).mockReturnValue({
            code: "CONFLICT",
            message: "Table is not available for this time slot",
          });
        }

        const result = await reservationService.createWalkIn({
          partySize: 2,
          tableId: "table-of-venue-B",
          venueId: "venue-1",
        });

        expect(result).toEqual({
          success: false,
          refusal: { kind: "table_not_in_venue" },
        });
        expect(availabilityService.fetchConflictData).not.toHaveBeenCalled();
        expect(assertBookable).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });

      it(`updateWithConflictCheck: move onto a venue-B table, slot ${slot} → rejected before capacity and conflict`, async () => {
        vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
          makePrismaReservation() as never
        );
        vi.mocked(prisma.table.findUnique).mockResolvedValue({
          ...FOREIGN_TABLE,
          capacity: 2,
        } as never);
        if (slotTaken) {
          vi.mocked(assertBookable).mockReturnValue({
            code: "CONFLICT",
            message: "Table is not available for this time slot",
          });
        }

        // partySize 8 > the foreign table's capacity: a capacity answer would
        // leak venue B's table size, so the venue check must win.
        const result = await reservationService.updateWithConflictCheck("res-1", {
          tableId: "table-of-venue-B",
          partySize: 8,
        });

        expect(result).toEqual({
          success: false,
          refusal: { kind: "table_not_in_venue" },
        });
        expect(availabilityService.fetchConflictData).not.toHaveBeenCalled();
        expect(assertBookable).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.reservation.update).not.toHaveBeenCalled();
      });
    }

    it("a table that does not exist gets the same rejection as a foreign one", async () => {
      vi.mocked(prisma.table.findUnique).mockResolvedValue(null as never);

      const result = await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "no-such-table",
        venueId: "venue-1",
      });

      expect(result).toMatchObject({ success: false, refusal: { kind: "table_not_in_venue" } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("a table of the request's own venue is unaffected", async () => {
      useSlotTxOnce();

      const result = await reservationService.createWithConflictCheck({
        date: "2026-05-05",
        startTime: "2026-05-05T18:00:00Z",
        endTime: "2026-05-05T19:30:00Z",
        partySize: 2,
        tableId: "table-1",
        venueId: "venue-1",
      });

      expect(result.success).toBe(true);
      expect(result).not.toMatchObject({ success: false, refusal: { kind: "table_not_in_venue" } });
      expect(prisma.table.findUnique).toHaveBeenCalledWith({
        where: { id: "table-1" },
        select: { venueId: true },
      });
    });
  });

  describe("time-upgrade authorization expiry on manual edits (#13118)", () => {
    it("expires active authorizations on party-size decrease (non-status update path)", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ partySize: 4 }) as never
      );
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(
        makePrismaReservation({ partySize: 2 }) as never
      );
      defaultTx.reservationTimeUpgradeAuthorization.updateMany.mockClear();

      const result = await reservationService.updateWithConflictCheck("res-1", { partySize: 2 });

      expect(result.success).toBe(true);
      expect(defaultTx.reservationTimeUpgradeAuthorization.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { venueId: "venue-1", reservationId: "res-1", status: "ACTIVE" },
          data: expect.objectContaining({ status: "EXPIRED", expiredReason: "manual_edit" }),
        })
      );
    });

    it("expires active authorizations on seatingPreference edit in non-status update path", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ seatingPreference: null }) as never
      );
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(
        makePrismaReservation({ seatingPreference: "booth" }) as never
      );
      defaultTx.reservationTimeUpgradeAuthorization.updateMany.mockClear();

      const result = await reservationService.updateWithConflictCheck("res-1", {
        seatingPreference: "booth",
      });

      expect(result.success).toBe(true);
      expect(defaultTx.reservationTimeUpgradeAuthorization.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { venueId: "venue-1", reservationId: "res-1", status: "ACTIVE" },
          data: expect.objectContaining({ status: "EXPIRED", expiredReason: "manual_edit" }),
        })
      );
    });

    it("expires active authorizations on seatingPreference edit in gated update path", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ partySize: 2, seatingPreference: null }) as never
      );
      const tx = useSlotTxOnce(makePrismaReservation({ partySize: 4, seatingPreference: "booth" }));

      const result = await reservationService.updateWithConflictCheck("res-1", {
        partySize: 4,
        seatingPreference: "booth",
      });

      expect(result.success).toBe(true);
      expect(tx.reservationTimeUpgradeAuthorization.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { venueId: "venue-1", reservationId: "res-1", status: "ACTIVE" },
          data: expect.objectContaining({ status: "EXPIRED", expiredReason: "manual_edit" }),
        })
      );
    });

    it("does not expire active authorizations on notes-only edits", async () => {
      vi.mocked(prisma.reservation.findUnique).mockResolvedValueOnce(
        makePrismaReservation({ notes: null }) as never
      );
      vi.mocked(prisma.reservation.update).mockResolvedValueOnce(
        makePrismaReservation({ notes: "Birthday dessert" }) as never
      );
      defaultTx.reservationTimeUpgradeAuthorization.updateMany.mockClear();

      const result = await reservationService.updateWithConflictCheck("res-1", {
        notes: "Birthday dessert",
      });

      expect(result.success).toBe(true);
      expect(defaultTx.reservationTimeUpgradeAuthorization.updateMany).not.toHaveBeenCalled();
    });
  });
});

describe("reservationService.listForGuestScope (#13693)", () => {
  const now = new Date("2026-12-25T12:00:00.000Z");
  const closed = ["CANCELLED", "NO_SHOW", "COMPLETED"];

  const notReleasedHold = {
    OR: [
      { cancellationReason: null },
      { cancellationReason: { notIn: [...EVENT_HOLD_RELEASE_REASONS] } },
    ],
  };

  it.each([
    ["upcoming", { status: { notIn: closed }, endTime: { gte: now } }, "asc"],
    ["recent", { OR: [{ status: { in: closed } }, { endTime: { lt: now } }] }, "desc"],
    ["all", {}, "desc"],
  ] as const)("filters and orders %s rows in the query", async (scope, filter, order) => {
    vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([] as never);

    await reservationService.listForGuestScope({
      venueId: "venue_1",
      guestId: "guest_1",
      scope,
      limit: 5,
      now,
    });

    expect(prisma.reservation.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { venueId: "venue_1", guestId: "guest_1", ...filter, AND: [notReleasedHold] },
        orderBy: [{ startTime: order }],
        take: 5,
      })
    );
  });
});

describe("one Big Table dinner counts once against the guest (#15293)", () => {
  afterEach(() => vi.restoreAllMocks());

  async function close(
    status: "COMPLETED" | "NO_SHOW" | "CANCELLED",
    siblings: readonly ReservationStatus[]
  ) {
    const row = makePrismaReservation({ status: "CONFIRMED", guestId: "g1", eventId: "evt_1" });
    const lock = vi.fn().mockResolvedValue([]);
    const findMany = vi.fn().mockResolvedValue(siblings.map((sibling) => ({ status: sibling })));
    vi.mocked(prisma.reservation.findUnique).mockResolvedValue(row as never);
    vi.mocked(prisma.$transaction).mockImplementationOnce(((
      fn: (client: unknown) => Promise<unknown>
    ) =>
      fn({
        $executeRawUnsafe: vi.fn(),
        $executeRaw: vi.fn(),
        $queryRaw: lock,
        reservation: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUnique: vi.fn().mockResolvedValue({ ...row, status }),
          findMany,
        },
        reservationEvent: { create: vi.fn() },
        reservationTimeUpgradeAuthorization: {
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      })) as never);
    const visit = vi.spyOn(guestService, "recordVisit").mockResolvedValue(null);
    const noShow = vi.spyOn(guestService, "recordNoShow").mockResolvedValue(null);

    await reservationService.update("res-1", { status });

    return {
      visits: visit.mock.calls.length,
      noShows: noShow.mock.calls.length,
      findMany,
      lock,
      row,
    };
  }

  it.each([
    ["COMPLETED", [], "visit"],
    ["COMPLETED", ["CONFIRMED"], "visit"],
    ["COMPLETED", ["NO_SHOW"], "visit"],
    ["COMPLETED", ["COMPLETED"], "nothing"],
    ["NO_SHOW", [], "no-show"],
    ["NO_SHOW", ["CANCELLED"], "no-show"],
    ["NO_SHOW", ["NO_SHOW"], "no-show"],
    ["NO_SHOW", ["CONFIRMED"], "nothing"],
    ["NO_SHOW", ["COMPLETED"], "nothing"],
    // The no-show waited for this table to close, so cancelling it counts the no-show.
    ["CANCELLED", ["NO_SHOW"], "no-show"],
    ["CANCELLED", ["NO_SHOW", "CANCELLED"], "no-show"],
    ["CANCELLED", ["NO_SHOW", "CONFIRMED"], "nothing"],
    ["CANCELLED", ["NO_SHOW", "COMPLETED"], "nothing"],
    ["CANCELLED", ["CANCELLED"], "nothing"],
    ["CANCELLED", [], "nothing"],
  ] as const)("marking %s beside %j tables counts %s", async (status, siblings, counted) => {
    const { visits, noShows } = await close(status, siblings);

    expect({ visits, noShows }).toEqual({
      visits: counted === "visit" ? 1 : 0,
      noShows: counted === "no-show" ? 1 : 0,
    });
  });

  it("locks the guest, then reads the event's other tables", async () => {
    const { findMany, lock, row } = await close("COMPLETED", []);

    // Without `not: id` the table would see itself as completed, and no visit would ever count.
    expect(findMany).toHaveBeenCalledWith({
      where: { id: { not: "res-1" }, venueId: row.venueId, eventId: "evt_1", guestId: "g1" },
      select: { status: true },
    });
    const guestLock = lock.mock.calls.findIndex(
      ([sql, guestId]) => sql.join("").includes("FROM guests") && guestId === "g1"
    );
    expect(lock.mock.calls[guestLock]?.[0].join("")).toContain("FOR NO KEY UPDATE");
    expect(lock.mock.invocationCallOrder[guestLock]).toBeLessThan(
      findMany.mock.invocationCallOrder[0]!
    );
  });
});
