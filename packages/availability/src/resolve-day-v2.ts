import type {
  AvailabilityConfigV2,
  DateException,
  DateExceptionServiceV2,
  VenueService,
  WeeklySchedule,
  WeeklyScheduleService,
} from "@mbe/types";
import { addDays, weekdayIndexOf } from "./civil-date.js";
import type { ExpandedAvailabilityBlock } from "./expand-section-blocks.js";
import { formatMinute } from "./format-minute.js";
import { localDateTimeOf, serviceDayInstant } from "./instant.js";
import { hoursOf } from "./layer-detail.js";
import { GATES, type GateId, type ReasonCode, type SoftCode } from "./pipeline/reason-codes.js";
import type {
  GateFacts,
  GateStep,
  PipelineFacts,
  PipelineResult,
  SlotPipelineEvaluation,
} from "./pipeline/run-pipeline.js";
import {
  checkTableConflict,
  estimateDurationForService,
  filterSuitableTables,
  pacingRefusal,
  type ConflictBuffer,
  type EngineSettings,
  type HoldSlim,
  type ReservationSlim,
} from "./slot-rules.js";
import {
  closesSeating,
  containing,
  filterSuitableCombinations,
  isSeatingMinute,
  keptThroughClosureWith,
  owningServiceDayWith,
  selectBestCombination,
  type BookingRequest,
  type EngineTable,
  type EngineTableCombination,
  type ResolvedCombinationMatch,
} from "./slots.js";
import {
  MINUTES_PER_DAY,
  WHOLE_DAY,
  hoursEffect as formatHoursEffect,
  type BookingOpen,
  type ResolvedClosure,
  type ResolvedDaySummary,
  type ResolvedService,
  type ServiceDate,
} from "./types.js";
import { blockCoversDate, intervalStrictlyContains } from "./validate-config-v2.js";

/** A layer's hours, as data and in words. */
const hoursLayer = (services: readonly LayerServiceHours[]) => ({
  effect: formatHoursEffect(services, formatMinute),
  services: services.map(({ name, opensAt, closesAt }) => ({ name, opensAt, closesAt })),
});

/**
 * Pure V2 day resolver and 8-gate pipeline (ADR-041).
 *
 * Resolves the three folded concepts:
 *   1. `WeeklySchedule` + `WeeklyScheduleService` (explicit per-weekday rows)
 *   2. Laminar `DateException` (narrowest enclosing interval wins; `services: null`
 *      on `different_hours` inherits baseline services and applies `pacingCap` /
 *      `bookingOpensAt`)
 *   3. `AvailabilityBlock` (`venue` | `service` | `channel` | `section` | `table`)
 *
 * Returns `ResolvedDaySummaryV2` (extending `ResolvedDaySummary`) so downstream
 * slot/capacity helpers consume V1 and V2 days uniformly.
 */

const MS_PER_MINUTE = 60_000;
const ALL_OPEN: BookingOpen = { online: true, phone: true, waitlist: true };

export type AvailabilityConfigV2WithExpandedBlocks = Omit<
  AvailabilityConfigV2,
  "availabilityBlocks"
> & {
  availabilityBlocks: readonly ExpandedAvailabilityBlock[];
};

export interface AvailabilitySnapshotV2 {
  timezone: string;
  config: AvailabilityConfigV2WithExpandedBlocks;
  /** Optional live section → tableIds membership used if section blocks were not pre-expanded. */
  sectionMembership?: ReadonlyMap<string, readonly string[]>;
}

export interface BookingSnapshotV2 extends AvailabilitySnapshotV2 {
  tables: EngineTable[];
  combinations?: readonly EngineTableCombination[];
  reservations: ReservationSlim[];
  holds: HoldSlim[];
  settings: EngineSettings | null;
}

export type LayerKindV2 = "weekly_schedule" | "date_exception" | "availability_block";

export type LayerServiceHours = Pick<ResolvedService, "name" | "opensAt" | "closesAt">;

export interface LayerV2 {
  kind: LayerKindV2;
  id: string;
  label: string;
  effect: string;
  /** The schedule or service `label` names, for a screen that writes its own words. */
  subject?: string;
  /** The hours `effect` lists, when it lists hours. */
  services?: readonly LayerServiceHours[];
  removalResult?: ResolvedDaySummaryV2;
}

export interface ResolvedDaySummaryV2 extends ResolvedDaySummary {
  /** ID of the winning live `DateException`, if any. */
  exceptionId?: string | null;
  /** #10481 release schedule (UTC ISO instant) from the winning exception chain, if set. */
  bookingOpensAt?: string;
}

export interface ResolvedDayV2 extends ResolvedDaySummaryV2 {
  explanation: LayerV2[];
}

function toResolvedServiceV2(
  row: WeeklyScheduleService | DateExceptionServiceV2,
  venueService: VenueService
): ResolvedService {
  return {
    venueServiceId: row.venueServiceId,
    name: venueService.name,
    opensAt: row.opensAt,
    lastSeatingAt: row.lastSeatingAt,
    closesAt: row.closesAt,
    seating: row.seating,
    bookingTypes: row.bookingTypes,
    ...(row.rules?.pacing ? { pacing: row.rules.pacing } : {}),
    ...(row.rules?.bufferMinutes ? { bufferMinutes: row.rules.bufferMinutes } : {}),
    ...(row.rules?.partyRange ? { partyRange: row.rules.partyRange } : {}),
    ...(row.rules?.durationRules?.length ? { durationRules: row.rules.durationRules } : {}),
  };
}

function liveServicesV2(
  rows: readonly (WeeklyScheduleService | DateExceptionServiceV2)[],
  venueServices: ReadonlyMap<string, VenueService>
): ResolvedService[] {
  return rows
    .flatMap((row) => {
      const vs = venueServices.get(row.venueServiceId);
      return vs ? [toResolvedServiceV2(row, vs)] : [];
    })
    .sort((a, b) => a.opensAt - b.opensAt);
}

function exceptionCoversDate(exc: DateException, serviceDate: ServiceDate): boolean {
  if (exc.deletedAt != null) return false;
  if (exc.source === "tonight" || exc.expiresAt != null) {
    return exc.startsOn === serviceDate;
  }
  return exc.startsOn <= serviceDate && (exc.endsOn == null || serviceDate <= exc.endsOn);
}

