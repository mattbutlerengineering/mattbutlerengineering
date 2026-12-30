import { serviceLog } from "./service-log.js";
import {
  createProblemDetails,
  partyFitsTable,
  type PartyFitTable,
  type ProblemDetails,
  type VenueSettings,
} from "@mbe/types";
import {
  MINUTES_PER_DAY,
  addDays,
  localDateTimeOf,
  owningServiceDate,
  owningServiceDateV2,
  resolveDay,
  resolveDayV2,
  runPipeline,
  runPipelineV2,
} from "@mbe/availability";
import type {
  BookingChannel,
  BookingSnapshot,
  BookingSnapshotV2,
  HardReason,
  PipelineResult,
  SoftLimit,
} from "@mbe/availability";
import {
  loadAvailabilitySnapshot,
  type LoadSnapshotOptions,
  type SnapshotLogger,
} from "./availability-snapshot.js";
import { withHeldTable } from "./own-table.js";
import {
  bookingWindow,
  checkTableConflict,
  checkPacingForSlot,
  type ReservationSlim,
  type HoldSlim,
} from "./slot-rules.js";

export type BookableError =
  | { code: "PARTY_DOES_NOT_FIT"; message: string }
  | { code: "CONFLICT"; message: string }
  | { code: "PACING_EXCEEDED"; message: string };

export interface AssertBookableOptions {
  /** Table being checked for conflict. */
  tableId: string;
  /** Constituent table IDs when checking a joinable table combination (#10483). */
  tableIds?: readonly string[];
  /**
   * The table's party-fit fields. Pass it wherever the caller names the table
   * (the server-picked path already filters by fit): the party must satisfy
   * partyFitsTable. Omit only when fit was settled earlier (hold confirmation,
   * whose hold was fit-checked at creation).
   */
  table?: PartyFitTable;
  /** Window to check — [startTime, endTime). */
  window: { startTime: Date; endTime: Date };
  /** Party size to add when computing pacing. */
  partySize: number;
  /** Venue pacing settings. */
  settings: VenueSettings | null | undefined;
  /** Pre-fetched reservation slices for the date. */
  reservations: ReservationSlim[];
  /** Pre-fetched hold slices for the date. */
  holds: HoldSlim[];
  /** Exclude this hold ID from conflict checks (used during confirmation). */
  excludeHoldId?: string;
  /** Exclude this session ID's holds from conflict checks (used during hold create). */
  excludeSessionId?: string;
  /** The instant hold expiry is judged against. Defaults to the wall clock. */
  now?: Date;
}

/**
 * Single canonical booking invariant check.
 *
 * Runs the table conflict predicate AND the pacing rule together over
 * pre-fetched slices. Returns a BookableError if either check fails, or
 * undefined if the slot is bookable.
 *
 * Pure function — no DB access. Callers fetch slices once and pass them in.
 * Currently used by confirm-hold (closing the pacing gap on hold confirmation).
 * Intended to absorb hold-create, walk-in-create, and slot generation next so
 * those write paths share one conflict+pacing rule and cannot diverge.
 */
export function assertBookable(opts: AssertBookableOptions): BookableError | undefined {
  const {
    tableId,
    window: { startTime, endTime },
    partySize,
    settings,
    holds,
    excludeHoldId,
    excludeSessionId,
    now = new Date(),
  } = opts;

  if (opts.table && !partyFitsTable(opts.table, partySize)) {
    return {
      code: "PARTY_DOES_NOT_FIT",
      message: `Party size ${partySize} does not fit this table`,
    };
  }

  // Filter out the excluded hold so self-conflict is not flagged during confirmation.
  const filteredHolds = holds.filter((h) => {
    if (excludeHoldId !== undefined && h.id === excludeHoldId) return false;
    if (excludeSessionId !== undefined) {
      // Holds don't carry sessionId in the slim shape; this filter is a no-op
      // for the slim type but satisfies the contract — callers that need
      // session exclusion pass pre-filtered slices.
    }
    return true;
  });

  const checkIds = opts.tableIds?.length ? opts.tableIds : [tableId];
  const hasConflict = checkIds.some((id) =>
    checkTableConflict(id, startTime, endTime, opts.reservations, filteredHolds, now)
  );
  if (hasConflict) {
    return { code: "CONFLICT", message: "Table is not available for this time slot" };
  }

  const pacingOk = checkPacingForSlot(
    startTime,
    partySize,
    settings,
    opts.reservations,
    filteredHolds,
    now
  );
  if (!pacingOk) {
    const maxCovers = settings?.pacingRules?.[0]?.maxCoversPerSlot;
    return {
      code: "PACING_EXCEEDED",
      message: `Pacing limit reached. Maximum ${maxCovers} covers per time window.`,
    };
  }

  return undefined;
}

