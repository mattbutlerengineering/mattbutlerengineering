import { configured, eligible } from "./golden-hour.js";
import type { Opening } from "@mbe/types";
import type { SeatingRefusal } from "./lost-demand.js";
import type {
  TimeSlot,
  AvailableTable,
  PartySizeBounds,
  DateAvailability,
  AvailabilityClosure,
  BookingPaused,
  TimeWaitlistEligibleSlot,
} from "@mbe/types";
import {
  addDays,
  blockedTableIdsAt,
  blockedTableIdsAtV2,
  conflictBufferAt,
  conflictBufferAtV2,
  filterSuitableCombinations,
  freeCombinations,
  freeCombinationsV2,
  listSlots,
  listSlotsV2,
  localDateTimeOf,
  resolveDaySummary,
  resolveDaySummaryV2,
  serviceDayInstant,
  type BookingSnapshot,
  type BookingSnapshotV2,
  type ResolvedCombinationMatch,
  type Slot,
} from "@mbe/availability";
import type { Table } from "../generated/prisma/index.js";
import { prisma } from "./database.js";
import { bookableTableWhere } from "./bookable-tables.js";
import {
  selectBestTable,
  filterSuitableTables,
  bookingWindow,
  activeHoldWindow,
  serviceDayConflictWindow,
  NOT_BOOKED_STATUSES,
  type ReservationSlim,
  type HoldSlim,
} from "./slot-rules.js";
import {
  loadAvailabilitySnapshot,
  VenueNotFoundError,
  type LoadedSnapshot,
  type SnapshotLogger,
} from "./availability-snapshot.js";
import { dayNotices, dayNoticesV2 } from "./availability-notices.js";
import { partySizeBoundsBySlot, slotKey } from "./slot-party-sizes.js";
import { computeWaitlistEligibleTimes } from "./time-waitlist-eligibility.js";

// Re-export pure types and functions for callers that import them from this module.
export type { ReservationSlim, HoldSlim };

/** `getAvailableDates` never computes more than this many days past the start. */
const MAX_RANGE_DAYS = 60;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Listing reads go through the snapshot loader and the eight-gate availability
 * pipeline (ADR-030, ADR-037): one snapshot per call, whatever the range, then
 * `listSlots` per date with the guest booking window passed into Gate 2.
 * Callers must be inside the venue's context (`venueScoped`/`publicVenueScoped`).
 */
export interface ListingOptions {
  /** Receives one warning per configuration row (or legacy column) that could not be read. */
  logger?: SnapshotLogger;
  /** The caller holds a verified Regulars Club member token: the booking window opens `memberLeadDays` wider (#9625). */
  member?: boolean;
  /**
   * Staff listing (#11537): label each available slot with the party sizes it takes. Costs one
   * `listSlots` per size, so the guest routes leave it off and their slots stay as they were.
   */
  partySizeBounds?: boolean;
  /** Preferred floor-plan section; strictly filters table fit to this section (#10485). */
  sectionId?: string;
}

/** One date for the guest: its slots plus what to tell them when there are none. */
export interface DayAvailability {
  openings?: Opening[];
  slots: TimeSlot[];
  closure?: AvailabilityClosure;
  bookingPaused?: BookingPaused;
  /** Full seatings eligible for the time-based waitlist (`no_table` or `pacing`, waitlist open; ADR-042). */
  waitlistTimes?: TimeWaitlistEligibleSlot[];
  /**
   * Engine-internal, for the Lost Demand Ledger (#9621); the public route strips it.
   * `hasSeatings`: the venue runs online seatings that date. `refusals`: those it refused.
   */
  demand?: { hasSeatings: boolean; refusals: SeatingRefusal[] };
}

async function loadOrNull(
  venueId: string,
  fromDate: string,
  toDate: string,
  now: Date,
  options: ListingOptions
): Promise<LoadedSnapshot | null> {
  try {
    return await loadAvailabilitySnapshot(venueId, fromDate, toDate, now, {
      logger: options.logger,
    });
  } catch (error) {
    if (error instanceof VenueNotFoundError) return null;
    throw error;
  }
}

