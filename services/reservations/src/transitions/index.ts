/**
 * The caller-facing reservation-transitions module (architecture.md
 * "`transitions/index.ts`"). One verb per transition. Each verb:
 *
 * 1. calls today's domain write, unchanged (money stays inside it);
 * 2. on a committed success, turns the outcome into a {@link TransitionFact};
 * 3. resolves the venue's effect policy once, plans the effects
 *    ({@link planEffects}) and runs them ({@link runEffects}).
 *
 * Every verb returns exactly the result type its domain write returns today,
 * so each route's HTTP mapping is unchanged. A domain `{ success: false }`
 * runs no effects; a `ReservationTransitionError` propagates unchanged. Verbs
 * run inside the caller's venue context, which comes from `venueScoped`
 * (after authorization), from an explicit `runWithVenueContext` (the public and
 * token routes: cancel-reservation, confirm-attendance, modify-reservation,
 * public-holds, public-reservations), or from `inNamedVenueContext` (the
 * UNSCOPED admin `POST /api/v1/reservations`, which runs with no context when
 * no venue is named).
 */
import type {
  CreateReservationRequest,
  Reservation,
  UpdateReservationRequest,
  WalkInRequest,
} from "@mbe/types";
import type {
  CreateReservationResult,
  reservationService as ReservationServiceSingleton,
  UpdateReservationResult,
} from "../services/reservation.js";
import {
  cancelReservationWithDeposit,
  type CancelReservationResult,
} from "../services/reservation-cancellation.js";
import { recordNoShow, type RecordNoShowResult } from "../services/reservation-no-show.js";
import {
  isTimeChange,
  modifyReservation,
  type ModifyHold,
  type ModifyReservationResult,
  type ReservationChanges,
} from "../services/reservation-modification.js";
import {
  confirmHold,
  type ConfirmHoldInput,
  type ConfirmHoldResult,
} from "../services/confirm-hold.js";
import { planEffects, type CancelDoor, type HoldDoor, type TransitionFact } from "./plan.js";
import { releaseVisitDeposit } from "../services/completed-visit-deposits.js";
import type { DepositService } from "../services/deposit.js";
import { captureHandledError } from "@mbe/sentry/node";
import { runEffects, type EffectLogger } from "./run.js";
import type { CancelInitiator, EffectPorts } from "./ports.js";
import type { ReservationEventActor } from "../services/reservation-events.js";
import type { VenueEffectPolicySource } from "./venue-policy.js";

type ReservationWrites = Pick<
  typeof ReservationServiceSingleton,
  "update" | "updateWithConflictCheck" | "createWalkIn" | "createWithConflictCheck"
>;

/** The request-scoped logger the money paths log reconciliation detail to. */
type DomainLogger = Parameters<typeof recordNoShow>[1];

export interface ReservationTransitionsDeps {
  ports: EffectPorts;
  policy: VenueEffectPolicySource;
  reservationService: ReservationWrites;
  /** The one DepositService (built over the payments port in buildApp). */
  deposits: DepositService;
  logger: EffectLogger;
  now?: () => Date;
  /** Resolves the delay (ms) before firing POST_VISIT_FEEDBACK when a reservation completes (#13682). */
  getPostVisitDelayMs?: (venueId: string) => Promise<number>;
  /** Called after a cancellation, or a move to another time, commits, so the time-based waitlist can re-run the pipeline (ADR-042). */
  onSlotFreed?: (info: {
    venueId: string;
    serviceDate: string;
    startTime: string;
    endTime: string;
  }) => Promise<void>;
  /**
   * Called best-effort after a cancellation commits (inside `cancelReservationWithDeposit`, #12877)
   * or a manual move leaves its time (#14416).
   */
  onCancelledBackfill?: (reservation: Reservation) => Promise<unknown>;
  /** Called best-effort after a hold is confirmed into a reservation (#12877). */
  onHoldConfirmed?: (info: { venueId: string; holdId: string }) => Promise<unknown>;
  /**
   * Called best-effort after a cancellation or manual move frees an existing slot,
   * so time-upgrade matching (#13121) can evaluate the opening without blocking or
   * failing the committed transition. Upgrade-originated moves are never emitted.
   */
  onOpeningFreed?: (event: {
    eventKey: string;
    venueId: string;
    source: "cancellation" | "move";
    serviceDate: string;
    slotStartTime: Date;
    slotEndTime: Date;
    tableId: string;
    sourceReservationId: string;
    occurredAt: Date;
    originIsTimeUpgrade?: boolean;
  }) => Promise<unknown>;
}

