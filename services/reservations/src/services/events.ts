import { EventEmitter } from "events";
import type {
  Reservation,
  Table,
  FloorPlan,
  LapsingGuest,
  TableStatusDelta,
  SseEvent,
  GuestSignalEventData,
} from "@mbe/types";

/** Wire envelope, owned by the shared catalog in @mbe/types. */
export type ReservationEvent = SseEvent;

/** Maximum concurrent SSE connections before Node emits a warning. */
const MAX_SSE_LISTENERS = 100;

/** Threshold (percentage of MAX_SSE_LISTENERS) at which we log a warning. */
const LISTENER_WARNING_THRESHOLD = 0.8;

/**
 * How long a venue's floor plan must stay unchanged before other screens are told (#14886).
 * The editor saves about once a second while tables are dragged, and a venue's devices share
 * one request limit, so a run of edits is announced once.
 */
export const FLOOR_PLAN_QUIET_MS = 10_000;
/** The longest a change waits while more keep coming. */
export const FLOOR_PLAN_MAX_WAIT_MS = 60_000;

export class ReservationEventEmitter extends EventEmitter {
  private connectionCount = 0;
  private readonly floorPlanTimers = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; since: number }
  >();

  constructor() {
    super();
    this.setMaxListeners(MAX_SSE_LISTENERS);
  }

  /** Current number of active SSE connections. */
  getConnectionCount(): number {
    return this.connectionCount;
  }

  emitChange(payload: ReservationEvent): boolean {
    return super.emit("change", payload);
  }

  onChange(listener: (payload: ReservationEvent) => void): this {
    this.connectionCount += 1;

    if (this.connectionCount >= MAX_SSE_LISTENERS * LISTENER_WARNING_THRESHOLD) {
      // Use process.stderr so this surfaces even without a logger instance
      process.stderr.write(
        `[reservationEvents] WARNING: ${this.connectionCount}/${MAX_SSE_LISTENERS} SSE listeners active — approaching limit\n`
      );
    }

    return super.on("change", listener);
  }

  offChange(listener: (payload: ReservationEvent) => void): this {
    this.connectionCount = Math.max(0, this.connectionCount - 1);
    return super.off("change", listener);
  }

  emitReservationCreated(reservation: Reservation): void {
    this.emitChange({
      type: "reservation:created",
      venueId: reservation.venueId ?? "",
      timestamp: new Date().toISOString(),
      data: reservation,
    });
  }

  emitReservationCancelled(reservation: Reservation): void {
    this.emitChange({
      type: "reservation:cancelled",
      venueId: reservation.venueId ?? "",
      timestamp: new Date().toISOString(),
      data: reservation,
    });
  }

  emitHoldConfirmed(reservation: Reservation): void {
    this.emitChange({
      type: "hold:confirmed",
      venueId: reservation.venueId ?? "",
      timestamp: new Date().toISOString(),
      data: reservation,
    });
  }

  emitTableUpdated(table: Table): void {
    this.emitChange({
      type: "table:updated",
      venueId: table.venueId ?? "",
      timestamp: new Date().toISOString(),
      data: table,
    });
  }

  emitFloorPlanCreated(floorPlan: FloorPlan): void {
    this.emitChange({
      type: "floor-plan:created",
      venueId: floorPlan.venueId,
      timestamp: new Date().toISOString(),
      data: floorPlan,
    });
  }

  /** A venue's tables or floor plans changed: tell its screens once the changes pause. */
  emitFloorPlanChanged(venueId: string): void {
    const pending = this.floorPlanTimers.get(venueId);
    clearTimeout(pending?.timer);
    const since = pending?.since ?? Date.now();
    const wait = Math.min(FLOOR_PLAN_QUIET_MS, since + FLOOR_PLAN_MAX_WAIT_MS - Date.now());
    const timer = setTimeout(() => {
      this.floorPlanTimers.delete(venueId);
      this.emitChange({
        type: "floor-plan:changed",
        venueId,
        timestamp: new Date().toISOString(),
        data: { venueId },
      });
    }, wait);
    timer.unref();
    this.floorPlanTimers.set(venueId, { timer, since });
  }

  emitLapsingGuests(venueId: string, guests: LapsingGuest[]): void {
    this.emitChange({
      type: "guest:lapsing",
      venueId,
      timestamp: new Date().toISOString(),
      data: guests,
    });
  }

  /**
   * Emit a per-table status delta — changed tables only, never a full
   * floor-plan resync (payload-growth risk, see proposal #3803). No-op
   * when `changes` is empty so callers can compute-then-emit unconditionally.
   */
  emitTableStatusChanged(venueId: string, changes: TableStatusDelta[]): void {
    if (changes.length === 0) return;
    this.emitChange({
      type: "table-status:changed",
      venueId,
      timestamp: new Date().toISOString(),
      data: changes,
    });
  }

  /** A party joined, was called, was put back or left the waitlist (#14358). */
  emitWaitlistChanged(venueId: string): void {
    this.emitChange({
      type: "waitlist:changed",
      venueId,
      timestamp: new Date().toISOString(),
      data: { venueId },
    });
  }

  /** Hours, closures, pauses or Tonight changes were saved, reopened or undone (#14959). */
  emitAvailabilityChanged(venueId: string): void {
    this.emitChange({
      type: "availability:changed",
      venueId,
      timestamp: new Date().toISOString(),
      data: { venueId },
    });
  }

  /** Emit a guest night-of signal, scoped to the venue that owns the reservation. */
  emitGuestSignal(venueId: string, data: GuestSignalEventData): void {
    this.emitChange({
      type: "reservation:guest-signal",
      venueId,
      timestamp: new Date().toISOString(),
      data,
    });
  }
}
