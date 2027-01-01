import {
  TABLE_VALID_TRANSITIONS,
  partyFitsTable,
  type ReservationStatus,
  type SeatingPreference,
  type TableFeature,
  type TableStatus,
} from "@mbe/types";
import { estimateDuration } from "./slot-rules.js";

const MS_PER_MINUTE = 60_000;

/** Default turn-time buffer (minutes) required between a seating ending and the next booking. */
export const DEFAULT_TURN_BUFFER_MINUTES = 15;

/** Finished visits at one table before it counts as the guest's usual one. */
const MIN_VISITS_FOR_USUAL_TABLE = 2;

/** Default number of ranked suggestions returned (top pick + runner-up). */
export const DEFAULT_SUGGESTION_LIMIT = 2;

const INACTIVE_BOOKING_STATUSES: ReadonlySet<ReservationStatus> = new Set([
  "CANCELLED",
  "NO_SHOW",
  "COMPLETED",
]);

export interface SuggestTableCandidate {
  id: string;
  name?: string;
  tableNumber?: string | null;
  capacity: number;
  minCovers: number;
  maxCovers: number | null;
  isActive: boolean;
  status?: TableStatus;
  sectionId?: string | null;
  priority?: number;
  features?: readonly TableFeature[];
}

export interface SuggestBooking {
  id: string;
  tableId: string;
  /** All constituent table IDs occupied when booked via a joinable combination. */
  occupiedTableIds?: readonly string[];
  startTime: Date;
  endTime: Date;
  partySize: number;
  status?: ReservationStatus;
}

export interface SuggestGuestPreference {
  preferredSectionId?: string | null;
  /** The guest's usual table, from their finished visits. */
  preferredTableId?: string | null;
  /** The table this booking already holds. Ranks like the usual one, but claims no habit (#14780). */
  bookedTableId?: string | null;
  seatingPreference?: SeatingPreference | null;
}

export interface SectionLoad {
  parties: number;
  covers: number;
}

export interface SuggestTablesInput {
  tables: readonly SuggestTableCandidate[];
  partySize: number;
  /** Requested start instant of the seating. */
  at: Date;
  /** Estimated seating duration in minutes; defaults to `estimateDuration(partySize)`. */
  durationMinutes?: number;
  /** Minimum clean turn-time gap before the next booking on the same table (default 15 min). */
  turnBufferMinutes?: number;
  /** Known bookings on the service day for conflict, turn-buffer, and section-balance checks. */
  bookings?: readonly SuggestBooking[];
  /** Explicit blocked table ids (e.g. Tonight rules). */
  blockedTableIds?: ReadonlySet<string>;
  /**
   * When true (default, immediate seating), only tables whose status accepts a party (AVAILABLE)
   * are eligible. Set false for future reservations where a table occupied now will be free later.
   */
  requireAvailableStatus?: boolean;
  /** Optional repeat-guest / host preferences. */
  preference?: SuggestGuestPreference;
  /** Optional explicit section load override; otherwise derived from live tables and bookings. */
  sectionLoad?: ReadonlyMap<string, SectionLoad>;
  /** Table IDs participating in active TableCombinations; softly preserved on ties. */
  combinationMemberTableIds?: ReadonlySet<string>;
  /** Maximum ranked suggestions to return (default 2: top pick + runner-up). */
  limit?: number;
}

export type SuggestionReasonCode =
  | "booked_table"
  | "usual_table"
  | "matches_preference"
  | "preferred_section"
  | "exact_fit_quiet_section"
  | "exact_fit_clear"
  | "exact_fit_before_next"
  | "exact_fit"
  | "best_fit_quiet_section"
  | "best_fit_clear"
  | "best_fit_before_next"
  | "best_fit"
  | "over_capacity"
  | "tight_turn";

export interface SuggestionReason {
  code: SuggestionReasonCode;
  wastedSeats: number;
  /** Minutes from `at` until the next booking on this table, or null when clear. */
  freeMinutes: number | null;
  /** Minutes between estimated seating end and the next booking, or null when clear. */
  bufferMinutes: number | null;
  /** Matched seating feature when `code === "matches_preference"`. */
  matchedPreference?: SeatingPreference;
  /** Active parties in this table's section when section balance factored into the ranking. */
  sectionActiveParties?: number;
}

