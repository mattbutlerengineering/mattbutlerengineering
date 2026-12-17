import { addDays } from "./civil-date.js";
import { localDateTimeOf, serviceDayInstant } from "./instant.js";
import {
  resolveDay,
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

/** A configuration snapshot plus the inventory and bookings slots are judged against. */
export interface BookingSnapshot extends AvailabilitySnapshot {
  tables: EngineTable[];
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
  return blockedTables(resolveDay(snapshot, owner.serviceDate), owner.minute);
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
  skipBuffer = false
): EngineTable[] {
  const end =
    requestedEnd ??
    new Date(start.getTime() + estimateDuration(partySize, snapshot.settings) * MS_PER_MINUTE);
  const blocked = blockedTables(day, minute);
  const buffer = skipBuffer
    ? undefined
    : conflictBufferFor(snapshot, day.services.find(containing(minute)));
  return filterSuitableTables(snapshot.tables, partySize).filter(
    (t) =>
      !blocked.has(t.id) &&
      !checkTableConflict(t.id, start, end, snapshot.reservations, snapshot.holds, now, buffer)
  );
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
  now: Date
): Slot[] {
  const day = resolveDay(snapshot, serviceDate);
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
        const tables = freeTables(snapshot, day, minute, partySize, start, now);
        const paced = pacingOk(snapshot, day, service, start, partySize, now);
        return [
          {
            start,
            serviceDate,
            minute,
            venueServiceId: service.venueServiceId,
            tables,
            available: tables.length > 0 && paced,
            ...(tables.length === 0 ? { reason: "no_table" as const } : {}),
            ...(tables.length > 0 && !paced ? { reason: "pacing" as const } : {}),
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
  return resolveDay({ ...snapshot, config: { ...snapshot.config, dateRules } }, serviceDate);
}

/**
 * The service day that owns an instant: its own calendar date, or the day
 * before when a past-midnight service is running (ADR-029).
 */
export function owningServiceDay(snapshot: AvailabilitySnapshot, start: Date) {
  const local = localDateTimeOf(start, snapshot.timezone);
  const candidates = [
    { serviceDate: local.date, minute: local.minute },
    { serviceDate: addDays(local.date, -1), minute: local.minute + MINUTES_PER_DAY },
  ];
  return candidates.flatMap(({ serviceDate, minute }) => {
    const planned = plannedDay(snapshot, serviceDate).services.find(containing(minute));
    return planned ? [{ serviceDate, minute, planned }] : [];
  })[0];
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
  const free = freeTables(
    snapshot,
    day,
    minute,
    request.partySize,
    request.start,
    now,
    request.end,
    request.ignoreBuffer
  );
  if (request.tableId === undefined) return free.length > 0 ? null : hard("conflict");
  // Blocked first: strand checks judge a bare snapshot with no tables and rely on this reason.
  if (blockedTables(day, minute).has(request.tableId)) return hard("table_blocked");
  // Not a clash with another booking: the table is inactive, unknown or does not fit the party.
  const suitable = filterSuitableTables(snapshot.tables, request.partySize);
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

/** Is the booking being moved already inside a closure on the service date it moves within? */
export function keptThroughClosure(
  snapshot: BookingSnapshot,
  request: BookingRequest,
  serviceDate: ServiceDate
): boolean {
  if (!request.movingFrom) return false;
  const from = owningServiceDay(snapshot, request.movingFrom);
  if (!from || from.serviceDate !== serviceDate) return false;
  return resolveDay(snapshot, serviceDate).closures.some((b) =>
    closesSeating(b, from.minute, from.planned.venueServiceId, request.channel)
  );
}

const pick = ({ services, bookingOpen }: ResolvedDaySummary) => ({ services, bookingOpen });

/** Can this booking be made? Closures and missing tables are hard; limits are soft. */
export function judge(snapshot: BookingSnapshot, request: BookingRequest, now: Date): Verdict {
  const owner = owningServiceDay(snapshot, request.start);
  if (!owner) return hard("outside_service");
  const { serviceDate, minute, planned } = owner;
  const resolved = resolveDay(snapshot, serviceDate);
  const message = resolved.guestMessage;

  // A kept booking is judged against the day as planned: the closure took its service and
  // channels away, and that is exactly what it was kept through. Table blocks stay.
  const kept = keptThroughClosure(snapshot, request, serviceDate);
  const day = kept ? { ...resolved, ...pick(plannedDay(snapshot, serviceDate)) } : resolved;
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
