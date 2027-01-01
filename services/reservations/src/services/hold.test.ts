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
      },
      reservationHold: {
        findUnique: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        delete: vi.fn(),
        deleteMany: vi.fn(),
        create: vi.fn(),
      },
      reservation: {
        findFirst: vi.fn(),
        create: vi.fn(),
      },
      $transaction: vi.fn(),
    },
  });
});

vi.mock("./availability.js", () => ({
  availabilityService: {
    getDayAvailability: vi.fn(),
    fetchConflictData: vi.fn(),
    findBestTable: vi.fn(),
    findBestCombination: vi.fn(),
    turnMinutes: vi.fn(),
  },
}));

vi.mock("./slot-rules.js", async (importOriginal) => {
  const actual = await importOriginal<typeof SlotRules>();
  return {
    ...actual,
    checkTableConflict: vi.fn(),
    checkPacingForSlot: vi.fn(),
  };
});

vi.mock("./assert-bookable.js", () => ({
  assertBookable: vi.fn().mockReturnValue(undefined),
  judgeBooking: vi.fn().mockResolvedValue({ kind: "ok" }),
}));

import { holdService } from "./hold.js";
import { setHoldReleasedHandler } from "./hold-expiry.js";
import { prisma } from "./database.js";
import { availabilityService } from "./availability.js";
import { checkTableConflict, checkPacingForSlot } from "./slot-rules.js";
import { assertBookable, judgeBooking } from "./assert-bookable.js";
import { ROOMY_TABLE_ROW } from "./table-fit-row.test-support.js";

const NOW = new Date("2026-05-05T18:00:00Z");
const TEN_MIN_FROM_NOW = new Date(NOW.getTime() + 10 * 60 * 1000);
const FIVE_MIN_AGO = new Date(NOW.getTime() - 5 * 60 * 1000);

function makePrismaHold(overrides: Record<string, unknown> = {}) {
  return {
    id: "hold-1",
    venueId: "venue-1",
    tableId: "table-1",
    date: new Date("2026-05-05"),
    startTime: new Date("2026-05-05T22:00:00Z"),
    endTime: new Date("2026-05-05T23:30:00Z"),
    partySize: 2,
    sessionId: "session-abc",
    expiresAt: TEN_MIN_FROM_NOW,
    createdAt: NOW,
    ...overrides,
  };
}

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

const detailOf = (result: object) =>
  refusalDetail((result as Refused).refusal as Parameters<typeof refusalDetail>[0]);

const ok = <T extends { success: boolean }>(result: T) => result as Extract<T, { success: true }>;