export interface TableSuggestion {
  tableId: string;
  rank: number;
  score: number;
  wastedSeats: number;
  nextBookingBufferMinutes: number | null;
  freeUntilNextMinutes: number | null;
  tightTurn: boolean;
  reason: SuggestionReason;
  breakdown: {
    waste: number;
    nextBooking: number;
    sectionBalance: number;
    preference: number;
  };
}

function isActiveBooking(booking: SuggestBooking): boolean {
  return booking.status === undefined || !INACTIVE_BOOKING_STATUSES.has(booking.status);
}

function tableAcceptsImmediateParty(table: SuggestTableCandidate): boolean {
  if (table.status === undefined) return true;
  return TABLE_VALID_TRANSITIONS[table.status].includes("OCCUPIED");
}

function tableSortKey(table: SuggestTableCandidate): string {
  return (table.tableNumber || table.name || table.id).toLowerCase();
}

/** Orders table labels the way staff count them: T2 before T10. */
const TABLE_LABEL_COLLATOR = new Intl.Collator("en-US", { numeric: true });

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function deriveSectionLoad(
  tables: readonly SuggestTableCandidate[],
  activeBookings: readonly SuggestBooking[],
  at: Date,
  requireAvailableStatus: boolean
): Map<string, SectionLoad> {
  const tableById = new Map<string, SuggestTableCandidate>();
  for (const table of tables) tableById.set(table.id, table);

  const load = new Map<string, SectionLoad>();
  const countedTableIds = new Set<string>();

  const bump = (sectionId: string, covers: number) => {
    const existing = load.get(sectionId);
    if (existing) {
      existing.parties += 1;
      existing.covers += covers;
    } else {
      load.set(sectionId, { parties: 1, covers });
    }
  };

  for (const booking of activeBookings) {
    if (booking.startTime <= at && booking.endTime > at) {
      const tableIds =
        booking.occupiedTableIds && booking.occupiedTableIds.length > 0
          ? booking.occupiedTableIds
          : [booking.tableId];
      const seenSections = new Set<string>();
      for (const tableId of tableIds) {
        countedTableIds.add(tableId);
        const table = tableById.get(tableId);
        if (table?.sectionId && !seenSections.has(table.sectionId)) {
          seenSections.add(table.sectionId);
          bump(table.sectionId, booking.partySize);
        }
      }
    }
  }

  if (requireAvailableStatus) {
    for (const table of tables) {
      if (table.status === "OCCUPIED" && table.sectionId && !countedTableIds.has(table.id)) {
        bump(table.sectionId, table.capacity);
      }
    }
  }

  return load;
}

interface ScoredCandidate {
  table: SuggestTableCandidate;
  score: number;
  wastedSeats: number;
  nextBookingBufferMinutes: number | null;
  freeUntilNextMinutes: number | null;
  tightTurn: boolean;
  sectionActiveParties: number | undefined;
  isQuieterSection: boolean;
  matchedBookedTable: boolean;
  matchedUsualTable: boolean;
  matchedSectionPref: boolean;
  matchedFeature: SeatingPreference | undefined;
  breakdown: TableSuggestion["breakdown"];
}

function pickReason(candidate: ScoredCandidate): SuggestionReason {
  const base = {
    wastedSeats: candidate.wastedSeats,
    freeMinutes: candidate.freeUntilNextMinutes,
    bufferMinutes: candidate.nextBookingBufferMinutes,
    ...(candidate.sectionActiveParties !== undefined
      ? { sectionActiveParties: candidate.sectionActiveParties }
      : {}),
  };

  if (candidate.tightTurn) {
    return { ...base, code: "tight_turn" };
  }
  if (candidate.matchedBookedTable) {
    return { ...base, code: "booked_table" };
  }
  if (candidate.matchedUsualTable) {
    return { ...base, code: "usual_table" };
  }
  if (candidate.matchedFeature) {
    return {
      ...base,
      code: "matches_preference",
      matchedPreference: candidate.matchedFeature,
    };
  }
  if (candidate.matchedSectionPref) {
    return { ...base, code: "preferred_section" };
  }

  if (candidate.wastedSeats < 0) {
    return { ...base, code: "over_capacity" };
  }

  const exact = candidate.wastedSeats === 0;
  if (candidate.isQuieterSection) {
    return { ...base, code: exact ? "exact_fit_quiet_section" : "best_fit_quiet_section" };
  }
  if (candidate.freeUntilNextMinutes !== null) {
    return { ...base, code: exact ? "exact_fit_before_next" : "best_fit_before_next" };
  }
  return { ...base, code: exact ? "exact_fit_clear" : "best_fit_clear" };
}