/** Sort covering exceptions narrowest-first (laminar total order; deterministic fallback). */
function sortNarrowestFirst(exceptions: readonly DateException[]): DateException[] {
  const indexed = exceptions.map((exc, idx) => ({ exc, idx }));
  indexed.sort((a, b) => {
    if (intervalStrictlyContains(b.exc, a.exc)) return -1;
    if (intervalStrictlyContains(a.exc, b.exc)) return 1;
    // Fallback if unvalidated config contains equal/crossing spans: bounded before open-ended,
    // later startsOn, earlier endsOn, then later in array.
    const aOpen = a.exc.endsOn == null ? 1 : 0;
    const bOpen = b.exc.endsOn == null ? 1 : 0;
    if (aOpen !== bOpen) return aOpen - bOpen;
    if (a.exc.startsOn !== b.exc.startsOn) return a.exc.startsOn > b.exc.startsOn ? -1 : 1;
    if (a.exc.endsOn != null && b.exc.endsOn != null && a.exc.endsOn !== b.exc.endsOn) {
      return a.exc.endsOn < b.exc.endsOn ? -1 : 1;
    }
    return b.idx - a.idx;
  });
  return indexed.map((x) => x.exc);
}

interface ExceptionResolution {
  scheduleId: string | null;
  services: ResolvedService[];
  closures: ResolvedClosure[];
  pacingCovers?: number;
  bookingOpensAt?: string;
  nonTonightGuestMessage?: string;
  tonightGuestMessage?: string;
  exceptionId: string | null;
  winningException?: DateException;
}

function resolveExceptionChain(
  chain: readonly DateException[],
  defaultSchedule: WeeklySchedule | null,
  liveSchedules: ReadonlyMap<string, WeeklySchedule>,
  servicesOf: (scheduleId: string | null) => ResolvedService[],
  liveVenueServices: ReadonlyMap<string, VenueService>
): ExceptionResolution {
  const head = chain[0];
  if (!head) {
    const scheduleId = defaultSchedule?.id ?? null;
    return {
      scheduleId,
      services: servicesOf(scheduleId),
      closures: [],
      exceptionId: null,
    };
  }
  const rest = chain.slice(1);
  const isTonight = head.source === "tonight";
  const headMsg = head.guestMessage ? head.guestMessage : undefined;

  if (head.kind === "closed") {
    return {
      scheduleId: null,
      services: [],
      closures: [{ ruleId: head.id, targetKind: "venue", from: WHOLE_DAY.from, to: WHOLE_DAY.to }],
      ...(headMsg && !isTonight ? { nonTonightGuestMessage: headMsg } : {}),
      ...(headMsg && isTonight ? { tonightGuestMessage: headMsg } : {}),
      exceptionId: head.id,
      winningException: head,
    };
  }

  if (head.kind === "use_schedule") {
    if (!liveSchedules.has(head.scheduleId)) {
      return resolveExceptionChain(
        rest,
        defaultSchedule,
        liveSchedules,
        servicesOf,
        liveVenueServices
      );
    }
    return {
      scheduleId: head.scheduleId,
      services: servicesOf(head.scheduleId),
      closures: [],
      ...(head.bookingOpensAt ? { bookingOpensAt: head.bookingOpensAt } : {}),
      ...(headMsg && !isTonight ? { nonTonightGuestMessage: headMsg } : {}),
      ...(headMsg && isTonight ? { tonightGuestMessage: headMsg } : {}),
      exceptionId: head.id,
      winningException: head,
    };
  }

  // kind === "different_hours"
  if (head.services != null) {
    return {
      scheduleId: null,
      services: liveServicesV2(head.services.services, liveVenueServices),
      closures: [],
      ...(head.pacingCap != null ? { pacingCovers: head.pacingCap } : {}),
      ...(head.bookingOpensAt ? { bookingOpensAt: head.bookingOpensAt } : {}),
      ...(headMsg && !isTonight ? { nonTonightGuestMessage: headMsg } : {}),
      ...(headMsg && isTonight ? { tonightGuestMessage: headMsg } : {}),
      exceptionId: head.id,
      winningException: head,
    };
  }

  // Metadata-only different_hours (`services == null`): inherit services from outer chain.
  const outer = resolveExceptionChain(
    rest,
    defaultSchedule,
    liveSchedules,
    servicesOf,
    liveVenueServices
  );
  const pacingCovers =
    head.pacingCap != null
      ? Math.min(outer.pacingCovers ?? Infinity, head.pacingCap)
      : outer.pacingCovers;
  const bookingOpensAt = head.bookingOpensAt ?? outer.bookingOpensAt;
  const nonTonightGuestMessage = !isTonight
    ? (headMsg ?? outer.nonTonightGuestMessage)
    : outer.nonTonightGuestMessage;
  const tonightGuestMessage = isTonight
    ? (headMsg ?? outer.tonightGuestMessage)
    : outer.tonightGuestMessage;

  return {
    scheduleId: outer.scheduleId,
    services: outer.services,
    closures: outer.closures,
    ...(pacingCovers !== undefined ? { pacingCovers } : {}),
    ...(bookingOpensAt !== undefined ? { bookingOpensAt } : {}),
    ...(nonTonightGuestMessage !== undefined ? { nonTonightGuestMessage } : {}),
    ...(tonightGuestMessage !== undefined ? { tonightGuestMessage } : {}),
    exceptionId: head.id,
    winningException: head,
  };
}

function resolveBlockTableIds(
  block: ExpandedAvailabilityBlock,
  joinMap: ReadonlyMap<string, readonly string[]>,
  sectionMembership?: ReadonlyMap<string, readonly string[]>
): string[] {
  if (block.targetKind === "section") {
    if (block.tableIds !== undefined) return [...block.tableIds];
    return [...(sectionMembership?.get(block.sectionId) ?? [])];
  }
  if (block.targetKind === "table") {
    const joined = joinMap.get(block.id);
    if (!joined || joined.length === 0) return [...block.tableIds];
    return [...new Set([...block.tableIds, ...joined])];
  }
  return [];
}

