import type {
  AvailabilityBlock,
  AvailabilityConfigV2,
  AvailabilityConfigV2Changes,
  ClosedByRule,
  ClosureOverlap,
  DateException,
} from "@mbe/types";
import { addDays } from "./civil-date.js";
import { WHOLE_DAY } from "./date-rules.js";
import { formatMinute } from "./format-minute.js";
import { localDateTimeOf, serviceDayInstant } from "./instant.js";
import type { DayDiff, DiffDaysOptions } from "./diff-days.js";
import {
  MAX_REBOOK_OFFERS,
  REBOOK_WINDOW_DAYS,
  type RebookReservation,
  type RebookResult,
} from "./rebook.js";
import type { Layer, ResolvedDay, ResolvedDaySummary } from "./resolve-day.js";
import {
  createPipelineV2,
  freeCombinationsV2,
  freeTablesV2,
  resolveDaySummaryV2,
  resolveDayV2,
  type AvailabilityConfigV2WithExpandedBlocks,
  type AvailabilitySnapshotV2,
  type BookingSnapshotV2,
  type LayerV2,
} from "./resolve-day-v2.js";
import type { PipelineFacts, TraceWindow } from "./pipeline/run-pipeline.js";
import { filterSuitableTables } from "./slot-rules.js";
import {
  filterSuitableCombinations,
  seatingMinutes,
  type BookingChannel,
  type Slot,
} from "./slots.js";
import {
  reasonFromPipeline,
  type DayTrace,
  type TraceOptions,
  type TraceReason,
  type TracedTime,
} from "./trace-day.js";
import { MINUTES_PER_DAY, type ServiceDate } from "./types.js";
import { blockCoversDate } from "./validate-config-v2.js";

/**
 * Pure V2 engine helpers (ADR-041 Stage 4, #12838):
 *   - `listSlotsV2` (backed by `createPipelineV2`, ADR-037)
 *   - `traceDayV2` (backed by `createPipelineV2`, ADR-037)
 *   - `currentServiceDateV2`
 *   - `diffDaysV2`
 *   - `rebookOffersV2`
 *   - `applyChangesV2`
 *   - `stillClosedAfterReopenV2`
 */

const OPEN_END_DAYS = 366;

type ConfigTableV2 =
  | "venueServices"
  | "weeklySchedules"
  | "weeklyScheduleServices"
  | "dateExceptions"
  | "availabilityBlocks";

export const ARCHIVED_ON_REMOVE_V2: ReadonlySet<ConfigTableV2> = new Set<ConfigTableV2>([
  "venueServices",
  "weeklySchedules",
]);

function applyTableV2<T extends ConfigTableV2>(
  table: T,
  rows: AvailabilityConfigV2[T],
  changes: AvailabilityConfigV2Changes,
  nowIso: string
): AvailabilityConfigV2[T] {
  const upserts = (changes.upsert[table] ?? []) as AvailabilityConfigV2[T][number][];
  const removed = new Set(changes.remove[table] ?? []);
  const byId = new Map(upserts.map((r) => [r.id, r]));
  const kept = (rows as AvailabilityConfigV2[T][number][]).flatMap(
    (row): AvailabilityConfigV2[T][number][] => {
      const replaced = byId.get(row.id) ?? row;
      if (!removed.has(row.id)) return [replaced];
      return ARCHIVED_ON_REMOVE_V2.has(table) ? [{ ...replaced, archivedAt: nowIso }] : [];
    }
  );
  const known = new Set((rows as AvailabilityConfigV2[T][number][]).map((r) => r.id));
  const added = upserts.filter((r) => !known.has(r.id) && !removed.has(r.id));
  return [...kept, ...added] as AvailabilityConfigV2[T];
}