describe("holdService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // Default: empty pre-fetched slices; individual tests override assertBookable as needed.
    vi.mocked(availabilityService.fetchConflictData).mockResolvedValue({
      reservations: [],
      holds: [],
    });
    // assertBookable: slot is bookable by default (returns undefined = no error).
    vi.mocked(assertBookable).mockReturnValue(undefined);
    // Keep these for auto-assign path that doesn't use assertBookable
    vi.mocked(checkTableConflict).mockReturnValue(false);
    vi.mocked(checkPacingForSlot).mockReturnValue(true);
    // Default: every named table belongs to venue-1, the venue every fixture holds at.
    vi.mocked(prisma.table.findUnique).mockResolvedValue({ venueId: "venue-1" } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("create", () => {
    // A hold naming venue A with a venue-B table must be refused before any
    // conflict data is read, so the answer cannot reveal venue B's bookings.
    for (const slotTaken of [false, true]) {
      it(`rejects a venue-B table (slot ${slotTaken ? "taken" : "free"}) before checking conflicts`, async () => {
        vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
          id: "venue-1",
          settings: null,
        } as never);
        vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
        vi.mocked(prisma.table.findUnique).mockResolvedValue({ venueId: "venue-B" } as never);
        if (slotTaken) {
          vi.mocked(assertBookable).mockReturnValue({
            code: "CONFLICT",
            message: "Table is not available for this time slot",
          });
        }

        const result = await holdService.create(
          {
            venueId: "venue-1",
            date: "2026-05-05",
            time: "2026-05-05T22:00:00Z",
            partySize: 2,
            tableId: "table-of-venue-B",
          },
          "session-abc"
        );

        expect(result).toEqual({
          success: false,
          refusal: { kind: "table_not_in_venue" },
        });
        expect(availabilityService.fetchConflictData).not.toHaveBeenCalled();
        expect(assertBookable).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      });
    }

    describe("booking window (ADR-037 gate 2)", () => {
      const settings = { maxAdvanceBooking: 3, memberLeadDays: 4 }; // NOW 05-05 -> public 05-08, member 05-12
      const request = (date: string) => ({
        venueId: "venue-1",
        date,
        time: `${date}T22:00:00Z`,
        partySize: 2,
        tableId: "table-1",
      });

      function stubCreate(memberWindow: boolean) {
        vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
          id: "venue-1",
          ianaTimezone: "America/New_York",
          settings,
        } as never);
        vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
        const create = vi.fn().mockResolvedValue(makePrismaHold({ memberWindow }));
        vi.mocked(prisma.$transaction).mockImplementationOnce(
          async (fn: (tx: any) => Promise<unknown>) =>
            fn({
              $executeRawUnsafe: vi.fn().mockResolvedValue(0),
              $executeRaw: vi.fn().mockResolvedValue(0),
              $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
              reservation: { findFirst: vi.fn().mockResolvedValue(null) },
              reservationHold: {
                findFirst: vi.fn().mockResolvedValue(null),
                deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
                create,
              },
            })
        );
        return create;
      }

      it("passes bookingWindow to the availability gate and flags memberWindow for a member past the public window (#9625)", async () => {
        const create = stubCreate(true);

        const result = await holdService.create(request("2026-05-10"), "session-abc", {
          member: true,
        });

        expect(result.success).toBe(true);
        expect(judgeBooking).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            channel: "online",
            bookingWindow: { member: true },
          })
        );
        expect(create).toHaveBeenCalledWith({
          data: expect.objectContaining({ memberWindow: true }),
        });
      });

      it("does not flag a member's hold that is inside the public window", async () => {
        const create = stubCreate(false);

        await holdService.create(request("2026-05-07"), "session-abc", { member: true });

        expect(create).toHaveBeenCalledWith({
          data: expect.objectContaining({ memberWindow: false }),
        });
      });

      it("forwards a Gate 2 booking-window refusal from judgeBooking as gate_rejected", async () => {
        stubCreate(false);
        const rejection = {
          code: "outside-availability" as const,
          reason: "booking_closed" as const,
          message: "Requested time is outside the venue's booking window",
        };
        vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "rejected", rejection });

        const result = await holdService.create(request("2026-05-10"), "session-abc");

        expect(result).toEqual({
          success: false,
          refusal: { kind: "gate_rejected", rejection },
        });
        expect(judgeBooking).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            channel: "online",
            bookingWindow: { member: false },
          })
        );
      });
    });

    it("returns error when venue not found", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce(null as never);

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
        },
        "session-abc"
      );

      expect(result.success).toBe(false);
      expect(detailOf(result)).toBe("Venue not found");
    });

    it("binds the accepted departure and table to a fresh offer", async () => {
      const experience = {
        id: "show",
        name: "Show",
        durationMinutes: 60,
        minPartySize: 1,
        maxPartySize: 4,
        from: "18:00",
        until: "19:00",
        spend: 45,
      };
      const venue = {
        id: "venue-1",
        ianaTimezone: "America/New_York",
        settings: { goldenHourExperiences: [experience] },
      };
      const time = "2026-05-05T22:00:00.000Z";
      const end = "2026-05-05T23:00:00.000Z";
      const request = {
        venueId: venue.id,
        date: "2026-05-05",
        time,
        partySize: 2,
        experienceId: "show",
      };
      vi.mocked(prisma.venue.findUnique).mockResolvedValue(venue as never);
      vi.mocked(availabilityService.getDayAvailability).mockResolvedValue({
        slots: [],
        openings: [
          { time, end, experience, partySize: 2, table: "Window", tableId: "table-1", buffer: 0 },
        ],
      });
      const foreign = await holdService.create(
        { ...request, experienceId: "other-venue-offer", acceptedDeparture: end },
        "session-abc"
      );
      expect(foreign.success).toBe(false);
      expect(availabilityService.getDayAvailability).toHaveBeenCalledWith(
        venue.id,
        request.date,
        request.partySize,
        undefined,
        expect.any(Object)
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      for (const acceptedDeparture of [undefined, time]) {
        expect(
          (await holdService.create({ ...request, acceptedDeparture }, "session-abc")).success
        ).toBe(false);
      }
      vi.mocked(prisma.table.findUnique).mockResolvedValueOnce({
        ...makePrismaTable(),
        upgradeFeeCents: 2500,
      } as never);
      const create = vi.fn().mockResolvedValue(makePrismaHold({ endTime: new Date(end) }));
      vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) =>
        fn({
          $executeRawUnsafe: vi.fn(),
          $executeRaw: vi.fn(),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          venue: { findUniqueOrThrow: vi.fn().mockResolvedValue(venue) },
          reservation: { findFirst: vi.fn() },
          reservationHold: { findFirst: vi.fn(), deleteMany: vi.fn(), create },
        } as never)
      );
      expect(
        (await holdService.create({ ...request, acceptedDeparture: end }, "session-abc")).success
      ).toBe(true);
      expect(create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          experience,
          upgradeFeeCents: null,
          endTime: new Date(end),
          tableId: "table-1",
        }),
      });
    });
    it("passes on the time a guest let go of by picking another (#14291)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      const start = new Date("2026-05-05T22:00:00Z");
      vi.mocked(prisma.reservationHold.findMany).mockResolvedValueOnce([
        makePrismaHold({ id: "same-slot", startTime: start }),
        makePrismaHold({ id: "let-go", startTime: new Date("2026-05-05T20:00:00Z") }),
      ] as never);
      const create = vi.fn().mockResolvedValue(makePrismaHold({ id: "new", startTime: start }));
      vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) =>
        fn({
          $executeRawUnsafe: vi.fn(),
          $executeRaw: vi.fn(),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservation: { findFirst: vi.fn().mockResolvedValue(null) },
          reservationHold: {
            findFirst: vi.fn().mockResolvedValue(null),
            deleteMany: vi.fn().mockResolvedValue({ count: 2 }),
            create,
          },
        } as never)
      );
      const released = vi.fn().mockResolvedValue(undefined);
      setHoldReleasedHandler(released);

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: start.toISOString(),
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );
      setHoldReleasedHandler(async () => {});

      expect(result.success).toBe(true);
      expect(prisma.reservationHold.findMany).toHaveBeenLastCalledWith({
        where: { sessionId: "session-abc", venueId: "venue-1" },
      });
      expect(released).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ id: "let-go", source: "hold_expiry", tableId: "table-1" }),
      ]);
    });

    it("holds a table only the booking being changed is using (#14304)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(availabilityService.findBestTable).mockResolvedValueOnce(
        makePrismaTable() as never
      );
      const findReservation = vi.fn().mockResolvedValue(null);
      vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) =>
        fn({
          $executeRawUnsafe: vi.fn(),
          $executeRaw: vi.fn(),
          $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
          reservation: { findFirst: findReservation },
          reservationHold: {
            findFirst: vi.fn().mockResolvedValue(null),
            deleteMany: vi.fn(),
            create: vi.fn().mockResolvedValue(makePrismaHold()),
          },
        } as never)
      );

      const result = await holdService.create(
        { venueId: "venue-1", date: "2026-05-05", time: "2026-05-05T22:00:00Z", partySize: 2 },
        "session-abc",
        { excludeReservationId: "res-own" }
      );

      expect(result.success).toBe(true);
      expect(vi.mocked(availabilityService.findBestTable).mock.lastCall![7]).toBe("res-own");
      expect(findReservation).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: { not: "res-own" } }) })
      );
      expect(judgeBooking).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ excludeReservationId: "res-own" })
      );
    });

    it("auto-assigns table when tableId not provided", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(availabilityService.findBestTable).mockResolvedValueOnce(
        makePrismaTable() as never
      );

      const hold = makePrismaHold();
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: vi.fn().mockResolvedValue(hold),
            },
          };
          return fn(tx);
        }
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
        },
        "session-abc"
      );

      expect(result.success).toBe(true);
      expect(ok(result).hold).toBeDefined();
      expect(availabilityService.findBestTable).toHaveBeenCalled();
    });

    it("writes upgradeFeeCents: null when auto-assigning 'Any table' even if assigned to a priced table (#12876)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(availabilityService.findBestTable).mockResolvedValueOnce({
        ...makePrismaTable(),
        upgradeFeeCents: 2500,
      } as never);

      const createSpy = vi.fn().mockResolvedValue(makePrismaHold({ upgradeFeeCents: null }));
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: createSpy,
            },
          };
          return fn(tx);
        }
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
        },
        "session-abc"
      );

      expect(result.success).toBe(true);
      expect(createSpy).toHaveBeenCalledWith({
        data: expect.objectContaining({ upgradeFeeCents: null }),
      });
      expect(ok(result).hold.upgradeFeeCents).toBeUndefined();
    });

    it("snapshots table upgradeFeeCents on the hold when tableId is explicitly requested (#12876)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce({ venueId: "venue-1" } as never)
        .mockResolvedValueOnce({
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          upgradeFeeCents: 2500,
        } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(assertBookable).mockReturnValueOnce(undefined);

      const createSpy = vi.fn().mockResolvedValue(makePrismaHold({ upgradeFeeCents: 2500 }));
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: createSpy,
            },
          };
          return fn(tx);
        }
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(result.success).toBe(true);
      expect(createSpy).toHaveBeenCalledWith({
        data: expect.objectContaining({ upgradeFeeCents: 2500 }),
      });
      expect(ok(result).hold.upgradeFeeCents).toBe(2500);
    });

    it("returns error when no tables available for auto-assign", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(availabilityService.findBestTable).mockResolvedValueOnce(null as never);

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
        },
        "session-abc"
      );

      expect(result.success).toBe(false);
      expect(detailOf(result)).toContain("No available tables");
    });

    it("checks conflict and pacing via assertBookable when tableId is provided", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(assertBookable).mockReturnValueOnce(undefined);

      const hold = makePrismaHold();
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: vi.fn().mockResolvedValue(hold),
            },
          };
          return fn(tx);
        }
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(result.success).toBe(true);
      expect(availabilityService.fetchConflictData).toHaveBeenCalledTimes(1);
      expect(availabilityService.fetchConflictData).toHaveBeenCalledWith(
        "venue-1",
        "2026-05-05",
        "session-abc"
      );
      expect(assertBookable).toHaveBeenCalledWith(
        expect.objectContaining({
          tableId: "table-1",
          partySize: 2,
          excludeSessionId: "session-abc",
        })
      );
    });

    it("passes sessionId to findBestCombination when auto-assigning a combination (#13459)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
        ianaTimezone: "UTC",
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(availabilityService.findBestTable).mockResolvedValueOnce(null);
      vi.mocked(availabilityService.findBestCombination).mockResolvedValueOnce({
        combinationId: "combo-1",
        name: "Big Booth",
        tableId: "table-1",
        tableIds: ["table-1", "table-2"],
        minSeats: 4,
        maxSeats: 6,
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) =>
          fn({
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            // combinationStillTakes re-reads every member table in one batched query
            // (mbe-auditor perf audit), then the combination row.
            $queryRaw: vi
              .fn()
              .mockResolvedValueOnce([
                { id: "table-1", isActive: true },
                { id: "table-2", isActive: true },
              ])
              .mockResolvedValueOnce([{ isActive: true, minSeats: 4, maxSeats: 6 }]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: vi.fn().mockResolvedValue(
                makePrismaHold({
                  tableId: "table-1",
                  combinationId: "combo-1",
                  partySize: 6,
                })
              ),
            },
          })
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 6,
        },
        "session-abc"
      );

      expect(result.success).toBe(true);
      expect(availabilityService.findBestCombination).toHaveBeenCalledWith(
        "venue-1",
        "2026-05-05",
        new Date("2026-05-05T22:00:00Z"),
        new Date("2026-05-05T23:30:00Z"),
        6,
        undefined,
        "session-abc",
        undefined
      );
    });

    it("passes the named table's fit fields to assertBookable and reports a misfit", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce({ venueId: "venue-1" } as never)
        .mockResolvedValueOnce({ capacity: 2, minCovers: 1, maxCovers: null } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "PARTY_DOES_NOT_FIT",
        message: "Party size 12 does not fit this table",
      });

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 12,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(assertBookable).toHaveBeenCalledWith(
        expect.objectContaining({ table: { capacity: 2, minCovers: 1, maxCovers: null } })
      );
      expect(result.success).toBe(false);
      expect(result).toMatchObject({ success: false, refusal: { kind: "party_does_not_fit" } });
    });

    it("returns error when specified table has conflict (assertBookable returns CONFLICT)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "CONFLICT",
        message: "Table is not available for this time slot",
      });

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(result.success).toBe(false);
      expect(detailOf(result)).toContain("not available");
    });

    it("leaves pacing to the availability gate: the named-table pre-check runs with settings null", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: { pacingRules: [{ maxCoversPerSlot: 2, timeWindowMinutes: 15 }] },
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      vi.mocked(assertBookable).mockReturnValueOnce({
        code: "CONFLICT",
        message: "Table is not available for this time slot",
      });

      await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(assertBookable).toHaveBeenCalledWith(expect.objectContaining({ settings: null }));
    });

    it("returns error when transaction detects conflicting reservation", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      // assertBookable passes pre-check; conflict is caught inside transaction
      vi.mocked(assertBookable).mockReturnValueOnce(undefined);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: {
              findFirst: vi.fn().mockResolvedValue({ id: "conflict-res" }),
            },
            reservationHold: {
              findFirst: vi.fn(),
              deleteMany: vi.fn(),
              create: vi.fn(),
            },
          };
          return fn(tx);
        }
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(result.success).toBe(false);
      expect(detailOf(result)).toContain("not available");
    });

    it("refuses a hold the availability gate rejects, judged online inside the transaction", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      const rejection = { code: "outside-availability", reason: "closed" } as const;
      vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "rejected", rejection });
      const tx = {
        $executeRawUnsafe: vi.fn().mockResolvedValue(0),
        $executeRaw: vi.fn().mockResolvedValue(0),
        $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
        reservation: { findFirst: vi.fn().mockResolvedValue(null) },
        reservationHold: {
          findFirst: vi.fn().mockResolvedValue(null),
          deleteMany: vi.fn(),
          create: vi.fn(),
        },
      };
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (client: never) => Promise<unknown>) => fn(tx as never)
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(result).toMatchObject({
        success: false,
        refusal: { kind: "gate_rejected", rejection },
      });
      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ channel: "online", excludeSessionId: "session-abc" })
      );
      expect(tx.reservationHold.create).not.toHaveBeenCalled();
    });

    it("returns error when transaction detects conflicting hold", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);
      // assertBookable passes pre-check; conflict is caught inside transaction
      vi.mocked(assertBookable).mockReturnValueOnce(undefined);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: {
              findFirst: vi.fn().mockResolvedValue(null),
            },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue({ id: "conflict-hold" }),
              deleteMany: vi.fn(),
              create: vi.fn(),
            },
          };
          return fn(tx);
        }
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(result.success).toBe(false);
    });

    it("releases existing session holds before creating new one", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);

      const deleteManyMock = vi.fn().mockResolvedValue({ count: 1 });
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: deleteManyMock,
              create: vi.fn().mockResolvedValue(makePrismaHold()),
            },
          };
          return fn(tx);
        }
      );

      await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      expect(deleteManyMock).toHaveBeenCalledWith({
        where: { sessionId: "session-abc", venueId: "venue-1" },
      });
    });

    it("uses custom holdDurationMinutes from request", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);

      const createMock = vi.fn().mockResolvedValue(makePrismaHold());
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: createMock,
            },
          };
          return fn(tx);
        }
      );

      await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
          holdDurationMinutes: 5,
        },
        "session-abc"
      );

      const createArg = createMock.mock.calls[0]?.[0];
      if (!createArg) throw new Error("expected a create call");
      const expiresAt = createArg.data.expiresAt as Date;
      // 5 minutes from NOW
      expect(expiresAt.getTime() - NOW.getTime()).toBe(5 * 60 * 1000);
    });

    it("snapshots upgradeFeeCents: null when waiveUpgradeFee is true on a priced table (#12877)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(prisma.table.findUnique)
        .mockResolvedValueOnce({ venueId: "venue-1" } as never)
        .mockResolvedValueOnce({
          capacity: 4,
          minCovers: 1,
          maxCovers: 4,
          upgradeFeeCents: 3500,
        } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);

      const createMock = vi.fn().mockResolvedValue(makePrismaHold({ upgradeFeeCents: null }));
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: createMock,
            },
          };
          return fn(tx);
        }
      );

      const result = await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
          holdDurationMinutes: 15,
        },
        "session-backfill",
        { waiveUpgradeFee: true }
      );

      expect(result.success).toBe(true);
      const createArg = createMock.mock.calls[0]?.[0];
      expect(createArg?.data.upgradeFeeCents).toBeNull();
    });

    it("uses venue holdDurationMinutes when request does not specify", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: { holdDurationMinutes: 7 },
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);

      const createMock = vi.fn().mockResolvedValue(makePrismaHold());
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: createMock,
            },
          };
          return fn(tx);
        }
      );

      await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      const createArg = createMock.mock.calls[0]?.[0];
      if (!createArg) throw new Error("expected a create call");
      const expiresAt = createArg.data.expiresAt as Date;
      expect(expiresAt.getTime() - NOW.getTime()).toBe(7 * 60 * 1000);
    });

    it("defaults to 10 minute hold duration", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValueOnce({
        id: "venue-1",
        settings: null,
      } as never);
      vi.mocked(availabilityService.turnMinutes).mockResolvedValueOnce(90);

      const createMock = vi.fn().mockResolvedValue(makePrismaHold());
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = {
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: vi.fn().mockResolvedValue(0),
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: { findFirst: vi.fn().mockResolvedValue(null) },
            reservationHold: {
              findFirst: vi.fn().mockResolvedValue(null),
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              create: createMock,
            },
          };
          return fn(tx);
        }
      );

      await holdService.create(
        {
          venueId: "venue-1",
          date: "2026-05-05",
          time: "2026-05-05T22:00:00Z",
          partySize: 2,
          tableId: "table-1",
        },
        "session-abc"
      );

      const createArg = createMock.mock.calls[0]?.[0];
      if (!createArg) throw new Error("expected a create call");
      const expiresAt = createArg.data.expiresAt as Date;
      expect(expiresAt.getTime() - NOW.getTime()).toBe(10 * 60 * 1000);
    });
  });

  describe("getById", () => {
    it("returns hold when found and not expired", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(makePrismaHold() as never);

      const result = await holdService.getById("hold-1");

      expect(result).not.toBeNull();
      expect(result!.id).toBe("hold-1");
      expect(typeof result!.startTime).toBe("string");
      expect(typeof result!.expiresAt).toBe("string");
    });

    it("returns null when not found", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(null as never);

      expect(await holdService.getById("missing")).toBeNull();
    });

    it("returns null and deletes when expired", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: FIVE_MIN_AGO }) as never
      );
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({ count: 1 } as never);

      const result = await holdService.getById("hold-1");

      expect(result).toBeNull();
      expect(prisma.reservationHold.deleteMany).toHaveBeenCalledWith({
        where: { id: "hold-1" },
      });
    });
  });

  describe("getVenueId", () => {
    it("returns the owning venue id, selecting only that column", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce({
        venueId: "venue-1",
      } as never);

      expect(await holdService.getVenueId("hold-1")).toBe("venue-1");
      expect(prisma.reservationHold.findUnique).toHaveBeenCalledWith({
        where: { id: "hold-1" },
        select: { venueId: true },
      });
    });

    it("returns null when the hold does not exist", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(null as never);

      expect(await holdService.getVenueId("missing")).toBeNull();
    });

    it("does not delete an expired hold (authorization lookup has no side effects)", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce({
        venueId: "venue-1",
      } as never);

      expect(await holdService.getVenueId("hold-1")).toBe("venue-1");
      expect(prisma.reservationHold.delete).not.toHaveBeenCalled();
    });
  });

  describe("getBySessionId", () => {
    it("returns active hold for session and venue", async () => {
      vi.mocked(prisma.reservationHold.findFirst).mockResolvedValueOnce(makePrismaHold() as never);

      const result = await holdService.getBySessionId("session-abc", "venue-1");

      expect(result!.sessionId).toBe("session-abc");
      expect(prisma.reservationHold.findFirst).toHaveBeenCalledWith({
        where: {
          sessionId: "session-abc",
          venueId: "venue-1",
          expiresAt: { gt: expect.any(Date) },
        },
      });
    });

    it("returns null when no active hold exists", async () => {
      vi.mocked(prisma.reservationHold.findFirst).mockResolvedValueOnce(null as never);

      expect(await holdService.getBySessionId("session-xyz", "venue-1")).toBeNull();
    });
  });

  describe("release", () => {
    it("returns true when hold is deleted", async () => {
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({
        count: 1,
      } as never);

      const result = await holdService.release("hold-1", "session-abc");

      expect(result).toBe(true);
      expect(prisma.reservationHold.deleteMany).toHaveBeenCalledWith({
        where: { id: "hold-1", sessionId: "session-abc" },
      });
    });

    it("returns false when no hold was deleted", async () => {
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({
        count: 0,
      } as never);

      expect(await holdService.release("hold-1", "wrong-session")).toBe(false);
    });

    it("returns false on error", async () => {
      vi.mocked(prisma.reservationHold.deleteMany).mockRejectedValueOnce(
        new Error("DB error") as never
      );

      expect(await holdService.release("hold-1", "session-abc")).toBe(false);
    });
  });

  describe("cleanupExpired", () => {
    it("deletes the expired holds it found, by id, and returns count", async () => {
      vi.mocked(prisma.reservationHold.findMany).mockResolvedValueOnce([
        { id: "hold-1", venueId: "venue-1" },
        { id: "hold-2", venueId: "venue-1" },
      ] as never);
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({
        count: 2,
      } as never);

      const count = await holdService.cleanupExpired();

      expect(count).toBe(2);
      expect(prisma.reservationHold.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ["hold-1", "hold-2"] } },
      });
    });

    it("scopes expired hold cleanup to the given venueId", async () => {
      vi.mocked(prisma.reservationHold.findMany).mockResolvedValueOnce([] as never);
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({ count: 0 } as never);

      const count = await holdService.cleanupExpired("venue-1");

      expect(count).toBe(0);
      expect(prisma.reservationHold.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ venueId: "venue-1" }),
        })
      );
    });
  });

  describe("maybeCleanup", () => {
    it("performs cleanup approximately 1% of the time", async () => {
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValue({
        count: 0,
      } as never);

      let cleanupCount = 0;
      const iterations = 10000;

      // Seed Math.random to make test deterministic
      const mockRandom = vi.spyOn(Math, "random");

      for (let i = 0; i < iterations; i++) {
        // Simulate: random < 0.01 triggers cleanup
        mockRandom.mockReturnValueOnce(i < 100 ? 0.005 : 0.5);
        const didClean = await holdService.maybeCleanup();
        if (didClean) cleanupCount++;
      }

      // First 100 calls return 0.005 (< 0.01), so cleanup runs
      expect(cleanupCount).toBe(100);

      mockRandom.mockRestore();
    });

    it("returns false when cleanup is skipped", async () => {
      vi.spyOn(Math, "random").mockReturnValueOnce(0.5);

      const result = await holdService.maybeCleanup();

      expect(result).toBe(false);
      expect(prisma.reservationHold.deleteMany).not.toHaveBeenCalled();

      vi.spyOn(Math, "random").mockRestore();
    });

    it("returns true when cleanup is performed", async () => {
      vi.spyOn(Math, "random").mockReturnValueOnce(0.005);
      vi.mocked(prisma.reservationHold.deleteMany).mockResolvedValueOnce({
        count: 3,
      } as never);

      const result = await holdService.maybeCleanup();

      expect(result).toBe(true);

      vi.spyOn(Math, "random").mockRestore();
    });
  });
});