// ── Booking gate: the availability engine's verdict on one booking write ──
// docs/features/venue-availability/architecture.md § Booking gate (ADR-030).

/** Why the gate refused a booking. Rendered by {@link gateProblem}. */
export type GateRejection =
  | { code: "outside-availability"; reason: HardReason; message?: string }
  | { code: "soft-limit"; limits: SoftLimit[] }
  /** The client's `date` is not the service day that owns `start` (ADR-029). */
  | { code: "date-mismatch"; serviceDate: string };

/**
 * `conflict` is a taken table: callers keep their existing conflict answer
 * (409) for it, so the gate adds the availability answers without changing
 * how a double-booking is reported.
 */
export type GateOutcome =
  | { kind: "ok"; overrideLimits?: SoftLimit[] }
  | { kind: "conflict" }
  | { kind: "rejected"; rejection: GateRejection };

export interface GateRequest {
  venueId: string;
  /** Omit to ask whether any table is free (the staff check endpoint). */
  tableId?: string;
  /** Specific joinable table combination being booked (#10483). */
  combinationId?: string;
  /** Preferred floor-plan section; enforced by Gate 8 (#10485). */
  sectionId?: string | null;
  start: Date;
  /**
   * The date the client sent with `start`. When given, it must be the service
   * day that owns `start` (a past-midnight seating belongs to the previous
   * day), else the row would hide from every conflict read keyed on its date.
   */
  serviceDate?: string;
  /** The booking's real end. Without it the engine estimates one from the party size. */
  end?: Date;
  partySize: number;
  /** Guests book `online`; staff create and update are `phone`. Walk-ins are never gated. */
  channel: BookingChannel;
  /** A staff reason to pass a soft limit. Honoured on the phone channel only; closures never yield. */
  override?: { reason: string };
  /** Where the reservation being moved starts now; lets a booking kept through a closure move within its date. */
  movingFrom?: Date;
  /** The reservation being moved; it must not conflict or pace against itself. */
  excludeReservationId?: string;
  /** The party already holds `tableId`, so its size is not judged against it again (#14523). */
  alreadyThere?: boolean;
  /** The hold being confirmed or moved onto. */
  excludeHoldId?: string;
  /** The caller's own session, whose holds a new hold replaces. */
  excludeSessionId?: string;
  /**
   * Check the venue's booking window (ADR-037 gate 2) for a guest channel. Set at hold
   * confirmation, so a time that left the window since the hold was made is refused.
   * `member` opens the maximum advance by the member lead days. The phone channel skips it (ADR-038).
   */
  bookingWindow?: { member?: boolean };
  /**
   * The soft limits the booking being moved or edited already carries a staff override for
   * (ADR-039). A re-check does not stop on those; any other soft limit still does.
   */
  priorOverride?: { limits: readonly SoftLimit[] };
  /**
   * An edit that keeps the booking's time and table: it may sit inside a service's buffer
   * that was set after it was made, so only overlap refuses it. A moved booking never sets this.
   */
  ignoreBuffer?: boolean;
}

type GateDb = NonNullable<LoadSnapshotOptions["db"]>;

async function excludedHoldIds(db: GateDb, request: GateRequest): Promise<Set<string>> {
  const ids = new Set(request.excludeHoldId ? [request.excludeHoldId] : []);
  if (request.excludeSessionId === undefined) return ids;
  const own = await db.reservationHold.findMany({
    where: { venueId: request.venueId, sessionId: request.excludeSessionId },
    select: { id: true },
  });
  return new Set([...ids, ...own.map((h) => h.id)]);
}

function withoutExcluded<S extends Pick<BookingSnapshot, "reservations" | "holds">>(
  snapshot: S,
  reservationId: string | undefined,
  holdIds: Set<string>
): S {
  return {
    ...snapshot,
    reservations: snapshot.reservations.filter((r) => r.id !== reservationId),
    holds: snapshot.holds.filter((h) => !holdIds.has(h.id)),
  };
}

/**
 * The single availability check every booking write passes: public hold
 * create, hold confirm (the re-check, so a closure saved after the hold wins),
 * staff create and update, and guest modify.
 *
 * Pass the booking transaction's client so the committed configuration is read
 * inside it (READ COMMITTED). The snapshot comes from the same loader listing
 * uses — including its legacy-hours fallback — so a guest can book exactly what
 * listing offers. It covers the instant's venue-local date D and D−1, because a
 * past-midnight seating belongs to the previous service day (ADR-029).
 */
