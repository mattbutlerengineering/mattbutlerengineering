import type { Table, TableStatus, TableShapeMetadata, TableFeature } from "./table.js";

// Re-export for existing importers (types now owned by table.ts).
export type { Table, TableStatus } from "./table.js";

export type ReservationStatus = "PENDING" | "CONFIRMED" | "CANCELLED" | "COMPLETED" | "NO_SHOW";

export type DepositStatus =
  "pending" | "held" | "applied" | "refunded" | "partial_refunded" | "forfeited" | "uncollectable";

export interface Deposit {
  id: string;
  reservationId: string;
  amountCents: number;
  currency: string;
  status: DepositStatus;
  stripePaymentIntentId: string | null;
  stripeCustomerId: string | null;
  heldAt: string | null;
  appliedAt: string | null;
  refundedAt: string | null;
  forfeitedAt: string | null;
  uncollectableAt?: string | null;
  /** Cumulative cents refunded (Stripe's `amount_refunded`) after this
   * deposit already reached a capture-based terminal status — e.g. a
   * dashboard-issued refund after our own capture (#5725). */
  postCaptureRefundCents?: number | null;
  /** What the guest is still owed after a refund failed later at their bank (#15129). */
  refundOwedCents?: number | null;
  /** What the venue gave back outside Stripe after such a refund (#15136). */
  refundSettledCents?: number | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Valid table state-machine transitions.
 * Source of truth: services/reservations/src/services/table-state-machine.ts
 * AVAILABLE → OCCUPIED → DIRTY → READY → AVAILABLE
 */
export const TABLE_VALID_TRANSITIONS: Record<TableStatus, TableStatus[]> = {
  AVAILABLE: ["OCCUPIED"],
  OCCUPIED: ["DIRTY"],
  DIRTY: ["READY"],
  READY: ["AVAILABLE"],
};

export type Occasion = "birthday" | "anniversary" | "business" | "date_night" | "other" | "none";

export type SeatingPreference = "booth" | "patio" | "bar" | "window" | "quiet" | "no_preference";

export const RESERVATION_SOURCES = [
  "direct",
  "embed",
  "qr",
  "waitlist_backfill",
  "win_back",
  "regulars_club",
  "event_proposal",
  "group_overflow",
  "guest_agent",
  "post_visit",
  "staff",
] as const;

export type ReservationSource = (typeof RESERVATION_SOURCES)[number];

/**
 * Why the tables of a Big Table event were let go before the event was booked. Their rows stay as
 * cancelled reservations with this as the cancellation reason, but nobody ever had that booking.
 */
export const EVENT_HOLD_RELEASE_REASONS = [
  "event_hold_expired",
  "event_deposit_failed",
  "event_declined",
  "event_proposal_revised",
] as const;

export type EventHoldReleaseReason = (typeof EVENT_HOLD_RELEASE_REASONS)[number];

/**
 * Client-suppliable public booking sources (#12879, #13702). Excludes `"staff"`
 * and `"event_proposal"`, as well as `"regulars_club"` and `"waitlist_backfill"`
 * which are derived from verified member/waitlist tokens rather than untrusted `?src=`.
 */
export const PUBLIC_RESERVATION_SOURCES = [
  "direct",
  "embed",
  "qr",
  "win_back",
  "group_overflow",
  "post_visit",
] as const;

export type PublicReservationSource = (typeof PUBLIC_RESERVATION_SOURCES)[number];

export interface Reservation {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  partySize: number;
  status: ReservationStatus;
  notes: string | null;
  cancellationReason: string | null;
  cancellationNote: string | null;
  guestName: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  guestId: string | null;
  userId: string | null;
  occasion: Occasion | null;
  seatingPreference: SeatingPreference | null;
  /** Why staff booked past a soft availability limit; absent or null for an ordinary booking. */
  overrideReason?: string | null;
  /**
   * The host the guest booked on (e.g. "eat-sheet.com",
   * "mattbutlerengineering.com"), captured from the public booking page's
   * request at creation time (#7892). Null for staff/walk-in bookings or an
   * unrecognized origin — those keep the mattbutlerengineering.com brand.
   */
  originHost?: string | null;
  /** The language the guest booked in (en-US, es-MX or fr-CA); their emails are written in it. */
  locale?: string;
  /** Booking channel attribution (#12879); null or absent for legacy rows. */
  source?: ReservationSource | null;
  tableId: string;
  table?: Table;
  /** Joinable table combination ID when this reservation seats across multiple tables (#10483). */
  combinationId?: string | null;
  /** Constituent table IDs occupied by this reservation when booked via a combination (#10483). */
  combinedTableIds?: string[];
  /** On a list: the tables its party sat at and has left while the booking still runs (#14357). */
  leftTableIds?: string[];
  /** On a list: the tables its party was seated at for this booking and still has (#14427). */
  seatedTableIds?: string[];
  /** Guest's chosen floor-plan section ID, persisted from hold creation (#10485). */
  preferredSectionId?: string | null;
  guest?: {
    visitCount: number;
    communicationPreference: string | null;
    unsubscribed?: boolean;
  } | null;
  /**
   * RSVP tally of the reservation's live party invite (The Invitation, #8667): how many invitees
   * said IN against the party size. Null or absent when there is no live invite. Counts only,
   * never invitee names.
   */
  inviteRsvp?: InviteRsvpSummary | null;
  venueId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InviteRsvpSummary {
  in: number;
  partySize: number;
}

export interface CreateReservationRequest {
  date: string;
  startTime: string;
  endTime: string;
  partySize: number;
  tableId: string;
  /** Optional joinable table combination ID (#10483). */
  combinationId?: string;
  notes?: string;
  occasion?: Occasion;
  seatingPreference?: SeatingPreference;
  guestName?: string;
  guestEmail?: string;
  guestPhone?: string;
  guestId?: string;
  venueId?: string;
  /** Booking channel attribution (#12879); defaults to "staff" for staff-created bookings. */
  source?: ReservationSource;
  /** Staff override of a soft availability limit; stored with the booking. */
  override?: { reason: string };
}

export interface UpdateReservationRequest {
  date?: string;
  startTime?: string;
  endTime?: string;
  partySize?: number;
  tableId?: string;
  /** Optional joinable table combination ID (#10483); null clears it when moving to a single table. */
  combinationId?: string | null;
  status?: ReservationStatus;
  notes?: string;
  occasion?: Occasion;
  seatingPreference?: SeatingPreference;
  cancellationReason?: string;
  cancellationNote?: string;
  /** Staff override of a soft availability limit on a time or table move. */
  override?: { reason: string };
}

export interface UpdateTableStatusRequest {
  status: TableStatus;
}

export interface WalkInRequest {
  partySize: number;
  tableId: string;
  /** Seat the party on every table of this joinable combination instead (#15075). */
  combinationId?: string;
  venueId: string;
  guestId?: string;
  guestName?: string;
  /** Waitlist entry this walk-in seats; marked seated in the same transaction (#9606). */
  waitlistEntryId?: string;
  durationMinutes?: number;
  occasion?: Occasion;
  seatingPreference?: SeatingPreference;
}

export interface CreateTableRequest {
  name: string;
  tableNumber?: string;
  capacity: number;
  minCovers?: number;
  maxCovers?: number;
  location?: string;
  priority?: number;
  venueId?: string;
  floorPlanId?: string;
  shapeMetadata?: TableShapeMetadata;
  features?: TableFeature[];
  upgradeFeeCents?: number | null;
  minimumSpendCents?: number | null;
}

export interface UpdateTableRequest {
  name?: string;
  tableNumber?: string;
  capacity?: number;
  minCovers?: number;
  maxCovers?: number;
  location?: string;
  isActive?: boolean;
  priority?: number;
  floorPlanId?: string | null;
  /** The floor-plan section the table belongs to; `null` removes it from its section. */
  sectionId?: string | null;
  shapeMetadata?: TableShapeMetadata | null;
  features?: TableFeature[];
  upgradeFeeCents?: number | null;
  minimumSpendCents?: number | null;
}
