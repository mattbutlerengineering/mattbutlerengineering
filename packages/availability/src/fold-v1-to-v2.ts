import type {
  AvailabilityBlock,
  AvailabilityBlockSource,
  AvailabilityBlockTable,
  AvailabilityConfig,
  AvailabilityConfigV2,
  DateException,
  DateExceptionServiceV2,
  DateExceptionSource,
  DateRule,
  Schedule,
  ScheduleAssignment,
  ScheduleService,
  WeeklySchedule,
  WeeklyScheduleService,
} from "@mbe/types";
import { addDays, weekdayIndexOf } from "./civil-date.js";
import { WHOLE_DAY, activeRules, ofKind } from "./date-rules.js";
import { SCOPE_HORIZON_DAYS } from "./scope-reach.js";
import { hoursOn, servicesOn } from "./service-days.js";
import type { ServiceDate } from "./types.js";
import {
  blockCoversDate,
  blockOverlapWindow,
  firstSharedBlockDate,
  intervalStrictlyContains,
  sharedBlockTarget,
} from "./validate-config-v2.js";

/**
 * Deterministic pure config fold & overlap reconciliation from V1 availability
 * configuration (ADR-030/031/032) to V2 folded concepts (ADR-041).
 *
 * Guarantees:
 *   1. The resulting `AvailabilityConfigV2` satisfies every `validateConfigV2`
 *      invariant (single default WeeklySchedule, laminar DateExceptions, single
 *      open-ended use_schedule, no same-target overlapping AvailabilityBlocks).
 *   2. Preserves `DateRule.id` as `DateException.id` or `AvailabilityBlock.id`
 *      wherever 1:1, and preserves soft-deleted `DateRule`s referenced by
 *      `ClosureOutcome`s with original `id` and `deletedAt` intact.
 *   3. Produces identical resolved days across `[today - 1, horizonEnd]`.
 */

const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const ALL_CHANNELS = ["online", "phone", "waitlist"] as const;
const MAX_HORIZON_EXTRA_DAYS = 730;

export type SoftDeletedV1DateRule = DateRule & {
  deletedAt: string;
  source?: DateExceptionSource | AvailabilityBlockSource;
  holidayKey?: string | null;
  bookingOpensAt?: string | null;
};

export interface V1DateRuleMetadata {
  source?: DateExceptionSource | AvailabilityBlockSource;
  holidayKey?: string | null;
  bookingOpensAt?: string | null;
  createdAt?: string;
}

export interface FoldV1ToV2Options {
  /** Venue-local civil "today" (`YYYY-MM-DD`). Horizon starts at `today - 1`. */
  today: ServiceDate;
  /** Optional explicit horizon end; defaults to `max(today + 366, min(maxRuleEnd, today + 730))`. */
  horizonEnd?: ServiceDate;
  /** Soft-deleted V1 DateRules referenced by ClosureOutcomes (preserved with `deletedAt`). */
  softDeletedDateRules?: readonly SoftDeletedV1DateRule[];
  /** Optional extra DB columns not carried on the V1 Zod `DateRule` schema. */
  ruleMetadata?: ReadonlyMap<string, V1DateRuleMetadata>;
  /** Optional deterministic ID generator for newly synthesized rows. */
  newId?: (prefix: string) => string;
  /** ISO timestamp used when soft-deleting subsumed rules if needed. */
  nowIso?: string;
}

export interface FoldReconciliation {
  kind:
    | "synthesized_weekday_schedule"
    | "exception_trimmed"
    | "exception_split"
    | "exception_merged_tonight_pacing"
    | "block_subsumed"
    | "block_split"
    | "block_window_subtracted"
    | "soft_deleted_preserved";
  sourceRuleIds: string[];
  targetIds: string[];
  detail: string;
}

export interface FoldedRuleMapping {
  target: "date_exception" | "availability_block";
  ids: string[];
  fragments?: { id: string; startsOn: ServiceDate; endsOn: ServiceDate | null }[];
}

export interface FoldV1ToV2Result {
  config: AvailabilityConfigV2;
  ruleIdMap: ReadonlyMap<string, FoldedRuleMapping>;
  reconciliations: FoldReconciliation[];
}

function defaultIdFactory(): (prefix: string) => string {
  const counters = new Map<string, number>();
  return (prefix: string) => {
    const n = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, n);
    return `${prefix}-${n}`;
  };
}

function assignmentCoversWeekday(a: ScheduleAssignment, weekday: number): boolean {
  return a.weekdays.includes(weekday);
}

/** Winning assignment among `candidates` on `weekday` (highest precedence, first listed wins tie). */
function winningAssignmentOnWeekday(
  candidates: readonly ScheduleAssignment[],
  weekday: number
): ScheduleAssignment | null {
  return candidates
    .filter((a) => assignmentCoversWeekday(a, weekday))
    .reduce<ScheduleAssignment | null>(
      (best, a) => (best === null || a.precedence > best.precedence ? a : best),
      null
    );
}

function computeHorizonEnd(
  v1: AvailabilityConfig,
  today: ServiceDate,
  explicit?: ServiceDate
): ServiceDate {
  if (explicit) return explicit;
  const minEnd = addDays(today, SCOPE_HORIZON_DAYS);
  const maxCap = addDays(today, MAX_HORIZON_EXTRA_DAYS);
  let maxEnd = minEnd;
  for (const a of v1.assignments) {
    if (a.endsOn && a.endsOn > maxEnd) maxEnd = a.endsOn;
    if (a.startsOn && a.startsOn > maxEnd) maxEnd = a.startsOn;
  }
  for (const r of v1.dateRules) {
    if (r.endsOn && r.endsOn > maxEnd) maxEnd = r.endsOn;
    if (r.startsOn > maxEnd) maxEnd = r.startsOn;
  }
  return maxEnd > maxCap ? maxCap : maxEnd;
}

function scheduleWeekdaySignature(
  rows: readonly ScheduleService[],
  liveVenueServiceIds: ReadonlySet<string>,
  weekday: number
): string {
  const active = rows
    .flatMap((row) => {
      if (!liveVenueServiceIds.has(row.venueServiceId)) return [];
      const h = hoursOn(row, weekday);
      if (!h) return [];
      const seating =
        "interval" in h.seating
          ? ["i", h.seating.interval]
          : ["f", [...h.seating.fixed].sort((a, b) => a - b)];
      return [
        {
          venueServiceId: row.venueServiceId,
          opensAt: h.opensAt,
          lastSeatingAt: h.lastSeatingAt,
          closesAt: h.closesAt,
          seating,
          bookingTypes: [...h.bookingTypes].sort(),
          pacing: row.rules?.pacing ?? null,
          bufferMinutes: row.rules?.bufferMinutes ?? 0,
        },
      ];
    })
    .sort((a, b) => a.opensAt - b.opensAt || a.venueServiceId.localeCompare(b.venueServiceId));
  return JSON.stringify(active);
}

function emitWeeklyRowsForWeekday(
  weeklyScheduleId: string,
  weekday: number,
  sourceRows: readonly ScheduleService[],
  liveVenueServiceIds: ReadonlySet<string>,
  newId: (prefix: string) => string
): WeeklyScheduleService[] {
  const seen = new Set<string>();
  const out: WeeklyScheduleService[] = [];
  for (const row of sourceRows) {
    if (!liveVenueServiceIds.has(row.venueServiceId)) continue;
    if (seen.has(row.venueServiceId)) continue;
    const h = hoursOn(row, weekday);
    if (!h) continue;
    seen.add(row.venueServiceId);
    out.push({
      id: newId("wss"),
      weeklyScheduleId,
      venueServiceId: row.venueServiceId,
      weekday,
      opensAt: h.opensAt,
      lastSeatingAt: h.lastSeatingAt,
      closesAt: h.closesAt,
      seating: h.seating,
      bookingTypes: [...h.bookingTypes],
      ...(row.rules ? { rules: row.rules } : {}),
    });
  }
  return out;
}

function isWholeDayBoundedVenueClosure(rule: DateRule): boolean {
  if (rule.kind !== "closure" || rule.targetKind !== "venue") return false;
  if (rule.window != null) return false;
  // A one-date series edit (`seriesId != null`) only covers `startsOn..startsOn` (bounded, no repeat).
  if (rule.seriesId != null) return true;
  return rule.repeat == null && rule.endsOn != null;
}

function toExceptionSource(
  raw: DateExceptionSource | AvailabilityBlockSource | undefined,
  fallback: DateExceptionSource = "manual"
): DateExceptionSource {
  if (raw === "manual" || raw === "holiday" || raw === "tonight") return raw;
  return fallback;
}

