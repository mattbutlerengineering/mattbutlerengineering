import { type ReactNode } from "react";

/**
 * Booking state of a `TapeChart` reservation, from tentative to no-show.
 */
export type TapeChartStatus =
  "tentative" | "confirmed" | "checkedIn" | "checkedOut" | "cancelled" | "noShow";

/**
 * Housekeeping state of a `TapeChart` room, such as ready or dirty.
 */
export type TapeChartRoomStatus = "ready" | "dirty" | "outOfOrder" | "occupied";

/**
 * Row density of a `TapeChart`: compact or comfortable.
 */
export type TapeChartDensity = "compact" | "comfortable";

/**
 * Whether a `TapeChart` shows its room grid or a list.
 */
export type TapeChartViewMode = "grid" | "list";

/**
 * Whether overlapping `TapeChart` bars are a conflict or a shared room.
 */
export type TapeChartOverlapKind = "conflict" | "shared";

/**
 * One stay drawn on a `TapeChart`: guest, room, dates and status.
 */
export interface TapeChartReservation {
  id: string;
  roomId: string;
  /** ISO date (YYYY-MM-DD), inclusive — the check-in day. */
  start: string;
  /** ISO date (YYYY-MM-DD), EXCLUSIVE — the check-out day (hotel convention). */
  end: string;
  status: TapeChartStatus;
  guestName?: string;
  partySize?: number;
  /** Minor units (e.g. cents). */
  ratePerNight?: number;
  /** ISO 4217 currency code. */
  currency?: string;
  notes?: string;
  /** When the reservation represents a block (maintenance, OOO), this is the reason. */
  blockedReason?: string;
  /** Free-form booking source label (e.g. "Direct", "Booking.com"). */
  source?: string;
}

/**
 * One room row of a `TapeChart`: its id, name and housekeeping status.
 */
export interface TapeChartRoom {
  id: string;
  name: string;
  /** Used for grouping and secondary sort. */
  category?: string;
  capacity?: number;
  status?: TapeChartRoomStatus;
}

/**
 * Pre-formatted strings for one `TapeChart` bar, handed to its renderers.
 */
export interface TapeChartFormattedParts {
  startLong: string;
  endLong: string;
  nights: number;
  priceTotal?: string;
  partySize?: string;
  statusLabel: string;
  roomName: string;
  /** Label for the bar's overlap kind; undefined when the bar overlaps nothing. */
  overlapLabel?: string;
}

/**
 * Overrides for the words a `TapeChart` renders on its own.
 */
export interface TapeChartStrings {
  regionLabel?: string;
  roomsColumnLabel?: string;
  arrivalsLabel?: string;
  departuresLabel?: string;
  inHouseLabel?: string;
  viewModeToggleLabel?: string;
  viewModeGridLabel?: string;
  viewModeListLabel?: string;
  todayLabel?: string;
  emptyTitle?: string;
  emptyBody?: string;
  errorTitle?: string;
  errorRetryLabel?: string;
  loadingLabel?: string;
  moveDialogTitle?: string;
  moveConfirmLabel?: string;
  moveCancelLabel?: string;
  conflictWarning?: string;
  statusLabels?: Partial<Record<TapeChartStatus, string>>;
  roomStatusLabels?: Partial<Record<TapeChartRoomStatus, string>>;
  /** Spoken after the status in the default aria template. */
  overlapLabels?: Partial<Record<TapeChartOverlapKind, string>>;
  reservationAriaTemplate?: (r: TapeChartReservation, fmt: TapeChartFormattedParts) => string;
  nightsLabel?: (count: number) => string;
  partySizeLabel?: (count: number) => string;
  /** Arrival count with its noun, e.g. "1 arrival". Spoken in day-header names. */
  arrivalsCountLabel?: (count: number) => string;
  /** Departure count with its noun, e.g. "1 departure". Spoken in day-header names. */
  departuresCountLabel?: (count: number) => string;
  /**
   * Noun after a separately formatted reservation count, capitalized
   * ("Reservation" / "Reservations"). The stat chips and the mobile day
   * cards both use it; the mobile card lowercases the result.
   */
  reservationCountLabel?: (count: number) => string;
}

