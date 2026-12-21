import { addDays } from "./civil-date.js";
import { localDateTimeOf } from "./instant.js";
import {
  resolveDaySummary,
  type AvailabilitySnapshot,
  type ResolvedClosure,
  type ResolvedDaySummary,
} from "./resolve-day.js";
import {
  checkTableConflict,
  type ConflictBuffer,
  estimateDuration,
  filterSuitableTables,
  type EngineSettings,
  type HoldSlim,
  type ReservationSlim,
  type TableFilter,
} from "./slot-rules.js";
import { MINUTES_PER_DAY, type ResolvedService, type ServiceDate } from "./types.js";

/**
 * Capacity, service-day ownership, and booking-request primitives shared by the
 * eight-gate availability pipeline (ADR-037).
 */

const MS_PER_MINUTE = 60_000;

export type BookingChannel = "online" | "phone";

export interface EngineTable extends TableFilter {
  name: string;
  priority: number;
}

/** A configured joinable table group evaluated by Gate 8 when no single table fits (#10483). */
export interface EngineTableCombination {
  id: string;
  name: string;
  tableIds: readonly string[];
  minSeats: number;
  maxSeats: number;
  isActive?: boolean;
}

/** A free, bookable table combination matched for a slot (#10483). */
export interface ResolvedCombinationMatch {
  combinationId: string;
  name: string;
  /** Primary constituent table ID (first table in sorted constituent list). */
  tableId: string;
  tableIds: readonly string[];
  minSeats: number;
  maxSeats: number;
}

/** A configuration snapshot plus the inventory and bookings slots are judged against. */
export interface BookingSnapshot extends AvailabilitySnapshot {
  tables: EngineTable[];
  /** Active joinable table combinations configured for the venue (#10483). */
  combinations?: readonly EngineTableCombination[];
  /** Non-cancelled reservations for the range, ±1 day. */
  reservations: ReservationSlim[];
  holds: HoldSlim[];
  settings: EngineSettings | null;
}

export interface Slot {
  start: Date;
  serviceDate: ServiceDate;
  /** Minutes past the service day's midnight; may exceed 1440. */
  minute: number;
  venueServiceId: string;
  /** Suitable tables that are free and not blocked, in snapshot order. */
  tables: EngineTable[];
  /** Free matching combinations when no single table fits (#10483). */
  combinations?: ResolvedCombinationMatch[];
  /** Best matching combination when no single table fits (#10483). */
  bestCombination?: ResolvedCombinationMatch;
  available: boolean;
  reason?: "no_table" | "pacing";
}

export type SoftLimit = "after_last_seating" | "pacing" | "party_size";
export type HardReason =
  | "closed"
  | "booking_closed"
  | "outside_service"
  | "table_blocked"
  | "table_unavailable"
  | "conflict";

/** Capacity-gate table refusal detail recorded in Gate 8 facts. */
export type TableIssue = "table_blocked" | "table_unavailable" | "conflict";

export interface BookingRequest {
  start: Date;
  partySize: number;
  channel: BookingChannel;
  tableId?: string;
  /** Specific joinable table combination being booked (#10483). */
  combinationId?: string;
  /** Preferred floor-plan section; when set, only tables/combinations in this section count (#10485). */
  sectionId?: string | null;
  /** The booking's real end; without it the estimated duration for the party size is used. */
  end?: Date;
  override?: { reason: string };
  /**
   * Where the booking being moved starts now. A booking the Manager kept through a
   * closure (keep_notify) sits inside it; staff may move it within that same service
   * date, so the closure no longer refuses the move. Table blocks and limits still apply.
   */
  movingFrom?: Date;
  /** Walk-ins and unchanged bookings keep their table inside the buffer; only overlap refuses. */
  ignoreBuffer?: boolean;
}

/** Seatings from opening to last seating — never at or after close, so judge accepts every one. */
export function seatingMinutes(service: ResolvedService): number[] {
  const { opensAt, lastSeatingAt, closesAt, seating } = service;
  const bookable = (m: number) => m >= opensAt && m <= lastSeatingAt && m < closesAt;
  if ("interval" in seating) {
    const count = Math.floor((lastSeatingAt - opensAt) / seating.interval) + 1;
    return Array.from(
      { length: Math.max(count, 0) },
      (_, k) => opensAt + k * seating.interval
    ).filter(bookable);
  }
  return [...new Set(seating.fixed)].filter(bookable).sort((a, b) => a - b);
}

