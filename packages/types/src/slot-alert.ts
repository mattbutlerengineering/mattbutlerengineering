import type { ReservationHold } from "./availability.js";

/** Lifecycle status of a date-specific slot alert (#12877). */
export type SlotAlertStatus = "WAITING" | "NOTIFIED" | "CLAIMED" | "EXPIRED" | "CANCELLED";

/** Request body for `POST /public/v1/venues/:slug/slot-alerts`. */
export interface CreateSlotAlertBody {
  /** Venue-local service date (`YYYY-MM-DD`). */
  date: string;
  /** Inclusive start of desired time window, in minutes since midnight (0..1439). */
  windowStartMin: number;
  /** Inclusive end of desired time window, in minutes since midnight (1..1440). */
  windowEndMin: number;
  partySize: number;
  guestName: string;
  guestPhone?: string;
  guestEmail?: string;
  /** ISO 8601 timestamp recording explicit guest consent to receive opening notifications (#13626). */
  notificationConsentAt: string;
  /** The form's locale tag: the language of the guest's later notices. Unsupported tags read as en-US. */
  locale?: string;
}

/** Public response data for `POST /public/v1/venues/:slug/slot-alerts` (no guest PII). */
export interface SlotAlertResponse {
  id: string;
  date: string;
  windowStartMin: number;
  windowEndMin: number;
  partySize: number;
  status: SlotAlertStatus;
  createdAt: string;
  /** Signed manage token returned on creation (`201`) for status, decline, and cancel (#13626). */
  manageToken?: string;
}

/** Public non-PII status view for a single slot alert (`GET /slot-alerts/status`, #13626). */
export interface SlotAlertStatusView {
  id: string;
  date: string;
  windowStartMin: number;
  windowEndMin: number;
  partySize: number;
  status: SlotAlertStatus;
  notifiedAt: string | null;
  /** Start of the time on offer (ISO instant); set only while the offer is open. */
  offeredStartTime?: string | null;
  expiresAt: string | null;
  declinedAt: string | null;
  createdAt: string;
}

/** Request body for `POST /public/v1/venues/:slug/slot-alerts/claim`. */
export interface ClaimSlotAlertRequest {
  claimToken: string;
}

/**
 * Public response data for `POST /public/v1/venues/:slug/slot-alerts/claim`.
 * Deliberately omits guest PII (`guestEmail`, `guestPhone`) so a link never leaks
 * personal contact details; guests confirm their details on the booking form.
 */
export interface ClaimSlotAlertResponse {
  alertId: string;
  date: string;
  partySize: number;
  expiresAt: string;
  hold: ReservationHold;
  sessionId: string;
}
