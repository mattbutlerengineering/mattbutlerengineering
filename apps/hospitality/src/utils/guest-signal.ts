/**
 * Client mirror of the server's `canSignal` (services/reservations/src/services/can-signal.ts).
 * The server is authoritative and still refuses out-of-rule signals; the page only uses this to
 * disable the buttons ahead of time. `guest-signal.test.ts` pins the same boundaries.
 */
export const MAX_LATE_SIGNALS = 3;
export const MAX_ARRIVED_SIGNALS = 1;
const SIGNAL_WINDOW_BEFORE_MS = 3 * 60 * 60 * 1000;
const SIGNAL_WINDOW_AFTER_MS = 45 * 60 * 1000;

export interface GuestSignalAvailabilityInput {
  status: string;
  /** Reservation start instant (ISO string). */
  startTime: string;
  now: Date;
  priorSignals: { late: number; arrived: number };
}

export interface GuestSignalAvailability {
  readonly lateAllowed: boolean;
  readonly arrivedAllowed: boolean;
  /** Why neither can be sent (a cap only disables its own button); null when the booking and clock allow signals. */
  readonly reason: "not-confirmed" | "outside-window" | null;
}

/** Inside the window signals are taken in, whatever the calendar date (#14410). */
export function inGuestSignalWindow(startTime: string, now: Date): boolean {
  const delta = now.getTime() - new Date(startTime).getTime();
  return delta >= -SIGNAL_WINDOW_BEFORE_MS && delta <= SIGNAL_WINDOW_AFTER_MS;
}

export function guestSignalAvailability(
  input: GuestSignalAvailabilityInput
): GuestSignalAvailability {
  if (input.status !== "CONFIRMED") {
    return { lateAllowed: false, arrivedAllowed: false, reason: "not-confirmed" };
  }
  if (!inGuestSignalWindow(input.startTime, input.now)) {
    return { lateAllowed: false, arrivedAllowed: false, reason: "outside-window" };
  }
  return {
    lateAllowed: input.priorSignals.late < MAX_LATE_SIGNALS,
    arrivedAllowed: input.priorSignals.arrived < MAX_ARRIVED_SIGNALS,
    reason: null,
  };
}
