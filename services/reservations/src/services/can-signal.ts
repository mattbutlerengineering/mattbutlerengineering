/**
 * Pure rule for the guest night-of signals ("running late" / "arrived").
 * Signals are information only: they never change the booking.
 */

export const MAX_LATE_SIGNALS = 3;
export const MAX_ARRIVED_SIGNALS = 1;
/** Measured from the start instant, never the calendar date, so midnight cannot cut it (#14410). */
const SIGNAL_WINDOW_BEFORE_MS = 3 * 60 * 60 * 1000;
const SIGNAL_WINDOW_AFTER_MS = 45 * 60 * 1000;

export type GuestSignalKind = "running-late" | "arrived";

export type CanSignalResult =
  { ok: true } | { ok: false; reason: "not-confirmed" | "outside-window" | "cap-reached" };

export interface CanSignalInput {
  status: string;
  /** Reservation start instant (ISO string). */
  startTime: string;
  now: Date;
  kind: GuestSignalKind;
  priorSignals: { late: number; arrived: number };
}

/**
 * The first moment a tap can be about a booking at `startTime`. An earlier one was sent before the
 * booking moved there, about its old time, and must not spend a cap tonight (#14866).
 */
export function signalsOpenAt(startTime: string): Date {
  return new Date(new Date(startTime).getTime() - SIGNAL_WINDOW_BEFORE_MS);
}

export function canSignal(input: CanSignalInput): CanSignalResult {
  if (input.status !== "CONFIRMED") return { ok: false, reason: "not-confirmed" };

  const start = new Date(input.startTime);
  const delta = input.now.getTime() - start.getTime();
  const inWindow = delta >= -SIGNAL_WINDOW_BEFORE_MS && delta <= SIGNAL_WINDOW_AFTER_MS;
  if (!inWindow) {
    return { ok: false, reason: "outside-window" };
  }

  const capped =
    input.kind === "arrived"
      ? input.priorSignals.arrived >= MAX_ARRIVED_SIGNALS
      : input.priorSignals.late >= MAX_LATE_SIGNALS;
  return capped ? { ok: false, reason: "cap-reached" } : { ok: true };
}