/** O(1) grid membership check matching `seatingMinutes(service).includes(minute)` without allocation. */
export function isSeatingMinute(service: ResolvedService, minute: number): boolean {
  const { opensAt, lastSeatingAt, closesAt, seating } = service;
  if (minute < opensAt || minute > lastSeatingAt || minute >= closesAt) return false;
  if ("interval" in seating) {
    return (minute - opensAt) % seating.interval === 0;
  }
  return seating.fixed.includes(minute);
}

function inBand(band: ResolvedClosure, minute: number): boolean {
  return band.from <= minute && minute < band.to;
}

/** Does a closure band stop a seating of this service on this channel? Table bands only block tables. */
export function closesSeating(
  band: ResolvedClosure,
  minute: number,
  venueServiceId: string,
  channel: BookingChannel
): boolean {
  if (!inBand(band, minute)) return false;
  switch (band.targetKind) {
    case "venue":
      return true;
    case "service":
      return band.venueServiceId === venueServiceId;
    case "booking":
      return (band.bookingTypes ?? []).includes(channel);
    case "tables":
      return false;
  }
}

const EMPTY_BLOCKED_SET: ReadonlySet<string> = new Set();

function blockedTables(day: ResolvedDaySummary, minute: number): ReadonlySet<string> {
  if (day.closures.length === 0) return EMPTY_BLOCKED_SET;
  let blocked: Set<string> | undefined;
  for (let i = 0; i < day.closures.length; i += 1) {
    const b = day.closures[i]!;
    if (b.targetKind === "tables" && inBand(b, minute) && b.tableIds) {
      blocked ??= new Set();
      for (let j = 0; j < b.tableIds.length; j += 1) {
        blocked.add(b.tableIds[j]!);
      }
    }
  }
  return blocked ?? EMPTY_BLOCKED_SET;
}

/**
 * The tables a block covers at an instant, on the service day that owns it. A hold
 * that picks its own table must skip these, or the gate refuses a table that was never free.
 */
export function blockedTableIdsAt(snapshot: AvailabilitySnapshot, start: Date): Set<string> {
  const owner = owningServiceDay(snapshot, start);
  if (!owner) return new Set();
  return new Set(blockedTables(resolveDaySummary(snapshot, owner.serviceDate), owner.minute));
}

/**
 * The buffer rule for a new booking in `service`: its own buffer when it ends first, and for
 * an existing booking the buffer of the service that owns its start today (ADR-029). A booking
 * outside every service has none. Null when no service sets a buffer, so the plain overlap
 * check runs unchanged.
 */
function conflictBufferFor(
  snapshot: AvailabilitySnapshot,
  service: ResolvedService | undefined
): ConflictBuffer | undefined {
  if (!snapshot.config.scheduleServices.some((s) => (s.rules?.bufferMinutes ?? 0) > 0)) {
    return undefined;
  }
  const cache = new Map<number, number>();
  return {
    forNew: service?.bufferMinutes ?? 0,
    forExisting: (startTime) => {
      const key = startTime.getTime();
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const minutes = owningServiceDay(snapshot, startTime)?.planned.bufferMinutes ?? 0;
      cache.set(key, minutes);
      return minutes;
    },
  };
}

/** The buffer rule for a new booking starting at `start`: its owning service's buffer when it ends first. */
export function conflictBufferAt(
  snapshot: AvailabilitySnapshot,
  start: Date
): ConflictBuffer | undefined {
  return conflictBufferFor(snapshot, owningServiceDay(snapshot, start)?.planned);
}

export function freeTables(
  snapshot: BookingSnapshot,
  day: ResolvedDaySummary,
  minute: number,
  partySize: number,
  start: Date,
  now: Date,
  requestedEnd?: Date,
  skipBuffer = false,
  sectionId?: string | null
): EngineTable[] {
  const suitable = filterSuitableTables(snapshot.tables, partySize, sectionId);
  if (suitable.length === 0) return [];
  const blocked = blockedTables(day, minute);
  const hasBookings = snapshot.reservations.length > 0 || snapshot.holds.length > 0;
  if (!hasBookings) {
    return blocked.size === 0 ? suitable : suitable.filter((t) => !blocked.has(t.id));
  }
  const end =
    requestedEnd ??
    new Date(start.getTime() + estimateDuration(partySize, snapshot.settings) * MS_PER_MINUTE);
  const buffer = skipBuffer
    ? undefined
    : conflictBufferFor(snapshot, day.services.find(containing(minute)));
  return suitable.filter(
    (t) =>
      !blocked.has(t.id) &&
      !checkTableConflict(t.id, start, end, snapshot.reservations, snapshot.holds, now, buffer)
  );
}