function closureFromBlock(
  block: ExpandedAvailabilityBlock,
  joinMap: ReadonlyMap<string, readonly string[]>,
  sectionMembership?: ReadonlyMap<string, readonly string[]>
): ResolvedClosure {
  const band = block.window ?? WHOLE_DAY;
  switch (block.targetKind) {
    case "venue":
      return { ruleId: block.id, targetKind: "venue", from: band.from, to: band.to };
    case "service":
      return {
        ruleId: block.id,
        targetKind: "service",
        venueServiceId: block.venueServiceId,
        from: band.from,
        to: band.to,
      };
    case "channel":
      return {
        ruleId: block.id,
        targetKind: "booking",
        bookingTypes: [...block.channels],
        from: band.from,
        to: band.to,
      };
    case "section":
      return {
        ruleId: block.id,
        targetKind: "tables",
        sectionId: block.sectionId,
        tableIds: resolveBlockTableIds(block, joinMap, sectionMembership),
        from: band.from,
        to: band.to,
      };
    case "table":
      return {
        ruleId: block.id,
        targetKind: "tables",
        tableIds: resolveBlockTableIds(block, joinMap, sectionMembership),
        from: band.from,
        to: band.to,
      };
  }
}

function closeChannels(
  open: BookingOpen,
  channels: readonly ("online" | "phone" | "waitlist")[]
): BookingOpen {
  return {
    online: open.online && !channels.includes("online"),
    phone: open.phone && !channels.includes("phone"),
    waitlist: open.waitlist && !channels.includes("waitlist"),
  };
}

function applyBlock(
  day: ResolvedDaySummaryV2,
  block: ExpandedAvailabilityBlock,
  joinMap: ReadonlyMap<string, readonly string[]>,
  sectionMembership?: ReadonlyMap<string, readonly string[]>
): ResolvedDaySummaryV2 {
  const closures = [...day.closures, closureFromBlock(block, joinMap, sectionMembership)];
  const withMsg = (d: ResolvedDaySummaryV2): ResolvedDaySummaryV2 =>
    block.guestMessage ? { ...d, guestMessage: block.guestMessage } : d;

  // Windowed blocks record their closure band without removing services or channel flags.
  if (block.window != null) {
    return withMsg({ ...day, closures });
  }

  // Whole-day blocks (`window == null`):
  switch (block.targetKind) {
    case "venue":
      return withMsg({ ...day, closures, services: [] });
    case "service": {
      // The service leaves `services`, so its closure carries the hours it would have run (#14524).
      const gone = day.services.find((s) => s.venueServiceId === block.venueServiceId);
      const closure = closureFromBlock(block, joinMap, sectionMembership);
      return withMsg({
        ...day,
        closures: [
          ...day.closures,
          gone ? { ...closure, from: gone.opensAt, to: gone.closesAt } : closure,
        ],
        services: day.services.filter((s) => s.venueServiceId !== block.venueServiceId),
      });
    }
    case "channel":
      return withMsg({
        ...day,
        closures,
        bookingOpen: closeChannels(day.bookingOpen, block.channels),
      });
    case "section":
    case "table":
      return withMsg({ ...day, closures });
  }
}

function buildBlockTableJoinMap(
  config: AvailabilityConfigV2WithExpandedBlocks
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const row of config.availabilityBlockTables) {
    const list = map.get(row.blockId) ?? [];
    list.push(row.tableId);
    map.set(row.blockId, list);
  }
  return map;
}

function blockLabel(block: ExpandedAvailabilityBlock, service: string | undefined): string {
  switch (block.targetKind) {
    case "venue":
      return block.source === "tonight" ? "Tonight venue block" : "Closed";
    case "service":
      return `${service ?? "Service"} closed`;
    case "channel":
      return `${block.channels.join(", ")} booking closed`;
    case "section":
      return "Section blocked";
    case "table":
      return "Tables blocked";
  }
}

function blockEffect(block: ExpandedAvailabilityBlock): string {
  return block.window
    ? `${formatMinute(block.window.from)} – ${formatMinute(block.window.to)}`
    : "All day";
}

interface InternalResolutionV2 {
  day: ResolvedDaySummaryV2;
  layers: Omit<LayerV2, "removalResult">[];
}

interface IndexedSnapshotV2 {
  liveVenueServices: ReadonlyMap<string, VenueService>;
  liveSchedules: ReadonlyMap<string, WeeklySchedule>;
  defaultSchedule: WeeklySchedule | null;
  servicesByScheduleAndWeekday: ReadonlyMap<string, (ResolvedService[] | undefined)[]>;
  liveExceptions: readonly DateException[];
  nonTonightBlocks: readonly ExpandedAvailabilityBlock[];
  tonightBlocks: readonly ExpandedAvailabilityBlock[];
  joinMap: ReadonlyMap<string, readonly string[]>;
  sectionMembership?: ReadonlyMap<string, readonly string[]>;
}

const EMPTY_SERVICES: ResolvedService[] = [];

function indexSnapshotV2(snapshot: AvailabilitySnapshotV2): IndexedSnapshotV2 {
  const { config, sectionMembership } = snapshot;
  const liveVenueServices = new Map(
    config.venueServices.filter((v) => !v.archivedAt).map((v) => [v.id, v])
  );
  const liveSchedules = new Map(
    config.weeklySchedules.filter((s) => !s.archivedAt).map((s) => [s.id, s])
  );
  const defaultSchedule = [...liveSchedules.values()].find((s) => s.isDefault) ?? null;

  const grouped = new Map<string, (WeeklyScheduleService[] | undefined)[]>();
  for (const row of config.weeklyScheduleServices) {
    if (!liveSchedules.has(row.weeklyScheduleId) || !liveVenueServices.has(row.venueServiceId)) {
      continue;
    }
    let byDay = grouped.get(row.weeklyScheduleId);
    if (!byDay) {
      byDay = new Array<WeeklyScheduleService[] | undefined>(7);
      grouped.set(row.weeklyScheduleId, byDay);
    }
    const list = byDay[row.weekday];
    if (list) list.push(row);
    else byDay[row.weekday] = [row];
  }
  const servicesByScheduleAndWeekday = new Map<string, (ResolvedService[] | undefined)[]>();
  for (const [scheduleId, byDay] of grouped.entries()) {
    const resolved = new Array<ResolvedService[] | undefined>(7);
    for (let wd = 0; wd < 7; wd += 1) {
      const rows = byDay[wd];
      if (rows) resolved[wd] = liveServicesV2(rows, liveVenueServices);
    }
    servicesByScheduleAndWeekday.set(scheduleId, resolved);
  }

  const liveExceptions = config.dateExceptions.filter((e) => e.deletedAt == null);
  const nonTonightBlocks: ExpandedAvailabilityBlock[] = [];
  const tonightBlocks: ExpandedAvailabilityBlock[] = [];
  for (const b of config.availabilityBlocks) {
    if (b.deletedAt != null) continue;
    if (b.source === "tonight") tonightBlocks.push(b);
    else nonTonightBlocks.push(b);
  }
  const joinMap = buildBlockTableJoinMap(config);

  return {
    liveVenueServices,
    liveSchedules,
    defaultSchedule,
    servicesByScheduleAndWeekday,
    liveExceptions,
    nonTonightBlocks,
    tonightBlocks,
    joinMap,
    sectionMembership,
  };
}