function stripDurationRules<R extends { durationRules?: unknown }>(
  rules: R | undefined
): R | undefined {
  if (!rules || rules.durationRules === undefined) return rules;
  const { durationRules: _ignored, ...rest } = rules;
  return rest as R;
}

/**
 * A staff-supplied duration (or experience duration) replaces both venue-level
 * and per-service `durationRules` for this party, without mutating the snapshot.
 */
function withDuration<S extends BookingSnapshot | BookingSnapshotV2>(
  snapshot: S,
  partySize: number,
  durationMinutes: number | undefined
): S {
  if (durationMinutes === undefined) return snapshot;
  const rule = { minPartySize: partySize, maxPartySize: partySize, durationMinutes };
  const settings = { ...snapshot.settings, durationRules: [rule] };
  if ("weeklyScheduleServices" in snapshot.config) {
    const v2 = snapshot as BookingSnapshotV2;
    return {
      ...v2,
      settings,
      config: {
        ...v2.config,
        weeklyScheduleServices: v2.config.weeklyScheduleServices.map((s) =>
          s.rules?.durationRules !== undefined ? { ...s, rules: stripDurationRules(s.rules) } : s
        ),
        dateExceptions: v2.config.dateExceptions.map((e) =>
          e.kind === "different_hours" &&
          e.services != null &&
          e.services.services.some((s) => s.rules?.durationRules !== undefined)
            ? {
                ...e,
                services: {
                  ...e.services,
                  services: e.services.services.map((s) =>
                    s.rules?.durationRules !== undefined
                      ? { ...s, rules: stripDurationRules(s.rules) }
                      : s
                  ),
                },
              }
            : e
        ),
      },
    } as S;
  }
  const v1 = snapshot as BookingSnapshot;
  return {
    ...v1,
    settings,
    config: {
      ...v1.config,
      scheduleServices: v1.config.scheduleServices.map((s) =>
        s.rules?.durationRules !== undefined ? { ...s, rules: stripDurationRules(s.rules) } : s
      ),
    },
  } as S;
}

/** Venue service id → current name. Empty for legacy venues: their service ids change on every read. */
function serviceNames(loaded: LoadedSnapshot): ReadonlyMap<string, string> {
  if (loaded.source !== "rows") return new Map();
  const list = loaded.snapshotV2
    ? loaded.snapshotV2.config.venueServices
    : loaded.snapshot.config.venueServices;
  return new Map(list.map((v) => [v.id, v.name]));
}

function toTimeSlot(
  slot: Slot,
  names: ReadonlyMap<string, string>,
  bounds?: ReadonlyMap<string, PartySizeBounds>
): TimeSlot {
  // Only a slot open for the queried size: bounds from other sizes must not make it look bookable.
  const partySizes = slot.available ? bounds?.get(slotKey(slot)) : undefined;
  const tables: AvailableTable[] = slot.tables.map((t) => ({
    id: t.id,
    name: t.name,
    capacity: t.capacity,
    minCovers: t.minCovers,
    maxCovers: t.maxCovers,
  }));
  const name = names.get(slot.venueServiceId);
  return {
    time: slot.start.toISOString(),
    available: slot.available,
    tables: tables.length > 0 ? tables : undefined,
    ...(slot.bestCombination
      ? {
          combination: {
            id: slot.bestCombination.combinationId,
            name: slot.bestCombination.name,
            tableIds: [...slot.bestCombination.tableIds],
            minSeats: slot.bestCombination.minSeats,
            maxSeats: slot.bestCombination.maxSeats,
          },
        }
      : {}),
    ...(name ? { service: { id: slot.venueServiceId, name } } : {}),
    ...(partySizes ? { partySizes } : {}),
  };
}

/**
 * The snapshot narrowed to bookings that can touch one service day: those starting
 * from the venue-local start of the day before to the end of the day after. A range
 * snapshot holds every booking of up to 61 days, and `listSlots` scans all of them
 * for every seating; the results are the same either way.
 */
