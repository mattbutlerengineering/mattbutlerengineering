import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./database.js", async () => {
  const { createMockDatabaseService } = await import("@mbe/database/testing");
  return createMockDatabaseService({
    prisma: {
      reservation: { groupBy: vi.fn() },
      deposit: { count: vi.fn() },
      reservationEvent: { groupBy: vi.fn() },
      scheduledJob: { groupBy: vi.fn() },
      bookingStepCount: { findMany: vi.fn() },
      venue: { findUnique: vi.fn() },
    },
  });
});

import { bookingMetricsService } from "./booking-metrics.js";
import { prisma } from "./database.js";
import { RESERVATION_SOURCES } from "@mbe/types";
import { RESERVATION_EVENT_KINDS } from "./reservation-events.js";

const TARGET_DATE = "2026-05-15";
const DAY_START = new Date("2026-05-15T00:00:00.000Z");
const DAY_END = new Date("2026-05-16T00:00:00.000Z");

describe("bookingMetricsService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.reservation.groupBy).mockResolvedValue([] as never);
    vi.mocked(prisma.deposit.count).mockResolvedValue(0 as never);
    vi.mocked(prisma.reservationEvent.groupBy).mockResolvedValue([] as never);
    vi.mocked(prisma.scheduledJob.groupBy).mockResolvedValue([] as never);
    vi.mocked(prisma.bookingStepCount.findMany).mockResolvedValue([]);
    vi.mocked(prisma.venue.findUnique).mockResolvedValue({ ianaTimezone: "UTC" } as never);
  });

  describe("getDailyBookingMetrics", () => {
    it.each([
      // An ordinary day, then the 23-hour day the clocks spring forward.
      ["2026-05-15", "2026-05-15T07:00:00.000Z", "2026-05-16T07:00:00.000Z"],
      ["2026-03-08", "2026-03-08T08:00:00.000Z", "2026-03-09T07:00:00.000Z"],
    ])("counts deposits and events over the venue's day %s", async (date, start, end) => {
      vi.mocked(prisma.venue.findUnique).mockResolvedValue({
        ianaTimezone: "America/Los_Angeles",
      } as never);

      await bookingMetricsService.getDailyBookingMetrics({ date, venueId: "venue-1" });

      const range = { gte: new Date(start), lt: new Date(end) };
      for (const column of ["heldAt", "appliedAt", "refundedAt", "forfeitedAt"]) {
        expect(prisma.deposit.count).toHaveBeenCalledWith({
          where: { reservation: { venueId: "venue-1" }, [column]: range },
        });
      }
      expect(prisma.reservationEvent.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({ where: { venueId: "venue-1", createdAt: range } })
      );
      // Reservation.date is already the venue's date, so it stays a bare date.
      expect(prisma.reservation.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { venueId: "venue-1", date: new Date(`${date}T00:00:00.000Z`) },
        })
      );
    });

    it("groups reservations by status for the venue and day", async () => {
      await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(prisma.reservation.groupBy).toHaveBeenCalledWith({
        by: ["status"],
        where: { venueId: "venue-1", date: DAY_START },
        _count: true,
      });
    });

    it("maps groupBy results onto the reservation status counts shape", async () => {
      vi.mocked(prisma.reservation.groupBy).mockResolvedValueOnce([
        { status: "PENDING", _count: 2 },
        { status: "CONFIRMED", _count: 5 },
        { status: "CANCELLED", _count: 1 },
        { status: "COMPLETED", _count: 3 },
        { status: "NO_SHOW", _count: 1 },
      ] as never);

      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(result.reservations).toEqual({
        pending: 2,
        confirmed: 5,
        cancelled: 1,
        completed: 3,
        noShow: 1,
      });
    });

    it("reports how far guests got on the booking page (ADR-103)", async () => {
      vi.mocked(prisma.bookingStepCount.findMany).mockResolvedValue([
        { step: "date-party", count: 7 },
      ] as never);
      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });
      expect(result.steps).toMatchObject({ "date-party": 7, confirmation: 0 });
    });

    it("defaults missing statuses to zero", async () => {
      vi.mocked(prisma.reservation.groupBy).mockResolvedValueOnce([
        { status: "CONFIRMED", _count: 5 },
      ] as never);

      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(result.reservations).toEqual({
        pending: 0,
        confirmed: 5,
        cancelled: 0,
        completed: 0,
        noShow: 0,
      });
    });

    const mockSourceGroups = (groups: Array<{ source: string | null; _count: number }>) =>
      vi
        .mocked(prisma.reservation.groupBy)
        .mockImplementation((async (args: { by: string[] }) =>
          args.by[0] === "source" ? groups : []) as never);

    const emptyBySource = Object.fromEntries(
      [...RESERVATION_SOURCES, "unspecified"].map((source) => [source, 0])
    );

    it("counts bookings by source for the venue and day, leaving out cancelled ones", async () => {
      await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(prisma.reservation.groupBy).toHaveBeenCalledWith({
        by: ["source"],
        where: { venueId: "venue-1", date: DAY_START, status: { not: "CANCELLED" } },
        _count: true,
      });
    });

    it("reports every source, zero when a day has none", async () => {
      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(result.bySource).toEqual(emptyBySource);
    });

    it("maps each source to its own count", async () => {
      mockSourceGroups(RESERVATION_SOURCES.map((source, i) => ({ source, _count: i + 1 })));

      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(result.bySource).toEqual({
        ...Object.fromEntries(RESERVATION_SOURCES.map((source, i) => [source, i + 1])),
        unspecified: 0,
      });
    });

    it("buckets legacy null and unrecognised sources under unspecified, adding them up", async () => {
      mockSourceGroups([
        { source: null, _count: 4 },
        { source: "retired_channel", _count: 2 },
        { source: "constructor", _count: 1 },
        { source: "guest_agent", _count: 3 },
      ]);

      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(result.bySource).toEqual({ ...emptyBySource, guest_agent: 3, unspecified: 7 });
    });

    it("counts deposits per transition timestamp within the day window, scoped to the venue", async () => {
      await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(prisma.deposit.count).toHaveBeenCalledWith({
        where: {
          reservation: { venueId: "venue-1" },
          heldAt: { gte: DAY_START, lt: DAY_END },
        },
      });
      expect(prisma.deposit.count).toHaveBeenCalledWith({
        where: {
          reservation: { venueId: "venue-1" },
          appliedAt: { gte: DAY_START, lt: DAY_END },
        },
      });
      expect(prisma.deposit.count).toHaveBeenCalledWith({
        where: {
          reservation: { venueId: "venue-1" },
          refundedAt: { gte: DAY_START, lt: DAY_END },
        },
      });
      expect(prisma.deposit.count).toHaveBeenCalledWith({
        where: {
          reservation: { venueId: "venue-1" },
          forfeitedAt: { gte: DAY_START, lt: DAY_END },
        },
      });
    });

    it("maps deposit counts onto the response shape", async () => {
      vi.mocked(prisma.deposit.count)
        .mockResolvedValueOnce(4 as never) // held
        .mockResolvedValueOnce(2 as never) // applied
        .mockResolvedValueOnce(1 as never) // refunded
        .mockResolvedValueOnce(0 as never); // forfeited

      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(result.deposits).toEqual({ held: 4, applied: 2, refunded: 1, forfeited: 0 });
    });

    it("counts events with one groupBy scoped to the venue and day window", async () => {
      await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(prisma.reservationEvent.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.reservationEvent.groupBy).toHaveBeenCalledWith({
        by: ["kind"],
        where: { venueId: "venue-1", createdAt: { gte: DAY_START, lt: DAY_END } },
        _count: true,
      });
    });

    it("zero-fills every event kind when there are no events", async () => {
      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(Object.keys(result.events.byKind).sort()).toEqual([...RESERVATION_EVENT_KINDS].sort());
      expect(Object.values(result.events.byKind).every((n) => n === 0)).toBe(true);
      expect(result.events.rejectedTransitions).toBe(0);
    });

    it("maps per-kind counts and surfaces rejected transitions", async () => {
      vi.mocked(prisma.reservationEvent.groupBy).mockResolvedValueOnce([
        { kind: "created", _count: 6 },
        { kind: "transition_rejected", _count: 2 },
        { kind: "deposit_transition", _count: 4 },
      ] as never);

      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(result.events.byKind.created).toBe(6);
      expect(result.events.byKind.deposit_transition).toBe(4);
      expect(result.events.byKind.moved).toBe(0);
      expect(result.events.rejectedTransitions).toBe(2);
    });

    it("returns counts only, with no ids or actor keys in the events block", async () => {
      vi.mocked(prisma.reservationEvent.groupBy).mockResolvedValueOnce([
        { kind: "created", _count: 1, reservationId: "res-1", actorId: "u-1" },
      ] as never);

      const { events } = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(Object.keys(events).sort()).toEqual(["byKind", "rejectedTransitions"]);
      expect(JSON.stringify(events)).not.toMatch(/reservationId|actorId/);
    });

    it("echoes back the requested date and venueId", async () => {
      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      expect(result.date).toBe(TARGET_DATE);
      expect(result.venueId).toBe("venue-1");
    });

    it("never includes any reservation-identifying field (PII guarantee)", async () => {
      vi.mocked(prisma.reservation.groupBy).mockResolvedValueOnce([
        { status: "CONFIRMED", _count: 5 },
      ] as never);

      const result = await bookingMetricsService.getDailyBookingMetrics({
        date: TARGET_DATE,
        venueId: "venue-1",
      });

      const serialized = JSON.stringify(result);
      for (const forbidden of ["guestName", "guestEmail", "guestPhone", '"id":']) {
        expect(serialized).not.toContain(forbidden);
      }
    });
  });

  describe("getJobQueueHealth", () => {
    it("returns zeroed counts on an empty table scoped to the venue", async () => {
      const result = await bookingMetricsService.getJobQueueHealth({ venueId: "venue-1" });

      expect(prisma.scheduledJob.groupBy).toHaveBeenCalledWith({
        by: ["status"],
        where: { venueId: "venue-1" },
        _count: true,
      });
      expect(result).toEqual({
        venueId: "venue-1",
        pending: 0,
        processing: 0,
        completed: 0,
        failed: 0,
        cancelled: 0,
      });
    });

    it("maps groupBy status counts and never returns payloads or PII", async () => {
      vi.mocked(prisma.scheduledJob.groupBy).mockResolvedValueOnce([
        { status: "PENDING", _count: 4 },
        { status: "PROCESSING", _count: 2 },
        { status: "COMPLETED", _count: 15 },
        { status: "FAILED", _count: 1 },
        { status: "CANCELLED", _count: 3 },
      ] as never);

      const result = await bookingMetricsService.getJobQueueHealth({ venueId: "venue-1" });

      expect(result).toEqual({
        venueId: "venue-1",
        pending: 4,
        processing: 2,
        completed: 15,
        failed: 1,
        cancelled: 3,
      });
      expect(Object.keys(result).sort()).toEqual([
        "cancelled",
        "completed",
        "failed",
        "pending",
        "processing",
        "venueId",
      ]);
      const serialized = JSON.stringify(result);
      for (const forbidden of [
        "payload",
        "lastError",
        "jobKey",
        "guestName",
        "guestEmail",
        "guestPhone",
        "reservationId",
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    });
  });
});
