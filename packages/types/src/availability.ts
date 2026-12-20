import type { Occasion, SeatingPreference } from "./reservation.js";

export interface TimeSlot {
  experience?: { id: string; name: string; end: string };
  time: string; // ISO 8601 datetime
  available: boolean;
  tables?: AvailableTable[];
  /** Best matching joinable table combination when no single table fits (#10483). */
  combination?: {
    id: string;
    name: string;
    tableIds: string[];
    minSeats: number;
    maxSeats: number;
  };
  /** The venue service the slot belongs to; absent for legacy-hours venues. See `TimeSlotSchema`. */
  service?: { id: string; name: string };
  /**
   * Staff listing only, and only on a slot available for the queried party size: the smallest and
   * largest party the engine seats at this start, over all tables. Absent from the guest listing,
   * from older servers and from unavailable slots. A guide, not a promise: it is judged as the
   * online listing judges (the estimated duration for each size, the booking window, the venue
   * party limit and pacing as hard limits, the reservation being edited counted as occupying its
   * own table), while a staff save is judged as a phone booking with its real end time, so it can
   * refuse a size the bounds include (a longer stay than the estimate, a table that does not take
   * the size) and accept one they leave out (a staff override, the booking's own table). The range
   * may also hold gaps between table covers. The server stays the authority on save.
   */
  partySizes?: PartySizeBounds;
}

/** The smallest and largest party a slot takes. */
export interface PartySizeBounds {
  min: number;
  max: number;
}

export interface AvailableTable {
  id: string;
  name: string;
  capacity: number;
  minCovers: number;
  maxCovers: number | null;
}

export interface DateAvailability {
  date: string; // YYYY-MM-DD
  hasAvailability: boolean;
  slotCount?: number;
  /** Present when the date is closed; see `DateAvailabilitySchema`. */
  closure?: { message: string };
}

export interface AvailabilityQuery {
  date: string; // YYYY-MM-DD
  partySize: number;
  duration?: number; // minutes, optional override
}

export interface DateRangeQuery {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  partySize: number;
}

export interface ReservationHold {
  id: string;
  venueId: string;
  tableId: string;
  combinationId?: string | null;
  preferredSectionId?: string | null;
  date: string; // YYYY-MM-DD
  startTime: string; // ISO 8601 datetime
  endTime: string; // ISO 8601 datetime
  partySize: number;
  sessionId: string;
  expiresAt: string; // ISO 8601 datetime
  createdAt: string;
  /** Snapshotted table upgrade fee in cents when a paid table was explicitly chosen; null/absent for "Any table". */
  upgradeFeeCents?: number | null;
}

export interface CreateHoldRequest {
  experienceId?: string;
  acceptedDeparture?: string;
  venueId: string;
  date: string; // YYYY-MM-DD
  time: string; // ISO 8601 datetime
  partySize: number;
  tableId?: string; // optional, auto-assign if not provided
  combinationId?: string; // optional joinable table combination (#10483)
  sectionId?: string; // optional preferred floor-plan section (#10485)
  holdDurationMinutes?: number; // optional, venue default if not provided
}

export interface ConfirmHoldRequest {
  guestName?: string;
  guestEmail?: string;
  guestPhone?: string;
  guestId?: string;
  notes?: string;
  occasion?: Occasion;
  seatingPreference?: SeatingPreference;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  conflictingReservationId?: string;
  conflictingHoldId?: string;
}

export interface PacingCheckResult {
  withinLimit: boolean;
  currentCovers: number;
  maxCovers: number;
}