function dayView<S extends Pick<BookingSnapshot, "timezone" | "reservations" | "holds">>(
  snapshot: S,
  date: string
): S {
  const from = serviceDayInstant(addDays(date, -1), 0, snapshot.timezone);
  const to = serviceDayInstant(addDays(date, 2), 0, snapshot.timezone);
  // A zone whose clocks skip midnight has no such instant; keep everything.
  if (!from || !to) return snapshot;
  const nearby = (b: { startTime: Date }) => b.startTime >= from && b.startTime < to;
  return {
    ...snapshot,
    reservations: snapshot.reservations.filter(nearby),
    holds: snapshot.holds.filter(nearby),
  };
}

/** Online seatings of the date offered inside the guest's booking window (ADR-037 gate 2). */
function listDay(
  loaded: LoadedSnapshot,
  date: string,
  partySize: number,
  now: Date,
  member = false,
  sectionId?: string
) {
  const { venueSettings } = loaded;
  if (loaded.snapshotV2) {
    const snapshotV2 = dayView(loaded.snapshotV2, date);
    const { earliest, latestLocalDate } = bookingWindow(venueSettings, now, snapshotV2.timezone, {
      member,
    });
    const windowed = listSlotsV2(snapshotV2, date, partySize, "online", now, sectionId, {
      window: { earliest, latestLocalDate },
    });
    const hasSuitable =
      filterSuitableTables(snapshotV2.tables, partySize, sectionId).length > 0 ||
      filterSuitableCombinations(snapshotV2.combinations, snapshotV2.tables, partySize, sectionId)
        .length > 0;
    return {
      demandSlots: windowed,
      offered: hasSuitable ? windowed : [],
      seatingCount: () =>
        windowed.length > 0
          ? windowed.length
          : listSlotsV2(snapshotV2, date, partySize, "online", now, sectionId).length,
    };
  }
  const snapshot = dayView(loaded.snapshot, date);
  const { earliest, latestLocalDate } = bookingWindow(venueSettings, now, snapshot.timezone, {
    member,
  });
  const windowed = listSlots(snapshot, date, partySize, "online", now, sectionId, {
    window: { earliest, latestLocalDate },
  });
  // No table could ever seat the party: offer no times at all, as before the engine.
  const hasSuitable =
    filterSuitableTables(snapshot.tables, partySize, sectionId).length > 0 ||
    filterSuitableCombinations(snapshot.combinations, snapshot.tables, partySize, sectionId)
      .length > 0;
  return {
    demandSlots: windowed,
    offered: hasSuitable ? windowed : [],
    // Closure notices ask whether closures left any online seating on the day,
    // regardless of the guest's advance booking window (computed lazily only when a rule closes the date).
    seatingCount: () =>
      windowed.length > 0
        ? windowed.length
        : listSlots(snapshot, date, partySize, "online", now, sectionId).length,
  };
}

function noticesFor(loaded: LoadedSnapshot, date: string, seatingCount: number | (() => number)) {
  if (loaded.snapshotV2) {
    return dayNoticesV2(
      loaded.snapshotV2,
      date,
      loaded.venueSettings?.phone ?? null,
      seatingCount,
      loaded.unconfigured
    );
  }
  return dayNotices(
    loaded.snapshot,
    date,
    loaded.venueSettings?.phone ?? null,
    seatingCount,
    loaded.unconfigured
  );
}

function withTimedLoaded(
  loaded: LoadedSnapshot,
  partySize: number,
  durationOverride: number | undefined
): LoadedSnapshot {
  if (durationOverride === undefined) return loaded;
  return {
    ...loaded,
    ...(loaded.snapshotV2
      ? { snapshotV2: withDuration(loaded.snapshotV2, partySize, durationOverride) }
      : {}),
    get snapshot(): BookingSnapshot {
      return withDuration(loaded.snapshot, partySize, durationOverride);
    },
  };
}