export interface CancelOptions {
  door: CancelDoor;
  initiator: CancelInitiator;
  manageToken: string;
  reason?: string;
  note?: string;
  /** Who is cancelling; omitted by non-staff doors (the service defaults to the system actor). */
  actor?: ReservationEventActor;
  log: DomainLogger;
}

export interface ConfirmHoldOptions {
  door: HoldDoor;
  /** Mints the guest's manage token for the confirmed reservation (public booking only). */
  manageToken?: (reservation: Reservation) => string | undefined;
}

export interface ReservationTransitions {
  cancel(reservation: Reservation, options: CancelOptions): Promise<CancelReservationResult>;
  noShow(
    reservation: Reservation,
    log: DomainLogger,
    actor?: ReservationEventActor,
    despiteSeating?: boolean
  ): Promise<RecordNoShowResult>;
  updateByStaff(
    before: Reservation,
    patch: UpdateReservationRequest,
    actor?: ReservationEventActor
  ): Promise<UpdateReservationResult>;
  modifyByGuest(
    reservation: Reservation,
    changes: ReservationChanges,
    manageToken: string,
    hold?: ModifyHold,
    actor?: ReservationEventActor
  ): Promise<ModifyReservationResult>;
  confirmHold(input: ConfirmHoldInput, options: ConfirmHoldOptions): Promise<ConfirmHoldResult>;
  createWalkIn(
    body: WalkInRequest,
    userId?: string,
    actor?: ReservationEventActor
  ): Promise<CreateReservationResult>;
  createByStaff(
    body: CreateReservationRequest,
    userId?: string,
    actor?: ReservationEventActor
  ): Promise<CreateReservationResult>;
  /**
   * Post-commit effects of a venue closure: a cancelled event (reminders cancelled) per cancelled
   * booking, an updated event (reminders re-timed) per moved one. No guest message: closure
   * notices own that (#7523). Call only after the closure's transaction has committed.
   */
  settleClosure(
    venueId: string,
    changed: { cancelled: readonly Reservation[]; moved: readonly Reservation[] }
  ): Promise<void>;
  /** No-op unless the reservation is PENDING (the guard moved here from the route). */
  confirmAttendance(reservation: Reservation, actor?: ReservationEventActor): Promise<void>;
}