export function filterSuitableCombinations(
  combinations: readonly EngineTableCombination[] | undefined,
  tables: readonly TableFilter[],
  partySize: number,
  sectionId?: string | null
): EngineTableCombination[] {
  if (!combinations || combinations.length === 0) return [];
  const activeTableIds = new Set(
    tables
      .filter((t) => t.isActive && (sectionId == null || t.sectionId === sectionId))
      .map((t) => t.id)
  );
  return combinations.filter((c) => {
    if (c.isActive === false) return false;
    if (partySize < c.minSeats || partySize > c.maxSeats) return false;
    const distinctIds = [...new Set(c.tableIds)];
    if (distinctIds.length < 2) return false;
    return distinctIds.every((id) => activeTableIds.has(id));
  });
}

export function selectBestCombination(
  matches: readonly ResolvedCombinationMatch[]
): ResolvedCombinationMatch[] {
  return [...matches].sort(
    (a, b) =>
      a.maxSeats - b.maxSeats ||
      a.name.localeCompare(b.name) ||
      a.combinationId.localeCompare(b.combinationId)
  );
}

export function freeCombinations(
  snapshot: BookingSnapshot,
  day: ResolvedDaySummary,
  minute: number,
  partySize: number,
  start: Date,
  now: Date,
  requestedEnd?: Date,
  skipBuffer = false,
  sectionId?: string | null
): ResolvedCombinationMatch[] {
  const suitable = filterSuitableCombinations(
    snapshot.combinations,
    snapshot.tables,
    partySize,
    sectionId
  );
  if (suitable.length === 0) return [];
  const blocked = blockedTables(day, minute);
  const hasBookings = snapshot.reservations.length > 0 || snapshot.holds.length > 0;
  const end = hasBookings
    ? (requestedEnd ??
      new Date(start.getTime() + estimateDuration(partySize, snapshot.settings) * MS_PER_MINUTE))
    : start;
  const buffer =
    !hasBookings || skipBuffer
      ? undefined
      : conflictBufferFor(snapshot, day.services.find(containing(minute)));
  const matches: ResolvedCombinationMatch[] = [];
  for (const combo of suitable) {
    const tableIds = [...new Set(combo.tableIds)].sort();
    const allFree = tableIds.every(
      (id) =>
        !blocked.has(id) &&
        (!hasBookings ||
          !checkTableConflict(id, start, end, snapshot.reservations, snapshot.holds, now, buffer))
    );
    if (allFree && tableIds[0]) {
      matches.push({
        combinationId: combo.id,
        name: combo.name,
        tableId: tableIds[0],
        tableIds,
        minSeats: combo.minSeats,
        maxSeats: combo.maxSeats,
      });
    }
  }
  return selectBestCombination(matches);
}

export const containing = (minute: number) => (s: ResolvedService) =>
  s.opensAt <= minute && minute < s.closesAt;

/** The day as planned, before closures and Tonight changes. */
function plannedDay(snapshot: AvailabilitySnapshot, serviceDate: ServiceDate) {
  const dateRules = snapshot.config.dateRules.filter(
    (r) => r.kind !== "closure" && r.kind !== "tonight"
  );
  return resolveDaySummary({ ...snapshot, config: { ...snapshot.config, dateRules } }, serviceDate);
}

export type DayResolver = (serviceDate: ServiceDate) => ResolvedDaySummary;

export function owningServiceDayWith(
  timezone: string,
  start: Date,
  resolvePlanned: DayResolver,
  precomputedLocal?: { date: ServiceDate; minute: number }
) {
  const local = precomputedLocal ?? localDateTimeOf(start, timezone);
  const todayPlanned = resolvePlanned(local.date).services.find(containing(local.minute));
  if (todayPlanned) {
    return { serviceDate: local.date, minute: local.minute, planned: todayPlanned };
  }
  const prevDate = addDays(local.date, -1);
  const prevMinute = local.minute + MINUTES_PER_DAY;
  const prevPlanned = resolvePlanned(prevDate).services.find(containing(prevMinute));
  return prevPlanned
    ? { serviceDate: prevDate, minute: prevMinute, planned: prevPlanned }
    : undefined;
}