/** Slots for one date, with the closure or booking-pause notice the guest sees instead. */
async function getDayAvailability(
  venueId: string,
  date: string,
  partySize: number,
  durationOverride?: number,
  options: ListingOptions = {}
): Promise<DayAvailability> {
  const now = new Date();
  const loaded = await loadOrNull(venueId, date, date, now, options);
  if (!loaded) return { slots: [] };
  const timed = withTimedLoaded(loaded, partySize, durationOverride);
  const { demandSlots, offered, seatingCount } = listDay(
    timed,
    date,
    partySize,
    now,
    options.member,
    options.sectionId
  );
  const refusals = demandSlots.flatMap((s): SeatingRefusal[] =>
    s.reason ? [{ minute: s.minute, reason: s.reason === "no_table" ? "tables" : "pacing" }] : []
  );
  const names = serviceNames(loaded);
  const bounds = options.partySizeBounds
    ? partySizeBoundsBySlot(
        (size) => dayView(withDuration(loaded.snapshot, size, durationOverride), date),
        date,
        now
      )
    : undefined;
  const notices = noticesFor(loaded, date, seatingCount);
  const waitlistTimes =
    notices.closure || notices.bookingPaused || options.sectionId
      ? []
      : computeWaitlistEligibleTimes({
          snapshot: dayView(timed.snapshot, date),
          venueSettings: timed.venueSettings,
          serviceDate: date,
          partySize,
          offered,
          serviceNames: names,
          now,
        });
  const openings: Opening[] = [];
  if (durationOverride === undefined && !options.partySizeBounds) {
    for (const experience of configured(loaded.venueSettings)) {
      if (partySize < experience.minPartySize || partySize > experience.maxPartySize) continue;
      const shorter = withTimedLoaded(loaded, partySize, experience.durationMinutes);
      for (const slot of listDay(shorter, date, partySize, now, options.member, options.sectionId)
        .offered) {
        if (!slot.available || !eligible(experience, slot.minute, partySize)) continue;
        const standard = offered.find((other) => +other.start === +slot.start);
        if (!standard) continue;
        for (const table of slot.tables) {
          if (standard.tables.some((t) => t.id === table.id)) continue;
          openings.push({
            experience,
            partySize,
            tableId: table.id,
            table: table.name,
            time: slot.start.toISOString(),
            end: new Date(+slot.start + experience.durationMinutes * 60000).toISOString(),
            buffer:
              (loaded.snapshotV2
                ? conflictBufferAtV2(loaded.snapshotV2, slot.start)?.forNew
                : conflictBufferAt(loaded.snapshot, slot.start)?.forNew) ?? 0,
          });
        }
      }
    }
  }
  return {
    ...(openings.length ? { openings } : {}),
    slots: offered.map((slot) => toTimeSlot(slot, names, bounds)),
    ...notices,
    ...(waitlistTimes.length > 0 ? { waitlistTimes } : {}),
    demand: { hasSeatings: demandSlots.length > 0, refusals },
  };
}

/**
 * Generates available time slots for a venue on a specific date.
 */
async function generateTimeSlots(
  venueId: string,
  date: string,
  partySize: number,
  durationOverride?: number,
  options: ListingOptions = {}
): Promise<TimeSlot[]> {
  return (await getDayAvailability(venueId, date, partySize, durationOverride, options)).slots;
}

/**
 * The tables a guest may pick for one slot of a day listing: those the engine
 * found free and unblocked, and only when the slot is offered, so a free table
 * in a paced-out, closed or out-of-window slot is never returned. Reading the
 * same slot list as the booking widget keeps the table map and the time picker
 * from disagreeing (a slot is available if and only if this returns a table).
 * `time` is the slot's ISO start, as listed in `TimeSlot.time`.
 */
export function availableTablesAt(slots: readonly TimeSlot[], time: string): AvailableTable[] {
  const slot = slots.find((s) => s.time === time);
  return slot?.available ? (slot.tables ?? []) : [];
}

/** The dates from `startDate` to `endDate` inclusive, capped at {@link MAX_RANGE_DAYS} past the start. */
function rangeDates(startDate: string, endDate: string): string[] {
  const span = Math.ceil((Date.parse(endDate) - Date.parse(startDate)) / MS_PER_DAY);
  const days = Math.min(span, MAX_RANGE_DAYS);
  return days >= 0 ? Array.from({ length: days + 1 }, (_, i) => addDays(startDate, i)) : [];
}