/**
 * Pure, deterministic suggested-table ranking engine (#12760).
 *
 * Ranks free, fitting tables on four signals:
 * 1. Wasted seats (exact fit / smallest excess capacity ranks highest)
 * 2. Fit with next bookings (clean turn-time buffer beats tight squeezes; direct overlaps excluded)
 * 3. Section balance (quieter sections with fewer active seated parties / covers rank higher)
 * 4. Guest preference (the booking's own table, repeat guest usual table, seating feature tag,
 *    or preferred section)
 */
export function suggestTables(input: SuggestTablesInput): TableSuggestion[] {
  const {
    tables,
    partySize,
    at,
    durationMinutes = estimateDuration(partySize),
    turnBufferMinutes = DEFAULT_TURN_BUFFER_MINUTES,
    bookings = [],
    blockedTableIds,
    requireAvailableStatus = true,
    preference,
    sectionLoad: providedSectionLoad,
    combinationMemberTableIds,
    limit = DEFAULT_SUGGESTION_LIMIT,
  } = input;

  if (!Number.isFinite(partySize) || partySize < 1 || limit <= 0 || tables.length === 0) {
    return [];
  }

  const startMs = at.getTime();
  if (Number.isNaN(startMs)) return [];
  const endMs = startMs + durationMinutes * MS_PER_MINUTE;

  const activeBookings = bookings.filter(isActiveBooking);

  // Group active bookings by every occupied table for O(1) lookup per candidate.
  const bookingsByTable = new Map<string, SuggestBooking[]>();
  for (const booking of activeBookings) {
    const tableIds =
      booking.occupiedTableIds && booking.occupiedTableIds.length > 0
        ? booking.occupiedTableIds
        : [booking.tableId];
    for (const tableId of tableIds) {
      const list = bookingsByTable.get(tableId);
      if (list) list.push(booking);
      else bookingsByTable.set(tableId, [booking]);
    }
  }

  // Filter hard constraints first: active, unblocked, available (when immediate), fits party, no overlap.
  const eligible: {
    table: SuggestTableCandidate;
    nextBookingStartMs: number | null;
  }[] = [];

  for (const table of tables) {
    if (!table.isActive) continue;
    if (blockedTableIds?.has(table.id)) continue;
    if (requireAvailableStatus && !tableAcceptsImmediateParty(table)) continue;
    if (!partyFitsTable(table, partySize)) continue;

    const tableBookings = bookingsByTable.get(table.id) ?? [];
    let hasOverlap = false;
    let earliestNextStartMs: number | null = null;

    for (const booking of tableBookings) {
      const bStart = booking.startTime.getTime();
      const bEnd = booking.endTime.getTime();
      if (bStart < endMs && bEnd > startMs) {
        hasOverlap = true;
        break;
      }
      if (bStart >= endMs && (earliestNextStartMs === null || bStart < earliestNextStartMs)) {
        earliestNextStartMs = bStart;
      }
    }

    if (hasOverlap) continue;
    eligible.push({ table, nextBookingStartMs: earliestNextStartMs });
  }

  if (eligible.length === 0) return [];

  const sectionLoad =
    providedSectionLoad ?? deriveSectionLoad(tables, activeBookings, at, requireAvailableStatus);

  // Inspect active party counts across eligible sections so we know whether section balance
  // actually differentiates candidates (for both scoring and choosing the clearest reason).
  let minSectionParties = Infinity;
  let maxSectionParties = -Infinity;
  for (const { table } of eligible) {
    if (!table.sectionId) continue;
    const parties = sectionLoad.get(table.sectionId)?.parties ?? 0;
    if (parties < minSectionParties) minSectionParties = parties;
    if (parties > maxSectionParties) maxSectionParties = parties;
  }
  const hasSectionSpread = minSectionParties !== Infinity && maxSectionParties > minSectionParties;

  const desiredFeature =
    preference?.seatingPreference && preference.seatingPreference !== "no_preference"
      ? preference.seatingPreference
      : undefined;

  const scored: ScoredCandidate[] = eligible.map(({ table, nextBookingStartMs }) => {
    const wastedSeats = table.capacity - partySize;
    // Negative when `maxCovers` lets the party exceed `capacity`: a penalty, not a bonus.
    const waste = 100 - Math.abs(wastedSeats) * 25;

    let nextBookingBufferMinutes: number | null = null;
    let freeUntilNextMinutes: number | null = null;
    let tightTurn = false;
    let nextBooking: number;

    if (nextBookingStartMs === null) {
      nextBooking = 30;
    } else {
      nextBookingBufferMinutes = Math.round((nextBookingStartMs - endMs) / MS_PER_MINUTE);
      freeUntilNextMinutes = Math.round((nextBookingStartMs - startMs) / MS_PER_MINUTE);
      if (nextBookingBufferMinutes < turnBufferMinutes) {
        tightTurn = true;
        nextBooking = -40;
      } else if (nextBookingBufferMinutes >= turnBufferMinutes + 30) {
        nextBooking = 26;
      } else {
        nextBooking = 20;
      }
    }

    let sectionBalance = 0;
    let sectionActiveParties: number | undefined;
    let isQuieterSection = false;
    if (table.sectionId) {
      const load = sectionLoad.get(table.sectionId) ?? { parties: 0, covers: 0 };
      sectionActiveParties = load.parties;
      sectionBalance = -load.parties * 8 - load.covers;
      isQuieterSection = hasSectionSpread && load.parties === minSectionParties;
    }

    let preferenceScore = 0;
    const matchedUsualTable = Boolean(
      preference?.preferredTableId && table.id === preference.preferredTableId
    );
    const matchedBookedTable = Boolean(
      preference?.bookedTableId && table.id === preference.bookedTableId
    );
    if (matchedUsualTable || matchedBookedTable) preferenceScore += 35;

    const matchedSectionPref = Boolean(
      preference?.preferredSectionId && table.sectionId === preference.preferredSectionId
    );
    if (matchedSectionPref) preferenceScore += 18;

    const matchedFeature =
      desiredFeature && table.features?.includes(desiredFeature) ? desiredFeature : undefined;
    if (matchedFeature) preferenceScore += 15;

    const comboPenalty = combinationMemberTableIds?.has(table.id) ? -10 : 0;
    const score = waste + nextBooking + sectionBalance + preferenceScore + comboPenalty;

    return {
      table,
      score,
      wastedSeats,
      nextBookingBufferMinutes,
      freeUntilNextMinutes,
      tightTurn,
      sectionActiveParties,
      isQuieterSection,
      matchedBookedTable,
      matchedUsualTable,
      matchedSectionPref,
      matchedFeature,
      breakdown: {
        waste,
        nextBooking,
        sectionBalance,
        preference: preferenceScore,
      },
    };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Math.abs(a.wastedSeats) - Math.abs(b.wastedSeats) ||
      b.wastedSeats - a.wastedSeats ||
      (b.table.priority ?? 0) - (a.table.priority ?? 0) ||
      TABLE_LABEL_COLLATOR.compare(tableSortKey(a.table), tableSortKey(b.table)) ||
      compareStrings(a.table.id, b.table.id)
  );

  return scored.slice(0, limit).map((candidate, index) => ({
    tableId: candidate.table.id,
    rank: index + 1,
    score: candidate.score,
    wastedSeats: candidate.wastedSeats,
    nextBookingBufferMinutes: candidate.nextBookingBufferMinutes,
    freeUntilNextMinutes: candidate.freeUntilNextMinutes,
    tightTurn: candidate.tightTurn,
    reason: pickReason(candidate),
    breakdown: candidate.breakdown,
  }));
}

/**
 * Infers a repeat guest's usual table from their reservation history: the one of the most
 * finished visits, at least two of them: one visit is no habit (#14780). An upcoming booking is
 * not a visit (#14607). Returns null when no table qualifies.
 */
export function inferGuestUsualTableId(
  reservations: readonly { tableId?: string | null; status?: ReservationStatus }[] | undefined
): string | null {
  if (!reservations || reservations.length === 0) return null;
  const counts = new Map<string, number>();
  for (const r of reservations) {
    if (!r.tableId) continue;
    if (r.status !== "COMPLETED") continue;
    counts.set(r.tableId, (counts.get(r.tableId) ?? 0) + 1);
  }
  let bestId: string | null = null;
  let bestCount = 0;
  for (const [tableId, count] of counts) {
    if (count < MIN_VISITS_FOR_USUAL_TABLE) continue;
    if (count > bestCount || (count === bestCount && bestId !== null && tableId < bestId)) {
      bestId = tableId;
      bestCount = count;
    }
  }
  return bestId;
}