/**
 * Where a reservation was moved to: its id, new room and new dates.
 */
export interface TapeChartMovePayload {
  id: string;
  toRoomId: string;
  /** New inclusive check-in date. */
  newStart: string;
  /** New exclusive check-out date. */
  newEnd: string;
}

/**
 * A room-by-day reservation chart for browsing, selecting and moving stays.
 */
export interface TapeChartProps {
  reservations: TapeChartReservation[];
  rooms: TapeChartRoom[];
  /** ISO date (inclusive). */
  startDate: string;
  /** ISO date (exclusive). */
  endDate: string;
  locale?: string;
  /**
   * IANA time zone used to decide which calendar day is "today"
   * (e.g. "America/Los_Angeles"). Defaults to the runtime zone.
   * Day labels stay on the YYYY-MM-DD calendar day and do not shift with this zone.
   */
  timeZone?: string;
  /** ISO 4217 code used for rate display when reservations don't carry their own. */
  currency?: string;
  density?: TapeChartDensity;
  /** Override the default day-column width in pixels. */
  dayWidth?: number;
  viewMode?: TapeChartViewMode;
  defaultViewMode?: TapeChartViewMode;
  onViewModeChange?: (mode: TapeChartViewMode) => void;
  onReservationClick?: (r: TapeChartReservation) => void;
  onReservationMove?: (payload: TapeChartMovePayload) => void | Promise<void>;
  checkConflict?: (payload: TapeChartMovePayload) => Promise<boolean | string>;
  /**
   * Decide whether two reservations whose visible spans overlap in one room are
   * a `"conflict"` (double-booking, drawn in the error family) or `"shared"`
   * (legitimate co-occupancy, stacked without alarm). Called once per
   * overlapping pair, earlier start first. Default: every overlap is a
   * `"conflict"`. Keep the reference stable (module scope or `useCallback`) —
   * a new function each render recomputes the layout and re-renders every row.
   */
  classifyOverlap?: (a: TapeChartReservation, b: TapeChartReservation) => TapeChartOverlapKind;
  selectedReservationId?: string | null;
  loading?: boolean;
  error?: Error | null;
  onRetry?: () => void;
  strings?: TapeChartStrings;
  /** Row count above which virtualization engages. Default 50. */
  virtualizeThreshold?: number;
  className?: string;
  /** Slot rendered above the grid (e.g. filter bar). */
  toolbarSlot?: ReactNode;
  /** Slot rendered inside the empty state. */
  emptyAction?: ReactNode;
}

/** Positioned bar result from useTapeChartLayout. */
export interface TapeChartPositionedBar {
  reservation: TapeChartReservation;
  /** Offset in days from startDate (non-negative after clipping). */
  startOffset: number;
  /** Span in days (always >= 1 after clipping). */
  span: number;
  /** Lane within the row, 0-indexed. Overlapping reservations get separate lanes. */
  lane: number;
  /** Whether the reservation extends past the visible range on either end. */
  clippedStart: boolean;
  clippedEnd: boolean;
  /** Worst overlap kind across every pair this bar belongs to; absent when it overlaps nothing. */
  overlap?: TapeChartOverlapKind;
}

/**
 * The computed `TapeChart` layout: bars per room, lanes and daily counts.
 */
export interface TapeChartLayout {
  /** Map roomId → list of positioned bars, ordered by startOffset then lane. */
  barsByRoom: Map<string, TapeChartPositionedBar[]>;
  /** Total visible days (endDate - startDate). */
  dayCount: number;
  /** Lanes in each room (≥ 1); drives that row's height. */
  laneCountByRoom: Map<string, number>;
  /** Highest lane count across all rooms. Informational — row height is per room. */
  maxLanes: number;
  /** Per-day counts for the stat pills: arrivals, departures, in-house (as of that date). */
  dailyCounts: Array<{ date: string; arrivals: number; departures: number; inHouse: number }>;
}
