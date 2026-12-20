import { addDays } from "./civil-date.js";
import { localDateTimeOf, serviceDayInstant } from "./instant.js";
import {
  resolveDaySummary,
  type AvailabilitySnapshot,
  type ResolvedClosure,
  type ResolvedDaySummary,
} from "./resolve-day.js";
import {
  checkPacingForSlot,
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
 * Slot listing and the booking verdict — the two questions every booking path
 * asks, answered from one snapshot (ADR-030). Closures are always hard; soft
 * limits yield to a staff override with a reason.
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

export type Verdict =
  | { kind: "ok" }
  | { kind: "ok_with_override"; limits: SoftLimit[] }
  | { kind: "soft"; limits: SoftLimit[] }
  | { kind: "hard"; reason: HardReason; message?: string };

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

function blockedTables(day: ResolvedDaySummary, minute: number): Set<string> {
  return new Set(
    day.closures
      .filter((b) => b.targetKind === "tables" && inBand(b, minute))
      .flatMap((b) => b.tableIds ?? [])
  );
}

/**
 * The tables a block covers at an instant, on the service day that owns it. A hold
 * that picks its own table must skip these, or the gate refuses a table that was never free.
 */
export function blockedTableIdsAt(snapshot: AvailabilitySnapshot, start: Date): Set<string> {
  const owner = owningServiceDay(snapshot, start);
  if (!owner) return new Set();
  return blockedTables(resolveDaySummary(snapshot, owner.serviceDate), owner.minute);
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
  const end =
    requestedEnd ??
    new Date(start.getTime() + estimateDuration(partySize, snapshot.settings) * MS_PER_MINUTE);
  const blocked = blockedTables(day, minute);
  const buffer = skipBuffer
    ? undefined
    : conflictBufferFor(snapshot, day.services.find(containing(minute)));
  return filterSuitableTables(snapshot.tables, partySize, sectionId).filter(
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
  const end =
    requestedEnd ??
    new Date(start.getTime() + estimateDuration(partySize, snapshot.settings) * MS_PER_MINUTE);
  const blocked = blockedTables(day, minute);
  const buffer = skipBuffer
    ? undefined
    : conflictBufferFor(snapshot, day.services.find(containing(minute)));
  const matches: ResolvedCombinationMatch[] = [];
  for (const combo of suitable) {
    const tableIds = [...new Set(combo.tableIds)].sort();
    const allFree = tableIds.every(
      (id) =>
        !blocked.has(id) &&
        !checkTableConflict(id, start, end, snapshot.reservations, snapshot.holds, now, buffer)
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

function pacingOk(
  snapshot: BookingSnapshot,
  day: ResolvedDaySummary,
  service: ResolvedService,
  start: Date,
  partySize: number,
  now: Date
): boolean {
  return checkPacingForSlot(
    start,
    partySize,
    snapshot.settings,
    snapshot.reservations,
    snapshot.holds,
    now,
    day.pacingCovers,
    service.pacing
  );
}

/** A guest cannot book past the party limit (ADR-039); staff may with a reason. */
export function overGuestPartyLimit(
  settings: EngineSettings | null,
  partySize: number,
  channel: BookingChannel
): boolean {
  const maxParty = settings?.maxPartySize;
  return channel === "online" && maxParty !== undefined && partySize > maxParty;
}

/**
 * Every seating of `serviceDate` open to `channel`, with its free tables. A
 * seating inside a closure band, or in a spring-forward gap, is left out.
 * The booking window (advance limits) stays with the caller.
 */
export function listSlots(
  snapshot: BookingSnapshot,
  serviceDate: ServiceDate,
  partySize: number,
  channel: BookingChannel,
  now: Date,
  sectionId?: string | null
): Slot[] {
  const day = resolveDaySummary(snapshot, serviceDate);
  if (!day.bookingOpen[channel]) return [];
  // Offer a guest no time over the party limit.
  if (overGuestPartyLimit(snapshot.settings, partySize, channel)) return [];
  return day.services
    .filter((service) => service.bookingTypes.includes(channel))
    .flatMap((service) =>
      seatingMinutes(service).flatMap((minute): Slot[] => {
        if (day.closures.some((b) => closesSeating(b, minute, service.venueServiceId, channel))) {
          return [];
        }
        const start = serviceDayInstant(serviceDate, minute, snapshot.timezone);
        if (!start) return [];
        const tables = freeTables(
          snapshot,
          day,
          minute,
          partySize,
          start,
          now,
          undefined,
          false,
          sectionId
        );
        const combos =
          tables.length === 0
            ? freeCombinations(
                snapshot,
                day,
                minute,
                partySize,
                start,
                now,
                undefined,
                false,
                sectionId
              )
            : [];
        const hasCapacity = tables.length > 0 || combos.length > 0;
        const paced = pacingOk(snapshot, day, service, start, partySize, now);
        return [
          {
            start,
            serviceDate,
            minute,
            venueServiceId: service.venueServiceId,
            tables,
            ...(combos.length > 0 ? { combinations: combos, bestCombination: combos[0] } : {}),
            available: hasCapacity && paced,
            ...(!hasCapacity ? { reason: "no_table" as const } : {}),
            ...(hasCapacity && !paced ? { reason: "pacing" as const } : {}),
          },
        ];
      })
    );
}

export const containing = (minute: number) => (s: ResolvedService) =>
  s.opensAt <= minute && minute < s.closesAt;

/** The day as planned, before closures and Tonight changes. */
export function plannedDay(snapshot: AvailabilitySnapshot, serviceDate: ServiceDate) {
  const dateRules = snapshot.config.dateRules.filter(
    (r) => r.kind !== "closure" && r.kind !== "tonight"
  );
  return resolveDaySummary({ ...snapshot, config: { ...snapshot.config, dateRules } }, serviceDate);
}

type DayResolver = (serviceDate: ServiceDate) => ResolvedDaySummary;

function owningServiceDayWith(timezone: string, start: Date, resolvePlanned: DayResolver) {
  const local = localDateTimeOf(start, timezone);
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
export function owningServiceDay(snapshot: AvailabilitySnapshot, start: Date) {
  return owningServiceDayWith(snapshot.timezone, start, (d) => plannedDay(snapshot, d));
}

/** The service date that owns an instant, or undefined when no planned service covers it. */
export function owningServiceDate(
  snapshot: AvailabilitySnapshot,
  start: Date
): ServiceDate | undefined {
  return owningServiceDay(snapshot, start)?.serviceDate;
}

function hard(reason: HardReason, message?: string): Verdict {
  return message ? { kind: "hard", reason, message } : { kind: "hard", reason };
}

export function tableVerdict(
  snapshot: BookingSnapshot,
  day: ResolvedDaySummary,
  minute: number,
  request: BookingRequest,
  now: Date
): Verdict | null {
  const sectionId = request.sectionId ?? undefined;
  if (request.combinationId !== undefined) {
    const combo = snapshot.combinations?.find((c) => c.id === request.combinationId);
    if (!combo) return hard("table_unavailable");
    const suitable = filterSuitableCombinations(
      [combo],
      snapshot.tables,
      request.partySize,
      sectionId
    );
    if (suitable.length === 0) return hard("table_unavailable");
    const blocked = blockedTables(day, minute);
    if (combo.tableIds.some((id) => blocked.has(id))) return hard("table_blocked");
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
    return freeCombos.some((c) => c.combinationId === request.combinationId)
      ? null
      : hard("conflict");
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
    if (free.length > 0) return null;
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
    return freeCombos.length > 0 ? null : hard("conflict");
  }
  // Blocked first: strand checks judge a bare snapshot with no tables and rely on this reason.
  if (blockedTables(day, minute).has(request.tableId)) return hard("table_blocked");
  // Not a clash with another booking: the table is inactive, unknown, outside the preferred section, or does not fit the party.
  const suitable = filterSuitableTables(snapshot.tables, request.partySize, sectionId);
  if (!suitable.some((t) => t.id === request.tableId)) return hard("table_unavailable");
  return free.some((t) => t.id === request.tableId) ? null : hard("conflict");
}

function softLimits(
  snapshot: BookingSnapshot,
  day: ResolvedDaySummary,
  service: ResolvedService,
  minute: number,
  request: BookingRequest,
  now: Date
): SoftLimit[] {
  const maxParty = snapshot.settings?.maxPartySize;
  return [
    ...(minute > service.lastSeatingAt ? ["after_last_seating" as const] : []),
    ...(pacingOk(snapshot, day, service, request.start, request.partySize, now)
      ? []
      : ["pacing" as const]),
    ...(maxParty !== undefined && request.partySize > maxParty ? ["party_size" as const] : []),
  ];
}

function keptThroughClosureWith(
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

/** Is the booking being moved already inside a closure on the service date it moves within? */
export function keptThroughClosure(
  snapshot: BookingSnapshot,
  request: BookingRequest,
  serviceDate: ServiceDate
): boolean {
  return keptThroughClosureWith(
    snapshot.timezone,
    request,
    serviceDate,
    (d) => resolveDaySummary(snapshot, d),
    (d) => plannedDay(snapshot, d)
  );
}

const pick = ({ services, bookingOpen }: ResolvedDaySummary) => ({ services, bookingOpen });

function judgeWith(
  snapshot: BookingSnapshot,
  request: BookingRequest,
  now: Date,
  resolveResolved: DayResolver,
  resolvePlanned: DayResolver
): Verdict {
  const owner = owningServiceDayWith(snapshot.timezone, request.start, resolvePlanned);
  if (!owner) return hard("outside_service");
  const { serviceDate, minute, planned } = owner;
  const resolved = resolveResolved(serviceDate);
  const message = resolved.guestMessage;

  // A kept booking is judged against the day as planned: the closure took its service and
  // channels away, and that is exactly what it was kept through. Table blocks stay.
  const kept = keptThroughClosureWith(
    snapshot.timezone,
    request,
    serviceDate,
    resolveResolved,
    resolvePlanned
  );
  const day = kept ? { ...resolved, ...pick(resolvePlanned(serviceDate)) } : resolved;
  const band = kept
    ? undefined
    : day.closures.find((b) => closesSeating(b, minute, planned.venueServiceId, request.channel));
  if (band) return hard(band.targetKind === "booking" ? "booking_closed" : "closed", message);
  if (!day.bookingOpen[request.channel]) return hard("booking_closed", message);
  const service = day.services
    .filter((s) => s.venueServiceId === planned.venueServiceId)
    .find(containing(minute));
  if (!service) return hard("closed", message);
  if (!service.bookingTypes.includes(request.channel)) return hard("booking_closed", message);
  // Online guests only book the exact instants listSlots offers (a seating minute, at
  // second 0, first occurrence of a repeated hour); staff on the phone may book off-grid.
  if (request.channel === "online") {
    const offered = serviceDayInstant(serviceDate, minute, snapshot.timezone);
    if (
      !seatingMinutes(service).includes(minute) ||
      offered?.getTime() !== request.start.getTime()
    ) {
      return hard("outside_service");
    }
  }

  const tableIssue = tableVerdict(snapshot, day, minute, request, now);
  if (tableIssue) return tableIssue;

  const limits = softLimits(snapshot, day, service, minute, request, now);
  if (limits.length === 0) return { kind: "ok" };
  const overridden = request.channel === "phone" && (request.override?.reason.trim() ?? "") !== "";
  return overridden ? { kind: "ok_with_override", limits } : { kind: "soft", limits };
}

/**
 * Returns a snapshot-scoped `judge` function that caches per-service-day
 * resolved and planned summaries across many requests against the same
 * immutable snapshot (e.g. previewing stranding across thousands of future
 * bookings). Cache lifetime is strictly the returned closure.
 */
export function createJudge(
  snapshot: BookingSnapshot
): (request: BookingRequest, now: Date) => Verdict {
  const plannedSnapshot: AvailabilitySnapshot = {
    ...snapshot,
    config: {
      ...snapshot.config,
      dateRules: snapshot.config.dateRules.filter(
        (r) => r.kind !== "closure" && r.kind !== "tonight"
      ),
    },
  };
  const resolvedCache = new Map<ServiceDate, ResolvedDaySummary>();
  const plannedCache = new Map<ServiceDate, ResolvedDaySummary>();
  const resolveResolved: DayResolver = (d) => {
    let hit = resolvedCache.get(d);
    if (!hit) {
      hit = resolveDaySummary(snapshot, d);
      resolvedCache.set(d, hit);
    }
    return hit;
  };
  const resolvePlanned: DayResolver = (d) => {
    let hit = plannedCache.get(d);
    if (!hit) {
      hit = resolveDaySummary(plannedSnapshot, d);
      plannedCache.set(d, hit);
    }
    return hit;
  };
  return (request, now) => judgeWith(snapshot, request, now, resolveResolved, resolvePlanned);
}

/** Can this booking be made? Closures and missing tables are hard; limits are soft. */
export function judge(snapshot: BookingSnapshot, request: BookingRequest, now: Date): Verdict {
  return judgeWith(
    snapshot,
    request,
    now,
    (d) => resolveDaySummary(snapshot, d),
    (d) => plannedDay(snapshot, d)
  );
}