/** Purely applies V2 upsert/remove operations onto an `AvailabilityConfigV2`. */
export function applyChangesV2(
  config: AvailabilityConfigV2,
  changes: AvailabilityConfigV2Changes,
  nowIso: string
): AvailabilityConfigV2 {
  const availabilityBlocks = applyTableV2(
    "availabilityBlocks",
    config.availabilityBlocks,
    changes,
    nowIso
  );
  const availabilityBlockTables = availabilityBlocks.flatMap((b) =>
    b.targetKind === "table" && !b.deletedAt
      ? b.tableIds.map((tableId) => ({ blockId: b.id, tableId }))
      : []
  );
  return {
    venueServices: applyTableV2("venueServices", config.venueServices, changes, nowIso),
    weeklySchedules: applyTableV2("weeklySchedules", config.weeklySchedules, changes, nowIso),
    weeklyScheduleServices: applyTableV2(
      "weeklyScheduleServices",
      config.weeklyScheduleServices,
      changes,
      nowIso
    ),
    dateExceptions: applyTableV2("dateExceptions", config.dateExceptions, changes, nowIso),
    availabilityBlocks,
    availabilityBlockTables,
  };
}

// ── Service date ─────────────────────────────────────────────────────────────

export function currentServiceDateV2(snapshot: AvailabilitySnapshotV2, now: Date): ServiceDate {
  const local = localDateTimeOf(now, snapshot.timezone);
  const isOpen = (date: ServiceDate, minute: number): boolean =>
    resolveDaySummaryV2(snapshot, date).services.some(
      (s) => s.opensAt <= minute && minute < s.closesAt
    );
  if (isOpen(local.date, local.minute)) return local.date;
  const yesterday = addDays(local.date, -1);
  return isOpen(yesterday, local.minute + MINUTES_PER_DAY) ? yesterday : local.date;
}

// ── Slot listing (8-gate pipeline, ADR-037) ──────────────────────────────────