export async function judgeBooking(
  db: GateDb,
  request: GateRequest,
  now: Date = new Date(),
  logger: SnapshotLogger = CONSOLE_LOGGER
): Promise<GateOutcome> {
  const venue = await db.venue.findUnique({
    where: { id: request.venueId },
    select: { ianaTimezone: true },
  });
  const day = localDateTimeOf(request.start, venue?.ianaTimezone ?? "UTC").date;
  const [loaded, holdIds] = await Promise.all([
    loadAvailabilitySnapshot(request.venueId, addDays(day, -1), day, now, { db }),
    excludedHoldIds(db, request),
  ]);
  const held =
    request.alreadyThere && request.tableId
      ? { tableId: request.tableId, partySize: request.partySize }
      : undefined;
  const bookingReq = {
    start: request.start,
    end: request.end,
    partySize: request.partySize,
    channel: request.channel,
    tableId: request.tableId,
    ...(request.combinationId ? { combinationId: request.combinationId } : {}),
    ...(request.sectionId ? { sectionId: request.sectionId } : {}),
    override: request.override,
    movingFrom: request.movingFrom,
    ignoreBuffer: request.ignoreBuffer,
  };
  if (loaded.snapshotV2) {
    const snapshotV2 = withHeldTable(
      withoutExcluded(loaded.snapshotV2, request.excludeReservationId, holdIds),
      held,
      request.partySize
    );
    const window =
      request.bookingWindow && request.channel === "online"
        ? bookingWindow(loaded.venueSettings, now, snapshotV2.timezone, request.bookingWindow)
        : undefined;
    const result = runPipelineV2(
      snapshotV2,
      bookingReq,
      now,
      window
        ? { window: { earliest: window.earliest, latestLocalDate: window.latestLocalDate } }
        : {}
    );
    const staffOnUnsetHours =
      loaded.unconfigured &&
      request.channel === "phone" &&
      result.outcome === "unavailable" &&
      (result.code === "closed" || result.code === "outside_service");
    const outcome = staffOnUnsetHours
      ? unsetHoursStaffOutcomeV2(snapshotV2, request, logger)
      : carryPriorOverride(outcomeOf(result), request);
    if (outcome.kind === "rejected") return outcome;
    return dateMismatchV2(snapshotV2, request) ?? outcome;
  }

  const snapshot = withHeldTable(
    withoutExcluded(loaded.snapshot, request.excludeReservationId, holdIds),
    held,
    request.partySize
  );
  const window =
    request.bookingWindow && request.channel === "online"
      ? bookingWindow(loaded.venueSettings, now, snapshot.timezone, request.bookingWindow)
      : undefined;
  const result = runPipeline(
    snapshot,
    bookingReq,
    now,
    window ? { window: { earliest: window.earliest, latestLocalDate: window.latestLocalDate } } : {}
  );
  const staffOnUnsetHours =
    loaded.unconfigured &&
    request.channel === "phone" &&
    result.outcome === "unavailable" &&
    (result.code === "closed" || result.code === "outside_service");
  const outcome = staffOnUnsetHours
    ? unsetHoursStaffOutcome(snapshot, request, logger)
    : carryPriorOverride(outcomeOf(result), request);
  if (outcome.kind === "rejected") return outcome;
  return dateMismatch(snapshot, request) ?? outcome;
}

const BOOKING_WINDOW_DETAIL = "Requested time is outside the venue's booking window";

/**
 * A staff re-check of a booking that already carries an override (ADR-039) passes the limits
 * that override covered. A limit it did not cover still stops the move, and a hard refusal never yields.
 */
function carryPriorOverride(outcome: GateOutcome, request: GateRequest): GateOutcome {
  const prior = request.priorOverride;
  if (!prior || request.channel !== "phone") return outcome;
  if (outcome.kind !== "rejected" || outcome.rejection.code !== "soft-limit") return outcome;
  const { limits } = outcome.rejection;
  return limits.every((limit) => prior.limits.includes(limit))
    ? { kind: "ok", overrideLimits: limits }
    : outcome;
}

