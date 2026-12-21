import { addDays } from "./civil-date.js";
import { WHOLE_DAY } from "./date-rules.js";
import { expandSectionBlocks } from "./expand-section-blocks.js";
import { expandSectionRules } from "./expand-section-rules.js";
import { serviceDayInstant } from "./instant.js";
import { createPipeline, type PipelineResult } from "./pipeline/run-pipeline.js";
import {
  createDayResolver,
  type AvailabilitySnapshot,
  type ResolvedClosure,
  type ResolvedDaySummary,
} from "./resolve-day.js";
import {
  createDayResolverV2,
  createPipelineV2,
  type AvailabilitySnapshotV2,
  type BookingSnapshotV2,
} from "./resolve-day-v2.js";
import {
  seatingMinutes,
  type BookingChannel,
  type BookingSnapshot,
  type EngineTable,
} from "./slots.js";
import type { ResolvedService, ServiceDate } from "./types.js";

/**
 * Shared V1-vs-V2 equality verifier (ADR-041 §5.1).
 *
 * Used by:
 *   - `packages/availability/src/__tests__/config-fold-equality.test.ts` (1,000+ fast-check runs)
 *   - Stage 3 live migration script (`fold-availability-config.ts`) and integration tests.
 */

export interface EqualityMismatch {
  serviceDate: ServiceDate;
  field:
    "services" | "bookingOpen" | "pacingCovers" | "guestMessage" | "closedIntervals" | "pipeline";
  detail: string;
}

export interface AssertResolvedDayEqualityOptions {
  /** Optional live section → tableIds membership to expand on both V1 and V2 before comparing. */
  sectionMembership?: ReadonlyMap<string, readonly string[]>;
  /**
   * Controls pipeline sampling:
   *   - `"all-dates"` (default): runs `runPipeline` vs `runPipelineV2` on sampled seatings for every date in `[fromDate, toDate]`.
   *   - `"interesting-dates"`: runs full `resolveDay` vs `resolveDaySummaryV2` on EVERY date in `[fromDate, toDate]`
   *     and runs `runPipeline` vs `runPipelineV2` on boundary/rule/Tonight dates plus all 7 weekdays (ideal for 1,000-run fast-check).
   *   - `"none"`: skips pipeline checks (day-level assertions only).
   */
  pipelineSampleMode?: "all-dates" | "interesting-dates" | "none";
}

interface MinuteBand {
  from: number;
  to: number;
}

const CHANNELS: readonly BookingChannel[] = ["online", "phone"];
const ALL_RULE_CHANNELS = ["online", "phone", "waitlist"] as const;

const DEFAULT_PIPELINE_TABLES: EngineTable[] = [
  { id: "eq-t1", name: "T1", capacity: 4, minCovers: 1, maxCovers: 4, isActive: true, priority: 1 },
  { id: "eq-t2", name: "T2", capacity: 8, minCovers: 2, maxCovers: 8, isActive: true, priority: 2 },
];

function isBookingSnapshotV1(s: AvailabilitySnapshot | BookingSnapshot): s is BookingSnapshot {
  return "tables" in s && "reservations" in s && "holds" in s;
}

function isBookingSnapshotV2(
  s: AvailabilitySnapshotV2 | BookingSnapshotV2
): s is BookingSnapshotV2 {
  return "tables" in s && "reservations" in s && "holds" in s;
}

function mergeBands(bands: readonly MinuteBand[]): MinuteBand[] {
  if (bands.length === 0) return [];
  const sorted = [...bands].sort((a, b) => a.from - b.from || a.to - b.to);
  const out: MinuteBand[] = [{ from: sorted[0]!.from, to: sorted[0]!.to }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const last = out[out.length - 1]!;
    if (cur.from <= last.to) {
      last.to = Math.max(last.to, cur.to);
    } else {
      out.push({ from: cur.from, to: cur.to });
    }
  }
  return out;
}