function resolveIndexedV2(
  indexed: IndexedSnapshotV2,
  serviceDate: ServiceDate,
  buildLayers: boolean
): InternalResolutionV2 {
  const weekday = weekdayIndexOf(serviceDate);
  const servicesOf = (scheduleId: string | null): ResolvedService[] => {
    if (scheduleId == null) return EMPTY_SERVICES;
    return indexed.servicesByScheduleAndWeekday.get(scheduleId)?.[weekday] ?? EMPTY_SERVICES;
  };

  let covering: DateException[] | undefined;
  const liveExceptions = indexed.liveExceptions;
  for (let i = 0; i < liveExceptions.length; i += 1) {
    const e = liveExceptions[i]!;
    if (exceptionCoversDate(e, serviceDate)) {
      if (!covering) covering = [e];
      else covering.push(e);
    }
  }
  const coveringExceptions = covering
    ? covering.length > 1
      ? sortNarrowestFirst(covering)
      : covering
    : [];
  const excRes = resolveExceptionChain(
    coveringExceptions,
    indexed.defaultSchedule,
    indexed.liveSchedules,
    servicesOf,
    indexed.liveVenueServices
  );

  let day: ResolvedDaySummaryV2 = {
    serviceDate,
    scheduleId: excRes.scheduleId,
    services: excRes.services,
    closures: excRes.closures,
    bookingOpen: ALL_OPEN,
    exceptionId: excRes.exceptionId,
    ...(excRes.pacingCovers !== undefined ? { pacingCovers: excRes.pacingCovers } : {}),
    ...(excRes.bookingOpensAt !== undefined ? { bookingOpensAt: excRes.bookingOpensAt } : {}),
    ...(excRes.nonTonightGuestMessage !== undefined
      ? { guestMessage: excRes.nonTonightGuestMessage }
      : {}),
  };

  if (!buildLayers) {
    const nonTonightBlocks = indexed.nonTonightBlocks;
    for (let i = 0; i < nonTonightBlocks.length; i += 1) {
      const b = nonTonightBlocks[i]!;
      if (blockCoversDate(b, serviceDate)) {
        day = applyBlock(day, b, indexed.joinMap, indexed.sectionMembership);
      }
    }
    if (excRes.tonightGuestMessage !== undefined) {
      day = { ...day, guestMessage: excRes.tonightGuestMessage };
    }
    const tonightBlocks = indexed.tonightBlocks;
    for (let i = 0; i < tonightBlocks.length; i += 1) {
      const b = tonightBlocks[i]!;
      if (blockCoversDate(b, serviceDate)) {
        day = applyBlock(day, b, indexed.joinMap, indexed.sectionMembership);
      }
    }
    return { day, layers: [] };
  }

  const activeNonTonight: ExpandedAvailabilityBlock[] = [];
  for (const b of indexed.nonTonightBlocks) {
    if (blockCoversDate(b, serviceDate)) activeNonTonight.push(b);
  }
  const activeTonight: ExpandedAvailabilityBlock[] = [];
  for (const b of indexed.tonightBlocks) {
    if (blockCoversDate(b, serviceDate)) activeTonight.push(b);
  }

  for (const block of activeNonTonight) {
    day = applyBlock(day, block, indexed.joinMap, indexed.sectionMembership);
  }
  if (excRes.tonightGuestMessage !== undefined) {
    day = { ...day, guestMessage: excRes.tonightGuestMessage };
  }
  for (const block of activeTonight) {
    day = applyBlock(day, block, indexed.joinMap, indexed.sectionMembership);
  }

  const layers: Omit<LayerV2, "removalResult">[] = [];
  if (indexed.defaultSchedule) {
    const defServices = servicesOf(indexed.defaultSchedule.id);
    layers.push({
      kind: "weekly_schedule",
      id: indexed.defaultSchedule.id,
      label: indexed.defaultSchedule.name,
      subject: indexed.defaultSchedule.name,
      ...hoursLayer(hoursOf(defServices)),
    });
  }
  if (excRes.winningException) {
    const e = excRes.winningException;
    const borrowed =
      e.kind === "use_schedule" ? indexed.liveSchedules.get(e.scheduleId)?.name : undefined;
    const label =
      e.kind === "closed"
        ? "Closed"
        : e.kind === "use_schedule"
          ? `Use ${borrowed ?? "Schedule"}`
          : e.pacingCap != null && e.services == null
            ? "Tonight pacing"
            : "Different hours";
    const outcome =
      e.kind === "closed"
        ? { effect: "All day" }
        : e.kind === "different_hours" && e.pacingCap != null && e.services == null
          ? { effect: `Pacing ${e.pacingCap} ${e.pacingCap === 1 ? "cover" : "covers"}` }
          : hoursLayer(hoursOf(excRes.services));
    layers.push({
      kind: "date_exception",
      id: e.id,
      label,
      ...(borrowed === undefined ? {} : { subject: borrowed }),
      ...outcome,
    });
  }
  for (const block of [...activeNonTonight, ...activeTonight]) {
    const service =
      block.targetKind === "service"
        ? indexed.liveVenueServices.get(block.venueServiceId)?.name
        : undefined;
    layers.push({
      kind: "availability_block",
      id: block.id,
      label: blockLabel(block, service),
      ...(service === undefined ? {} : { subject: service }),
      effect: blockEffect(block),
    });
  }

  return { day, layers };
}