/** A rejection when the client's date is not the service day owning the time. */
function dateMismatch(snapshot: BookingSnapshot, request: GateRequest): GateOutcome | null {
  if (request.serviceDate === undefined) return null;
  const local = localDateTimeOf(request.start, snapshot.timezone).date;
  // With no hours configured no service owns the time; accept the local day or the one before.
  const owner = owningServiceDate(snapshot, request.start);
  const accepted = owner === undefined ? [local, addDays(local, -1)] : [owner];
  if (accepted.includes(request.serviceDate)) return null;
  return { kind: "rejected", rejection: { code: "date-mismatch", serviceDate: owner ?? local } };
}

function dateMismatchV2(snapshot: BookingSnapshotV2, request: GateRequest): GateOutcome | null {
  if (request.serviceDate === undefined) return null;
  const local = localDateTimeOf(request.start, snapshot.timezone).date;
  const owner = owningServiceDateV2(snapshot, request.start);
  const accepted = owner === undefined ? [local, addDays(local, -1)] : [owner];
  if (accepted.includes(request.serviceDate)) return null;
  return { kind: "rejected", rejection: { code: "date-mismatch", serviceDate: owner ?? local } };
}

function outcomeOf(result: PipelineResult): GateOutcome {
  if (result.outcome === "available") {
    return result.overridden && result.overridden.length > 0
      ? { kind: "ok", overrideLimits: result.overridden }
      : { kind: "ok" };
  }
  if (result.outcome === "needs_override") {
    return { kind: "rejected", rejection: { code: "soft-limit", limits: result.softLimits } };
  }
  const hardStop = result.steps.find((s) => s.status === "stop");
  // An online guest hitting only soft limits (party_size, pacing) has no hard stop.
  if (!hardStop) {
    return { kind: "rejected", rejection: { code: "soft-limit", limits: result.softLimits } };
  }
  switch (hardStop.code) {
    case "not_released":
    case "too_soon":
    case "too_far":
      return outsideAvailability("booking_closed", BOOKING_WINDOW_DETAIL);
    case "booking_off":
    case "channel_not_offered":
    case "members_only":
    case "guest_cap":
      return outsideAvailability("booking_closed", result.guestMessage);
    case "closed":
      return outsideAvailability("closed", result.guestMessage);
    case "outside_service":
    case "after_last_seating":
      return outsideAvailability("outside_service");
    case "blocked":
      return outsideAvailability(
        hardStop.facts.targetKind === "booking" ? "booking_closed" : "closed",
        result.guestMessage
      );
    case "no_table":
      if (hardStop.facts.tableIssue === "table_blocked") {
        return outsideAvailability("table_blocked");
      }
      if (hardStop.facts.tableIssue === "table_unavailable") {
        return outsideAvailability("table_unavailable");
      }
      return { kind: "conflict" };
    default:
      return outsideAvailability("outside_service");
  }
}

function outsideAvailability(reason: HardReason, message?: string): GateOutcome {
  return {
    kind: "rejected",
    rejection: { code: "outside-availability", reason, ...(message ? { message } : {}) },
  };
}

const CONSOLE_LOGGER: SnapshotLogger = {
  warn: (obj, msg) => serviceLog().warn(obj, msg),
};

/** A dated rule that stops a phone booking at this table at `minute` of `serviceDate`. */
function blockingBand(
  snapshot: BookingSnapshot,
  serviceDate: string,
  minute: number,
  tableId: string | undefined
): { reason: HardReason; message?: string } | null {
  const day = resolveDay(snapshot, serviceDate);
  const band = day.closures.find(
    (b) =>
      b.from <= minute &&
      minute < b.to &&
      (b.targetKind === "venue" ||
        (b.targetKind === "booking" && (b.bookingTypes ?? []).includes("phone")) ||
        (b.targetKind === "tables" &&
          tableId !== undefined &&
          (b.tableIds ?? []).includes(tableId)))
  );
  if (!band) return null;
  const reason: HardReason =
    band.targetKind === "venue"
      ? "closed"
      : band.targetKind === "booking"
        ? "booking_closed"
        : "table_blocked";
  return { reason, ...(day.guestMessage ? { message: day.guestMessage } : {}) };
}

/**
 * A venue that never set hours has no service for the engine to place a
 * booking in, so listing offers guests nothing. Staff keep taking phone
 * bookings there as before this gate existed — unless a dated rule (a closure,
 * a phone-booking stop, a blocked table) covers the time, which always applies.
 */