function bandsEqual(a: readonly MinuteBand[], b: readonly MinuteBand[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.from !== b[i]!.from || a[i]!.to !== b[i]!.to) return false;
  }
  return true;
}

function stringArraysEqualOrderInsensitive(a: readonly string[], b: readonly string[]): boolean {
  const len = a.length;
  if (len !== b.length) return false;
  let sameOrder = true;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) {
      sameOrder = false;
      break;
    }
  }
  if (sameOrder) return true;
  const s1 = [...a].sort();
  const s2 = [...b].sort();
  for (let i = 0; i < len; i++) {
    if (s1[i] !== s2[i]) return false;
  }
  return true;
}

function pipelineResultsEqual(r1: PipelineResult, r2: PipelineResult): boolean {
  if (r1.outcome !== r2.outcome || r1.code !== r2.code || r1.stoppedAt !== r2.stoppedAt) {
    return false;
  }
  const s1 = r1.softLimits;
  const s2 = r2.softLimits;
  if (s1.length !== s2.length) return false;
  for (let i = 0; i < s1.length; i++) {
    if (s1[i] !== s2[i]) return false;
  }
  return true;
}

function servicesEqual(a: readonly ResolvedService[], b: readonly ResolvedService[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const s1 = a[i]!;
    const s2 = b[i]!;
    if (
      s1.venueServiceId !== s2.venueServiceId ||
      s1.name !== s2.name ||
      s1.opensAt !== s2.opensAt ||
      s1.lastSeatingAt !== s2.lastSeatingAt ||
      s1.closesAt !== s2.closesAt ||
      (s1.bufferMinutes ?? 0) !== (s2.bufferMinutes ?? 0)
    ) {
      return false;
    }
    if ((s1.pacing?.covers ?? null) !== (s2.pacing?.covers ?? null)) return false;
    if ((s1.pacing?.windowMinutes ?? null) !== (s2.pacing?.windowMinutes ?? null)) return false;
    if ("interval" in s1.seating) {
      if (!("interval" in s2.seating) || s1.seating.interval !== s2.seating.interval) return false;
    } else if ("interval" in s2.seating) {
      return false;
    } else {
      const f1 = [...new Set(s1.seating.fixed)].sort((x, y) => x - y);
      const f2 = [...new Set(s2.seating.fixed)].sort((x, y) => x - y);
      if (f1.length !== f2.length || f1.some((v, idx) => v !== f2[idx])) return false;
    }
    if (!stringArraysEqualOrderInsensitive(s1.bookingTypes, s2.bookingTypes)) return false;
  }
  return true;
}

function closureMapsEqual(
  m1: Record<string, MinuteBand[]>,
  m2: Record<string, MinuteBand[]>
): boolean {
  const keys = Object.keys(m1);
  for (const key of keys) {
    if (!bandsEqual(m1[key]!, m2[key] ?? [])) return false;
  }
  return true;
}

function canonicalServices(services: readonly ResolvedService[]) {
  return [...services]
    .sort((a, b) => a.opensAt - b.opensAt || a.venueServiceId.localeCompare(b.venueServiceId))
    .map((s) => ({
      venueServiceId: s.venueServiceId,
      name: s.name,
      opensAt: s.opensAt,
      lastSeatingAt: s.lastSeatingAt,
      closesAt: s.closesAt,
      seating:
        "interval" in s.seating
          ? { version: 1, interval: s.seating.interval }
          : { version: 1, fixed: [...new Set(s.seating.fixed)].sort((a, b) => a - b) },
      bookingTypes: [...s.bookingTypes].sort(),
      pacing: s.pacing ?? null,
      bufferMinutes: s.bufferMinutes ?? 0,
    }));
}