export function createReservationTransitions(
  deps: ReservationTransitionsDeps
): ReservationTransitions {
  const {
    ports,
    policy,
    reservationService,
    deposits,
    logger,
    now = () => new Date(),
    getPostVisitDelayMs,
    onSlotFreed,
    onCancelledBackfill,
    onHoldConfirmed,
    onOpeningFreed,
  } = deps;

  function isTimeUpgradeActor(actor: ReservationEventActor | undefined): boolean {
    return actor?.type === "system" && actor.id === "time-upgrade";
  }

  async function emitOpeningFreed(
    event: Parameters<NonNullable<ReservationTransitionsDeps["onOpeningFreed"]>>[0]
  ): Promise<void> {
    if (!onOpeningFreed || event.originIsTimeUpgrade) return;
    try {
      await onOpeningFreed(event);
    } catch (err) {
      logger.error(
        { err, venueId: event.venueId, source: event.source, eventKey: event.eventKey },
        "Time-upgrade opening evaluation failed"
      );
    }
  }

  async function offerToTimeWaitlist(left: Reservation): Promise<void> {
    if (!left.venueId || !onSlotFreed) return;
    try {
      await onSlotFreed({
        venueId: left.venueId,
        serviceDate: left.date,
        startTime: left.startTime,
        endTime: left.endTime,
      });
    } catch (err) {
      logger.error(
        { err, venueId: left.venueId, reservationId: left.id },
        "Time-based waitlist check after a freed slot failed"
      );
    }
  }

  /**
   * Offers the time a manual move left to waiting guests, in the order a cancellation does
   * (#14416). Not for a new table at the same time: staff may be halfway through a swap. A
   * time-upgrade move has its own handler.
   */
  async function offerVacatedTime(
    before: Reservation,
    after: Reservation,
    actor: ReservationEventActor | undefined
  ): Promise<void> {
    if (before.date === after.date && before.startTime === after.startTime) return;
    if (isTimeUpgradeActor(actor)) return;
    try {
      await onCancelledBackfill?.(before);
    } catch (err) {
      logger.error(
        { err, venueId: before.venueId, reservationId: before.id },
        "Slot-alert backfill after a moved booking failed"
      );
    }
    await offerToTimeWaitlist(before);
  }

  /**
   * A deposit only guarantees that the guest comes, so a completed visit lets it go (#14411), less
   * a table upgrade fee the guest agreed to, which is charged (#14805). Runs
   * after the completion commits: a failed release is reported, never undoes the visit, and the
   * completed-visit sweep tries it again.
   */
  async function releaseDepositForVisit(
    completed: Reservation,
    actor: ReservationEventActor | undefined
  ): Promise<void> {
    try {
      const deposit = await deposits.getByReservationId(completed.id);
      if (deposit?.status !== "held") return;
      await releaseVisitDeposit(deposits, deposit.id, { actor });
    } catch (err) {
      logger.error(
        { err, venueId: completed.venueId, reservationId: completed.id },
        "Releasing the deposit after a completed visit failed"
      );
      captureHandledError(err, { transition: "completed", reservationId: completed.id });
    }
  }

  /** Plans and runs a committed transition's effects. */
  async function settle(fact: TransitionFact, venueId: string | null | undefined): Promise<void> {
    let venuePolicy;
    try {
      venuePolicy = await policy(venueId ?? "");
    } catch (err) {
      // A policy failure may suppress effects; it can never undo the write.
      logger.error({ err, venueId, fact: fact.kind }, "Venue effect policy lookup failed");
      return;
    }
    await runEffects(planEffects(fact, venuePolicy, now()), ports, logger, {
      transition: fact.kind,
      report: (err, context) => captureHandledError(err, { ...context }),
    });
  }

  return {
    async cancel(reservation, options) {
      const result = await cancelReservationWithDeposit(
        reservation,
        options.manageToken,
        { logger: options.log, deposits, onCancelledBackfill },
        {
          initiator: options.initiator,
          cancellationReason: options.reason,
          cancellationNote: options.note,
          actor: options.actor,
        }
      );
      if (result.success) {
        await settle(
          {
            kind: "cancelled",
            door: options.door,
            reservation,
            updated: result.reservation,
            manageToken: options.manageToken,
            initiator: options.initiator,
            ...(result.eventContinues && { eventContinues: true }),
          },
          reservation.venueId
        );
        await offerToTimeWaitlist(reservation);
        if (reservation.venueId) {
          await emitOpeningFreed({
            eventKey: `cancel:${reservation.id}`,
            venueId: reservation.venueId,
            source: "cancellation",
            serviceDate: reservation.date,
            slotStartTime: new Date(reservation.startTime),
            slotEndTime: new Date(reservation.endTime),
            tableId: reservation.tableId,
            sourceReservationId: reservation.id,
            occurredAt: now(),
          });
        }
      }
      return result;
    },

    async noShow(reservation, log, actor, despiteSeating) {
      const result = await recordNoShow(reservation, log, deposits, actor, despiteSeating);
      if (result.success) {
        await settle({ kind: "no-show", reservation: result.reservation }, reservation.venueId);
      }
      return result;
    },

    async updateByStaff(before, patch, actor) {
      const result = await reservationService.updateWithConflictCheck(before.id, patch, actor);
      if (result.success && result.reservation) {
        if (patch.status === "COMPLETED") await releaseDepositForVisit(result.reservation, actor);
        let postVisitDelayMs: number | undefined;
        if (patch.status === "COMPLETED" && result.reservation.venueId && getPostVisitDelayMs) {
          try {
            postVisitDelayMs = await getPostVisitDelayMs(result.reservation.venueId);
          } catch (err) {
            logger.error(
              { err, venueId: result.reservation.venueId, reservationId: result.reservation.id },
              "Post-visit delay lookup failed; using default delay"
            );
          }
        }
        await settle(
          {
            kind: "staff-updated",
            before,
            after: result.reservation,
            patch,
            ...(postVisitDelayMs !== undefined ? { postVisitDelayMs } : {}),
          },
          before.venueId
        );
        const slotMoved =
          before.date !== result.reservation.date ||
          before.startTime !== result.reservation.startTime ||
          before.endTime !== result.reservation.endTime ||
          before.tableId !== result.reservation.tableId;
        await offerVacatedTime(before, result.reservation, actor);
        if (before.venueId && slotMoved) {
          await emitOpeningFreed({
            eventKey: `move:${before.id}:${before.startTime}:${before.endTime}:${before.tableId}:${result.reservation.startTime}:${result.reservation.endTime}:${result.reservation.tableId}`,
            venueId: before.venueId,
            source: "move",
            serviceDate: before.date,
            slotStartTime: new Date(before.startTime),
            slotEndTime: new Date(before.endTime),
            tableId: before.tableId,
            sourceReservationId: before.id,
            occurredAt: now(),
            originIsTimeUpgrade: isTimeUpgradeActor(actor),
          });
        }
      }
      return result;
    },

    async modifyByGuest(reservation, changes, manageToken, hold, actor) {
      const result = await modifyReservation(reservation, changes, deposits, hold, actor);
      if (result.success) {
        const timeChanged = hold !== undefined || isTimeChange(changes);
        await settle(
          {
            kind: "guest-modified",
            before: reservation,
            after: result.reservation,
            manageToken,
            timeChanged,
          },
          reservation.venueId
        );
        const slotMoved =
          reservation.date !== result.reservation.date ||
          reservation.startTime !== result.reservation.startTime ||
          reservation.endTime !== result.reservation.endTime ||
          reservation.tableId !== result.reservation.tableId;
        await offerVacatedTime(reservation, result.reservation, actor);
        if (reservation.venueId && slotMoved) {
          await emitOpeningFreed({
            eventKey: `move:${reservation.id}:${reservation.startTime}:${reservation.endTime}:${reservation.tableId}:${result.reservation.startTime}:${result.reservation.endTime}:${result.reservation.tableId}`,
            venueId: reservation.venueId,
            source: "move",
            serviceDate: reservation.date,
            slotStartTime: new Date(reservation.startTime),
            slotEndTime: new Date(reservation.endTime),
            tableId: reservation.tableId,
            sourceReservationId: reservation.id,
            occurredAt: now(),
            originIsTimeUpgrade: isTimeUpgradeActor(actor),
          });
        }
      }
      return result;
    },

    async confirmHold(input, options) {
      const result = await confirmHold(input);
      if (result.success && result.replayed) {
        // The first confirm announced this booking; the caller only needs its manage token.
        options.manageToken?.(result.reservation);
      } else if (result.success) {
        if (result.reservation.venueId && onHoldConfirmed) {
          try {
            await onHoldConfirmed({
              venueId: result.reservation.venueId,
              holdId: input.holdId,
            });
          } catch (err) {
            logger.error(
              { err, venueId: result.reservation.venueId, holdId: input.holdId },
              "Post-confirm slot-alert claim update failed"
            );
          }
        }
        await settle(
          {
            kind: "hold-confirmed",
            door: options.door,
            reservation: result.reservation,
            manageToken: options.manageToken?.(result.reservation),
          },
          result.reservation.venueId
        );
      }
      return result;
    },

    async createWalkIn(body, userId, actor) {
      const result = await reservationService.createWalkIn(body, userId, actor);
      if (result.success && result.reservation) {
        await settle(
          {
            kind: "created",
            door: "walk-in",
            reservation: result.reservation,
            tables: result.tables,
          },
          result.reservation.venueId
        );
      }
      return result;
    },

    async createByStaff(body, userId, actor) {
      const result = await reservationService.createWithConflictCheck(body, userId, actor);
      if (result.success && result.reservation) {
        await settle(
          {
            kind: "created",
            door: "staff-create",
            reservation: result.reservation,
          },
          result.reservation.venueId
        );
      }
      return result;
    },

    async settleClosure(venueId, changed) {
      for (const updated of changed.cancelled) {
        await settle({ kind: "closure-cancelled", updated }, venueId);
      }
      for (const after of changed.moved) {
        await settle({ kind: "closure-moved", after }, venueId);
      }
    },

    async confirmAttendance(reservation, actor) {
      if (reservation.status !== "PENDING") return;
      const updated = await reservationService.update(
        reservation.id,
        { status: "CONFIRMED" },
        actor
      );
      if (updated) {
        await settle({ kind: "attendance-confirmed", reservation: updated }, reservation.venueId);
      }
    },
  };
}