export function listSlotsV2(
  snapshot: BookingSnapshotV2,
  serviceDate: ServiceDate,
  partySize: number,
  channel: BookingChannel,
  now: Date,
  sectionId?: string | null,
  facts?: PipelineFacts
): Slot[] {
  const day = resolveDaySummaryV2(snapshot, serviceDate);
  const evaluate = createPipelineV2(snapshot);
  return day.services.flatMap((service) =>
    seatingMinutes(service).flatMap((minute): Slot[] => {
      const start = serviceDayInstant(serviceDate, minute, snapshot.timezone);
      if (!start) return [];
      const result = evaluate(
        { start, partySize, channel, ...(sectionId ? { sectionId } : {}) },
        now,
        facts
      );
      if (
        result.outcome === "unavailable" &&
        result.stoppedAt !== undefined &&
        result.stoppedAt < 8
      ) {
        return [];
      }
      // Online guests are never offered seatings over maxPartySize (ADR-039),
      // even when gate 8 also hits no_table.
      if (channel === "online" && result.softLimits.includes("party_size")) {
        return [];
      }
      if (result.outcome === "unavailable" && result.code === "no_table") {
        return [
          {
            start,
            serviceDate,
            minute,
            venueServiceId: service.venueServiceId,
            tables: [],
            available: false,
            reason: "no_table",
          },
        ];
      }
      const tables = freeTablesV2(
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
          ? freeCombinationsV2(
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
      const paced = !result.softLimits.includes("pacing");
      return [
        {
          start,
          serviceDate,
          minute,
          venueServiceId: service.venueServiceId,
          tables,
          ...(combos.length > 0 ? { combinations: combos, bestCombination: combos[0] } : {}),
          available: paced,
          ...(!paced ? { reason: "pacing" as const } : {}),
        },
      ];
    })
  );
}

// ── Day trace ────────────────────────────────────────────────────────────────

function toWireLayer(
  layer: LayerV2,
  config: AvailabilityConfigV2WithExpandedBlocks,
  fallbackDay: ResolvedDaySummary
): Layer {
  const finish = (kind: Layer["kind"]): Layer => ({
    kind,
    id: layer.id,
    label: layer.label,
    effect: layer.effect,
    removalResult: layer.removalResult ?? fallbackDay,
  });
  if (layer.kind === "weekly_schedule") return finish("schedule");
  if (layer.kind === "date_exception") {
    const exc = config.dateExceptions.find((e) => e.id === layer.id);
    const kind: Layer["kind"] =
      exc?.kind === "closed"
        ? "closure"
        : exc?.kind === "use_schedule"
          ? "use_schedule"
          : exc?.source === "tonight" && exc.services == null
            ? "tonight"
            : "special_hours";
    return finish(kind);
  }
  const blk = config.availabilityBlocks.find((b) => b.id === layer.id);
  return finish(blk?.source === "tonight" ? "tonight" : "closure");
}

export function traceDayV2(
  snapshot: BookingSnapshotV2,
  serviceDate: ServiceDate,
  options: TraceOptions
): DayTrace {
  const { partySize, now, window, sectionId } = options;
  const channel = options.channel ?? "online";
  const resolved = resolveDayV2(snapshot, serviceDate);
  const emptyFallback: ResolvedDaySummary = {
    serviceDate: resolved.serviceDate,
    scheduleId: null,
    services: [],
    bookingOpen: { online: true, phone: true, waitlist: true },
    closures: [],
  };
  const day: ResolvedDay = {
    serviceDate: resolved.serviceDate,
    scheduleId: resolved.scheduleId,
    services: resolved.services,
    bookingOpen: resolved.bookingOpen,
    closures: resolved.closures,
    ...(resolved.pacingCovers !== undefined ? { pacingCovers: resolved.pacingCovers } : {}),
    ...(resolved.guestMessage !== undefined ? { guestMessage: resolved.guestMessage } : {}),
    explanation: resolved.explanation.map((l) => toWireLayer(l, snapshot.config, emptyFallback)),
  };

  const evaluate = createPipelineV2(snapshot);
  const suitable =
    filterSuitableTables(snapshot.tables, partySize, sectionId).length +
    filterSuitableCombinations(snapshot.combinations, snapshot.tables, partySize, sectionId).length;

  const times = day.services.flatMap((service) =>
    seatingMinutes(service).map((minute): TracedTime => {
      const start = serviceDayInstant(serviceDate, minute, snapshot.timezone);
      const reason: TraceReason | undefined = !start
        ? { code: "nonexistent_local_time" }
        : reasonFromPipeline(
            evaluate(
              { start, partySize, channel, ...(sectionId ? { sectionId } : {}) },
              now,
              window ? { window } : {}
            ),
            day,
            channel,
            partySize,
            suitable
          );
      return {
        serviceId: service.venueServiceId,
        serviceName: service.name,
        minute,
        time: formatMinute(minute),
        startsAt: start ? start.toISOString() : null,
        outcome: reason ? "removed" : "bookable",
        ...(reason ? { reason } : {}),
      };
    })
  );
  return { day, times };
}

// ── Diff days ────────────────────────────────────────────────────────────────

const minutesOnV2 = (snapshot: BookingSnapshotV2, date: ServiceDate, o: DiffDaysOptions) =>
  new Set(
    listSlotsV2(snapshot, date, o.partySize, o.channel, o.now)
      .filter((s) => !o.bookableOnly || s.available)
      .map((s) => s.minute)
  );

const onlyIn = (a: Set<number>, b: Set<number>): number[] =>
  [...a].filter((m) => !b.has(m)).sort((x, y) => x - y);

export function diffDaysV2(
  before: BookingSnapshotV2,
  after: BookingSnapshotV2,
  dates: readonly ServiceDate[],
  options: DiffDaysOptions
): DayDiff[] {
  return dates.map((serviceDate) => {
    const was = minutesOnV2(before, serviceDate, options);
    const now = minutesOnV2(after, serviceDate, options);
    return { serviceDate, added: onlyIn(now, was), removed: onlyIn(was, now) };
  });
}

// ── Rebook offers ────────────────────────────────────────────────────────────

function timeOfDayDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % MINUTES_PER_DAY;
  return Math.min(diff, MINUTES_PER_DAY - diff);
}

interface RankedV2 {
  slot: Slot;
  distance: number;
  dayRank: number;
}

function compareRanked(a: RankedV2, b: RankedV2): number {
  return (
    a.dayRank - b.dayRank ||
    a.distance - b.distance ||
    a.slot.start.getTime() - b.slot.start.getTime()
  );
}

export function rebookOffersV2(
  snapshot: BookingSnapshotV2,
  reservation: RebookReservation,
  now: Date,
  window?: TraceWindow
): RebookResult {
  const { timezone } = snapshot;
  const originalMinute = localDateTimeOf(reservation.startTime, timezone).minute;
  const today = localDateTimeOf(now, timezone).date;
  const facts = window ? { window } : undefined;
  const isOffer = (s: Slot) =>
    s.available &&
    s.start.getTime() > now.getTime() &&
    s.start.getTime() !== reservation.startTime.getTime();

  const chosen = Array.from({ length: REBOOK_WINDOW_DAYS + 1 }, (_, i) => addDays(today, i - 1))
    .flatMap((date) => {
      const open = listSlotsV2(
        snapshot,
        date,
        reservation.partySize,
        "online",
        now,
        undefined,
        facts
      ).filter(isOffer);
      return open
        .map((slot) => ({
          slot,
          distance: timeOfDayDistance(localDateTimeOf(slot.start, timezone).minute, originalMinute),
          dayRank: 0,
        }))
        .sort(compareRanked)
        .map((ranked, dayRank) => ({ ...ranked, dayRank }));
    })
    .sort(compareRanked)
    .slice(0, MAX_REBOOK_OFFERS)
    .map((r) => r.slot)
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  return chosen.length === 0 ? { kind: "picker" } : { kind: "offers", slots: chosen };
}

// ── Still-closed-after-reopen (V2) ───────────────────────────────────────────

type ReopenTargetV2 =
  { kind: "exception"; exception: DateException } | { kind: "block"; block: AvailabilityBlock };

interface NormalizedClosureLike {
  id: string;
  targetKind: "venue" | "service" | "booking" | "tables";
  venueServiceId?: string;
  bookingTypes?: ("online" | "phone" | "waitlist")[];
  tableIds?: string[];
  sectionId?: string;
  startsOn: ServiceDate;
  endsOn: ServiceDate | null;
  repeatWeekdays: number[];
  excludedDates: Set<ServiceDate>;
  window: { version: 1; from: number; to: number } | null;
  covers(date: ServiceDate): boolean;
}

function normalizeException(e: DateException): NormalizedClosureLike | null {
  if (e.kind !== "closed" || e.deletedAt != null) return null;
  return {
    id: e.id,
    targetKind: "venue",
    startsOn: e.startsOn,
    endsOn: e.endsOn,
    repeatWeekdays: [],
    excludedDates: new Set(),
    window: null,
    covers: (date) => date >= e.startsOn && date <= e.endsOn,
  };
}

function normalizeBlock(b: AvailabilityBlock): NormalizedClosureLike | null {
  if (b.deletedAt != null) return null;
  const targetKind: NormalizedClosureLike["targetKind"] =
    b.targetKind === "channel"
      ? "booking"
      : b.targetKind === "section" || b.targetKind === "table"
        ? "tables"
        : b.targetKind;
  return {
    id: b.id,
    targetKind,
    ...(b.targetKind === "service" ? { venueServiceId: b.venueServiceId } : {}),
    ...(b.targetKind === "channel" ? { bookingTypes: [...b.channels] } : {}),
    ...(b.targetKind === "section" ? { sectionId: b.sectionId } : {}),
    ...(b.targetKind === "table" ? { tableIds: [...b.tableIds] } : {}),
    startsOn: b.startsOn,
    endsOn: b.endsOn ?? null,
    repeatWeekdays: [...b.repeatWeekdays],
    excludedDates: new Set(b.excludedDates),
    window: b.window ? { version: 1, from: b.window.from, to: b.window.to } : null,
    covers: (date) => blockCoversDate(b, date),
  };
}

function targetCoversV2(wide: NormalizedClosureLike, narrow: NormalizedClosureLike): boolean {
  if (wide.targetKind === "venue") return true;
  if (wide.targetKind !== narrow.targetKind) return false;
  switch (wide.targetKind) {
    case "service":
      return wide.venueServiceId === narrow.venueServiceId;
    case "booking":
      return (narrow.bookingTypes ?? []).every((t) => wide.bookingTypes?.includes(t));
    default:
      if (wide.sectionId && narrow.sectionId) return wide.sectionId === narrow.sectionId;
      return (narrow.tableIds ?? []).every((t) => wide.tableIds?.includes(t));
  }
}

function windowCoversV2(wide: NormalizedClosureLike, narrow: NormalizedClosureLike): boolean {
  const [w, n] = [wide.window ?? WHOLE_DAY, narrow.window ?? WHOLE_DAY];
  return w.from <= n.from && w.to >= n.to;
}

function datesOfNormalized(item: NormalizedClosureLike, from: ServiceDate): ServiceDate[] {
  const first = item.startsOn > from ? item.startsOn : from;
  const last = item.endsOn ?? addDays(first, OPEN_END_DAYS);
  const dates: ServiceDate[] = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    if (item.covers(date)) dates.push(date);
  }
  return dates;
}