function normalizedClosureMap(
  closures: readonly ResolvedClosure[],
  serviceIds: readonly string[],
  tableIds: readonly string[]
): Record<string, MinuteBand[]> {
  const buckets = new Map<string, MinuteBand[]>();
  const add = (key: string, from: number, to: number) => {
    if (to <= from) return;
    const list = buckets.get(key) ?? [];
    list.push({ from, to });
    buckets.set(key, list);
  };

  for (const c of closures) {
    if (c.targetKind === "venue") {
      add("venue", c.from, c.to);
    } else if (c.targetKind === "service" && c.venueServiceId) {
      add(`service:${c.venueServiceId}`, c.from, c.to);
    } else if (c.targetKind === "booking") {
      for (const ch of c.bookingTypes ?? []) {
        add(`channel:${ch}`, c.from, c.to);
      }
    } else if (c.targetKind === "tables") {
      for (const tid of c.tableIds ?? []) {
        add(`table:${tid}`, c.from, c.to);
      }
    }
  }

  const result: Record<string, MinuteBand[]> = {
    venue: mergeBands(buckets.get("venue") ?? []),
  };
  for (const sid of serviceIds) {
    result[`service:${sid}`] = mergeBands(buckets.get(`service:${sid}`) ?? []);
  }
  for (const ch of ALL_RULE_CHANNELS) {
    result[`channel:${ch}`] = mergeBands(buckets.get(`channel:${ch}`) ?? []);
  }
  for (const tid of tableIds) {
    result[`table:${tid}`] = mergeBands(buckets.get(`table:${tid}`) ?? []);
  }
  return result;
}

function closeEarlyService(service: ResolvedService, closeAt: number): ResolvedService[] {
  if (service.opensAt >= closeAt) return [];
  return [
    {
      ...service,
      lastSeatingAt: Math.min(service.lastSeatingAt, closeAt),
      closesAt: Math.min(service.closesAt, closeAt),
    },
  ];
}

interface CloseEarlyRule {
  targetKind: "venue" | "service";
  venueServiceId?: string;
  closeAt: number;
}

const EMPTY_CLOSE_EARLYS: readonly CloseEarlyRule[] = [];

function indexCloseEarlyRules(snapshot: AvailabilitySnapshot): Map<ServiceDate, CloseEarlyRule[]> {
  const byDate = new Map<ServiceDate, CloseEarlyRule[]>();
  for (const r of snapshot.config.dateRules) {
    if (r.kind !== "tonight" || !("closeAt" in r.payload)) continue;
    if (r.targetKind !== "venue" && r.targetKind !== "service") continue;
    if (r.payload.closeAt >= WHOLE_DAY.to) continue;
    const list = byDate.get(r.startsOn);
    const entry: CloseEarlyRule = {
      targetKind: r.targetKind,
      ...(r.targetKind === "service" && r.venueServiceId
        ? { venueServiceId: r.venueServiceId }
        : {}),
      closeAt: r.payload.closeAt,
    };
    if (list) list.push(entry);
    else byDate.set(r.startsOn, [entry]);
  }
  return byDate;
}

function sampleMinutesForDay(
  v1Day: ResolvedDaySummary,
  v2Day: ResolvedDaySummary,
  closeEarlys: readonly { closeAt: number }[],
  dense: boolean
): number[] {
  const minutes = new Set<number>();
  for (const s of [...v1Day.services, ...v2Day.services]) {
    const grid = seatingMinutes(s);
    if (grid.length > 0) {
      minutes.add(grid[0]!);
      if (dense) minutes.add(grid[Math.floor(grid.length / 2)]!);
      minutes.add(grid[grid.length - 1]!);
    }
    if (s.lastSeatingAt + 15 < s.closesAt) {
      minutes.add(s.lastSeatingAt + 15);
    }
  }
  for (const c of [...v1Day.closures, ...v2Day.closures]) {
    if (c.from > 0 && c.from < 1440) minutes.add(c.from);
    if (dense && c.to > 0 && c.to < 1440) minutes.add(c.to);
  }
  for (const ce of closeEarlys) {
    if (ce.closeAt >= 15) minutes.add(ce.closeAt - 15);
    minutes.add(ce.closeAt);
    if (ce.closeAt + 15 < WHOLE_DAY.to) minutes.add(ce.closeAt + 15);
  }
  if (minutes.size === 0) minutes.add(1080); // 6:00 PM probe on closed days
  return [...minutes].sort((a, b) => a - b);
}