/** Pre-indexed resolver for fast multi-day scans (e.g. 368-day equality checks). */
export function createDayResolverV2(
  snapshot: AvailabilitySnapshotV2
): (serviceDate: ServiceDate) => ResolvedDaySummaryV2 {
  const indexed = indexSnapshotV2(snapshot);
  return (serviceDate) => resolveIndexedV2(indexed, serviceDate, false).day;
}

/** Fast day summary resolution (no `removalResult` recomputation). */
export function resolveDaySummaryV2(
  snapshot: AvailabilitySnapshotV2,
  serviceDate: ServiceDate
): ResolvedDaySummaryV2 {
  return resolveIndexedV2(indexSnapshotV2(snapshot), serviceDate, false).day;
}

function withoutRowV2(snapshot: AvailabilitySnapshotV2, id: string): AvailabilitySnapshotV2 {
  return {
    ...snapshot,
    config: {
      ...snapshot.config,
      dateExceptions: snapshot.config.dateExceptions.filter((e) => e.id !== id),
      availabilityBlocks: snapshot.config.availabilityBlocks.filter((b) => b.id !== id),
    },
  };
}

/** Full V2 day resolution with "Why this day" explanation layers. */
export function resolveDayV2(
  snapshot: AvailabilitySnapshotV2,
  serviceDate: ServiceDate
): ResolvedDayV2 {
  const { day, layers } = resolveIndexedV2(indexSnapshotV2(snapshot), serviceDate, true);
  return {
    ...day,
    explanation: layers.map((layer) => ({
      ...layer,
      ...(layer.kind !== "weekly_schedule"
        ? { removalResult: resolveDaySummaryV2(withoutRowV2(snapshot, layer.id), serviceDate) }
        : {}),
    })),
  };
}

// ── Planned day, service-day ownership, buffers & 8-gate pipeline (V2) ──────

/** The snapshot as planned, before closures/blocks and Tonight pacing/meta changes. */
function plannedSnapshotV2(snapshot: AvailabilitySnapshotV2): AvailabilitySnapshotV2 {
  const dateExceptions: DateException[] = snapshot.config.dateExceptions.flatMap(
    (e): DateException[] => {
      if (e.deletedAt != null) return [];
      if (e.kind === "closed") return [];
      if (e.kind === "different_hours") {
        if (e.services == null && e.source === "tonight") return [];
        return [{ ...e, pacingCap: null }];
      }
      return [e];
    }
  );
  return {
    ...snapshot,
    config: {
      ...snapshot.config,
      dateExceptions,
      availabilityBlocks: [],
    },
  };
}

/** The day as planned, before closures/blocks and Tonight changes. */
export function plannedDayV2(
  snapshot: AvailabilitySnapshotV2,
  serviceDate: ServiceDate
): ResolvedDaySummaryV2 {
  return resolveDaySummaryV2(plannedSnapshotV2(snapshot), serviceDate);
}

/** The service day that owns an instant in V2 (own date, or previous day for past-midnight service). */
export function owningServiceDayV2(snapshot: AvailabilitySnapshotV2, start: Date) {
  const local = localDateTimeOf(start, snapshot.timezone);
  const candidates = [
    { serviceDate: local.date, minute: local.minute },
    { serviceDate: addDays(local.date, -1), minute: local.minute + MINUTES_PER_DAY },
  ];
  return candidates.flatMap(({ serviceDate, minute }) => {
    const planned = plannedDayV2(snapshot, serviceDate).services.find(containing(minute));
    return planned ? [{ serviceDate, minute, planned }] : [];
  })[0];
}

export function owningServiceDateV2(
  snapshot: AvailabilitySnapshotV2,
  start: Date
): ServiceDate | undefined {
  return owningServiceDayV2(snapshot, start)?.serviceDate;
}

/** How long a party starting at `start` stays, by the turn times of the service it falls in. */
export function turnMinutesAtV2(
  snapshot: AvailabilitySnapshotV2 & Pick<BookingSnapshotV2, "settings">,
  start: Date,
  partySize: number
): number {
  const owner = owningServiceDayV2(snapshot, start);
  const service = owner
    ? resolveDaySummaryV2(snapshot, owner.serviceDate).services.find(containing(owner.minute))
    : undefined;
  return estimateDurationForService(partySize, snapshot.settings, service);
}

const EMPTY_BLOCKED_V2: ReadonlySet<string> = new Set();

/**
 * Tables closed on `day`: at `minute`, or with `endMinute` at any point of a booking that runs
 * from one to the other. Section blocks must already be expanded (`expandSectionBlocks`).
 */
export function blockedTablesFromDay(
  day: ResolvedDaySummary,
  minute: number,
  endMinute?: number
): ReadonlySet<string> {
  if (day.closures.length === 0) return EMPTY_BLOCKED_V2;
  let blocked: Set<string> | undefined;
  for (let i = 0; i < day.closures.length; i += 1) {
    const b = day.closures[i]!;
    const hits =
      endMinute !== undefined && endMinute > minute
        ? b.from < endMinute && minute < b.to
        : b.from <= minute && minute < b.to;
    if (b.targetKind === "tables" && hits && b.tableIds) {
      blocked ??= new Set();
      for (let j = 0; j < b.tableIds.length; j += 1) {
        blocked.add(b.tableIds[j]!);
      }
    }
  }
  return blocked ?? EMPTY_BLOCKED_V2;
}

export function blockedTableIdsAtV2(snapshot: AvailabilitySnapshotV2, start: Date): Set<string> {
  const owner = owningServiceDayV2(snapshot, start);
  if (!owner) return new Set();
  return new Set(
    blockedTablesFromDay(resolveDaySummaryV2(snapshot, owner.serviceDate), owner.minute)
  );
}

function hasAnyBufferV2(config: AvailabilityConfigV2WithExpandedBlocks): boolean {
  if (config.weeklyScheduleServices.some((s) => (s.rules?.bufferMinutes ?? 0) > 0)) return true;
  return config.dateExceptions.some(
    (e) =>
      !e.deletedAt &&
      e.kind === "different_hours" &&
      e.services != null &&
      e.services.services.some((s) => (s.rules?.bufferMinutes ?? 0) > 0)
  );
}