/**
 * Gets dates with availability in a date range, from one snapshot of the range.
 */
async function getAvailableDates(
  venueId: string,
  startDate: string,
  endDate: string,
  partySize: number,
  options: ListingOptions = {}
): Promise<DateAvailability[]> {
  const dates = rangeDates(startDate, endDate);
  const lastDate = dates.at(-1);
  const now = new Date();
  const loaded = lastDate ? await loadOrNull(venueId, startDate, lastDate, now, options) : null;
  if (!loaded) return dates.map((date) => ({ date, hasAvailability: false, slotCount: 0 }));

  return dates.map((date) => {
    const { offered, seatingCount } = listDay(
      loaded,
      date,
      partySize,
      now,
      options.member,
      options.sectionId
    );
    const slotCount = offered.filter((s) => s.available).length;
    const { closure } = noticesFor(loaded, date, seatingCount);
    return { date, hasAvailability: slotCount > 0, slotCount, ...(closure ? { closure } : {}) };
  });
}

/**
 * The closed dates in a range, each with its guest message: what the booking
 * calendar disables. Same closures as {@link getAvailableDates}, but slots are
 * listed only for a date a rule closes (a partial closure is still open if any
 * online seating is left), so the cost no longer grows with every open day (#9971).
 */
async function getClosedDates(
  venueId: string,
  startDate: string,
  endDate: string,
  partySize: number,
  options: ListingOptions = {}
): Promise<{ date: string; closure: AvailabilityClosure }[]> {
  const dates = rangeDates(startDate, endDate);
  const lastDate = dates.at(-1);
  const now = new Date();
  const loaded = lastDate ? await loadOrNull(venueId, startDate, lastDate, now, options) : null;
  if (!loaded) return [];

  return dates.flatMap((date) => {
    const seatingCount = () =>
      loaded.snapshotV2
        ? listSlotsV2(dayView(loaded.snapshotV2, date), date, partySize, "online", now).length
        : listSlots(dayView(loaded.snapshot, date), date, partySize, "online", now).length;
    const { closure } = noticesFor(loaded, date, seatingCount);
    return closure ? [{ date, closure }] : [];
  });
}

/**
 * Finds the best available table for a reservation.
 */
async function findBestTable(
  venueId: string,
  date: string,
  startTime: Date,
  endTime: Date,
  partySize: number,
  sectionId?: string,
  excludeSessionId?: string
): Promise<Table | null> {
  const tables = await findSuitableTables(venueId, partySize, sectionId);

  const { reservations, holds } = await fetchConflictData(venueId, date, excludeSessionId);
  const loaded = await loadOrNull(venueId, addDays(date, -1), date, new Date(), {});
  // A hold must not pick a table the gate would refuse: one a venue block covers, or one
  // still inside its service's buffer after the booking before it.
  const blocked = loaded
    ? loaded.snapshotV2
      ? blockedTableIdsAtV2(loaded.snapshotV2, startTime)
      : blockedTableIdsAt(loaded.snapshot, startTime)
    : new Set<string>();
  const buffer = loaded
    ? loaded.snapshotV2
      ? conflictBufferAtV2(loaded.snapshotV2, startTime)
      : conflictBufferAt(loaded.snapshot, startTime)
    : undefined;

  const candidateTables = tables.filter((t) => !blocked.has(t.id));
  const now = new Date();
  // Prefer unpriced tables when auto-assigning ("Any table"), falling back to priced tables only
  // when every free-to-select table is taken (#12876).
  const unpriced = candidateTables.filter((t) => (t.upgradeFeeCents ?? 0) === 0);
  const bestUnpriced =
    unpriced.length > 0
      ? selectBestTable(unpriced, startTime, endTime, reservations, holds, now, buffer)
      : null;
  if (bestUnpriced) return bestUnpriced;

  return selectBestTable(candidateTables, startTime, endTime, reservations, holds, now, buffer);
}