function toClosedByRule(item: NormalizedClosureLike, dates: readonly ServiceDate[]): ClosedByRule {
  return {
    ruleId: item.id,
    targetKind: item.targetKind,
    ...(item.venueServiceId ? { venueServiceId: item.venueServiceId } : {}),
    ...(item.bookingTypes ? { bookingTypes: item.bookingTypes } : {}),
    startsOn: item.startsOn,
    endsOn: item.endsOn,
    repeat:
      item.repeatWeekdays.length > 0 ? { version: 1, weekdays: [...item.repeatWeekdays] } : null,
    window: item.window,
    dates: [...dates],
  };
}

/** V2 counterpart of `stillClosedAfterReopen`: what stays closed once `target` is removed. */
export function stillClosedAfterReopenV2(
  config: Pick<AvailabilityConfigV2, "dateExceptions" | "availabilityBlocks">,
  target: ReopenTargetV2,
  from: ServiceDate
): ClosureOverlap {
  const normalizedTarget =
    target.kind === "exception"
      ? normalizeException(target.exception)
      : normalizeBlock(target.block);
  if (!normalizedTarget) return { everyDate: false, by: [] };

  const others: NormalizedClosureLike[] = [
    ...config.dateExceptions
      .filter((e) => e.id !== normalizedTarget.id)
      .flatMap((e) => {
        const n = normalizeException(e);
        return n ? [n] : [];
      }),
    ...config.availabilityBlocks
      .filter((b) => b.id !== normalizedTarget.id)
      .flatMap((b) => {
        const n = normalizeBlock(b);
        return n ? [n] : [];
      }),
  ];

  const dates = datesOfNormalized(normalizedTarget, from);
  const staying = (other: NormalizedClosureLike) =>
    targetCoversV2(other, normalizedTarget) ||
    (normalizedTarget.targetKind === "venue" && other.targetKind === "service");

  const found = dates.map((date) => ({
    date,
    rules: others.filter((o) => o.covers(date) && staying(o)),
  }));
  const hits = found.filter((f) => f.rules.length > 0);
  const shut = found.filter((f) =>
    f.rules.some((o) => targetCoversV2(o, normalizedTarget) && windowCoversV2(o, normalizedTarget))
  );
  const ruleMap = new Map(hits.flatMap((f) => f.rules.map((r) => [r.id, r] as const)));
  return {
    everyDate: dates.length > 0 && shut.length === dates.length,
    by: [...ruleMap.values()].map((item) =>
      toClosedByRule(
        item,
        hits.filter((f) => f.rules.some((r) => r.id === item.id)).map((f) => f.date)
      )
    ),
  };
}