function toBlockSource(
  raw: DateExceptionSource | AvailabilityBlockSource | undefined,
  origin: "pause" | null | undefined,
  fallback: AvailabilityBlockSource = "manual"
): AvailabilityBlockSource {
  if (origin === "pause") return "pause";
  if (raw === "manual" || raw === "holiday" || raw === "tonight" || raw === "pause") return raw;
  return fallback;
}

interface DayOutcome {
  kind: "closed" | "different_hours" | "use_schedule";
  sourceRuleId: string;
  scheduleId?: string;
  services?: DateExceptionServiceV2[] | null;
  pacingCap?: number | null;
  bookingOpensAt?: string | null;
  guestMessage?: string | null;
  staffNote?: string | null;
  source: DateExceptionSource;
  holidayKey?: string | null;
  expiresAt?: string | null;
  /** Canonical key for coalescing contiguous identical runs. */
  key: string;
  /** True when coalescing across consecutive dates is forbidden (single-date pacingCap). */
  singleDateOnly: boolean;
}

interface CandidateRun {
  startsOn: ServiceDate;
  endsOn: ServiceDate | null;
  outcome: DayOutcome;
}

function subtractRange(
  exc: Extract<DateException, { kind: "use_schedule" }>,
  cutStart: ServiceDate,
  cutEnd: ServiceDate | null,
  newId: (prefix: string) => string
): Extract<DateException, { kind: "use_schedule" }>[] {
  const eStart = exc.startsOn;
  const eEnd = exc.endsOn ?? null;

  // Disjoint checks
  if (cutEnd !== null && cutEnd < eStart) return [exc];
  if (eEnd !== null && cutStart > eEnd) return [exc];

  const pieces: Extract<DateException, { kind: "use_schedule" }>[] = [];
  if (cutStart > eStart) {
    pieces.push({
      ...exc,
      endsOn: addDays(cutStart, -1),
    });
  }
  if (cutEnd !== null && (eEnd === null || cutEnd < eEnd)) {
    pieces.push({
      ...exc,
      id: pieces.length === 0 ? exc.id : newId("de-as"),
      startsOn: addDays(cutEnd, 1),
      endsOn: eEnd,
    });
  }
  return pieces;
}

// ── Block reconciliation helpers ────────────────────────────────────────────

interface AtomicBlock {
  block: AvailabilityBlock;
  /** Original V1 rule ID (may differ from block.id if split). */
  sourceRuleId: string;
  /** Order index in original V1 `dateRules` for guestMessage precedence. */
  order: number;
  /** True if generated from Tonight `close_early` (`[closeAt, 2880)`). */
  isCloseEarly?: boolean;
}

function targetKeyOfBlock(b: AvailabilityBlock): string {
  switch (b.targetKind) {
    case "venue":
      return "venue";
    case "service":
      return `service:${b.venueServiceId}`;
    case "channel":
      return `channel:${[...b.channels].sort().join(",")}`;
    case "section":
      return `section:${b.sectionId}`;
    case "table":
      return `table:${[...b.tableIds].sort().join(",")}`;
  }
}

function hasAnyBlockConflict(blocks: readonly AvailabilityBlock[]): boolean {
  const emptyJoin = new Map<string, readonly string[]>();
  for (let j = 0; j < blocks.length; j++) {
    const b = blocks[j]!;
    if (b.deletedAt != null) continue;
    for (let i = 0; i < j; i++) {
      const a = blocks[i]!;
      if (a.deletedAt != null) continue;
      if (!sharedBlockTarget(a, b, emptyJoin)) continue;
      if (!blockOverlapWindow(a, b)) continue;
      if (firstSharedBlockDate(a, b) !== null) return true;
    }
  }
  return false;
}

