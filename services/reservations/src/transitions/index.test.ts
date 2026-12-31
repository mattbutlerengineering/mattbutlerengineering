import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Reservation } from "@mbe/types";

vi.mock("../services/reservation-cancellation.js", () => ({
  cancelReservationWithDeposit: vi.fn(),
}));
vi.mock("../services/reservation-no-show.js", () => ({ recordNoShow: vi.fn() }));
vi.mock("../services/confirm-hold.js", () => ({ confirmHold: vi.fn() }));
vi.mock("../services/reservation-modification.js", () => ({
  modifyReservation: vi.fn(),
  isTimeChange: vi.fn(() => false),
}));

import { cancelReservationWithDeposit } from "../services/reservation-cancellation.js";
import { recordNoShow } from "../services/reservation-no-show.js";
import { modifyReservation } from "../services/reservation-modification.js";
import { ReservationTransitionError } from "../services/reservation-state-machine.js";
import { createReservationTransitions } from "./index.js";
import { createInMemoryEvents, createInMemoryJobs, createInMemoryMessaging } from "./in-memory.js";
import type { VenueEffectPolicySource } from "./venue-policy.js";
import { DepositConcurrentUpdateError, type DepositService } from "../services/deposit.js";

const NOW = new Date("2030-06-01T12:00:00.000Z");
const reservation = {
  id: "res-1",
  venueId: "venue-1",
  status: "CONFIRMED",
  startTime: "2030-06-04T12:00:00.000Z",
  guestEmail: "john@example.com",
} as Reservation;
const cancelled = { ...reservation, status: "CANCELLED" } as Reservation;
const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never;
/** The one injected DepositService — the verbs hand it to the money writes. */
const deposits = { marker: "injected-deposit-service" } as unknown as DepositService;

function setup(policy: VenueEffectPolicySource = async () => ({ outbound: "live" })) {
  const messaging = createInMemoryMessaging();
  const jobs = createInMemoryJobs();
  const events = createInMemoryEvents();
  const logger = { error: vi.fn() };
  const reservationService = {
    update: vi.fn(),
    updateWithConflictCheck: vi.fn(),
    createWalkIn: vi.fn(),
    createWithConflictCheck: vi.fn(),
  };
  const transitions = createReservationTransitions({
    ports: { messaging, jobs, events },
    policy,
    reservationService,
    deposits,
    logger,
    now: () => NOW,
  });
  return { transitions, messaging, jobs, events, logger, reservationService };
}

const cancelOptions = {
  door: "staff-delete" as const,
  initiator: "staff" as const,
  manageToken: "tok",
  log,
};