function unsetHoursStaffOutcome(
  snapshot: BookingSnapshot,
  request: GateRequest,
  logger: SnapshotLogger
): GateOutcome {
  const local = localDateTimeOf(request.start, snapshot.timezone);
  const block =
    blockingBand(snapshot, local.date, local.minute, request.tableId) ??
    blockingBand(
      snapshot,
      addDays(local.date, -1),
      local.minute + MINUTES_PER_DAY,
      request.tableId
    );
  if (block) return outsideAvailability(block.reason, block.message);
  logger.warn(
    { venueId: request.venueId, tableId: request.tableId, start: request.start.toISOString() },
    "booking_gate_no_hours_staff_allowed"
  );
  return { kind: "ok" };
}

function blockingBandV2(
  snapshot: BookingSnapshotV2,
  serviceDate: string,
  minute: number,
  tableId: string | undefined
): { reason: HardReason; message?: string } | null {
  const day = resolveDayV2(snapshot, serviceDate);
  const band = day.closures.find(
    (b) =>
      b.from <= minute &&
      minute < b.to &&
      (b.targetKind === "venue" ||
        (b.targetKind === "booking" && (b.bookingTypes ?? []).includes("phone")) ||
        (b.targetKind === "tables" &&
          tableId !== undefined &&
          (b.tableIds ?? []).includes(tableId)))
  );
  if (!band) return null;
  const reason: HardReason =
    band.targetKind === "venue"
      ? "closed"
      : band.targetKind === "booking"
        ? "booking_closed"
        : "table_blocked";
  return { reason, ...(day.guestMessage ? { message: day.guestMessage } : {}) };
}

function unsetHoursStaffOutcomeV2(
  snapshot: BookingSnapshotV2,
  request: GateRequest,
  logger: SnapshotLogger
): GateOutcome {
  const local = localDateTimeOf(request.start, snapshot.timezone);
  const block =
    blockingBandV2(snapshot, local.date, local.minute, request.tableId) ??
    blockingBandV2(
      snapshot,
      addDays(local.date, -1),
      local.minute + MINUTES_PER_DAY,
      request.tableId
    );
  if (block) return outsideAvailability(block.reason, block.message);
  logger.warn(
    { venueId: request.venueId, tableId: request.tableId, start: request.start.toISOString() },
    "booking_gate_no_hours_staff_allowed"
  );
  return { kind: "ok" };
}

const OUTSIDE_AVAILABILITY_DETAIL: Record<HardReason, string> = {
  closed: "The venue is closed at this time.",
  booking_closed: "Bookings are not being taken for this time.",
  outside_service: "This time is outside the venue's service hours.",
  table_blocked: "This table is not available at this time.",
  table_unavailable: "This table is out of service or does not fit the party size.",
  conflict: "This table is not available at this time.",
};

const SOFT_LIMIT_DETAIL: Record<SoftLimit, string> = {
  after_last_seating: "after the last seating",
  pacing: "over the pacing limit",
  party_size: "outside the party sizes taken at this time",
};

/** The human sentence for a {@link GateRejection}, shared by the 422 and the check endpoint. */
export function rejectionDetail(rejection: GateRejection): string {
  if (rejection.code === "outside-availability") {
    return rejection.message ?? OUTSIDE_AVAILABILITY_DETAIL[rejection.reason];
  }
  if (rejection.code === "date-mismatch") {
    return `The date does not match the requested time, which falls on the ${rejection.serviceDate} service day.`;
  }
  return `This booking is ${rejection.limits.map((l) => SOFT_LIMIT_DETAIL[l]).join(" and ")}.`;
}

/**
 * The venue's own words, told apart from our English sentences for someone reading another
 * language (#14783).
 */
export function venueWords(rejection: GateRejection): { guestMessage?: string } {
  return rejection.code === "outside-availability" &&
    rejection.message &&
    rejection.message !== BOOKING_WINDOW_DETAIL
    ? { guestMessage: rejection.message }
    : {};
}

/** The 422 ProblemDetails (ADR-008) a route sends for a {@link GateRejection}. */
export function gateProblem(rejection: GateRejection): ProblemDetails {
  const detail = rejectionDetail(rejection);
  if (rejection.code === "outside-availability") {
    return createProblemDetails(422, "Outside Availability", detail, "about:blank", undefined, {
      code: rejection.code,
      reason: rejection.reason,
      ...venueWords(rejection),
    });
  }
  if (rejection.code === "date-mismatch") {
    return createProblemDetails(422, "Date Mismatch", detail, "about:blank", undefined, {
      code: rejection.code,
      serviceDate: rejection.serviceDate,
    });
  }
  return createProblemDetails(422, "Soft Limit", detail, "about:blank", undefined, {
    code: rejection.code,
    limits: rejection.limits,
  });
}