/** Merge overlapping/adjacent half-open minute bands `[from, to)` into sorted disjoint bands. */
function mergeMinuteBands(
  bands: readonly { from: number; to: number }[]
): { from: number; to: number }[] {
  if (bands.length === 0) return [];
  const sorted = [...bands].sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: { from: number; to: number }[] = [{ ...sorted[0]! }];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (cur.from <= last.to) {
      last.to = Math.max(last.to, cur.to);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/** Subtract `sub` bands from `base` bands, returning sorted disjoint bands. */
function subtractMinuteBands(
  base: readonly { from: number; to: number }[],
  sub: readonly { from: number; to: number }[]
): { from: number; to: number }[] {
  let result = mergeMinuteBands(base);
  const cuts = mergeMinuteBands(sub);
  for (const cut of cuts) {
    const next: { from: number; to: number }[] = [];
    for (const seg of result) {
      if (cut.to <= seg.from || cut.from >= seg.to) {
        next.push(seg);
      } else {
        if (cut.from > seg.from) next.push({ from: seg.from, to: cut.from });
        if (cut.to < seg.to) next.push({ from: cut.to, to: seg.to });
      }
    }
    result = next;
  }
  return result;
}

function makeBlockWithTarget(
  template: AvailabilityBlock,
  id: string,
  overrides: {
    startsOn: ServiceDate;
    endsOn: ServiceDate | null;
    repeatWeekdays: number[];
    excludedDates: ServiceDate[];
    window: { version: 1; from: number; to: number } | null;
    source: AvailabilityBlockSource;
    guestMessage: string | null;
    staffNote: string | null;
    expiresAt: string | null;
  }
): AvailabilityBlock {
  const base = {
    id,
    startsOn: overrides.startsOn,
    endsOn: overrides.endsOn,
    repeatWeekdays: overrides.repeatWeekdays,
    excludedDates: overrides.excludedDates,
    window: overrides.window,
    source: overrides.source,
    guestMessage: overrides.guestMessage,
    staffNote: overrides.staffNote,
    expiresAt: overrides.expiresAt,
    deletedAt: null,
  };
  switch (template.targetKind) {
    case "venue":
      return { ...base, targetKind: "venue" };
    case "service":
      return { ...base, targetKind: "service", venueServiceId: template.venueServiceId };
    case "channel":
      return { ...base, targetKind: "channel", channels: [...template.channels] };
    case "section":
      return { ...base, targetKind: "section", sectionId: template.sectionId };
    case "table":
      return { ...base, targetKind: "table", tableIds: [...template.tableIds] };
  }
}

/**
 * Decompose multi-channel or multi-table blocks into atomic single-channel / single-table
 * blocks ONLY for blocks that participate in a conflict with another block.
 */
function decomposeConflictingMultiTargets(
  items: readonly AtomicBlock[],
  newId: (prefix: string) => string,
  reconciliations: FoldReconciliation[]
): AtomicBlock[] {
  const emptyJoin = new Map<string, readonly string[]>();
  const conflictingIndices = new Set<number>();
  for (let j = 0; j < items.length; j++) {
    for (let i = 0; i < j; i++) {
      const a = items[i]!.block;
      const b = items[j]!.block;
      if (
        sharedBlockTarget(a, b, emptyJoin) &&
        blockOverlapWindow(a, b) &&
        firstSharedBlockDate(a, b) !== null
      ) {
        conflictingIndices.add(i);
        conflictingIndices.add(j);
      }
    }
  }

  const out: AtomicBlock[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (!conflictingIndices.has(i)) {
      out.push(item);
      continue;
    }
    const b = item.block;
    if (b.targetKind === "channel" && b.channels.length > 1) {
      const ids: string[] = [];
      b.channels.forEach((ch, idx) => {
        const id = idx === 0 ? b.id : newId("blk-ch");
        ids.push(id);
        out.push({
          ...item,
          block: { ...b, id, channels: [ch] },
        });
      });
      reconciliations.push({
        kind: "block_split",
        sourceRuleIds: [item.sourceRuleId],
        targetIds: ids,
        detail: `Split overlapping multi-channel block ${item.sourceRuleId} per channel.`,
      });
    } else if (b.targetKind === "table" && b.tableIds.length > 1) {
      const ids: string[] = [];
      b.tableIds.forEach((tid, idx) => {
        const id = idx === 0 ? b.id : newId("blk-tbl");
        ids.push(id);
        out.push({
          ...item,
          block: { ...b, id, tableIds: [tid] },
        });
      });
      reconciliations.push({
        kind: "block_split",
        sourceRuleIds: [item.sourceRuleId],
        targetIds: ids,
        detail: `Split overlapping multi-table block ${item.sourceRuleId} per table.`,
      });
    } else {
      out.push(item);
    }
  }
  return out;
}

/**
 * Reconcile a group of blocks sharing the exact same atomic target key (e.g. `venue`,
 * `service:vs-dinner`, `channel:online`, `section:sec-patio`, `table:t1`) so that
 * zero pairs overlap on any date + minute window while preserving 100% identical
 * resolved bands, whole-day semantics, Tonight close_early bands, and guestMessages.
 */
function reconcileSameAtomicTarget(
  group: readonly AtomicBlock[],
  horizonStart: ServiceDate,
  horizonEnd: ServiceDate,
  newId: (prefix: string) => string,
  reconciliations: FoldReconciliation[]
): AtomicBlock[] {
  if (group.length <= 1 || !hasAnyBlockConflict(group.map((g) => g.block))) {
    return [...group];
  }

  const template = group[0]!.block;
  const sourceIds = [...new Set(group.map((g) => g.sourceRuleId))];
  const claimedIds = new Set<string>();
  const allocId = (preferred: string): string => {
    if (!claimedIds.has(preferred)) {
      claimedIds.add(preferred);
      return preferred;
    }
    return newId("blk-rec");
  };

  // Determine the finite date window to reconcile explicitly before any open-ended periodic tail.
  let maxFiniteDate = horizonEnd;
  for (const item of group) {
    const b = item.block;
    if (b.startsOn > maxFiniteDate) maxFiniteDate = b.startsOn;
    if (b.endsOn && b.endsOn > maxFiniteDate) maxFiniteDate = b.endsOn;
  }
  const hasOpenEnded = group.some(
    (g) => g.block.endsOn == null && g.block.source !== "tonight" && g.block.expiresAt == null
  );
  // If open-ended blocks exist, explicit range runs through maxFiniteDate, and periodic tail starts at maxFiniteDate + 1.
  let minStart = horizonStart;
  for (const item of group) {
    if (item.block.startsOn < minStart) minStart = item.block.startsOn;
  }
  const scanStart = minStart < horizonStart ? horizonStart : minStart;
  const scanEnd = maxFiniteDate;

  interface DayBlockSpec {
    window: { version: 1; from: number; to: number } | null;
    source: AvailabilityBlockSource;
    guestMessage: string | null;
    staffNote: string | null;
    expiresAt: string | null;
    preferredId: string;
    sourceRuleId: string;
    order: number;
    sig: string;
  }

  // Evaluate each date in [scanStart, scanEnd] and produce strictly disjoint block specs.
  const perDateSpecs = new Map<ServiceDate, DayBlockSpec[]>();
  const computeSpecsForActive = (active: readonly AtomicBlock[]): DayBlockSpec[] => {
    if (active.length === 0) return [];
    const sorted = [...active].sort((a, b) => a.order - b.order);
    const nonTonight = sorted.filter((x) => x.block.source !== "tonight");
    const tonight = sorted.filter((x) => x.block.source === "tonight");

    const lastMsg = (list: readonly AtomicBlock[]): string | null => {
      let msg: string | null = null;
      for (const item of list) {
        if (item.block.guestMessage) msg = item.block.guestMessage;
      }
      return msg;
    };
    const nonTonightMsg = lastMsg(nonTonight);
    const tonightMsg = lastMsg(tonight);
    const anyWholeDayNonTonight = nonTonight.some((x) => x.block.window == null);
    const anyWholeDayTonight = tonight.some((x) => x.block.window == null);

    // Whole-day takes precedence on this target (covers [0, 2880)).
    if (anyWholeDayNonTonight || anyWholeDayTonight) {
      const winner = anyWholeDayTonight
        ? tonight.find((x) => x.block.window == null)!
        : nonTonight.find((x) => x.block.window == null)!;
      const msg = tonightMsg ?? nonTonightMsg;
      const src: AvailabilityBlockSource = anyWholeDayTonight ? "tonight" : winner.block.source;
      const exp = anyWholeDayTonight ? (winner.block.expiresAt ?? null) : null;
      const sig = JSON.stringify(["WHOLE", src, msg, exp]);
      return [
        {
          window: null,
          source: src,
          guestMessage: msg,
          staffNote: winner.block.staffNote ?? null,
          expiresAt: exp,
          preferredId: winner.block.id,
          sourceRuleId: winner.sourceRuleId,
          order: winner.order,
          sig,
        },
      ];
    }

    // All active blocks are windowed: keep tonight bands (including close_early) intact
    // and subtract them from non-tonight bands so they are strictly disjoint.
    const tonightBands = mergeMinuteBands(
      tonight.map((x) => ({ from: x.block.window!.from, to: x.block.window!.to }))
    );
    const nonTonightBands = subtractMinuteBands(
      nonTonight.map((x) => ({ from: x.block.window!.from, to: x.block.window!.to })),
      tonightBands
    );

    const specs: DayBlockSpec[] = [];
    nonTonightBands.forEach((band, idx) => {
      const ref = nonTonight[Math.min(idx, nonTonight.length - 1)]!;
      const msg = idx === nonTonightBands.length - 1 ? nonTonightMsg : null;
      const sig = JSON.stringify(["W", band.from, band.to, ref.block.source, msg, null]);
      specs.push({
        window: { version: 1, from: band.from, to: band.to },
        source: ref.block.source,
        guestMessage: msg,
        staffNote: ref.block.staffNote ?? null,
        expiresAt: null,
        preferredId: ref.block.id,
        sourceRuleId: ref.sourceRuleId,
        order: ref.order,
        sig,
      });
    });
    const effectiveTonightMsg = tonightMsg ?? (nonTonightBands.length === 0 ? nonTonightMsg : null);
    tonightBands.forEach((band, idx) => {
      const ref = tonight[Math.min(idx, tonight.length - 1)]!;
      const msg = idx === tonightBands.length - 1 ? effectiveTonightMsg : null;
      const exp = ref.block.expiresAt ?? null;
      const sig = JSON.stringify(["W", band.from, band.to, "tonight", msg, exp]);
      specs.push({
        window: { version: 1, from: band.from, to: band.to },
        source: "tonight",
        guestMessage: msg,
        staffNote: ref.block.staffNote ?? null,
        expiresAt: exp,
        preferredId: ref.block.id,
        sourceRuleId: ref.sourceRuleId,
        order: ref.order,
        sig,
      });
    });
    return specs;
  };

  for (let d = scanStart; d <= scanEnd; d = addDays(d, 1)) {
    const active = group.filter((item) => blockCoversDate(item.block, d));
    if (active.length > 0) {
      perDateSpecs.set(d, computeSpecsForActive(active));
    }
  }

  // Coalesce contiguous dates sharing identical DayBlockSpec signatures (non-tonight only).
  const emitted: AtomicBlock[] = [];
  const openRuns = new Map<
    string,
    { startsOn: ServiceDate; endsOn: ServiceDate; spec: DayBlockSpec }
  >();

  const flushRun = (run: { startsOn: ServiceDate; endsOn: ServiceDate; spec: DayBlockSpec }) => {
    const id = allocId(run.spec.preferredId);
    emitted.push({
      sourceRuleId: run.spec.sourceRuleId,
      order: run.spec.order,
      block: makeBlockWithTarget(template, id, {
        startsOn: run.startsOn,
        endsOn: run.endsOn,
        repeatWeekdays: [],
        excludedDates: [],
        window: run.spec.window,
        source: run.spec.source,
        guestMessage: run.spec.guestMessage,
        staffNote: run.spec.staffNote,
        expiresAt: run.spec.expiresAt,
      }),
    });
  };

  for (let d = scanStart; d <= scanEnd; d = addDays(d, 1)) {
    const specs = perDateSpecs.get(d) ?? [];
    const presentSigs = new Set<string>();
    for (const spec of specs) {
      if (spec.source === "tonight") {
        flushRun({ startsOn: d, endsOn: d, spec });
        continue;
      }
      presentSigs.add(spec.sig);
      const existing = openRuns.get(spec.sig);
      if (existing && addDays(existing.endsOn, 1) === d) {
        existing.endsOn = d;
      } else {
        if (existing) flushRun(existing);
        openRuns.set(spec.sig, { startsOn: d, endsOn: d, spec });
      }
    }
    for (const [sig, run] of openRuns.entries()) {
      if (!presentSigs.has(sig)) {
        flushRun(run);
        openRuns.delete(sig);
      }
    }
  }
  for (const run of openRuns.values()) flushRun(run);

  // Periodic open-ended tail after scanEnd (disjoint across all weekdays 0..6 to +∞).
  if (hasOpenEnded) {
    const tailStart = addDays(scanEnd, 1);
    const openEndedItems = group.filter(
      (g) => g.block.endsOn == null && g.block.source !== "tonight" && g.block.expiresAt == null
    );
    const bySig = new Map<string, { spec: DayBlockSpec; weekdays: number[] }>();
    for (const wd of ALL_WEEKDAYS) {
      const activeOnWd = openEndedItems.filter(
        (g) => g.block.repeatWeekdays.length === 0 || g.block.repeatWeekdays.includes(wd)
      );
      const specs = computeSpecsForActive(activeOnWd);
      for (const spec of specs) {
        const entry = bySig.get(spec.sig);
        if (entry) entry.weekdays.push(wd);
        else bySig.set(spec.sig, { spec, weekdays: [wd] });
      }
    }
    for (const { spec, weekdays } of bySig.values()) {
      const id = allocId(spec.preferredId);
      emitted.push({
        sourceRuleId: spec.sourceRuleId,
        order: spec.order,
        block: makeBlockWithTarget(template, id, {
          startsOn: tailStart,
          endsOn: null,
          repeatWeekdays: weekdays.length === 7 ? [] : weekdays,
          excludedDates: [],
          window: spec.window,
          source: spec.source,
          guestMessage: spec.guestMessage,
          staffNote: spec.staffNote,
          expiresAt: null,
        }),
      });
    }
  }

  reconciliations.push({
    kind: "block_window_subtracted",
    sourceRuleIds: sourceIds,
    targetIds: emitted.map((e) => e.block.id),
    detail: `Reconciled overlapping blocks on target ${targetKeyOfBlock(template)} into ${emitted.length} disjoint block(s).`,
  });

  return emitted;
}

function mapSoftDeletedRule(
  rule: SoftDeletedV1DateRule,
  liveSchedules: ReadonlySet<string>
):
  | { target: "date_exception"; exception: DateException }
  | { target: "availability_block"; block: AvailabilityBlock; tables: AvailabilityBlockTable[] }
  | null {
  if (rule.kind === "skip") return null;

  if (rule.kind === "use_schedule") {
    if (!liveSchedules.has(rule.useScheduleId)) return null;
    return {
      target: "date_exception",
      exception: {
        id: rule.id,
        kind: "use_schedule",
        startsOn: rule.startsOn,
        endsOn: rule.endsOn ?? null,
        scheduleId: rule.useScheduleId,
        bookingOpensAt: rule.bookingOpensAt ?? null,
        source: toExceptionSource(rule.source, "manual"),
        holidayKey: rule.holidayKey ?? null,
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
        deletedAt: rule.deletedAt,
      },
    };
  }

  if (rule.kind === "special_hours") {
    return {
      target: "date_exception",
      exception: {
        id: rule.id,
        kind: "different_hours",
        startsOn: rule.startsOn,
        endsOn: rule.endsOn ?? rule.startsOn,
        services: {
          version: 1,
          services: rule.payload.services.map((s) => ({
            venueServiceId: s.venueServiceId,
            opensAt: s.opensAt,
            lastSeatingAt: s.lastSeatingAt,
            closesAt: s.closesAt,
            seating: s.seating,
            bookingTypes: [...s.bookingTypes],
          })),
        },
        pacingCap: null,
        bookingOpensAt: rule.bookingOpensAt ?? null,
        source: toExceptionSource(rule.source, "manual"),
        holidayKey: rule.holidayKey ?? null,
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
        deletedAt: rule.deletedAt,
      },
    };
  }

  if (rule.kind === "tonight" && "pacing" in rule.payload) {
    return {
      target: "date_exception",
      exception: {
        id: rule.id,
        kind: "different_hours",
        startsOn: rule.startsOn,
        endsOn: rule.startsOn,
        services: null,
        pacingCap: rule.payload.pacing.covers,
        bookingOpensAt: null,
        source: "tonight",
        holidayKey: null,
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
        expiresAt: rule.expiresAt ?? null,
        deletedAt: rule.deletedAt,
      },
    };
  }

  if (isWholeDayBoundedVenueClosure(rule)) {
    return {
      target: "date_exception",
      exception: {
        id: rule.id,
        kind: "closed",
        startsOn: rule.startsOn,
        endsOn: rule.seriesId != null ? rule.startsOn : (rule.endsOn ?? rule.startsOn),
        source: toExceptionSource(rule.source, "manual"),
        holidayKey: rule.holidayKey ?? null,
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
        deletedAt: rule.deletedAt,
      },
    };
  }

  // Otherwise maps to AvailabilityBlock.
  const isTonight = rule.kind === "tonight";
  let window: { version: 1; from: number; to: number } | null = null;
  if (isTonight) {
    if ("closeAt" in rule.payload) {
      window = { version: 1, from: rule.payload.closeAt, to: WHOLE_DAY.to };
    } else if ("stop" in rule.payload) {
      const wholeDay = rule.payload.stop.from === 0 && rule.payload.stop.to >= WHOLE_DAY.to;
      window =
        wholeDay && (rule.targetKind === "booking" || rule.targetKind === "tables")
          ? null
          : { version: 1, from: rule.payload.stop.from, to: rule.payload.stop.to };
    }
  } else {
    window = rule.window ? { version: 1, from: rule.window.from, to: rule.window.to } : null;
  }

  const common = {
    id: rule.id,
    startsOn: rule.startsOn,
    endsOn: isTonight || rule.seriesId != null ? rule.startsOn : (rule.endsOn ?? null),
    repeatWeekdays: isTonight || rule.seriesId != null ? [] : [...(rule.repeat?.weekdays ?? [])],
    excludedDates: [],
    window,
    source: isTonight ? ("tonight" as const) : toBlockSource(rule.source, rule.origin, "manual"),
    guestMessage: rule.guestMessage ?? null,
    staffNote: rule.staffNote ?? null,
    expiresAt: isTonight ? (rule.expiresAt ?? null) : null,
    deletedAt: rule.deletedAt,
  };

  if (rule.targetKind === "venue") {
    return { target: "availability_block", block: { ...common, targetKind: "venue" }, tables: [] };
  }
  if (rule.targetKind === "service" && rule.venueServiceId) {
    return {
      target: "availability_block",
      block: { ...common, targetKind: "service", venueServiceId: rule.venueServiceId },
      tables: [],
    };
  }
  if (rule.targetKind === "booking") {
    const channels =
      rule.bookingTypes && rule.bookingTypes.length > 0
        ? [...rule.bookingTypes]
        : [...ALL_CHANNELS];
    return {
      target: "availability_block",
      block: { ...common, targetKind: "channel", channels },
      tables: [],
    };
  }
  if (rule.targetKind === "tables") {
    if (rule.sectionId != null) {
      return {
        target: "availability_block",
        block: { ...common, targetKind: "section", sectionId: rule.sectionId },
        tables: [],
      };
    }
    const tableIds = [...new Set(rule.tableIds ?? [])];
    return {
      target: "availability_block",
      block: { ...common, targetKind: "table", tableIds },
      tables: tableIds.map((tableId) => ({ blockId: rule.id, tableId })),
    };
  }
  return null;
}

// ── Main entry point ────────────────────────────────────────────────────────

export function foldV1ToV2(v1: AvailabilityConfig, options: FoldV1ToV2Options): FoldV1ToV2Result {
  const newId = options.newId ?? defaultIdFactory();
  const horizonStart = addDays(options.today, -1);
  const horizonEnd = computeHorizonEnd(v1, options.today, options.horizonEnd);
  const reconciliations: FoldReconciliation[] = [];
  const ruleIdMap = new Map<string, FoldedRuleMapping>();

  const liveVenueServices = new Map(
    v1.venueServices.filter((v) => !v.archivedAt).map((v) => [v.id, v])
  );
  const liveVenueServiceIds = new Set(liveVenueServices.keys());
  const liveSchedules = new Map<string, Schedule>(
    v1.schedules.filter((s) => !s.archivedAt).map((s) => [s.id, s])
  );
  const liveScheduleIds = new Set(liveSchedules.keys());
  const rowsBySchedule = new Map<string, ScheduleService[]>();
  for (const row of v1.scheduleServices) {
    const list = rowsBySchedule.get(row.scheduleId) ?? [];
    list.push(row);
    rowsBySchedule.set(row.scheduleId, list);
  }

  // 1. Default WeeklySchedule (undated assignments + day-named schedules folded per weekday).
  const regularSchedule = [...liveSchedules.values()].find((s) => s.isRegular) ?? null;
  const defaultScheduleId = regularSchedule?.id ?? newId("ws-default");
  const weeklySchedules: WeeklySchedule[] = [
    {
      id: defaultScheduleId,
      name: regularSchedule?.name ?? "Regular week",
      isDefault: true,
      archivedAt: null,
    },
  ];
  const weeklyScheduleServices: WeeklyScheduleService[] = [];

  const undatedAssignments = v1.assignments.filter(
    (a) => a.startsOn == null && a.endsOn == null && liveScheduleIds.has(a.scheduleId)
  );
  const defaultDaySigs: string[] = [];
  for (const wd of ALL_WEEKDAYS) {
    const win = winningAssignmentOnWeekday(undatedAssignments, wd);
    const sourceRows = win ? (rowsBySchedule.get(win.scheduleId) ?? []) : [];
    defaultDaySigs.push(scheduleWeekdaySignature(sourceRows, liveVenueServiceIds, wd));
    weeklyScheduleServices.push(
      ...emitWeeklyRowsForWeekday(defaultScheduleId, wd, sourceRows, liveVenueServiceIds, newId)
    );
  }

  // Track materialized alternate WeeklySchedules (existing or synthesized).
  const emittedScheduleIds = new Set<string>([defaultScheduleId]);
  const ensureExistingScheduleEmitted = (scheduleId: string): string => {
    if (emittedScheduleIds.has(scheduleId)) return scheduleId;
    const sched = liveSchedules.get(scheduleId);
    if (!sched) return scheduleId;
    emittedScheduleIds.add(scheduleId);
    weeklySchedules.push({
      id: sched.id,
      name: sched.name,
      isDefault: false,
      archivedAt: null,
    });
    const sourceRows = rowsBySchedule.get(sched.id) ?? [];
    for (const wd of ALL_WEEKDAYS) {
      weeklyScheduleServices.push(
        ...emitWeeklyRowsForWeekday(sched.id, wd, sourceRows, liveVenueServiceIds, newId)
      );
    }
    return sched.id;
  };

  // Precompute 7-day signatures of all live non-default schedules for reuse.
  const existingScheduleDaySigs = new Map<string, string[]>();
  for (const sched of liveSchedules.values()) {
    if (sched.id === defaultScheduleId) continue;
    const rows = rowsBySchedule.get(sched.id) ?? [];
    existingScheduleDaySigs.set(
      sched.id,
      ALL_WEEKDAYS.map((wd) => scheduleWeekdaySignature(rows, liveVenueServiceIds, wd))
    );
  }

  const synthesizedByProfile = new Map<string, string>();
  const resolveScheduleForProfile = (
    winnersByWeekday: readonly (ScheduleAssignment | null)[],
    activeWeekdays: ReadonlySet<number>
  ): string | null => {
    const daySigs = ALL_WEEKDAYS.map((wd) => {
      const win = winnersByWeekday[wd] ?? null;
      return win
        ? scheduleWeekdaySignature(
            rowsBySchedule.get(win.scheduleId) ?? [],
            liveVenueServiceIds,
            wd
          )
        : "[]";
    });

    // If every weekday occurring in this segment already matches the default schedule, no exception needed.
    const matchesDefault = [...activeWeekdays].every((wd) => daySigs[wd] === defaultDaySigs[wd]);
    if (matchesDefault) return null;

    // Check if an existing live non-default schedule matches all occurring weekdays.
    for (const [schedId, sigs] of existingScheduleDaySigs.entries()) {
      if ([...activeWeekdays].every((wd) => sigs[wd] === daySigs[wd])) {
        return ensureExistingScheduleEmitted(schedId);
      }
    }

    // Synthesize a blended WeeklySchedule (deduplicated by full 7-day profile).
    const profileKey = JSON.stringify(daySigs);
    const cached = synthesizedByProfile.get(profileKey);
    if (cached) return cached;

    const synthId = newId("ws-blend");
    const winningNames = [
      ...new Set(
        winnersByWeekday.flatMap((w) =>
          w ? [liveSchedules.get(w.scheduleId)?.name ?? w.scheduleId] : []
        )
      ),
    ];
    const synthName = `${winningNames.slice(0, 2).join(" / ") || "Blended"} schedule`.slice(0, 60);
    weeklySchedules.push({
      id: synthId,
      name: synthName,
      isDefault: false,
      archivedAt: null,
    });
    emittedScheduleIds.add(synthId);
    for (const wd of ALL_WEEKDAYS) {
      const win = winnersByWeekday[wd] ?? null;
      const sourceRows = win ? (rowsBySchedule.get(win.scheduleId) ?? []) : [];
      weeklyScheduleServices.push(
        ...emitWeeklyRowsForWeekday(synthId, wd, sourceRows, liveVenueServiceIds, newId)
      );
    }
    synthesizedByProfile.set(profileKey, synthId);
    reconciliations.push({
      kind: "synthesized_weekday_schedule",
      sourceRuleIds: [...new Set(winnersByWeekday.flatMap((w) => (w ? [w.id] : [])))],
      targetIds: [synthId],
      detail: `Synthesized blended WeeklySchedule ${synthId} (${synthName}) for weekday-filtered dated assignment(s).`,
    });
    return synthId;
  };

  // 2. Partition timeline by dated ScheduleAssignment endpoints into pairwise disjoint use_schedule exceptions.
  const liveAssignments = v1.assignments.filter((a) => liveScheduleIds.has(a.scheduleId));
  const datedAssignments = liveAssignments.filter((a) => a.startsOn != null || a.endsOn != null);

  let assignmentExceptions: Extract<DateException, { kind: "use_schedule" }>[] = [];
  if (datedAssignments.length > 0) {
    const boundarySet = new Set<ServiceDate>([horizonStart]);
    for (const a of datedAssignments) {
      if (a.startsOn != null) boundarySet.add(a.startsOn);
      if (a.endsOn != null) boundarySet.add(addDays(a.endsOn, 1));
    }
    const boundaries = [...boundarySet].sort();

    interface Seg {
      startsOn: ServiceDate;
      endsOn: ServiceDate | null;
      scheduleId: string | null;
    }
    const segments: Seg[] = [];

    for (let i = 0; i < boundaries.length; i++) {
      const segStart = boundaries[i]!;
      const nextBoundary = boundaries[i + 1];
      const segEnd = nextBoundary !== undefined ? addDays(nextBoundary, -1) : null;
      if (segEnd !== null && segEnd < horizonStart) continue;
      const clampedStart = segStart < horizonStart ? horizonStart : segStart;
      if (segEnd !== null && clampedStart > segEnd) continue;

      const activeAssignments = liveAssignments.filter(
        (a) =>
          (a.startsOn == null || a.startsOn <= clampedStart) &&
          (a.endsOn == null || (segEnd !== null && a.endsOn >= segEnd))
      );
      const winners = ALL_WEEKDAYS.map((wd) => winningAssignmentOnWeekday(activeAssignments, wd));

      const occurringWeekdays = new Set<number>();
      if (segEnd === null || addDays(clampedStart, 6) <= segEnd) {
        for (const wd of ALL_WEEKDAYS) occurringWeekdays.add(wd);
      } else {
        for (let d = clampedStart; d <= segEnd; d = addDays(d, 1)) {
          occurringWeekdays.add(weekdayIndexOf(d));
        }
      }

      const scheduleId = resolveScheduleForProfile(winners, occurringWeekdays);
      const prev = segments[segments.length - 1];
      if (
        prev &&
        prev.scheduleId === scheduleId &&
        prev.endsOn !== null &&
        addDays(prev.endsOn, 1) === clampedStart
      ) {
        prev.endsOn = segEnd;
      } else {
        segments.push({ startsOn: clampedStart, endsOn: segEnd, scheduleId });
      }
    }

    assignmentExceptions = segments
      .filter((s): s is Seg & { scheduleId: string } => s.scheduleId !== null)
      .map((s) => ({
        id: newId("de-as"),
        kind: "use_schedule" as const,
        startsOn: s.startsOn,
        endsOn: s.endsOn,
        scheduleId: s.scheduleId,
        bookingOpensAt: null,
        source: "manual" as const,
        holidayKey: null,
        guestMessage: null,
        staffNote: null,
        deletedAt: null,
      }));
  }

  // 3. Evaluate day-level DateRules across [horizonStart, horizonEnd] and reconcile laminarly.
  const divertedVenueClosures: AtomicBlock[] = [];
  const dayRuleDates = new Set<ServiceDate>();
  const dayRuleCandidates = v1.dateRules.filter(
    (r) =>
      r.kind === "use_schedule" ||
      r.kind === "special_hours" ||
      isWholeDayBoundedVenueClosure(r) ||
      (r.kind === "tonight" && "pacing" in r.payload)
  );
  const hasAnyDayRule = dayRuleCandidates.length > 0;

  const dayOutcomes = new Map<ServiceDate, DayOutcome>();
  const ruleOrderMap = new Map<string, number>();
  v1.dateRules.forEach((r, i) => ruleOrderMap.set(r.id, i));

  // Track dates where an open-ended use_schedule DateRule extends past horizonEnd.
  const openEndedUseScheduleRules = v1.dateRules.filter(
    (r): r is Extract<DateRule, { kind: "use_schedule" }> =>
      r.kind === "use_schedule" &&
      r.endsOn == null &&
      r.repeat == null &&
      r.seriesId == null &&
      liveScheduleIds.has(r.useScheduleId)
  );

  if (hasAnyDayRule) {
    let dayScanStart = horizonEnd;
    let dayScanEnd = horizonStart;
    for (const r of dayRuleCandidates) {
      if (r.startsOn < dayScanStart) dayScanStart = r.startsOn;
      if (r.endsOn == null && r.seriesId == null && r.kind !== "tonight") {
        dayScanEnd = horizonEnd;
      } else {
        const end =
          r.seriesId != null || r.kind === "tonight" ? r.startsOn : (r.endsOn ?? r.startsOn);
        if (end > dayScanEnd) dayScanEnd = end;
      }
    }
    if (dayScanStart < horizonStart) dayScanStart = horizonStart;
    if (dayScanEnd > horizonEnd) dayScanEnd = horizonEnd;

    for (let d = dayScanStart; d <= dayScanEnd; d = addDays(d, 1)) {
      const rules = activeRules(v1.dateRules, d);
      const useSched = ofKind(rules, "use_schedule")
        .filter((r) => liveScheduleIds.has(r.useScheduleId))
        .at(-1);
      const special = ofKind(rules, "special_hours").at(-1);
      const wholeDayVenueClosures = ofKind(rules, "closure").filter(isWholeDayBoundedVenueClosure);
      const tonightPacings = ofKind(rules, "tonight").filter((r) => "pacing" in r.payload);

      if (
        !useSched &&
        !special &&
        wholeDayVenueClosures.length === 0 &&
        tonightPacings.length === 0
      ) {
        continue;
      }

      dayRuleDates.add(d);

      // If BOTH whole-day bounded venue closure AND tonight(pacing) exist on the same date,
      // divert the whole-day venue closure to an AvailabilityBlock so DateException can hold pacingCap
      // without violating Invariant E3 (cannot put pacingCap on closed date).
      let effectiveWholeDayClosed = wholeDayVenueClosures;
      if (tonightPacings.length > 0 && wholeDayVenueClosures.length > 0) {
        for (const vc of wholeDayVenueClosures) {
          const meta = options.ruleMetadata?.get(vc.id);
          divertedVenueClosures.push({
            sourceRuleId: vc.id,
            order: ruleOrderMap.get(vc.id) ?? 0,
            block: {
              id: vc.id,
              targetKind: "venue",
              startsOn: d,
              endsOn: d,
              repeatWeekdays: [],
              excludedDates: [],
              window: null,
              source: toBlockSource(meta?.source, vc.origin, "manual"),
              guestMessage: vc.guestMessage ?? null,
              staffNote: vc.staffNote ?? null,
              expiresAt: null,
              deletedAt: null,
            },
          });
        }
        effectiveWholeDayClosed = [];
      }

      // Case A: Whole-day bounded venue closure wins at the day level.
      if (effectiveWholeDayClosed.length > 0) {
        const lastClosure = effectiveWholeDayClosed[effectiveWholeDayClosed.length - 1]!;
        const meta = options.ruleMetadata?.get(lastClosure.id);
        let msg: string | null = special?.guestMessage ?? null;
        for (const c of effectiveWholeDayClosed) {
          if (c.guestMessage) msg = c.guestMessage;
        }
        const src = toExceptionSource(meta?.source, "manual");
        const holidayKey = meta?.holidayKey ?? null;
        const staffNote = lastClosure.staffNote ?? null;
        dayOutcomes.set(d, {
          kind: "closed",
          sourceRuleId: lastClosure.id,
          guestMessage: msg,
          staffNote,
          source: src,
          holidayKey,
          key: JSON.stringify(["closed", lastClosure.id, msg, staffNote, src, holidayKey]),
          singleDateOnly: false,
        });
        continue;
      }

      // Compute Tonight pacing cap (if any).
      let pacingCap: number | null = null;
      let tonightPacingRule: Extract<DateRule, { kind: "tonight" }> | null = null;
      let tonightPacingMsg: string | null = null;
      for (const tp of tonightPacings) {
        if ("pacing" in tp.payload) {
          pacingCap = Math.min(pacingCap ?? Infinity, tp.payload.pacing.covers);
          tonightPacingRule = tp;
          if (tp.guestMessage) tonightPacingMsg = tp.guestMessage;
        }
      }

      // Case B: special_hours (optionally merged with Tonight pacingCap).
      if (special) {
        const meta = options.ruleMetadata?.get(special.id);
        const services: DateExceptionServiceV2[] = special.payload.services
          .filter((s) => liveVenueServiceIds.has(s.venueServiceId))
          .map((s) => ({
            venueServiceId: s.venueServiceId,
            opensAt: s.opensAt,
            lastSeatingAt: s.lastSeatingAt,
            closesAt: s.closesAt,
            seating: s.seating,
            bookingTypes: [...s.bookingTypes],
          }));
        const msg = tonightPacingMsg ?? special.guestMessage ?? null;
        const src: DateExceptionSource =
          tonightPacingMsg !== null ? "tonight" : toExceptionSource(meta?.source, "manual");
        const holidayKey = meta?.holidayKey ?? null;
        const bookingOpensAt = meta?.bookingOpensAt ?? null;
        const staffNote = special.staffNote ?? null;
        const expiresAt = tonightPacingRule?.expiresAt ?? null;
        if (pacingCap !== null && tonightPacingRule) {
          reconciliations.push({
            kind: "exception_merged_tonight_pacing",
            sourceRuleIds: [special.id, tonightPacingRule.id],
            targetIds: [special.id],
            detail: `Merged Tonight pacingCap=${pacingCap} onto different_hours exception ${special.id} on ${d}.`,
          });
        }
        dayOutcomes.set(d, {
          kind: "different_hours",
          sourceRuleId: special.id,
          services,
          pacingCap,
          bookingOpensAt,
          guestMessage: msg,
          staffNote,
          source: src,
          holidayKey,
          expiresAt,
          key: JSON.stringify([
            "different_hours",
            special.id,
            services,
            pacingCap,
            bookingOpensAt,
            msg,
            staffNote,
            src,
          ]),
          singleDateOnly: pacingCap !== null,
        });
        continue;
      }

      // Case C: Tonight pacingCap without special_hours.
      if (pacingCap !== null && tonightPacingRule) {
        if (useSched) {
          // Materialize the use_schedule's weekday services into different_hours on `d`
          // with pacingCap (per architecture.md §4).
          const wd = weekdayIndexOf(d);
          const resolved = servicesOn(
            rowsBySchedule.get(useSched.useScheduleId) ?? [],
            liveVenueServices,
            wd
          );
          const services: DateExceptionServiceV2[] = resolved.map((s) => ({
            venueServiceId: s.venueServiceId,
            opensAt: s.opensAt,
            lastSeatingAt: s.lastSeatingAt,
            closesAt: s.closesAt,
            seating: s.seating,
            bookingTypes: [...s.bookingTypes],
            ...(s.pacing || s.bufferMinutes
              ? {
                  rules: {
                    version: 1 as const,
                    ...(s.pacing ? { pacing: s.pacing } : {}),
                    ...(s.bufferMinutes ? { bufferMinutes: s.bufferMinutes } : {}),
                  },
                }
              : {}),
          }));
          const meta = options.ruleMetadata?.get(useSched.id);
          dayOutcomes.set(d, {
            kind: "different_hours",
            sourceRuleId: tonightPacingRule.id,
            services,
            pacingCap,
            bookingOpensAt: meta?.bookingOpensAt ?? null,
            guestMessage: tonightPacingMsg,
            staffNote: tonightPacingRule.staffNote ?? null,
            source: "tonight",
            holidayKey: null,
            expiresAt: tonightPacingRule.expiresAt ?? null,
            key: JSON.stringify([
              "different_hours_mat",
              tonightPacingRule.id,
              services,
              pacingCap,
              tonightPacingMsg,
            ]),
            singleDateOnly: true,
          });
        } else {
          // Pure metadata-only different_hours (`services: null`), inheriting baseline schedule!
          dayOutcomes.set(d, {
            kind: "different_hours",
            sourceRuleId: tonightPacingRule.id,
            services: null,
            pacingCap,
            bookingOpensAt: null,
            guestMessage: tonightPacingMsg,
            staffNote: tonightPacingRule.staffNote ?? null,
            source: "tonight",
            holidayKey: null,
            expiresAt: tonightPacingRule.expiresAt ?? null,
            key: JSON.stringify([
              "different_hours_meta",
              tonightPacingRule.id,
              pacingCap,
              tonightPacingMsg,
            ]),
            singleDateOnly: true,
          });
        }
        continue;
      }

      // Case D: use_schedule DateRule.
      if (useSched) {
        const meta = options.ruleMetadata?.get(useSched.id);
        const scheduleId = ensureExistingScheduleEmitted(useSched.useScheduleId);
        const src = toExceptionSource(meta?.source, "manual");
        const holidayKey = meta?.holidayKey ?? null;
        const bookingOpensAt = meta?.bookingOpensAt ?? null;
        const staffNote = useSched.staffNote ?? null;
        // Note: V1 `resolve-day.ts` does NOT emit guestMessage from `use_schedule` rules.
        dayOutcomes.set(d, {
          kind: "use_schedule",
          sourceRuleId: useSched.id,
          scheduleId,
          bookingOpensAt,
          guestMessage: null,
          staffNote,
          source: src,
          holidayKey,
          key: JSON.stringify([
            "use_schedule",
            useSched.id,
            scheduleId,
            bookingOpensAt,
            staffNote,
            src,
            holidayKey,
          ]),
          singleDateOnly: false,
        });
      }
    }
  }

  // Coalesce contiguous identical DayOutcomes into pairwise disjoint CandidateRuns.
  const runs: CandidateRun[] = [];
  const sortedRuleDates = [...dayRuleDates].sort();
  for (const d of sortedRuleDates) {
    const outcome = dayOutcomes.get(d)!;
    const prev = runs[runs.length - 1];
    if (
      prev &&
      !outcome.singleDateOnly &&
      !prev.outcome.singleDateOnly &&
      prev.endsOn !== null &&
      addDays(prev.endsOn, 1) === d &&
      prev.outcome.key === outcome.key
    ) {
      prev.endsOn = d;
    } else {
      runs.push({ startsOn: d, endsOn: d, outcome });
    }
  }

  // If the last run comes from an open-ended use_schedule DateRule reaching horizonEnd,
  // keep it open-ended (`endsOn: null`) and end-date any existing open-ended assignment exception.
  const lastRun = runs[runs.length - 1];
  if (
    lastRun &&
    lastRun.endsOn === horizonEnd &&
    lastRun.outcome.kind === "use_schedule" &&
    openEndedUseScheduleRules.some((r) => r.id === lastRun.outcome.sourceRuleId)
  ) {
    lastRun.endsOn = null;
  }

  // Reconcile runs against `assignmentExceptions` to a fixed point so every surviving pair
  // is guaranteed disjoint or strictly nested (E1) with at most one open-ended use_schedule (E2).
  let changed = true;
  while (changed) {
    changed = false;
    for (const run of runs) {
      // Special case: metadata-only different_hours (`services: null`) sharing exact single-date
      // span with an assignmentException: materialize that assignment's weekday services so we
      // don't lose them when subtracting the assignmentException!
      if (
        run.outcome.kind === "different_hours" &&
        run.outcome.services === null &&
        run.endsOn === run.startsOn
      ) {
        const exactMatch = assignmentExceptions.find(
          (a) => a.startsOn === run.startsOn && a.endsOn === run.endsOn
        );
        if (exactMatch) {
          const wd = weekdayIndexOf(run.startsOn);
          const rows = weeklyScheduleServices.filter(
            (r) => r.weeklyScheduleId === exactMatch.scheduleId && r.weekday === wd
          );
          run.outcome.services = rows.map((r) => ({
            venueServiceId: r.venueServiceId,
            opensAt: r.opensAt,
            lastSeatingAt: r.lastSeatingAt,
            closesAt: r.closesAt,
            seating: r.seating,
            bookingTypes: [...r.bookingTypes],
            ...(r.rules ? { rules: r.rules } : {}),
          }));
        }
      }

      const nextAssign: Extract<DateException, { kind: "use_schedule" }>[] = [];
      for (const a of assignmentExceptions) {
        const bothOpenEnded = run.endsOn === null && a.endsOn === null;
        if (!bothOpenEnded && intervalStrictlyContains(a, run)) {
          nextAssign.push(a);
        } else {
          const subtracted = subtractRange(a, run.startsOn, run.endsOn, newId);
          if (
            subtracted.length !== 1 ||
            subtracted[0]!.startsOn !== a.startsOn ||
            subtracted[0]!.endsOn !== a.endsOn
          ) {
            changed = true;
          }
          nextAssign.push(...subtracted);
        }
      }
      assignmentExceptions = nextAssign;
    }
  }

  // Materialize DateExceptions from runs (preserving DateRule.id on the first fragment).
  const ruleExceptions: DateException[] = [];
  const usedRuleIds = new Set<string>();
  const fragmentsByRule = new Map<
    string,
    { id: string; startsOn: ServiceDate; endsOn: ServiceDate | null }[]
  >();

  for (const run of runs) {
    const srcId = run.outcome.sourceRuleId;
    const id = usedRuleIds.has(srcId) ? newId("de") : srcId;
    usedRuleIds.add(srcId);
    const frags = fragmentsByRule.get(srcId) ?? [];
    frags.push({ id, startsOn: run.startsOn, endsOn: run.endsOn });
    fragmentsByRule.set(srcId, frags);

    const base = {
      id,
      startsOn: run.startsOn,
      source: run.outcome.source,
      holidayKey: run.outcome.holidayKey ?? null,
      guestMessage: run.outcome.guestMessage ?? null,
      staffNote: run.outcome.staffNote ?? null,
      expiresAt: run.outcome.expiresAt ?? null,
      deletedAt: null,
    };

    if (run.outcome.kind === "closed") {
      ruleExceptions.push({
        ...base,
        kind: "closed",
        endsOn: run.endsOn ?? run.startsOn,
      });
    } else if (run.outcome.kind === "use_schedule") {
      ruleExceptions.push({
        ...base,
        kind: "use_schedule",
        endsOn: run.endsOn,
        scheduleId: run.outcome.scheduleId!,
        bookingOpensAt: run.outcome.bookingOpensAt ?? null,
      });
    } else {
      ruleExceptions.push({
        ...base,
        kind: "different_hours",
        endsOn: run.endsOn ?? run.startsOn,
        services:
          run.outcome.services != null ? { version: 1, services: run.outcome.services } : null,
        pacingCap: run.outcome.pacingCap ?? null,
        bookingOpensAt: run.outcome.bookingOpensAt ?? null,
      });
    }
  }

  for (const [srcId, frags] of fragmentsByRule.entries()) {
    ruleIdMap.set(srcId, {
      target: "date_exception",
      ids: frags.map((f) => f.id),
      ...(frags.length > 1 ? { fragments: frags } : {}),
    });
    if (frags.length > 1) {
      reconciliations.push({
        kind: "exception_split",
        sourceRuleIds: [srcId],
        targetIds: frags.map((f) => f.id),
        detail: `Split overlapping/skipped day rule ${srcId} into ${frags.length} laminar DateException fragment(s).`,
      });
    }
  }

  const liveDateExceptions: DateException[] = [...assignmentExceptions, ...ruleExceptions];

  // 4. Build AvailabilityBlocks (preserving repeatWeekdays, inline excludedDates, ADR-032 section targetKind).
  // Collect dates replaced by `skip` or one-date `seriesId` edits per parent series ID.
  const excludedBySeries = new Map<string, Set<ServiceDate>>();
  for (const r of v1.dateRules) {
    if (r.seriesId != null) {
      const set = excludedBySeries.get(r.seriesId) ?? new Set<ServiceDate>();
      set.add(r.startsOn);
      excludedBySeries.set(r.seriesId, set);
    }
  }

  const rawBlocks: AtomicBlock[] = [...divertedVenueClosures];
  const divertedIds = new Set(divertedVenueClosures.map((d) => d.sourceRuleId));

  for (let i = 0; i < v1.dateRules.length; i++) {
    const rule = v1.dateRules[i]!;
    if (rule.kind === "skip" || rule.kind === "use_schedule" || rule.kind === "special_hours") {
      continue;
    }
    if (rule.kind === "tonight" && "pacing" in rule.payload) continue;
    if (isWholeDayBoundedVenueClosure(rule)) {
      // Already handled as DateException (or diverted per-date above if colliding with tonight pacing).
      if (divertedIds.has(rule.id)) continue;
      continue;
    }
    if (
      rule.endsOn != null &&
      rule.endsOn < rule.startsOn &&
      rule.seriesId == null &&
      rule.kind !== "tonight"
    ) {
      continue;
    }

    const meta = options.ruleMetadata?.get(rule.id);
    const isTonight = rule.kind === "tonight";
    const isSeriesEdit = rule.seriesId != null;

    if (isTonight && "closeAt" in rule.payload) {
      if (rule.targetKind !== "venue" && rule.targetKind !== "service") continue;
      if (rule.targetKind === "service" && !rule.venueServiceId) continue;
      if (rule.payload.closeAt >= WHOLE_DAY.to) continue;
      const common = {
        id: rule.id,
        startsOn: rule.startsOn,
        endsOn: rule.startsOn,
        repeatWeekdays: [],
        excludedDates: [],
        window: { version: 1 as const, from: rule.payload.closeAt, to: WHOLE_DAY.to },
        source: "tonight" as const,
        guestMessage: rule.guestMessage ?? null,
        staffNote: rule.staffNote ?? null,
        expiresAt: rule.expiresAt ?? null,
        deletedAt: null,
      };
      rawBlocks.push({
        sourceRuleId: rule.id,
        order: i,
        isCloseEarly: true,
        block:
          rule.targetKind === "venue"
            ? { ...common, targetKind: "venue" }
            : { ...common, targetKind: "service", venueServiceId: rule.venueServiceId! },
      });
      continue;
    }

    let window: { version: 1; from: number; to: number } | null = null;
    if (isTonight && "stop" in rule.payload) {
      if (rule.payload.stop.to <= rule.payload.stop.from) continue;
      const wholeDay = rule.payload.stop.from === 0 && rule.payload.stop.to >= WHOLE_DAY.to;
      window =
        wholeDay && (rule.targetKind === "booking" || rule.targetKind === "tables")
          ? null
          : { version: 1, from: rule.payload.stop.from, to: rule.payload.stop.to };
    } else if (rule.window != null) {
      if (rule.window.to <= rule.window.from) continue;
      window = { version: 1, from: rule.window.from, to: rule.window.to };
    }

    const repeatWeekdays = isTonight || isSeriesEdit ? [] : [...(rule.repeat?.weekdays ?? [])];
    const endsOn = isTonight || isSeriesEdit ? rule.startsOn : (rule.endsOn ?? null);
    const rawExcluded = [...(excludedBySeries.get(rule.id) ?? [])]
      .filter(
        (d) =>
          d >= rule.startsOn &&
          (endsOn == null || d <= endsOn) &&
          (repeatWeekdays.length === 0 || repeatWeekdays.includes(weekdayIndexOf(d)))
      )
      .sort();

    const common = {
      id: rule.id,
      startsOn: rule.startsOn,
      endsOn,
      repeatWeekdays,
      excludedDates: rawExcluded,
      window,
      source: isTonight ? ("tonight" as const) : toBlockSource(meta?.source, rule.origin, "manual"),
      guestMessage: rule.guestMessage ?? null,
      staffNote: rule.staffNote ?? null,
      expiresAt: isTonight ? (rule.expiresAt ?? null) : null,
      deletedAt: null,
    };

    if (rule.targetKind === "venue") {
      rawBlocks.push({
        sourceRuleId: rule.id,
        order: i,
        block: { ...common, targetKind: "venue" },
      });
    } else if (rule.targetKind === "service") {
      if (!rule.venueServiceId) continue;
      rawBlocks.push({
        sourceRuleId: rule.id,
        order: i,
        block: { ...common, targetKind: "service", venueServiceId: rule.venueServiceId },
      });
    } else if (rule.targetKind === "booking") {
      const channels =
        rule.bookingTypes && rule.bookingTypes.length > 0
          ? [...rule.bookingTypes]
          : [...ALL_CHANNELS];
      rawBlocks.push({
        sourceRuleId: rule.id,
        order: i,
        block: { ...common, targetKind: "channel", channels },
      });
    } else if (rule.targetKind === "tables") {
      if (rule.sectionId != null) {
        rawBlocks.push({
          sourceRuleId: rule.id,
          order: i,
          block: { ...common, targetKind: "section", sectionId: rule.sectionId },
        });
      } else {
        const tableIds = [...new Set(rule.tableIds ?? [])];
        if (tableIds.length === 0) continue;
        rawBlocks.push({
          sourceRuleId: rule.id,
          order: i,
          block: { ...common, targetKind: "table", tableIds },
        });
      }
    }
  }

  // Reconcile same-target overlapping blocks.
  const decomposed = decomposeConflictingMultiTargets(rawBlocks, newId, reconciliations);
  const byAtomicTarget = new Map<string, AtomicBlock[]>();
  for (const item of decomposed) {
    const key = targetKeyOfBlock(item.block);
    const list = byAtomicTarget.get(key) ?? [];
    list.push(item);
    byAtomicTarget.set(key, list);
  }

  const reconciledAtomic: AtomicBlock[] = [];
  for (const group of byAtomicTarget.values()) {
    reconciledAtomic.push(
      ...reconcileSameAtomicTarget(group, horizonStart, horizonEnd, newId, reconciliations)
    );
  }
  // Preserve original relative V1 rule ordering so guestMessage resolution matches V1.
  reconciledAtomic.sort((a, b) => a.order - b.order);

  // Align guestMessage for the two cross-layer V1->V2 ordering inversions:
  // (1) An earlier non-tonight block with a guestMessage overlapping a later DateException(closed) with a guestMessage.
  // (2) An earlier tonight block with a guestMessage on the same date as a later tonight(pacing) DateException with a guestMessage.
  const closedExcWithOrder = liveDateExceptions
    .filter(
      (e): e is Extract<DateException, { kind: "closed" }> =>
        e.kind === "closed" && Boolean(e.guestMessage)
    )
    .map((e) => ({ exc: e, order: ruleOrderMap.get(e.id) ?? -1 }))
    .filter((x) => x.order >= 0);

  const tonightExcMsgByDate = new Map<ServiceDate, { msg: string; order: number }>();
  for (const r of v1.dateRules) {
    if (r.kind === "tonight" && "pacing" in r.payload && r.guestMessage) {
      tonightExcMsgByDate.set(r.startsOn, {
        msg: r.guestMessage,
        order: ruleOrderMap.get(r.id) ?? 0,
      });
    }
  }

  const finalLiveBlocks: AvailabilityBlock[] = [];
  for (const item of reconciledAtomic) {
    let blk = item.block;
    if (blk.source === "tonight" && blk.guestMessage) {
      const tp = tonightExcMsgByDate.get(blk.startsOn);
      if (tp && tp.order > item.order) {
        blk = { ...blk, guestMessage: tp.msg };
      }
    } else if (blk.source !== "tonight" && blk.guestMessage && closedExcWithOrder.length > 0) {
      // Check if any later closed DateException with guestMessage covers all dates of this block.
      const laterClosed = closedExcWithOrder.filter(
        (c) =>
          c.order > item.order &&
          c.exc.startsOn <= blk.startsOn &&
          blk.endsOn != null &&
          blk.endsOn <= c.exc.endsOn
      );
      const last = laterClosed[laterClosed.length - 1];
      if (last && last.exc.guestMessage) {
        blk = { ...blk, guestMessage: last.exc.guestMessage };
      }
    }
    finalLiveBlocks.push(blk);

    const existing = ruleIdMap.get(item.sourceRuleId);
    const frag = { id: blk.id, startsOn: blk.startsOn, endsOn: blk.endsOn ?? null };
    if (existing && existing.target === "availability_block") {
      existing.ids.push(blk.id);
      existing.fragments = [...(existing.fragments ?? []), frag];
    } else if (!existing) {
      ruleIdMap.set(item.sourceRuleId, {
        target: "availability_block",
        ids: [blk.id],
        fragments: [frag],
      });
    }
  }

  // Generate AvailabilityBlockTable join rows for all live `table` blocks.
  const availabilityBlockTables: AvailabilityBlockTable[] = [];
  for (const blk of finalLiveBlocks) {
    if (blk.targetKind === "table") {
      for (const tableId of blk.tableIds) {
        availabilityBlockTables.push({ blockId: blk.id, tableId });
      }
    }
  }

  // 5. Preserve soft-deleted DateRules referenced by ClosureOutcomes (original id & deletedAt intact).
  const softDeletedExceptions: DateException[] = [];
  const softDeletedBlocks: AvailabilityBlock[] = [];
  for (const delRule of options.softDeletedDateRules ?? []) {
    const mapped = mapSoftDeletedRule(delRule, liveScheduleIds);
    if (!mapped) continue;
    if (mapped.target === "date_exception") {
      softDeletedExceptions.push(mapped.exception);
      ruleIdMap.set(delRule.id, { target: "date_exception", ids: [mapped.exception.id] });
    } else {
      softDeletedBlocks.push(mapped.block);
      availabilityBlockTables.push(...mapped.tables);
      ruleIdMap.set(delRule.id, { target: "availability_block", ids: [mapped.block.id] });
    }
    reconciliations.push({
      kind: "soft_deleted_preserved",
      sourceRuleIds: [delRule.id],
      targetIds: [delRule.id],
      detail: `Preserved soft-deleted DateRule ${delRule.id} (deletedAt=${delRule.deletedAt}) for ClosureOutcome FK integrity.`,
    });
  }

  return {
    config: {
      venueServices: v1.venueServices,
      weeklySchedules,
      weeklyScheduleServices,
      dateExceptions: [...liveDateExceptions, ...softDeletedExceptions],
      availabilityBlocks: [...finalLiveBlocks, ...softDeletedBlocks],
      availabilityBlockTables,
    },
    ruleIdMap,
    reconciliations,
  };
}