describe("reservation transitions — verbs", () => {
  beforeEach(() => vi.resetAllMocks());

  it("cancel: calls the domain write unchanged and returns its result", async () => {
    const { transitions } = setup();
    vi.mocked(cancelReservationWithDeposit).mockResolvedValue({
      success: true,
      reservation: cancelled,
    });
    const result = await transitions.cancel(reservation, {
      ...cancelOptions,
      reason: "r",
      note: "n",
    });
    expect(result).toEqual({ success: true, reservation: cancelled });
    expect(cancelReservationWithDeposit).toHaveBeenCalledWith(
      reservation,
      "tok",
      { logger: log, deposits },
      { initiator: "staff", cancellationReason: "r", cancellationNote: "n" }
    );
  });

  it("noShow: hands the injected DepositService to the money write", async () => {
    const { transitions } = setup();
    vi.mocked(recordNoShow).mockResolvedValue({
      success: false,
      status: 409,
      detail: "x",
    } as never);
    await transitions.noShow(reservation, log, undefined, true);
    expect(recordNoShow).toHaveBeenCalledWith(reservation, log, deposits, undefined, true);
  });

  it("cancel: a committed cancel sets off its planned effects", async () => {
    const { transitions, messaging, events } = setup();
    vi.mocked(cancelReservationWithDeposit).mockResolvedValue({
      success: true,
      reservation: cancelled,
    });
    await transitions.cancel(reservation, cancelOptions);
    expect(messaging.sent.map((m) => m.kind)).toEqual(["booking-cancelled"]);
    expect(events.published.map((e) => e.type)).toEqual(["reservation:cancelled"]);
  });

  it("settleClosure: one cancelled event per cancel, one updated event per move, reminders re-timed, no guest message", async () => {
    const { transitions, messaging, events, jobs } = setup();
    const moved = { ...reservation, id: "res-2", startTime: "2030-06-05T12:00:00.000Z" };
    await transitions.settleClosure("venue-1", {
      cancelled: [cancelled, { ...cancelled, id: "res-3" }],
      moved: [moved],
    });
    expect(events.published.map((e) => e.type)).toEqual([
      "reservation:cancelled",
      "reservation:cancelled",
      "reservation:updated",
    ]);
    expect(messaging.sent).toEqual([]);
    expect(jobs.jobs.has("booking-reminder_res-2")).toBe(false);
  });

  it("settleClosure: publishes nothing when there is nothing to publish", async () => {
    const { transitions, events } = setup();
    await transitions.settleClosure("venue-1", { cancelled: [], moved: [] });
    expect(events.published).toEqual([]);
  });

  it("a domain failure runs no effects", async () => {
    const { transitions, messaging, events, jobs } = setup();
    const failure = { success: false as const, status: 500 as const, title: "x", detail: "y" };
    vi.mocked(cancelReservationWithDeposit).mockResolvedValue(failure);
    expect(await transitions.cancel(reservation, cancelOptions)).toBe(failure);
    expect(messaging.sent).toEqual([]);
    expect(events.published).toEqual([]);
    expect(jobs.jobs.size).toBe(0);
  });

  it("a ReservationTransitionError propagates unchanged", async () => {
    const { transitions } = setup();
    const err = new ReservationTransitionError("NO_SHOW", "NO_SHOW", [], "reservation");
    vi.mocked(recordNoShow).mockRejectedValue(err);
    await expect(transitions.noShow(reservation, log)).rejects.toBe(err);
  });

  it("a rejecting policy source runs no effects, logs, and never undoes the write", async () => {
    const { transitions, messaging, events, logger } = setup(async () => {
      throw new Error("policy down");
    });
    vi.mocked(cancelReservationWithDeposit).mockResolvedValue({
      success: true,
      reservation: cancelled,
    });
    const result = await transitions.cancel(reservation, cancelOptions);
    expect(result.success).toBe(true);
    expect(messaging.sent).toEqual([]);
    expect(events.published).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-1", fact: "cancelled" }),
      "Venue effect policy lookup failed"
    );
  });

  it("a suppressed venue keeps live events but sends no message and touches no job", async () => {
    const policy = vi.fn<VenueEffectPolicySource>(async () => ({ outbound: "suppressed" }));
    const { transitions, messaging, events, jobs } = setup(policy);
    await jobs.schedule(
      "booking-reminder",
      { reservationId: "res-1", venueId: "venue-1" },
      1,
      "booking-reminder_res-1"
    );
    vi.mocked(cancelReservationWithDeposit).mockResolvedValue({
      success: true,
      reservation: cancelled,
    });
    await transitions.cancel(reservation, cancelOptions);
    expect(policy).toHaveBeenCalledWith("venue-1");
    expect(messaging.sent).toEqual([]);
    expect(jobs.jobs.size).toBe(1);
    expect(events.published.map((e) => e.type)).toEqual(["reservation:cancelled"]);
  });

  it("confirmAttendance is a no-op unless the reservation is PENDING", async () => {
    const { transitions, reservationService, events } = setup();
    await transitions.confirmAttendance(reservation);
    expect(reservationService.update).not.toHaveBeenCalled();

    reservationService.update.mockResolvedValue(reservation);
    await transitions.confirmAttendance({ ...reservation, status: "PENDING" } as Reservation);
    expect(reservationService.update).toHaveBeenCalledWith(
      "res-1",
      { status: "CONFIRMED" },
      undefined
    );
    expect(events.published.map((e) => e.type)).toEqual(["reservation:updated"]);
  });

  it("updateByStaff passes the patch through and plans from before/after", async () => {
    const { transitions, reservationService, events } = setup();
    reservationService.updateWithConflictCheck.mockResolvedValue({
      success: false,
      refusal: { kind: "unavailable", detail: "nope" },
    });
    await transitions.updateByStaff(reservation, { notes: "x" });
    expect(reservationService.updateWithConflictCheck).toHaveBeenCalledWith(
      "res-1",
      {
        notes: "x",
      },
      undefined
    );
    expect(events.published).toEqual([]);
  });

  it("forwards the staff actor to each staff-door domain write", async () => {
    const { transitions, reservationService } = setup();
    const actor = { type: "staff", id: "user-1" } as const;
    vi.mocked(cancelReservationWithDeposit).mockResolvedValue({
      success: false,
      status: 409,
      title: "Conflict",
      detail: "x",
    } as never);
    vi.mocked(recordNoShow).mockResolvedValue({
      success: false,
      status: 409,
      detail: "x",
    } as never);
    reservationService.updateWithConflictCheck.mockResolvedValue({
      success: false,
      refusal: { kind: "unavailable", detail: "n" },
    });
    reservationService.createWalkIn.mockResolvedValue({
      success: false,
      refusal: { kind: "unavailable", detail: "n" },
    });
    reservationService.createWithConflictCheck.mockResolvedValue({
      success: false,
      refusal: { kind: "unavailable", detail: "n" },
    });

    await transitions.cancel(reservation, { ...cancelOptions, actor });
    await transitions.noShow(reservation, log, actor);
    await transitions.updateByStaff(reservation, { notes: "x" }, actor);
    await transitions.createWalkIn({} as never, "user-1", actor);
    await transitions.createByStaff({} as never, "user-1", actor);

    expect(vi.mocked(cancelReservationWithDeposit).mock.calls[0]![3]).toMatchObject({ actor });
    expect(recordNoShow).toHaveBeenCalledWith(reservation, log, deposits, actor, undefined);
    expect(reservationService.updateWithConflictCheck).toHaveBeenCalledWith(
      "res-1",
      { notes: "x" },
      actor
    );
    expect(reservationService.createWalkIn).toHaveBeenCalledWith({}, "user-1", actor);
    expect(reservationService.createWithConflictCheck).toHaveBeenCalledWith({}, "user-1", actor);
  });

  it("forwards the guest actor to the guest-door domain writes", async () => {
    const { transitions, reservationService } = setup();
    const actor = { type: "guest", id: "guest-1" } as const;
    vi.mocked(modifyReservation).mockResolvedValue({ success: false } as never);
    reservationService.update.mockResolvedValue(null);

    const changes = { specialRequests: "quiet" };
    await transitions.modifyByGuest(reservation, changes, "tok", undefined, actor);
    await transitions.confirmAttendance(
      { ...reservation, status: "PENDING" } as Reservation,
      actor
    );

    expect(modifyReservation).toHaveBeenCalledWith(
      reservation,
      changes,
      deposits,
      undefined,
      actor
    );
    expect(reservationService.update).toHaveBeenCalledWith("res-1", { status: "CONFIRMED" }, actor);
  });

  describe("a moved booking offers the time it left (#14416)", () => {
    const base: Reservation = {
      ...reservation,
      date: "2030-06-04",
      startTime: "2030-06-04T22:00:00.000Z",
      endTime: "2030-06-05T00:00:00.000Z",
      tableId: "table-1",
    };
    const later: Reservation = {
      ...base,
      date: "2030-06-05",
      startTime: "2030-06-05T22:00:00.000Z",
      endTime: "2030-06-06T00:00:00.000Z",
    };

    function moveSetup(after: Reservation) {
      const { messaging, jobs, events } = setup();
      const order: string[] = [];
      const record = (name: string) =>
        vi.fn(async () => {
          order.push(name);
        });
      const onCancelledBackfill = record("alerts");
      const onSlotFreed = record("waitlist");
      const onOpeningFreed = record("upgrades");
      vi.mocked(modifyReservation).mockResolvedValue({
        success: true,
        reservation: after,
      } as never);
      const transitions = createReservationTransitions({
        ports: { messaging, jobs, events },
        policy: async () => ({ outbound: "live" }),
        reservationService: {
          update: vi.fn(),
          updateWithConflictCheck: vi.fn().mockResolvedValue({ success: true, reservation: after }),
          createWalkIn: vi.fn(),
          createWithConflictCheck: vi.fn(),
        },
        deposits,
        logger: log,
        now: () => NOW,
        onCancelledBackfill,
        onSlotFreed,
        onOpeningFreed,
      });
      return { transitions, order, onCancelledBackfill, onSlotFreed };
    }

    it("tells waiting guests when staff move a booking, in the order a cancellation does", async () => {
      const { transitions, order, onCancelledBackfill, onSlotFreed } = moveSetup(later);
      await transitions.updateByStaff(base, { startTime: later.startTime });

      expect(order).toEqual(["alerts", "waitlist", "upgrades"]);
      expect(onCancelledBackfill).toHaveBeenCalledWith(base);
      expect(onSlotFreed).toHaveBeenCalledWith({
        venueId: base.venueId,
        serviceDate: base.date,
        startTime: base.startTime,
        endTime: base.endTime,
      });
    });

    it("tells waiting guests when a guest moves their own booking", async () => {
      const { transitions, order } = moveSetup(later);
      await transitions.modifyByGuest(base, { startTime: later.startTime } as never, "tok");
      expect(order).toEqual(["alerts", "waitlist", "upgrades"]);
    });

    it("keeps the move, and tells the rest, when one of them fails", async () => {
      const { transitions, order, onCancelledBackfill } = moveSetup(later);
      onCancelledBackfill.mockRejectedValueOnce(new Error("alerts down"));
      const result = await transitions.updateByStaff(base, { startTime: later.startTime });
      expect(result.success).toBe(true);
      expect(order).toEqual(["waitlist", "upgrades"]);
    });

    it.each([
      ["another table at the same time", { ...base, tableId: "table-2" }],
      ["a shorter visit", { ...base, endTime: "2030-06-04T23:30:00.000Z" }],
    ])("tells no waiting guest about %s", async (_name, after) => {
      const { transitions, order } = moveSetup(after);
      await transitions.updateByStaff(base, {});
      expect(order).toEqual(["upgrades"]);
    });

    it("leaves a time-upgrade move to its own handler", async () => {
      const { transitions, order } = moveSetup(later);
      await transitions.updateByStaff(base, {}, { type: "system", id: "time-upgrade" });
      expect(order).toEqual([]);
    });
  });

  it("includes endTime in move opening eventKey so duration-only changes stay unique", async () => {
    const onOpeningFreed = vi.fn().mockResolvedValue(undefined);
    const { messaging, jobs, events } = setup();
    const reservationService = {
      update: vi.fn(),
      updateWithConflictCheck: vi.fn(),
      createWalkIn: vi.fn(),
      createWithConflictCheck: vi.fn(),
    };
    const transitions = createReservationTransitions({
      ports: { messaging, jobs, events },
      policy: async () => ({ outbound: "live" }),
      reservationService,
      deposits,
      logger: log,
      now: () => NOW,
      onOpeningFreed,
    });

    const base: Reservation = {
      ...reservation,
      date: "2030-06-04",
      startTime: "2030-06-04T22:00:00.000Z",
      endTime: "2030-06-05T00:00:00.000Z",
      tableId: "table-1",
    };
    const shrunk1: Reservation = { ...base, endTime: "2030-06-04T23:45:00.000Z" };
    const shrunk2: Reservation = { ...base, endTime: "2030-06-04T23:30:00.000Z" };

    reservationService.updateWithConflictCheck
      .mockResolvedValueOnce({ success: true, reservation: shrunk1 })
      .mockResolvedValueOnce({ success: true, reservation: shrunk2 });

    await transitions.updateByStaff(base, { endTime: shrunk1.endTime });
    await transitions.updateByStaff(shrunk1, { endTime: shrunk2.endTime });

    expect(onOpeningFreed).toHaveBeenCalledTimes(2);
    const key1 = onOpeningFreed.mock.calls[0]![0].eventKey as string;
    const key2 = onOpeningFreed.mock.calls[1]![0].eventKey as string;
    expect(key1).not.toBe(key2);
    expect(key1).toContain(base.endTime);
    expect(key1).toContain(shrunk1.endTime);
    expect(key2).toContain(shrunk1.endTime);
    expect(key2).toContain(shrunk2.endTime);
  });

  it("resolves postVisitDelayMs only on COMPLETED and falls back to default when lookup fails (#13682)", async () => {
    const getPostVisitDelayMs = vi
      .fn()
      .mockResolvedValueOnce(6 * 60 * 60 * 1000)
      .mockRejectedValueOnce(new Error("venue read failed"));
    const logger = { error: vi.fn() };
    const messaging = createInMemoryMessaging();
    const jobs = createInMemoryJobs();
    const events = createInMemoryEvents();
    const reservationService = {
      update: vi.fn(),
      updateWithConflictCheck: vi.fn(),
      createWalkIn: vi.fn(),
      createWithConflictCheck: vi.fn(),
    };
    const transitions = createReservationTransitions({
      ports: { messaging, jobs, events },
      policy: async () => ({ outbound: "live" }),
      reservationService,
      deposits,
      logger,
      now: () => NOW,
      getPostVisitDelayMs,
    });

    const completed = { ...reservation, status: "COMPLETED" } as Reservation;
    reservationService.updateWithConflictCheck
      .mockResolvedValueOnce({ success: true, reservation: completed })
      .mockResolvedValueOnce({ success: true, reservation: completed });

    await transitions.updateByStaff(reservation, { status: "COMPLETED" });
    await Promise.resolve();
    await Promise.resolve();
    expect(getPostVisitDelayMs).toHaveBeenCalledWith("venue-1");
    expect(jobs.jobs.get("post-visit_res-1")).toEqual({
      jobType: "post-visit-feedback",
      delayMs: 6 * 60 * 60 * 1000,
      payload: { reservationId: "res-1", venueId: "venue-1" },
    });

    await transitions.updateByStaff(reservation, { status: "COMPLETED" });
    await Promise.resolve();
    await Promise.resolve();
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-1", reservationId: "res-1" }),
      "Post-visit delay lookup failed; using default delay"
    );
    expect(jobs.jobs.get("post-visit_res-1")).toEqual({
      jobType: "post-visit-feedback",
      delayMs: 3 * 60 * 60 * 1000,
      payload: { reservationId: "res-1", venueId: "venue-1" },
    });
  });
});

