import { refusalDetail, type Refused } from "./booking-refusal.js";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      venue: {
        findUnique: vi.fn(),
      },
      reservationHold: {
        findUnique: vi.fn(),
        delete: vi.fn(),
        deleteMany: vi.fn(),
      },
      reservation: {
        create: vi.fn(),
        findFirst: vi.fn(),
        count: vi.fn(),
        findMany: vi.fn(),
      },
      guest: {
        findFirst: vi.fn(),
      },
      deposit: { findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn(),
    },
  });
});

vi.mock("./availability.js", () => ({
  availabilityService: {
    fetchConflictData: vi.fn(),
  },
}));

vi.mock("./assert-bookable.js", () => ({
  judgeBooking: vi.fn().mockResolvedValue({ kind: "ok" }),
}));

import { confirmHold } from "./confirm-hold.js";
import { prisma } from "./database.js";
import { availabilityService } from "./availability.js";
import { judgeBooking } from "./assert-bookable.js";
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

/**
 * Builds a minimal transaction client mock for use in $transaction tests.
 * The in-tx pacing re-check calls reservation.findMany, reservationHold.findMany,
 * and venue.findUnique — all default to empty/null so the pacing check passes.
 */
function makeTxMock(overrides: Record<string, unknown> = {}) {
  return {
    $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
    reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
    venue: {
      findUnique: vi.fn().mockResolvedValue({ settings: null }),
    },
    reservation: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
    },
    reservationHold: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    ...overrides,
  };
}

