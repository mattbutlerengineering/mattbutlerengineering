/**
 * Reservation time-upgrade authorization contracts (#13118).
 *
 * A reservation-scoped, revocable opt-in authorizing exactly ONE approved time
 * change for a confirmed reservation. Existing reservations carry no row and
 * remain unchanged.
 */

export const RESERVATION_TIME_UPGRADE_STATUSES = [
  "ACTIVE",
  "WITHDRAWN",
  "EXPIRED",
  "CONSUMED",
] as const;

export type ReservationTimeUpgradeStatus = (typeof RESERVATION_TIME_UPGRADE_STATUSES)[number];

export const RESERVATION_TIME_UPGRADE_EXPIRED_REASONS = [
  "cancelled",
  "manual_edit",
  "seated",
  "cutoff",
  "completed",
  "no_show",
] as const;

export type ReservationTimeUpgradeExpiredReason =
  (typeof RESERVATION_TIME_UPGRADE_EXPIRED_REASONS)[number];

export interface ReservationTimeUpgradeAuthorization {
  id: string;
  venueId: string;
  reservationId: string;
  status: ReservationTimeUpgradeStatus;
  explicitOptIn: true;
  /** Venue-local civil service date (YYYY-MM-DD). */
  serviceDate: string;
  /** Exact UTC ISO instant of the reservation's original start time. */
  originalStartTime: string;
  /** Exact UTC ISO instant of the reservation's original end time. */
  originalEndTime: string;
  /** Exact UTC ISO instant of the single approved target start time. */
  targetStartTime: string;
  /** Exact UTC ISO instant of the single approved target end time. */
  targetEndTime: string;
  /** Venue-local target wall-clock time (HH:mm) paired with `targetStartTime`. */
  targetLocalTime: string;
  /** IANA timezone snapshot used when validating the venue-local time. */
  ianaTimezone: string;
  partySize: number;
  durationMinutes: number;
  version: number;
  authorizedAt: string;
  expiresAt: string;
  withdrawnAt: string | null;
  withdrawalReason: string | null;
  expiredAt: string | null;
  expiredReason: string | null;
  consumedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TimeUpgradeAuthorizationView {
  active: ReservationTimeUpgradeAuthorization | null;
  history: ReservationTimeUpgradeAuthorization[];
}

export interface CreateTimeUpgradeAuthorizationRequest {
  explicitOptIn: true;
  serviceDate: string;
  originalStartTime: string;
  targetStartTime: string;
  targetEndTime?: string;
  targetLocalTime?: string;
  partySize: number;
  durationMinutes: number;
  expiresAt: string;
  venueId?: string;
}

export interface RevokeTimeUpgradeAuthorizationRequest {
  reason?: string;
  expectedVersion?: number;
}
