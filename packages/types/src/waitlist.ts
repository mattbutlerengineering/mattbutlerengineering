/** Request body for `POST /public/v1/venues/:slug/waitlist` (unauthenticated booking widget). */
export interface WaitlistJoinRequest {
  venueId: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  guestEmail?: string;
  /** The form's locale tag: the language of the guest's later notices. Unsupported tags read as en-US. */
  locale?: string;
}

/** Response shape for `POST /public/v1/venues/:slug/waitlist` (unauthenticated booking widget). */
export interface WaitlistJoinResult {
  /**
   * Signed, expiring capability for reading this one entry's live status
   * (`GET .../waitlist/status?token=`). The entry id itself is a guessable cuid
   * and is deliberately never exposed or accepted as the credential.
   */
  statusToken: string;
  position: number;
  estimatedWaitMinutes: number | null;
}

/** Response shape for `GET /public/v1/venues/:slug/waitlist/status` — the guest's live place in line. */
export interface WaitlistEstimate {
  position: number;
  estimatedWaitMinutes: number | null;
  status: WaitlistStatus;
  expiresAt?: string | null;
}

export type WaitlistStatus = "waiting" | "notified" | "seated" | "expired" | "cancelled";

/** Delivery channel used when notifying a waitlisted guest their table is ready. */
export type WaitlistNotificationChannel = "sms" | "email";

/** Full waitlist entry shape returned by the authenticated staff-facing waitlist routes. */
export interface WaitlistEntry {
  id: string;
  venueId: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  guestEmail?: string | null;
  position: number;
  estimatedWaitMinutes: number | null;
  status: WaitlistStatus;
  notifiedAt: string | null;
  notifiedChannel?: WaitlistNotificationChannel | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Request body for `POST /api/v1/waitlist` (authenticated staff-facing route). */
export interface CreateWaitlistEntryRequest {
  venueId: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  guestEmail?: string;
  avgTurnTimeMinutes?: number;
}

/** Lifecycle status of a time-based waitlist entry (ADR-042). */
export type TimeWaitlistStatus = "WAITING" | "OFFERED" | "CLAIMED" | "EXPIRED" | "CANCELLED";

/** Pipeline refusal codes that allow joining the time-based waitlist (ADR-042). */
export type TimeWaitlistEligibleReason = "no_table" | "pacing";

/** A full seating time eligible for the time-based waitlist. */
export interface TimeWaitlistEligibleSlot {
  /** Venue-local HH:mm requested time. */
  time: string;
  /** ISO instant of the seating. */
  start: string;
  reason: TimeWaitlistEligibleReason;
  service?: { id: string; name: string };
}

/** Eligibility check response for a specific requested time. */
export interface TimeWaitlistEligibility {
  eligible: boolean;
  reason?: string;
}

/** Request body for `POST /public/v1/venues/:slug/time-waitlist`. */
export interface TimeWaitlistJoinRequest {
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  /** The form's locale tag: the language of the guest's later notices. Unsupported tags read as en-US. */
  locale?: string;
}

/** Response data for `POST /public/v1/venues/:slug/time-waitlist` (no guest PII). */
export interface TimeWaitlistJoinResult {
  statusToken: string;
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  status: TimeWaitlistStatus;
}

/** Response data for `GET /public/v1/venues/:slug/time-waitlist/status` (no guest PII). */
export interface TimeWaitlistStatusView {
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  status: TimeWaitlistStatus;
  offerExpiresAt: string | null;
  claimToken: string | null;
}

/** Full time-based waitlist entry returned to authenticated staff (`GET /api/v1/time-waitlist`). */
export interface TimeWaitlistEntry {
  id: string;
  venueId: string;
  serviceDate: string;
  requestedTime: string;
  partySize: number;
  guestName: string;
  guestPhone: string;
  status: TimeWaitlistStatus;
  offerExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}