function makeReservationResult(hold: ReturnType<typeof makePrismaHold>) {
  const table = makePrismaTable();
  return {
    id: "res-1",
    date: hold.date,
    startTime: hold.startTime,
    endTime: hold.endTime,
    partySize: hold.partySize,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Jane Doe",
    guestEmail: "jane@example.com",
    guestPhone: null,
    guestId: null,
    userId: null,
    tableId: hold.tableId,
    table,
    venueId: hold.venueId,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const detailOf = (result: object) =>
  refusalDetail((result as Refused).refusal as Parameters<typeof refusalDetail>[0]);

describe("confirmHold", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    vi.mocked(prisma.venue.findUnique).mockResolvedValue({
      id: "venue-1",
      settings: null,
    } as never);
    vi.mocked(availabilityService.fetchConflictData).mockResolvedValue({
      reservations: [],
      holds: [],
    });
    // Member-window history (#9628): a member with a clean record.
    vi.mocked(prisma.guest.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.reservation.count).mockResolvedValue(0);
    vi.mocked(prisma.reservation.findMany).mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([90, 60])(
    "rechecks the accepted stay against a current %i minute experience",
    async (durationMinutes) => {
      const info = vi.spyOn(console, "info").mockImplementation(() => {});
      const experience = {
        id: "show",
        name: "Show",
        from: "18:00",
        until: "20:00",
        durationMinutes: 90,
        minPartySize: 1,
        maxPartySize: 4,
        spend: 45,
      };
      const hold = makePrismaHold({ experience });
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      const create = vi.fn().mockResolvedValue(makeReservationResult(hold));
      const tx = makeTxMock({
        venue: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            ianaTimezone: "America/New_York",
            settings: { goldenHourExperiences: [{ ...experience, durationMinutes }] },
          }),
        },
        reservation: { ...makeTxMock().reservation, create },
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) => fn(tx as never));
      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: {},
      });
      expect(result.success).toBe(durationMinutes === 90);
      if (durationMinutes === 90) {
        expect(create).toHaveBeenCalledWith(
          expect.objectContaining({ data: expect.objectContaining({ experience }) })
        );
        expect(info).toHaveBeenCalledWith(expect.stringContaining("experience_confirmed"));
      } else {
        expect(create).not.toHaveBeenCalled();
      }
      info.mockRestore();
    }
  );
  describe("Slice 1: Happy path", () => {
    it("converts a valid hold to a reservation and emits hold:confirmed event", async () => {
      const hold = makePrismaHold();
      const reservation = makeReservationResult(hold);

      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            reservation: {
              ...makeTxMock().reservation,
              create: vi.fn().mockResolvedValue(reservation),
            },
          });
          return fn(tx);
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.reservation.id).toBe("res-1");
        expect(result.reservation.status).toBe("CONFIRMED");
        expect(result.reservation.guestName).toBe("Jane Doe");
      }
    });
  });

  describe("member-window hold (#9625)", () => {
    const memberHold = () => makePrismaHold({ memberWindow: true });
    const confirm = (memberEmail: string | null | undefined, guestEmail = "jane@example.com") =>
      confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe", guestEmail },
        memberEmail,
      });

    function stubBook(hold: ReturnType<typeof makePrismaHold>) {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) =>
          fn(
            makeTxMock({
              reservation: {
                ...makeTxMock().reservation,
                create: vi.fn().mockResolvedValue(makeReservationResult(hold)),
              },
            })
          )
      );
    }

    it("refuses without a verified member, leaving the hold and booking nothing", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(memberHold() as never);

      const result = await confirm(undefined);

      expect(result).toMatchObject({ success: false, refusal: { kind: "member_required" } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.reservationHold.delete).not.toHaveBeenCalled();
    });

    it("refuses when the token email is not the reservation guest email", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(memberHold() as never);

      const result = await confirm("other@example.com");

      expect(result).toMatchObject({ success: false, refusal: { kind: "member_required" } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("refuses a member booking with no guest email", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(memberHold() as never);

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe" },
        memberEmail: "jane@example.com",
      });

      expect(result).toMatchObject({ success: false, refusal: { kind: "member_required" } });
    });

    it("confirms when the verified member email matches, ignoring case and spaces", async () => {
      stubBook(memberHold());

      const result = await confirm("Jane@Example.com ", " jane@example.COM");

      expect(result.success).toBe(true);
    });

    it("leaves an ordinary hold unaffected by the member token", async () => {
      stubBook(makePrismaHold());

      expect((await confirm(undefined)).success).toBe(true);
    });
  });

  describe("member-window cap and suspension (#9628)", () => {
    const memberHold = () => makePrismaHold({ memberWindow: true });
    const confirm = () =>
      confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
        memberEmail: "jane@example.com",
      });
    // reservation.count is the weekly member bookings; findMany the cancelled member bookings.
    function stubHistory(opts: {
      weekly: number;
      lateCancels?: number;
      noShows?: number;
      closureCancel?: { closureOutcomes: { id: string }[] };
      editedSince?: { events: { createdAt: Date }[] };
    }) {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(memberHold() as never);
      vi.mocked(prisma.guest.findFirst).mockResolvedValueOnce({
        noShowCount: opts.noShows ?? 0,
        visitCount: 3,
        lastNoShowAt: null,
      } as never);
      vi.mocked(prisma.reservation.count).mockResolvedValueOnce(opts.weekly);
      const start = new Date("2026-12-01T19:00:00Z");
      const late = { startTime: start, updatedAt: new Date(start.getTime() - 3_600_000) };
      const early = { startTime: start, updatedAt: new Date(start.getTime() - 48 * 3_600_000) };
      vi.mocked(prisma.reservation.findMany).mockResolvedValueOnce([
        ...Array.from({ length: opts.lateCancels ?? 0 }, () => late),
        ...(opts.closureCancel
          ? [{ ...late, cancellationReason: "venue_closure", ...opts.closureCancel }]
          : []),
        ...(opts.editedSince ? [{ ...late, ...opts.editedSince }] : []),
        early,
      ] as never);
    }
    function stubBook() {
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) =>
          fn(
            makeTxMock({
              reservation: {
                ...makeTxMock().reservation,
                create: vi.fn().mockResolvedValue(makeReservationResult(memberHold())),
              },
            })
          )
      );
    }

    it.each([
      ["does not count a booking the venue cancelled for a closure", [{ id: "outcome-1" }], true],
      ["counts a late cancel where only the reason says venue_closure", [], false],
    ])("%s", async (_name, closureOutcomes, allowed) => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: { autoDepositAfterNoShows: 1 },
      } as never);
      stubHistory({ weekly: 0, closureCancel: { closureOutcomes } });
      if (allowed) stubBook();

      expect((await confirm()).success).toBe(allowed);
      // A kept or moved booking also has an outcome row; only a cancel outcome is the venue's.
      expect(prisma.reservation.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            closureOutcomes: { where: { action: "cancel" }, select: { id: true } },
          }),
        })
      );
    });

    it("finds the member's no-shows when their profile has the email in another case (#14821)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: { autoDepositAfterNoShows: 1 },
      } as never);
      stubHistory({ weekly: 0, noShows: 1 });

      expect((await confirm()).success).toBe(false);
      expect(prisma.guest.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { venueId: "venue-1", email: { equals: "jane@example.com", mode: "insensitive" } },
          orderBy: { noShowCount: "desc" },
        })
      );
    });

    it("judges a cancelled booking staff edited later by when it was cancelled (#14572)", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: { autoDepositAfterNoShows: 1 },
      } as never);
      stubHistory({
        weekly: 0,
        editedSince: { events: [{ createdAt: new Date("2026-11-01T12:00:00Z") }] },
      });
      stubBook();

      expect((await confirm()).success).toBe(true);
      expect(prisma.reservation.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            events: {
              where: { kind: "cancelled" },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { createdAt: true },
            },
          }),
        })
      );
    });

    it("refuses the booking past the venue's weekly cap, leaving the hold", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: { memberWeeklyBookingCap: 1 },
      } as never);
      stubHistory({ weekly: 1 });

      const result = await confirm();

      expect(result).toMatchObject({ success: false, refusal: { kind: "member_cap_reached" } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("allows the booking one below the cap", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: { memberWeeklyBookingCap: 2 },
      } as never);
      stubHistory({ weekly: 1 });
      stubBook();

      expect((await confirm()).success).toBe(true);
    });

    it("defaults the weekly cap to 2", async () => {
      stubHistory({ weekly: 2 });

      expect(await confirm()).toMatchObject({ refusal: { kind: "member_cap_reached" } });
    });

    it("suspends a member whose no-shows plus member late cancels reach the venue threshold", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: { autoDepositAfterNoShows: 2 },
      } as never);
      stubHistory({ weekly: 0, noShows: 1, lateCancels: 1 });

      const result = await confirm();

      expect(result).toMatchObject({ success: false, refusal: { kind: "member_suspended" } });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("keeps a member one below the threshold", async () => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        id: "venue-1",
        settings: { autoDepositAfterNoShows: 2 },
      } as never);
      stubHistory({ weekly: 0, noShows: 1, lateCancels: 0 });
      stubBook();

      expect((await confirm()).success).toBe(true);
    });

    it("stamps the confirmed reservation as a member-window booking", async () => {
      stubHistory({ weekly: 0 });
      const create = vi.fn().mockResolvedValue(makeReservationResult(memberHold()));
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) =>
          fn(makeTxMock({ reservation: { ...makeTxMock().reservation, create } }))
      );

      await confirm();

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ memberWindow: true }) })
      );
    });
  });

  describe("created event (reservation-event-log)", () => {
    it("writes one created event on the transaction client, before the hold is deleted", async () => {
      const hold = makePrismaHold();
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      const tx = makeTxMock({
        reservation: {
          ...makeTxMock().reservation,
          create: vi.fn().mockResolvedValue(makeReservationResult(hold)),
        },
        reservationEvent: { create: vi.fn().mockResolvedValue(undefined) },
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (t: unknown) => Promise<unknown>
      ) => fn(tx)) as never);

      const result = await confirmHold({
        holdId: "hold-1",
        guestDetails: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
        actor: { type: "guest", id: null },
      });

      expect(result.success).toBe(true);
      expect(tx.reservationEvent.create).toHaveBeenCalledTimes(1);
      expect(tx.reservationEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          reservationId: "res-1",
          venueId: "venue-1",
          kind: "created",
          actorType: "guest",
          toState: expect.objectContaining({ status: "CONFIRMED", tableId: "table-1" }),
        }),
      });
    });

    it("an expired hold writes no event", async () => {
      const hold = makePrismaHold({ expiresAt: FIVE_MIN_AGO });
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      const tx = makeTxMock({ reservationEvent: { create: vi.fn() } });
      vi.mocked(prisma.$transaction).mockImplementationOnce((async (
        fn: (t: unknown) => Promise<unknown>
      ) => fn(tx)) as never);

      const result = await confirmHold({ holdId: "hold-1", guestDetails: {} });

      expect(result).toMatchObject({ success: false, refusal: { kind: "hold_expired" } });
      expect(tx.reservationEvent.create).not.toHaveBeenCalled();
    });
  });

  describe("Slice 1b: Origin session is persisted (#6304)", () => {
    it("copies the hold's sessionId onto the reservation's originSessionId", async () => {
      const hold = makePrismaHold();
      const create = vi.fn().mockResolvedValue(makeReservationResult(hold));

      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: never) => Promise<unknown>) =>
          fn(makeTxMock({ reservation: { ...makeTxMock().reservation, create } }) as never)
      );

      // No caller-supplied sessionId: the stored hold session is the source of truth.
      const result = await confirmHold({
        holdId: "hold-1",
        guestDetails: { guestName: "Jane Doe", guestPhone: "+15551234567" },
      });

      expect(result.success).toBe(true);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ originSessionId: "session-abc" }),
        })
      );
    });
  });

  describe("Slice 1d: Origin host is persisted (#7892)", () => {
    it("copies the caller-supplied originHost onto the reservation", async () => {
      const hold = makePrismaHold();
      const create = vi.fn().mockResolvedValue(makeReservationResult(hold));

      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: never) => Promise<unknown>) =>
          fn(makeTxMock({ reservation: { ...makeTxMock().reservation, create } }) as never)
      );

      const result = await confirmHold({
        holdId: "hold-1",
        guestDetails: { guestName: "Jane Doe", guestPhone: "+15551234567" },
        originHost: "eat-sheet.com",
      });

      expect(result.success).toBe(true);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ originHost: "eat-sheet.com" }),
        })
      );
    });

    it("stores null when the caller supplies no originHost", async () => {
      const hold = makePrismaHold();
      const create = vi.fn().mockResolvedValue(makeReservationResult(hold));

      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: never) => Promise<unknown>) =>
          fn(makeTxMock({ reservation: { ...makeTxMock().reservation, create } }) as never)
      );

      const result = await confirmHold({
        holdId: "hold-1",
        guestDetails: { guestName: "Jane Doe", guestPhone: "+15551234567" },
      });

      expect(result.success).toBe(true);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ originHost: null }),
        })
      );
    });
  });

  describe("Guest language is persisted (#8388)", () => {
    async function createdWith(locale?: "fr-CA") {
      const hold = makePrismaHold();
      const create = vi.fn().mockResolvedValue(makeReservationResult(hold));
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: never) => Promise<unknown>) =>
          fn(makeTxMock({ reservation: { ...makeTxMock().reservation, create } }) as never)
      );
      const result = await confirmHold({
        holdId: "hold-1",
        guestDetails: { guestName: "Jane Doe", guestPhone: "+15551234567" },
        ...(locale ? { locale } : {}),
      });
      expect(result.success).toBe(true);
      return create.mock.calls[0]![0].data as Record<string, unknown>;
    }

    it("copies the caller-supplied locale onto the reservation", async () => {
      expect(await createdWith("fr-CA")).toMatchObject({ locale: "fr-CA" });
    });

    it("leaves the column to its en-US default when none is supplied", async () => {
      expect(await createdWith()).not.toHaveProperty("locale");
    });
  });

  describe("Slice 1c: occasion and seatingPreference are persisted (#6597)", () => {
    it("writes both fields from guestDetails onto the reservation", async () => {
      const hold = makePrismaHold();
      const create = vi.fn().mockResolvedValue(makeReservationResult(hold));
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: never) => Promise<unknown>) =>
          fn(makeTxMock({ reservation: { ...makeTxMock().reservation, create } }) as never)
      );

      const result = await confirmHold({
        holdId: "hold-1",
        guestDetails: { guestName: "Jane Doe", occasion: "birthday", seatingPreference: "booth" },
      });

      expect(result.success).toBe(true);
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ occasion: "birthday", seatingPreference: "booth" }),
        })
      );
    });
  });

  describe("Slice 2: Hold not found", () => {
    it("returns NOT_FOUND when hold does not exist", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(null as never);

      const result = await confirmHold({
        holdId: "missing",
        guestDetails: {},
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result).toMatchObject({ success: false, refusal: { kind: "hold_not_found" } });
        expect(detailOf(result)).toContain("not found");
      }
    });
  });

  describe("a retried confirm (#15066)", () => {
    const retry = {
      holdId: "hold-1",
      sessionId: "session-abc",
      venueId: "venue-1",
      replayBySession: true,
      guestDetails: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
    };
    const original = (overrides: Record<string, unknown> = {}) => ({
      ...makeReservationResult(makePrismaHold()),
      ...overrides,
    });

    function holdGone(found: unknown) {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(null as never);
      vi.mocked(prisma.reservation.findFirst).mockResolvedValueOnce(found as never);
    }

    it("returns the session's booking in this venue, writing nothing", async () => {
      holdGone(original());
      const voidDeposit = vi.fn();

      const result = await confirmHold({ ...retry, voidDeposit });

      expect(result).toMatchObject({ success: true, replayed: true, reservation: { id: "res-1" } });
      expect(vi.mocked(prisma.reservation.findFirst).mock.calls[0]![0]!.where).toEqual({
        venueId: "venue-1",
        originSessionId: "session-abc",
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(voidDeposit).not.toHaveBeenCalled();
    });

    it("returns a cancelled booking as cancelled", async () => {
      holdGone(original({ status: "CANCELLED" }));

      const result = await confirmHold(retry);

      expect(result).toMatchObject({ success: true, reservation: { status: "CANCELLED" } });
    });

    it("still answers hold_not_found for a session that never booked", async () => {
      holdGone(null);

      const result = await confirmHold(retry);

      expect(result).toMatchObject({ success: false, refusal: { kind: "hold_not_found" } });
    });

    it.each([
      ["a caller that did not ask for replays", { replayBySession: undefined }],
      ["no session id", { sessionId: undefined }],
      ["no venue", { venueId: undefined }],
    ])("looks up nothing for %s", async (_label, override) => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(null as never);

      const result = await confirmHold({ ...retry, ...override });

      expect(result).toMatchObject({ success: false, refusal: { kind: "hold_not_found" } });
      expect(prisma.reservation.findFirst).not.toHaveBeenCalled();
    });

    it("replays for the confirm that lost to its own twin in flight", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(makePrismaHold() as never);
      vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) =>
        fn(
          makeTxMock({
            reservation: {
              ...makeTxMock().reservation,
              findFirst: vi.fn().mockResolvedValue({ id: "res-1", venueId: null }),
            },
          }) as never
        )
      );
      vi.mocked(prisma.reservation.findFirst).mockResolvedValueOnce(original() as never);

      const result = await confirmHold(retry);

      expect(result).toMatchObject({ success: true, replayed: true, reservation: { id: "res-1" } });
      // The hold was still readable, so the booking must be the one for that hold's slot.
      const { tableId, date, startTime, endTime, partySize } = makePrismaHold();
      expect(vi.mocked(prisma.reservation.findFirst).mock.calls[0]![0]!.where).toEqual({
        venueId: "venue-1",
        originSessionId: "session-abc",
        tableId,
        date,
        startTime,
        endTime,
        partySize,
      });
    });

    it("never answers a refused confirm of another slot with the session's earlier booking", async () => {
      const laterHold = makePrismaHold({
        id: "hold-2",
        tableId: "table-2",
        startTime: new Date("2026-05-06T01:00:00Z"),
        endTime: new Date("2026-05-06T02:30:00Z"),
      });
      const earlier: Record<string, unknown> = { ...original(), originSessionId: "session-abc" };
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(laterHold as never);
      // Answers like the database: the earlier booking only when every filter matches it.
      const same = (a: unknown, b: unknown) =>
        a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
      vi.mocked(prisma.reservation.findFirst).mockImplementationOnce((async (args: {
        where: Record<string, unknown>;
      }) =>
        Object.entries(args.where).every(([key, value]) => same(earlier[key], value))
          ? earlier
          : null) as never);

      const result = await confirmHold({ ...retry, holdId: "hold-2", depositRequired: true });

      expect(result).toMatchObject({ success: false, refusal: { kind: "payment_required" } });
    });

    it("never replays for a session that does not own the hold", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(makePrismaHold() as never);

      const result = await confirmHold({ ...retry, sessionId: "someone-else" });

      expect(result).toMatchObject({ success: false, refusal: { kind: "hold_session_mismatch" } });
      expect(prisma.reservation.findFirst).not.toHaveBeenCalled();
    });
  });

  describe("Slice 3: Hold expired", () => {
    it("returns EXPIRED and deletes expired hold inside the transaction (no reservation created)", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: FIVE_MIN_AGO }) as never
      );

      const holdDelete = vi.fn().mockResolvedValue(undefined);
      const reservationCreate = vi.fn();

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            reservation: { ...makeTxMock().reservation, create: reservationCreate },
            reservationHold: { ...makeTxMock().reservationHold, delete: holdDelete },
          });
          return fn(tx);
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        guestDetails: {},
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result).toMatchObject({ success: false, refusal: { kind: "hold_expired" } });
        expect(detailOf(result)).toContain("expired");
      }

      // Expired hold deleted, but NO reservation created.
      expect(holdDelete).toHaveBeenCalledWith({ where: { id: "hold-1" } });
      expect(reservationCreate).not.toHaveBeenCalled();
    });

    it("re-checks availability under the lock and returns NOT_BOOKABLE, consuming the hold", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(makePrismaHold() as never);
      const rejection = { code: "outside-availability", reason: "closed" } as const;
      vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "rejected", rejection });
      const holdDelete = vi.fn().mockResolvedValue(undefined);
      const reservationCreate = vi.fn();
      const tx = makeTxMock({
        reservation: { ...makeTxMock().reservation, create: reservationCreate },
        reservationHold: { ...makeTxMock().reservationHold, delete: holdDelete },
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (client: never) => Promise<unknown>) => fn(tx as never)
      );

      const result = await confirmHold({ holdId: "hold-1", guestDetails: {} });

      expect(result).toMatchObject({
        success: false,
        refusal: { kind: "gate_rejected", rejection },
      });
      expect(judgeBooking).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ channel: "online", excludeHoldId: "hold-1" })
      );
      expect(holdDelete).toHaveBeenCalledWith({ where: { id: "hold-1" } });
      expect(reservationCreate).not.toHaveBeenCalled();
    });
  });

  describe("Slice 8: Advisory lock serializes conflict-checked writes", () => {
    it("acquires the table advisory lock BEFORE any conflict check", async () => {
      const hold = makePrismaHold();
      const reservation = makeReservationResult(hold);

      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);

      const callOrder: string[] = [];
      const executeRaw = vi.fn().mockImplementation((sql: any) => {
        // The transaction's $executeRaw also carries setVenueContext's
        // set_config call (ADR-026 part 6) as its first invocation — only
        // the advisory-lock call itself is asserted/ordered here.
        const sqlText = sql.sql ?? String(sql);
        if (sqlText.includes("FOR SHARE")) callOrder.push("venue-lock");
        if (sqlText.includes("pg_advisory_xact_lock")) {
          callOrder.push("lock");
          // The SQL must take the advisory lock keyed on the table id, and must
          // bind tableId as a parameter (never string-interpolated).
          expect(sql.values).toContain("table-1");
        }
        return Promise.resolve(0);
      });
      const reservationFindFirst = vi.fn().mockImplementation(() => {
        callOrder.push("reservation.findFirst");
        return Promise.resolve(null);
      });
      const holdFindFirst = vi.fn().mockImplementation(() => {
        callOrder.push("hold.findFirst");
        return Promise.resolve(null);
      });

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            $executeRawUnsafe: vi.fn().mockResolvedValue(0),
            $executeRaw: executeRaw,
            $queryRaw: vi.fn().mockResolvedValue([ROOMY_TABLE_ROW]),
            reservation: {
              ...makeTxMock().reservation,
              findFirst: reservationFindFirst,
              create: vi.fn().mockResolvedValue(reservation),
            },
            reservationHold: {
              ...makeTxMock().reservationHold,
              findFirst: holdFindFirst,
            },
          });
          return fn(tx);
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe" },
      });

      expect(result.success).toBe(true);
      // Three $executeRaw calls: setVenueContext's set_config (ADR-026 part 6),
      // the gate's venue-row share lock, then the advisory lock — acquired
      // before BOTH conflict checks (#7679).
      expect(executeRaw).toHaveBeenCalledTimes(3);
      // Venue row before table lock: the closure command's order (#7679).
      expect(callOrder.slice(0, 2)).toEqual(["venue-lock", "lock"]);
      expect(callOrder.indexOf("lock")).toBeLessThan(callOrder.indexOf("reservation.findFirst"));
      expect(callOrder.indexOf("lock")).toBeLessThan(callOrder.indexOf("hold.findFirst"));
    });
  });

  describe("Slice 4: Session mismatch", () => {
    it("returns SESSION_MISMATCH when sessionId does not match", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(makePrismaHold() as never);

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "wrong-session",
        guestDetails: {},
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result).toMatchObject({
          success: false,
          refusal: { kind: "hold_session_mismatch" },
        });
        expect(detailOf(result)).toContain("Session");
      }
    });
  });

  describe("Slice 5: Table conflict", () => {
    it("returns CONFLICT and deletes hold when conflicting reservation found", async () => {
      const hold = makePrismaHold();
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            reservation: {
              ...makeTxMock().reservation,
              findFirst: vi.fn().mockResolvedValue({ id: "conflict-res" }),
            },
          });
          return fn(tx);
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: {},
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result).toMatchObject({ success: false, refusal: { kind: "unavailable" } });
      }
    });

    it("returns CONFLICT when conflicting hold found", async () => {
      const hold = makePrismaHold();
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            reservationHold: {
              ...makeTxMock().reservationHold,
              findFirst: vi.fn().mockResolvedValue({ id: "conflict-hold" }),
            },
          });
          return fn(tx);
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: {},
      });

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result).toMatchObject({ success: false, refusal: { kind: "unavailable" } });
      }
    });
  });

  describe("Slice 6: Public path (no sessionId)", () => {
    it("skips session validation and succeeds when no sessionId provided", async () => {
      const hold = makePrismaHold();
      const reservation = makeReservationResult(hold);

      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);

      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            reservation: {
              ...makeTxMock().reservation,
              create: vi.fn().mockResolvedValue(reservation),
            },
          });
          return fn(tx);
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        guestDetails: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.reservation.id).toBe("res-1");
      }
    });
  });

  describe("Slice 9: Pacing is the availability gate's call", () => {
    it("refuses over pacing as NOT_BOOKABLE soft-limit [pacing], consuming the hold, with no legacy pre-check", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ partySize: 4 }) as never
      );
      const rejection = { code: "soft-limit" as const, limits: ["pacing" as const] };
      vi.mocked(judgeBooking).mockResolvedValueOnce({ kind: "rejected", rejection });
      const holdDelete = vi.fn().mockResolvedValue(undefined);
      const reservationCreate = vi.fn();
      const tx = makeTxMock({
        reservation: { ...makeTxMock().reservation, create: reservationCreate },
        reservationHold: { ...makeTxMock().reservationHold, delete: holdDelete },
      });
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (client: never) => Promise<unknown>) => fn(tx as never)
      );

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe" },
      });

      expect(result).toMatchObject({
        success: false,
        refusal: { kind: "gate_rejected", rejection },
      });
      expect(holdDelete).toHaveBeenCalledWith({ where: { id: "hold-1" } });
      expect(reservationCreate).not.toHaveBeenCalled();
      expect(availabilityService.fetchConflictData).not.toHaveBeenCalled();
      expect(prisma.venue.findUnique).not.toHaveBeenCalled();
    });

    it("allows confirmation when the gate passes", async () => {
      const hold = makePrismaHold({ partySize: 2 });
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            reservation: {
              ...makeTxMock().reservation,
              create: vi.fn().mockResolvedValue(makeReservationResult(hold)),
            },
          });
          return fn(tx);
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe" },
      });

      expect(result.success).toBe(true);
    });

    it("persists booking channel attribution source on the created reservation (#12879)", async () => {
      const hold = makePrismaHold({ partySize: 2 });
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      const createMock = vi
        .fn()
        .mockResolvedValue({ ...makeReservationResult(hold), source: "qr" });
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            reservation: {
              ...makeTxMock().reservation,
              create: createMock,
            },
          });
          return fn(tx);
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe" },
        source: "qr",
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.reservation.source).toBe("qr");
      }
      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ source: "qr" }),
        })
      );
    });
  });

  describe("concurrent hold deletion (#13438)", () => {
    it("ignores P2025 from tx.reservationHold.delete in onUnbookable and returns the refusal", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: FIVE_MIN_AGO }) as never
      );
      const holdDelete = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error("Record to delete not found"), { code: "P2025" })
        );
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) =>
          fn(
            makeTxMock({
              reservationHold: { ...makeTxMock().reservationHold, delete: holdDelete },
            })
          )
      );

      const result = await confirmHold({ holdId: "hold-1", guestDetails: {} });

      expect(result).toMatchObject({ success: false, refusal: { kind: "hold_expired" } });
    });

    it("rethrows non-P2025 errors from tx.reservationHold.delete in onUnbookable", async () => {
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(
        makePrismaHold({ expiresAt: FIVE_MIN_AGO }) as never
      );
      const holdDelete = vi.fn().mockRejectedValueOnce(new Error("db connection lost"));
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) =>
          fn(
            makeTxMock({
              reservationHold: { ...makeTxMock().reservationHold, delete: holdDelete },
            })
          )
      );

      await expect(confirmHold({ holdId: "hold-1", guestDetails: {} })).rejects.toThrow(
        "db connection lost"
      );
    });

    it("rolls back the transaction and returns hold_not_found when tx.reservationHold.delete throws P2025 in write", async () => {
      const hold = makePrismaHold();
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      const holdDelete = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error("Record to delete not found"), { code: "P2025" })
        );
      const inTransaction = vi.fn();
      let txError: unknown;
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) => {
          const tx = makeTxMock({
            reservation: {
              ...makeTxMock().reservation,
              create: vi.fn().mockResolvedValue(makeReservationResult(hold)),
            },
            reservationHold: { ...makeTxMock().reservationHold, delete: holdDelete },
          });
          try {
            return await fn(tx);
          } catch (err) {
            txError = err;
            throw err;
          }
        }
      );

      const result = await confirmHold({
        holdId: "hold-1",
        sessionId: "session-abc",
        guestDetails: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
        inTransaction,
      });

      expect(txError).toBeInstanceOf(Error);
      expect(inTransaction).not.toHaveBeenCalled();
      expect(result).toMatchObject({ success: false, refusal: { kind: "hold_not_found" } });
    });

    it("rethrows non-P2025 errors from tx.reservationHold.delete in write", async () => {
      const hold = makePrismaHold();
      vi.mocked(prisma.reservationHold.findUnique).mockResolvedValueOnce(hold as never);
      const holdDelete = vi.fn().mockRejectedValueOnce(new Error("db connection lost"));
      vi.mocked(prisma.$transaction).mockImplementationOnce(
        async (fn: (tx: any) => Promise<unknown>) =>
          fn(
            makeTxMock({
              reservation: {
                ...makeTxMock().reservation,
                create: vi.fn().mockResolvedValue(makeReservationResult(hold)),
              },
              reservationHold: { ...makeTxMock().reservationHold, delete: holdDelete },
            })
          )
      );

      await expect(
        confirmHold({
          holdId: "hold-1",
          sessionId: "session-abc",
          guestDetails: { guestName: "Jane Doe", guestEmail: "jane@example.com" },
        })
      ).rejects.toThrow("db connection lost");
    });
  });
});