function selectPipelineDates(
  oldSnap: AvailabilitySnapshot,
  dateList: readonly ServiceDate[],
  fromDate: ServiceDate,
  toDate: ServiceDate,
  mode: "all-dates" | "interesting-dates"
): Set<ServiceDate> {
  if (mode === "all-dates") return new Set(dateList);
  const dates = new Set<ServiceDate>();
  // First 7 consecutive days cover every weekday (0..6) plus today-1, today, today+1.
  for (let i = 0; i < 7 && i < dateList.length; i++) {
    dates.add(dateList[i]!);
  }
  const addIfInRange = (candidate: ServiceDate | null | undefined) => {
    if (dates.size >= 14) return;
    if (candidate && candidate >= fromDate && candidate <= toDate) dates.add(candidate);
  };
  for (const r of oldSnap.config.dateRules) {
    addIfInRange(r.startsOn);
    addIfInRange(r.endsOn);
  }
  for (const a of oldSnap.config.assignments) {
    addIfInRange(a.startsOn);
    addIfInRange(a.endsOn);
  }
  addIfInRange(toDate);
  return dates;
}

/**
 * Compare V1 and V2 resolved days across `[fromDate, toDate]` (inclusive) and return
 * every mismatch (empty array means 100% parity).
 */
export function compareResolvedDays(
  oldSnapshot: AvailabilitySnapshot | BookingSnapshot,
  newSnapshot: AvailabilitySnapshotV2 | BookingSnapshotV2,
  fromDate: ServiceDate,
  toDate: ServiceDate,
  now: Date,
  options: AssertResolvedDayEqualityOptions = {}
): EqualityMismatch[] {
  const mismatches: EqualityMismatch[] = [];
  const membership = options.sectionMembership ?? newSnapshot.sectionMembership;

  const v1Snap: AvailabilitySnapshot = membership
    ? {
        ...oldSnapshot,
        config: {
          ...oldSnapshot.config,
          dateRules: expandSectionRules(oldSnapshot.config.dateRules, membership),
        },
      }
    : oldSnapshot;

  const v2Snap: AvailabilitySnapshotV2 = membership
    ? {
        ...newSnapshot,
        config: {
          ...newSnapshot.config,
          availabilityBlocks: expandSectionBlocks(
            newSnapshot.config.availabilityBlocks,
            membership
          ),
        },
        sectionMembership: membership,
      }
    : newSnapshot;

  const v1Booking: BookingSnapshot = isBookingSnapshotV1(oldSnapshot)
    ? { ...oldSnapshot, config: v1Snap.config }
    : {
        ...v1Snap,
        tables: DEFAULT_PIPELINE_TABLES,
        reservations: [],
        holds: [],
        settings: null,
      };

  const v2Booking: BookingSnapshotV2 = isBookingSnapshotV2(newSnapshot)
    ? { ...newSnapshot, config: v2Snap.config, sectionMembership: membership }
    : {
        ...v2Snap,
        tables: v1Booking.tables,
        reservations: v1Booking.reservations,
        holds: v1Booking.holds,
        settings: v1Booking.settings,
      };

  const allServiceIds = [
    ...new Set([
      ...v1Snap.config.venueServices.map((s) => s.id),
      ...v2Snap.config.venueServices.map((s) => s.id),
    ]),
  ].sort();

  const allTableIds = [
    ...new Set([
      ...v1Booking.tables.map((t) => t.id),
      ...v1Snap.config.dateRules.flatMap((r) => r.tableIds ?? []),
      ...v2Snap.config.availabilityBlocks.flatMap((b) =>
        b.targetKind === "table" || b.targetKind === "section" ? (b.tableIds ?? []) : []
      ),
      ...v2Snap.config.availabilityBlockTables.map((t) => t.tableId),
      ...(membership ? [...membership.values()].flat() : []),
    ]),
  ].sort();

  const dateList: ServiceDate[] = [];
  for (let d = fromDate; d <= toDate; d = addDays(d, 1)) dateList.push(d);

  const pipelineMode = options.pipelineSampleMode ?? "all-dates";
  const pipelineDates =
    pipelineMode === "none"
      ? new Set<ServiceDate>()
      : selectPipelineDates(v1Snap, dateList, fromDate, toDate, pipelineMode);
  const denseSampling = pipelineMode === "all-dates";

  const resolveV1 = createDayResolver(v1Snap);
  const resolveV2 = createDayResolverV2(v2Snap);
  const closeEarlyByDate = indexCloseEarlyRules(v1Snap);
  const runV1 = pipelineDates.size > 0 ? createPipeline(v1Booking) : null;
  const runV2 = pipelineDates.size > 0 ? createPipelineV2(v2Booking) : null;

  for (const d of dateList) {
    const v1Day = resolveV1(d);
    const v2Day = resolveV2(d);
    const closeEarlys = closeEarlyByDate.get(d) ?? EMPTY_CLOSE_EARLYS;

    // 2. bookingOpen
    if (
      v1Day.bookingOpen.online !== v2Day.bookingOpen.online ||
      v1Day.bookingOpen.phone !== v2Day.bookingOpen.phone ||
      v1Day.bookingOpen.waitlist !== v2Day.bookingOpen.waitlist
    ) {
      mismatches.push({
        serviceDate: d,
        field: "bookingOpen",
        detail: `V1=${JSON.stringify(v1Day.bookingOpen)} vs V2=${JSON.stringify(v2Day.bookingOpen)}`,
      });
    }

    // 3. pacingCovers
    if (v1Day.pacingCovers !== v2Day.pacingCovers) {
      mismatches.push({
        serviceDate: d,
        field: "pacingCovers",
        detail: `V1=${String(v1Day.pacingCovers)} vs V2=${String(v2Day.pacingCovers)}`,
      });
    }

    // 4. guestMessage
    if (v1Day.guestMessage !== v2Day.guestMessage) {
      mismatches.push({
        serviceDate: d,
        field: "guestMessage",
        detail: `V1=${JSON.stringify(v1Day.guestMessage)} vs V2=${JSON.stringify(v2Day.guestMessage)}`,
      });
    }

    if (closeEarlys.length === 0) {
      // 1. services
      if (!servicesEqual(v1Day.services, v2Day.services)) {
        mismatches.push({
          serviceDate: d,
          field: "services",
          detail: `V1=${JSON.stringify(canonicalServices(v1Day.services))} vs V2=${JSON.stringify(canonicalServices(v2Day.services))}`,
        });
      }

      // 5. normalized closed intervals
      if (v1Day.closures.length > 0 || v2Day.closures.length > 0) {
        const m1 = normalizedClosureMap(v1Day.closures, allServiceIds, allTableIds);
        const m2 = normalizedClosureMap(v2Day.closures, allServiceIds, allTableIds);
        if (!closureMapsEqual(m1, m2)) {
          mismatches.push({
            serviceDate: d,
            field: "closedIntervals",
            detail: `V1=${JSON.stringify(m1)} vs V2=${JSON.stringify(m2)}`,
          });
        }
      }
    } else {
      // Documented Tonight close_early normalization: V2 keeps services uncut and records
      // [closeAt, 2880) bands; project V2's close_early into V1's cut-service representation
      // to prove semantic equivalence, AND compare channel & table closures directly.
      let projectedV2Services = [...v2Day.services];
      for (const ce of closeEarlys) {
        projectedV2Services = projectedV2Services.flatMap((s) =>
          ce.targetKind === "venue" || s.venueServiceId === ce.venueServiceId
            ? closeEarlyService(s, ce.closeAt)
            : [s]
        );
      }
      if (!servicesEqual(v1Day.services, projectedV2Services)) {
        mismatches.push({
          serviceDate: d,
          field: "services",
          detail: `close_early projected V1=${JSON.stringify(canonicalServices(v1Day.services))} vs V2=${JSON.stringify(canonicalServices(projectedV2Services))}`,
        });
      }

      // Channel and table closed bands must still match identically.
      const m1 = normalizedClosureMap(v1Day.closures, allServiceIds, allTableIds);
      const m2 = normalizedClosureMap(v2Day.closures, allServiceIds, allTableIds);
      for (const key of Object.keys(m1)) {
        if (!key.startsWith("channel:") && !key.startsWith("table:")) continue;
        if (!bandsEqual(m1[key]!, m2[key] ?? [])) {
          mismatches.push({
            serviceDate: d,
            field: "closedIntervals",
            detail: `key=${key} V1=${JSON.stringify(m1[key])} vs V2=${JSON.stringify(m2[key])}`,
          });
        }
      }
    }

    // 6. Pipeline agreement (runPipeline vs runPipelineV2)
    if (runV1 && runV2 && pipelineDates.has(d)) {
      const minutes = sampleMinutesForDay(v1Day, v2Day, closeEarlys, denseSampling);
      for (const minute of minutes) {
        const start = serviceDayInstant(d, minute, v1Snap.timezone);
        if (!start) continue;
        for (const channel of CHANNELS) {
          const req = { start, partySize: 2, channel };
          const r1 = runV1(req, now);
          const r2 = runV2(req, now);

          const inCloseEarlyZone = closeEarlys.some((ce) => minute >= ce.closeAt);
          if (!inCloseEarlyZone) {
            if (!pipelineResultsEqual(r1, r2)) {
              const p1 = {
                outcome: r1.outcome,
                code: r1.code,
                stoppedAt: r1.stoppedAt,
                softLimits: r1.softLimits,
              };
              const p2 = {
                outcome: r2.outcome,
                code: r2.code,
                stoppedAt: r2.stoppedAt,
                softLimits: r2.softLimits,
              };
              mismatches.push({
                serviceDate: d,
                field: "pipeline",
                detail: `minute=${minute} channel=${channel} V1=${JSON.stringify(p1)} vs V2=${JSON.stringify(p2)}`,
              });
            }
          } else {
            // Documented Tonight close_early exception: bookability must match (both non-available
            // when blocked by close_early), while refusal may normalize Gate 5 (outside_service)
            // -> Gate 6 (blocked) (or Gate 3 closed / Gate 4 channel_not_offered / Gate 5 after_last_seating).
            const avail1 = r1.outcome === "available";
            const avail2 = r2.outcome === "available";
            if (avail1 !== avail2) {
              mismatches.push({
                serviceDate: d,
                field: "pipeline",
                detail: `close_early bookability mismatch at minute=${minute} channel=${channel}: V1=${r1.outcome}(${r1.code}) vs V2=${r2.outcome}(${r2.code})`,
              });
            }
          }
        }
      }
    }

    // Bail early after first few mismatches to keep diagnostic errors crisp.
    if (mismatches.length >= 10) break;
  }

  return mismatches;
}

/**
 * Assert exact V1-vs-V2 resolved-day and pipeline equality across `[fromDate, toDate]`.
 * Throws an Error detailing every mismatch if any discrepancy is found.
 */
export function assertResolvedDayEquality(
  oldSnapshot: AvailabilitySnapshot | BookingSnapshot,
  newSnapshot: AvailabilitySnapshotV2 | BookingSnapshotV2,
  fromDate: ServiceDate,
  toDate: ServiceDate,
  now: Date,
  options: AssertResolvedDayEqualityOptions = {}
): void {
  const mismatches = compareResolvedDays(oldSnapshot, newSnapshot, fromDate, toDate, now, options);
  if (mismatches.length > 0) {
    const summary = mismatches
      .map((m) => `  [${m.serviceDate}] (${m.field}) ${m.detail}`)
      .join("\n");
    throw new Error(
      `Resolved day equality failed with ${mismatches.length} mismatch(es) across ${fromDate}..${toDate}:\n${summary}`
    );
  }
}
