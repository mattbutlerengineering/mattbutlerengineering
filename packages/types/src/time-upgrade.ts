/**
 * Reservation time-upgrade authorization contracts (#13118) and host/operator
 * control, live-view, and aggregate pilot reporting contracts (#13124).
 *
 * A reservation-scoped, revocable opt-in authorizing exactly ONE approved time
 * change for a confirmed reservation. Existing reservations carry no row and
 * remain unchanged.
 */

export const TIME_UPGRADE_MODES = ["DISABLED", "OBSERVATION", "ACTIVE"] as const;

export type TimeUpgradeMode = (typeof TIME_UPGRADE_MODES)[number];

export const TIME_UPGRADE_NOTIFICATION_CHANNELS = ["email", "sms"] as const;

export type TimeUpgradeNotificationChannel = (typeof TIME_UPGRADE_NOTIFICATION_CHANNELS)[number];

export interface TimeUpgradeEligibility {
  eligible: boolean;
  reason?: string;
  cutoffAt?: string;
  notificationChannels: TimeUpgradeNotificationChannel[];
}

export const TIME_UPGRADE_NOTIFICATION_STATUSES = [
  "PENDING",
  "PROCESSING",
  "SENT",
  "FAILED",
  "CANCELLED",
] as const;

export type TimeUpgradeNotificationStatus = (typeof TIME_UPGRADE_NOTIFICATION_STATUSES)[number];

export const TIME_UPGRADE_OPENING_OUTCOMES = [
  "MATCHED_MOVED",
  "OBSERVED_MATCH",
  "OBSERVED_NO_MATCH",
  "NO_MATCH",
  "STALE",
  "SKIPPED_RECURSION",
] as const;

export type TimeUpgradeOpeningEventOutcome = (typeof TIME_UPGRADE_OPENING_OUTCOMES)[number];

export const TIME_UPGRADE_CHANGE_REASONS = [
  "time_upgrade_moved",
  "time_upgrade_authorized",
  "time_upgrade_withdrawn",
  "time_upgrade_expired",
] as const;

export type TimeUpgradeChangeReason = (typeof TIME_UPGRADE_CHANGE_REASONS)[number];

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

export interface VenueTimeUpgradeSettings {
  venueId: string;
  timeUpgradeMode: TimeUpgradeMode;
  /** Whether the caller can change mode between DISABLED / OBSERVATION / ACTIVE. */
  canManage: boolean;
  /** Whether the caller can pause upgrades to DISABLED (true for managers or emergency-close-enabled hosts). */
  canPause: boolean;
  activeAuthorizations: number;
  pendingNotifications: number;
  failedNotifications: number;
  updatedAt: string;
}

export interface SetVenueTimeUpgradeModeRequest {
  timeUpgradeMode: TimeUpgradeMode;
}

export interface TimeUpgradeNotificationSummary {
  status: TimeUpgradeNotificationStatus;
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  updatedAt: string;
  deliveredChannels?: TimeUpgradeNotificationChannel[];
  failedChannels?: TimeUpgradeNotificationChannel[];
  suppressedReason?: string | null;
  manualFollowUpAt?: string | null;
  manualFollowUpNote?: string | null;
}

export interface AcknowledgeTimeUpgradeFollowUpRequest {
  note?: string;
}

export interface TimeUpgradeChangeSummary {
  authorizationId: string;
  reservationId: string;
  serviceDate: string;
  status: ReservationTimeUpgradeStatus;
  originalStartTime: string;
  originalEndTime: string;
  currentStartTime: string;
  currentEndTime: string;
  targetStartTime: string;
  targetEndTime: string;
  targetLocalTime: string;
  ianaTimezone: string;
  partySize: number;
  durationMinutes: number;
  originalTableId: string | null;
  currentTableId: string;
  reservationStatus: string;
  reason: TimeUpgradeChangeReason;
  detailReason: string | null;
  changedAt: string;
  /** True when a consumed move's current reservation times still match the approved target. */
  consistent: boolean;
  notification: TimeUpgradeNotificationSummary | null;
}

export interface TimeUpgradePreferredMatchCounts {
  moved: number;
  observedMatch: number;
  observedNoMatch: number;
  noMatch: number;
  stale: number;
  skippedRecursion: number;
}

export interface TimeUpgradeCompletedCoverCounts {
  total: number;
  upgraded: number;
  direct: number;
  subsequent: number;
}

export interface TimeUpgradeAuthorizationCounts {
  active: number;
  consumed: number;
  withdrawn: number;
  expired: number;
}

export interface TimeUpgradeNotificationCounts {
  pending: number;
  processing: number;
  sent: number;
  failed: number;
  cancelled: number;
}

export interface TimeUpgradePilotDayReport {
  serviceDate: string;
  preferredTimeMatches: TimeUpgradePreferredMatchCounts;
  directFills: number;
  subsequentReservations: number;
  futureRequestOffers: number;
  futureRequestClaims: number;
  futureRequestCompletedCovers: number;
  completedCovers: TimeUpgradeCompletedCoverCounts;
  authorizations: TimeUpgradeAuthorizationCounts;
  notifications: TimeUpgradeNotificationCounts;
}

export interface TimeUpgradePilotReport {
  venueId: string;
  from: string;
  to: string;
  timeUpgradeMode: TimeUpgradeMode;
  preferredTimeMatches: TimeUpgradePreferredMatchCounts;
  directFills: number;
  subsequentReservations: number;
  futureRequestOffers: number;
  futureRequestClaims: number;
  futureRequestCompletedCovers: number;
  completedCovers: TimeUpgradeCompletedCoverCounts;
  authorizations: TimeUpgradeAuthorizationCounts;
  notifications: TimeUpgradeNotificationCounts;
  byServiceDate: TimeUpgradePilotDayReport[];
}

export interface ManagedTimeUpgradeSummary {
  status: "moved" | "active" | "withdrawn" | "expired";
  originalStartTime: string;
  originalEndTime: string;
  targetStartTime: string;
  targetEndTime: string;
  targetLocalTime: string;
  ianaTimezone: string;
  changedAt: string;
}