describe("completing a visit releases its deposit (#14411)", () => {
  const completed = { ...reservation, status: "COMPLETED" } as Reservation;

  function visitSetup(deposit: { id: string; status: string } | null) {
    const order: string[] = [];
    const events = createInMemoryEvents();
    const logger = { error: vi.fn() };
    const reservationService = {
      update: vi.fn(),
      updateWithConflictCheck: vi.fn(async () => {
        order.push("completed");
        return { success: true as const, reservation: completed };
      }),
      createWalkIn: vi.fn(),
      createWithConflictCheck: vi.fn(),
    };
    const depositService = {
      getByReservationId: vi.fn(async () => deposit),
      settleVisit: vi.fn(async () => {
        order.push("released");
      }),
      apply: vi.fn(),
    };
    const transitions = createReservationTransitions({
      ports: { messaging: createInMemoryMessaging(), jobs: createInMemoryJobs(), events },
      policy: async () => ({ outbound: "live" }),
      reservationService,
      deposits: depositService as unknown as DepositService,
      logger,
      now: () => NOW,
    });
    return { transitions, depositService, reservationService, logger, events, order };
  }

  it("settles a held deposit once the visit is saved as completed", async () => {
    const { transitions, depositService, order } = visitSetup({ id: "dep-1", status: "held" });
    const actor = { type: "staff", id: "user-1" } as const;
    await transitions.updateByStaff(reservation, { status: "COMPLETED" }, actor);
    expect(depositService.getByReservationId).toHaveBeenCalledWith("res-1");
    expect(depositService.settleVisit).toHaveBeenCalledExactlyOnceWith("dep-1", { actor });
    expect(depositService.apply).not.toHaveBeenCalled();
    expect(order).toEqual(["completed", "released"]);
  });

  it.each(["pending", "applied", "refunded", "partial_refunded", "forfeited", "uncollectable"])(
    "leaves a %s deposit alone",
    async (status) => {
      const { transitions, depositService } = visitSetup({ id: "dep-1", status });
      await transitions.updateByStaff(reservation, { status: "COMPLETED" });
      expect(depositService.settleVisit).not.toHaveBeenCalled();
    }
  );

  it("completes a booking that has no deposit", async () => {
    const { transitions, depositService, logger } = visitSetup(null);
    const result = await transitions.updateByStaff(reservation, { status: "COMPLETED" });
    expect(result.success).toBe(true);
    expect(depositService.settleVisit).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("does not look for a deposit on any other staff change", async () => {
    const { transitions, depositService } = visitSetup({ id: "dep-1", status: "held" });
    await transitions.updateByStaff(reservation, { notes: "window seat" });
    expect(depositService.getByReservationId).not.toHaveBeenCalled();
  });

  it("does not release when the completion was refused", async () => {
    const { transitions, depositService, reservationService } = visitSetup({
      id: "dep-1",
      status: "held",
    });
    reservationService.updateWithConflictCheck.mockResolvedValueOnce({ success: false } as never);
    await transitions.updateByStaff(reservation, { status: "COMPLETED" });
    expect(depositService.getByReservationId).not.toHaveBeenCalled();
  });

  it("keeps the visit completed, tells staff screens and logs when the release fails", async () => {
    const { transitions, depositService, logger, events } = visitSetup({
      id: "dep-1",
      status: "held",
    });
    const unavailable = new Error("stripe unavailable");
    depositService.settleVisit.mockRejectedValueOnce(unavailable);
    const result = await transitions.updateByStaff(reservation, { status: "COMPLETED" });
    expect(result).toEqual({ success: true, reservation: completed });
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: unavailable, reservationId: "res-1" }),
      "Releasing the deposit after a completed visit failed"
    );
    expect(events.published).toHaveLength(1);
  });

  it("does not report a failure when something else settled the deposit first (#14685)", async () => {
    const { transitions, depositService, logger } = visitSetup({ id: "dep-1", status: "held" });
    depositService.settleVisit.mockRejectedValueOnce(
      new DepositConcurrentUpdateError("dep-1", "refund")
    );
    await transitions.updateByStaff(reservation, { status: "COMPLETED" });
    expect(depositService.settleVisit).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