/**
 * The service day that owns an instant: its own calendar date, or the day
 * before when a past-midnight service is running (ADR-029).
 */
function owningServiceDay(snapshot: AvailabilitySnapshot, start: Date) {
  return owningServiceDayWith(snapshot.timezone, start, (d) => plannedDay(snapshot, d));
}

/** The service date that owns an instant, or undefined when no planned service covers it. */
export function owningServiceDate(
  snapshot: AvailabilitySnapshot,
  start: Date
): ServiceDate | undefined {
  return owningServiceDay(snapshot, start)?.serviceDate;
}

export interface SlotTableEvaluation {
  issue: TableIssue | null;
  tables: EngineTable[];
  combinations: ResolvedCombinationMatch[];
}

export function evaluateSlotTables(
  snapshot: BookingSnapshot,
  day: ResolvedDaySummary,
  minute: number,
  request: BookingRequest,
  now: Date
): SlotTableEvaluation {
  const sectionId = request.sectionId ?? undefined;
  if (request.combinationId !== undefined) {
    const combo = snapshot.combinations?.find((c) => c.id === request.combinationId);
    if (!combo) return { issue: "table_unavailable", tables: [], combinations: [] };
    const suitable = filterSuitableCombinations(
      [combo],
      snapshot.tables,
      request.partySize,
      sectionId
    );
    if (suitable.length === 0) return { issue: "table_unavailable", tables: [], combinations: [] };
    const blocked = blockedTables(day, minute);
    if (combo.tableIds.some((id) => blocked.has(id))) {
      return { issue: "table_blocked", tables: [], combinations: [] };
    }
    const freeCombos = freeCombinations(
      snapshot,
      day,
      minute,
      request.partySize,
      request.start,
      now,
      request.end,
      request.ignoreBuffer,
      sectionId
    );
    return {
      issue: freeCombos.some((c) => c.combinationId === request.combinationId) ? null : "conflict",
      tables: [],
      combinations: freeCombos,
    };
  }
  const free = freeTables(
    snapshot,
    day,
    minute,
    request.partySize,
    request.start,
    now,
    request.end,
    request.ignoreBuffer,
    sectionId
  );
  if (request.tableId === undefined) {
    if (free.length > 0) return { issue: null, tables: free, combinations: [] };
    const freeCombos = freeCombinations(
      snapshot,
      day,
      minute,
      request.partySize,
      request.start,
      now,
      request.end,
      request.ignoreBuffer,
      sectionId
    );
    return {
      issue: freeCombos.length > 0 ? null : "conflict",
      tables: [],
      combinations: freeCombos,
    };
  }
  // Blocked first: strand checks judge a bare snapshot with no tables and rely on this reason.
  if (blockedTables(day, minute).has(request.tableId)) {
    return { issue: "table_blocked", tables: free, combinations: [] };
  }
  // Not a clash with another booking: the table is inactive, unknown, outside the preferred section, or does not fit the party.
  const suitable = filterSuitableTables(snapshot.tables, request.partySize, sectionId);
  if (!suitable.some((t) => t.id === request.tableId)) {
    return { issue: "table_unavailable", tables: free, combinations: [] };
  }
  return {
    issue: free.some((t) => t.id === request.tableId) ? null : "conflict",
    tables: free,
    combinations: [],
  };
}

export function tableVerdict(
  snapshot: BookingSnapshot,
  day: ResolvedDaySummary,
  minute: number,
  request: BookingRequest,
  now: Date
): TableIssue | null {
  return evaluateSlotTables(snapshot, day, minute, request, now).issue;
}

export function keptThroughClosureWith(
  timezone: string,
  request: BookingRequest,
  serviceDate: ServiceDate,
  resolveResolved: DayResolver,
  resolvePlanned: DayResolver
): boolean {
  if (!request.movingFrom) return false;
  const from = owningServiceDayWith(timezone, request.movingFrom, resolvePlanned);
  if (!from || from.serviceDate !== serviceDate) return false;
  return resolveResolved(serviceDate).closures.some((b) =>
    closesSeating(b, from.minute, from.planned.venueServiceId, request.channel)
  );
}