function conflictBufferForV2(
  snapshot: AvailabilitySnapshotV2,
  service: ResolvedService | undefined
): ConflictBuffer | undefined {
  if (!hasAnyBufferV2(snapshot.config)) return undefined;
  const cache = new Map<number, number>();
  return {
    forNew: service?.bufferMinutes ?? 0,
    forExisting: (startTime) => {
      const key = startTime.getTime();
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const minutes = owningServiceDayV2(snapshot, startTime)?.planned.bufferMinutes ?? 0;
      cache.set(key, minutes);
      return minutes;
    },
  };
}

export function conflictBufferAtV2(
  snapshot: AvailabilitySnapshotV2,
  start: Date
): ConflictBuffer | undefined {
  return conflictBufferForV2(snapshot, owningServiceDayV2(snapshot, start)?.planned);
}

function bookingEndMinute(
  snapshot: BookingSnapshotV2,
  day: ResolvedDaySummary,
  minute: number,
  partySize: number,
  start: Date,
  requestedEnd?: Date
): number {
  if (requestedEnd) {
    return minute + (requestedEnd.getTime() - start.getTime()) / MS_PER_MINUTE;
  }
  const service = day.services.find(containing(minute));
  return minute + estimateDurationForService(partySize, snapshot.settings, service);
}

function freeTablesV2(
  snapshot: BookingSnapshotV2,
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
  const hasTableClosure = day.closures.some((b) => b.targetKind === "tables");
  const endMinute = hasTableClosure
    ? bookingEndMinute(snapshot, day, minute, partySize, start, requestedEnd)
    : undefined;
  const blocked = blockedTablesFromDay(day, minute, endMinute);
  const hasBookings = snapshot.reservations.length > 0 || snapshot.holds.length > 0;
  if (!hasBookings) {
    return blocked.size === 0 ? suitable : suitable.filter((t) => !blocked.has(t.id));
  }
  const service = day.services.find(containing(minute));
  const end =
    requestedEnd ??
    new Date(
      start.getTime() +
        estimateDurationForService(partySize, snapshot.settings, service) * MS_PER_MINUTE
    );
  const buffer = skipBuffer ? undefined : conflictBufferForV2(snapshot, service);
  return suitable.filter(
    (t) =>
      !blocked.has(t.id) &&
      !checkTableConflict(t.id, start, end, snapshot.reservations, snapshot.holds, now, buffer)
  );
}