async function findBestCombination(
  venueId: string,
  date: string,
  startTime: Date,
  endTime: Date,
  partySize: number,
  sectionId?: string
): Promise<ResolvedCombinationMatch | null> {
  const now = new Date();
  const loaded = await loadOrNull(venueId, addDays(date, -1), date, now, {});
  const snap: BookingSnapshot | BookingSnapshotV2 | undefined =
    loaded?.snapshotV2 ?? loaded?.snapshot;
  if (!loaded || !snap?.combinations?.length) return null;
  const local = localDateTimeOf(startTime, snap.timezone);
  // ADR-029: past-midnight seatings belong to the requested service day (`date`).
  const isOvernight = local.date > date;
  const serviceDate = isOvernight ? date : local.date;
  const serviceMinute = isOvernight ? local.minute + 1440 : local.minute;
  const matches = loaded.snapshotV2
    ? freeCombinationsV2(
        loaded.snapshotV2,
        resolveDaySummaryV2(loaded.snapshotV2, serviceDate),
        serviceMinute,
        partySize,
        startTime,
        now,
        endTime,
        false,
        sectionId
      )
    : freeCombinations(
        loaded.snapshot,
        resolveDaySummary(loaded.snapshot, serviceDate),
        serviceMinute,
        partySize,
        startTime,
        now,
        endTime,
        false,
        sectionId
      );
  return matches[0] ?? null;
}

// --- Helper functions ---

async function findSuitableTables(
  venueId: string,
  partySize: number,
  sectionId?: string
): Promise<Table[]> {
  // The party-fits rule (maxCovers ?? capacity as the ceiling) lives in one
  // place - @mbe/types' partyFitsTable - so it is applied here rather than
  // re-expressed as a Prisma `where`, where null maxCovers meant "unlimited".
  const tables = await prisma.table.findMany({
    where: bookableTableWhere(venueId),
    orderBy: [{ priority: "desc" }, { capacity: "asc" }],
  });
  return filterSuitableTables(tables, partySize, sectionId);
}

/**
 * Fetches the reservation and hold slices needed to evaluate conflict and
 * pacing rules for a venue on a given date.
 */
export async function fetchConflictData(
  venueId: string,
  date: string,
  excludeSessionId?: string
): Promise<{ reservations: ReservationSlim[]; holds: HoldSlim[] }> {
  const [reservations, holds] = await Promise.all([
    prisma.reservation.findMany({
      where: {
        venueId,
        date: serviceDayConflictWindow(new Date(date)),
        status: { notIn: [...NOT_BOOKED_STATUSES] },
      },
      select: {
        id: true,
        tableId: true,
        startTime: true,
        endTime: true,
        partySize: true,
        combination: { select: { members: { select: { tableId: true } } } },
      },
    }),
    prisma.reservationHold.findMany({
      where: {
        venueId,
        date: serviceDayConflictWindow(new Date(date)),
        expiresAt: activeHoldWindow(new Date()),
        ...(excludeSessionId ? { sessionId: { not: excludeSessionId } } : {}),
      },
      select: {
        id: true,
        tableId: true,
        startTime: true,
        endTime: true,
        partySize: true,
        expiresAt: true,
        combination: { select: { members: { select: { tableId: true } } } },
      },
    }),
  ]);

  return {
    reservations: reservations.map((r) => {
      const memberIds = r.combination?.members.map((m) => m.tableId);
      return {
        id: r.id,
        tableId: r.tableId,
        startTime: r.startTime,
        endTime: r.endTime,
        partySize: r.partySize,
        ...(memberIds && memberIds.length > 0 ? { occupiedTableIds: memberIds } : {}),
      };
    }),
    holds: holds.map((h) => {
      const memberIds = h.combination?.members.map((m) => m.tableId);
      return {
        id: h.id,
        tableId: h.tableId,
        startTime: h.startTime,
        endTime: h.endTime,
        partySize: h.partySize,
        expiresAt: h.expiresAt,
        ...(memberIds && memberIds.length > 0 ? { occupiedTableIds: memberIds } : {}),
      };
    }),
  };
}

// availabilityService only contains IO methods — pure rules live in slot-rules.ts.
export const availabilityService = {
  generateTimeSlots,
  getDayAvailability,
  getAvailableDates,
  getClosedDates,
  findBestTable,
  findBestCombination,
  fetchConflictData,
};