export function freeCombinationsV2(
  snapshot: BookingSnapshotV2,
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
  const hasTableClosure = day.closures.some((b) => b.targetKind === "tables");
  const endMinute = hasTableClosure
    ? bookingEndMinute(snapshot, day, minute, partySize, start, requestedEnd)
    : undefined;
  const blocked = blockedTablesFromDay(day, minute, endMinute);
  const hasBookings = snapshot.reservations.length > 0 || snapshot.holds.length > 0;
  const service = hasBookings ? day.services.find(containing(minute)) : undefined;
  const end = hasBookings
    ? (requestedEnd ??
      new Date(
        start.getTime() +
          estimateDurationForService(partySize, snapshot.settings, service) * MS_PER_MINUTE
      ))
    : start;
  const buffer = !hasBookings || skipBuffer ? undefined : conflictBufferForV2(snapshot, service);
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

function evaluateSlotTablesV2(
  snapshot: BookingSnapshotV2,
  day: ResolvedDaySummary,
  minute: number,
  request: BookingRequest,
  now: Date
): { issue: string | null; tables: EngineTable[]; combinations: ResolvedCombinationMatch[] } {
  const sectionId = request.sectionId ?? undefined;
  const hasTableClosure = day.closures.some((b) => b.targetKind === "tables");
  const endMinute = hasTableClosure
    ? bookingEndMinute(snapshot, day, minute, request.partySize, request.start, request.end)
    : undefined;
  if (request.combinationId !== undefined) {
    const combo = snapshot.combinations?.find((c) => c.id === request.combinationId);
    if (!combo) return { issue: "table_unavailable", tables: [], combinations: [] };
    if (
      filterSuitableCombinations([combo], snapshot.tables, request.partySize, sectionId).length ===
      0
    ) {
      return { issue: "table_unavailable", tables: [], combinations: [] };
    }
    const blocked = blockedTablesFromDay(day, minute, endMinute);
    if (combo.tableIds.some((id) => blocked.has(id))) {
      return { issue: "table_blocked", tables: [], combinations: [] };
    }
    const freeCombos = freeCombinationsV2(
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

  const free = freeTablesV2(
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
    const freeCombos = freeCombinationsV2(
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
  if (blockedTablesFromDay(day, minute, endMinute).has(request.tableId)) {
    return { issue: "table_blocked", tables: free, combinations: [] };
  }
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

type GateOutcome = Omit<GateStep, "gate" | "index">;

interface PipelineContextV2 {
  snapshot: BookingSnapshotV2;
  request: BookingRequest;
  now: Date;
  facts: PipelineFacts;
  serviceDate: ServiceDate;
  minute: number;
  day: ResolvedDaySummaryV2;
  kept: boolean;
  plannedServiceId: string | undefined;
  service: ResolvedService | undefined;
  capacityTables?: { tables: EngineTable[]; combinations: ResolvedCombinationMatch[] };
}

const pass = (facts: GateFacts = {}): GateOutcome => ({ status: "pass", facts });
const stop = (code: ReasonCode, facts: GateFacts = {}): GateOutcome => ({
  status: "stop",
  code,
  facts,
});
const soft = (code: SoftCode, facts: GateFacts = {}): GateOutcome => ({
  status: "soft",
  code,
  facts,
});
const skip = (skipped: string, facts: GateFacts = {}): GateOutcome => ({
  status: "skipped",
  skipped,
  facts,
});

function wholeDayClosure(day: ResolvedDaySummary): ResolvedClosure | undefined {
  return day.closures.find(
    (b) =>
      b.targetKind === "venue" &&
      day.services.every((s) => b.from <= s.opensAt && s.closesAt <= b.to)
  );
}

const RUN_V2: Record<GateId, (context: PipelineContextV2) => GateOutcome> = {
  venue_gate({ day, request }) {
    const facts = { channel: request.channel };
    return day.bookingOpen[request.channel] ? pass(facts) : stop("booking_off", facts);
  },
  booking_window({ request, facts, snapshot, day, now }) {
    if (request.channel === "phone") return skip("phone_channel");
    if (day.bookingOpensAt) {
      const opensAtMs = Date.parse(day.bookingOpensAt);
      if (!Number.isNaN(opensAtMs) && now.getTime() < opensAtMs) {
        return stop("not_released", { bookingOpensAt: day.bookingOpensAt });
      }
    }
    const window = facts.window;
    if (!window) return skip("not_supplied");
    const detail = {
      earliest: window.earliest.toISOString(),
      latestLocalDate: window.latestLocalDate,
    };
    if (request.start < window.earliest) return stop("too_soon", detail);
    const localDate = localDateTimeOf(request.start, snapshot.timezone).date;
    if (window.latestLocalDate !== null && localDate > window.latestLocalDate) {
      return stop("too_far", detail);
    }
    return pass(detail);
  },
  resolve_day({ day, kept }) {
    const facts = { scheduleId: day.scheduleId, services: day.services.length };
    if (day.services.length === 0) return stop("closed", facts);
    const closure = kept ? undefined : wholeDayClosure(day);
    return closure ? stop("closed", { ...facts, ruleId: closure.ruleId }) : pass(facts);
  },
  service_filter({ service, request, snapshot }) {
    if (!service) return skip("no_service_at_time");
    const venueMax = snapshot.settings?.maxPartySize ?? null;
    const serviceMax = service.partyRange?.max ?? null;
    const maxPartySize =
      venueMax !== null && serviceMax !== null
        ? Math.min(venueMax, serviceMax)
        : (serviceMax ?? venueMax);
    const minPartySize = service.partyRange?.min ?? null;
    const facts: GateFacts = {
      venueServiceId: service.venueServiceId,
      serviceName: service.name,
      channel: request.channel,
      partySize: request.partySize,
      maxPartySize,
      ...(minPartySize !== null ? { minPartySize } : {}),
    };
    if (!service.bookingTypes.includes(request.channel)) return stop("channel_not_offered", facts);
    const overMax = maxPartySize !== null && request.partySize > maxPartySize;
    const underMin = minPartySize !== null && request.partySize < minPartySize;
    return overMax || underMin ? soft("party_size", facts) : pass(facts);
  },
  seating_times({ service, request, minute, serviceDate, snapshot }) {
    if (!service) return stop("outside_service", { minute });
    const gridChecked = request.channel === "online";
    const facts = {
      minute,
      opensAt: service.opensAt,
      lastSeatingAt: service.lastSeatingAt,
      closesAt: service.closesAt,
      gridChecked,
    };
    if (minute > service.lastSeatingAt) {
      return gridChecked ? stop("after_last_seating", facts) : soft("after_last_seating", facts);
    }
    if (!gridChecked) return pass(facts);
    const offered = serviceDayInstant(serviceDate, minute, snapshot.timezone);
    const onGrid =
      isSeatingMinute(service, minute) && offered?.getTime() === request.start.getTime();
    return onGrid ? pass(facts) : stop("outside_service", facts);
  },
  blocks({ day, kept, minute, plannedServiceId, request }) {
    if (kept || plannedServiceId === undefined) return pass();
    const band = day.closures.find((b) =>
      closesSeating(b, minute, plannedServiceId, request.channel)
    );
    if (!band) return pass();
    const { ruleId, targetKind, from, to } = band;
    return stop("blocked", { ruleId, targetKind, from, to });
  },
  guest_access({ facts }) {
    const guest = facts.guest;
    if (!guest) return skip("not_supplied");
    if (!guest.audienceAllowed) return stop("members_only", { ...guest });
    return guest.underCap ? pass({ ...guest }) : stop("guest_cap", { ...guest });
  },
  capacity(context) {
    const { snapshot, day, minute, request, now, service } = context;
    const sectionFact: GateFacts = request.sectionId ? { sectionId: request.sectionId } : {};
    const evaluation = evaluateSlotTablesV2(snapshot, day, minute, request, now);
    if (evaluation.issue !== null) {
      return stop("no_table", { tableIssue: evaluation.issue, ...sectionFact });
    }
    context.capacityTables = {
      tables: evaluation.tables,
      combinations: evaluation.combinations,
    };
    const refusal = pacingRefusal(
      request.start,
      request.partySize,
      snapshot.settings,
      snapshot.reservations,
      snapshot.holds,
      now,
      day.pacingCovers,
      service?.pacing
    );
    if (!refusal) return pass({ partySize: request.partySize, ...sectionFact });
    return soft("pacing", {
      partySize: request.partySize,
      ...sectionFact,
      pacingScope: refusal.scope,
      pacingLimit: refusal.limit,
      pacingWindowMinutes: refusal.windowMinutes,
      pacingCovers: refusal.covers,
    });
  },
};

type DayResolverV2 = (serviceDate: ServiceDate) => ResolvedDaySummaryV2;

function evaluatePipelineV2WithTables(
  snapshot: BookingSnapshotV2,
  request: BookingRequest,
  now: Date,
  facts: PipelineFacts,
  resolveResolved: DayResolverV2,
  resolvePlanned: DayResolverV2
): SlotPipelineEvaluation {
  const local = localDateTimeOf(request.start, snapshot.timezone);
  const owner = owningServiceDayWith(snapshot.timezone, request.start, resolvePlanned, local);
  const serviceDate = owner?.serviceDate ?? local.date;
  const minute = owner?.minute ?? local.minute;
  const resolved = resolveResolved(serviceDate);
  const kept =
    owner !== undefined &&
    keptThroughClosureWith(
      snapshot.timezone,
      request,
      serviceDate,
      resolveResolved,
      resolvePlanned
    );
  const planned = kept ? resolvePlanned(serviceDate) : undefined;
  const day: ResolvedDaySummaryV2 = planned
    ? { ...resolved, services: planned.services, bookingOpen: planned.bookingOpen }
    : resolved;
  const plannedServiceId = owner?.planned.venueServiceId;
  let service: ResolvedService | undefined;
  for (let i = 0; i < day.services.length; i += 1) {
    const s = day.services[i]!;
    if (s.venueServiceId === plannedServiceId && s.opensAt <= minute && minute < s.closesAt) {
      service = s;
      break;
    }
  }

  const context: PipelineContextV2 = {
    snapshot,
    request,
    now,
    facts,
    serviceDate,
    minute,
    day,
    kept,
    plannedServiceId,
    service,
  };

  const steps: GateStep[] = new Array(GATES.length);
  const softLimits: SoftCode[] = [];
  let hardStop: GateStep | undefined;
  let firstSoft: (GateStep & { code: SoftCode }) | undefined;

  for (let i = 0; i < GATES.length; i += 1) {
    const gate = GATES[i]!;
    const outcome: GateOutcome = hardStop
      ? { status: "not_reached", facts: {} }
      : RUN_V2[gate](context);
    const step: GateStep = { gate, index: i + 1, ...outcome };
    steps[i] = step;
    if (outcome.status === "stop") {
      hardStop = step;
    } else if (outcome.status === "soft") {
      const softStep = step as GateStep & { code: SoftCode };
      softLimits.push(softStep.code);
      if (!firstSoft) firstSoft = softStep;
    }
  }

  const tables = context.capacityTables?.tables ?? [];
  const combinations = context.capacityTables?.combinations ?? [];
  const base = {
    serviceDate: context.serviceDate,
    minute: context.minute,
    ...(context.service ? { venueServiceId: context.service.venueServiceId } : {}),
    ...(context.day.guestMessage ? { guestMessage: context.day.guestMessage } : {}),
    steps,
  };
  if (hardStop) {
    return {
      result: {
        ...base,
        outcome: "unavailable",
        softLimits,
        ...(hardStop.code ? { code: hardStop.code } : {}),
        stoppedAt: hardStop.index,
      },
      tables,
      combinations,
    };
  }
  if (!firstSoft) {
    return { result: { ...base, outcome: "available", softLimits }, tables, combinations };
  }
  const staffReason = request.channel === "phone" && (request.override?.reason.trim() ?? "") !== "";
  if (staffReason) {
    return {
      result: { ...base, outcome: "available", softLimits, overridden: softLimits },
      tables,
      combinations,
    };
  }
  return {
    result: {
      ...base,
      outcome: request.channel === "phone" ? "needs_override" : "unavailable",
      softLimits,
      code: firstSoft.code,
      stoppedAt: firstSoft.index,
    },
    tables,
    combinations,
  };
}

function evaluatePipelineV2(
  snapshot: BookingSnapshotV2,
  request: BookingRequest,
  now: Date,
  facts: PipelineFacts,
  resolveResolved: DayResolverV2,
  resolvePlanned: DayResolverV2
): PipelineResult {
  return evaluatePipelineV2WithTables(
    snapshot,
    request,
    now,
    facts,
    resolveResolved,
    resolvePlanned
  ).result;
}

/**
 * Snapshot-scoped V2 pipeline helper for slot listing: shares the resolved-day
 * cache and returns Gate 8's free tables/combinations directly so `listSlotsV2`
 * never recomputes them a second time.
 */
export function createSlotPipelineV2(snapshot: BookingSnapshotV2): {
  resolveDay: DayResolverV2;
  evaluate: (request: BookingRequest, now: Date, facts?: PipelineFacts) => SlotPipelineEvaluation;
} {
  const resolveRaw = createDayResolverV2(snapshot);
  const resolvedCache = new Map<ServiceDate, ResolvedDaySummaryV2>();
  const resolveResolved: DayResolverV2 = (d) => {
    let hit = resolvedCache.get(d);
    if (!hit) {
      hit = resolveRaw(d);
      resolvedCache.set(d, hit);
    }
    return hit;
  };
  const hasOverlayV2 =
    snapshot.config.availabilityBlocks.length > 0 ||
    snapshot.config.dateExceptions.some(
      (e) =>
        e.deletedAt != null ||
        e.kind === "closed" ||
        (e.kind === "different_hours" &&
          ((e.services == null && e.source === "tonight") || e.pacingCap != null))
    );
  let resolvePlanned: DayResolverV2;
  if (!hasOverlayV2) {
    resolvePlanned = resolveResolved;
  } else {
    const plannedRaw = createDayResolverV2(plannedSnapshotV2(snapshot));
    const plannedCache = new Map<ServiceDate, ResolvedDaySummaryV2>();
    resolvePlanned = (d) => {
      let hit = plannedCache.get(d);
      if (!hit) {
        hit = plannedRaw(d);
        plannedCache.set(d, hit);
      }
      return hit;
    };
  }
  return {
    resolveDay: resolveResolved,
    evaluate: (request, now, facts = {}) =>
      evaluatePipelineV2WithTables(snapshot, request, now, facts, resolveResolved, resolvePlanned),
  };
}

/**
 * Returns a snapshot-scoped V2 pipeline runner that pre-indexes and caches
 * per-service-day resolved and planned summaries across many requests against
 * the same immutable V2 snapshot.
 */
export function createPipelineV2(
  snapshot: BookingSnapshotV2
): (request: BookingRequest, now: Date, facts?: PipelineFacts) => PipelineResult {
  const { evaluate } = createSlotPipelineV2(snapshot);
  return (request, now, facts = {}) => evaluate(request, now, facts).result;
}

/** Run one request through the eight ADR-037 gates against a V2 snapshot. */
export function runPipelineV2(
  snapshot: BookingSnapshotV2,
  request: BookingRequest,
  now: Date,
  facts: PipelineFacts = {}
): PipelineResult {
  let resolveRaw: DayResolverV2 | undefined;
  let plannedRaw: DayResolverV2 | undefined;
  let lastResolvedDate: ServiceDate | undefined;
  let lastResolvedDay: ResolvedDaySummaryV2 | undefined;
  let lastPlannedDate: ServiceDate | undefined;
  let lastPlannedDay: ResolvedDaySummaryV2 | undefined;
  const resolveResolved: DayResolverV2 = (d) => {
    if (d === lastResolvedDate && lastResolvedDay) return lastResolvedDay;
    resolveRaw ??= createDayResolverV2(snapshot);
    const day = resolveRaw(d);
    lastResolvedDate = d;
    lastResolvedDay = day;
    return day;
  };
  const resolvePlanned: DayResolverV2 = (d) => {
    if (d === lastPlannedDate && lastPlannedDay) return lastPlannedDay;
    plannedRaw ??= createDayResolverV2(plannedSnapshotV2(snapshot));
    const day = plannedRaw(d);
    lastPlannedDate = d;
    lastPlannedDay = day;
    return day;
  };
  return evaluatePipelineV2(snapshot, request, now, facts, resolveResolved, resolvePlanned);
}
