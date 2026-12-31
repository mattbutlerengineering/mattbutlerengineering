import { partyFitsTable, type DurationRule, type VenueSettings } from "@mbe/types";

/**
 * Table fit, conflict and pacing — the per-slot rules, moved here from the
 * reservations service's `slot-rules.ts` so every booking path judges a slot
 * the same way (ADR-030). Pure: the current instant is always an argument.
 */

/** What a party of 3 to 4 gets when the venue has not set its own booking length. */
const DEFAULT_DURATION = 90; // minutes
const MIN_DURATION = 15; // minutes

/** The standard lengths, scaled around the venue's own `defaultReservationDuration` (#15398). */
function standardDurationRules(settings?: EngineSettings | null): DurationRule[] {
  const length = settings?.defaultReservationDuration || DEFAULT_DURATION;
  return [
    {
      minPartySize: 1,
      maxPartySize: 2,
      durationMinutes: Math.max(MIN_DURATION, length - 15),
    },
    { minPartySize: 3, maxPartySize: 4, durationMinutes: length },
    { minPartySize: 5, maxPartySize: 6, durationMinutes: length + 15 },
    { minPartySize: 7, maxPartySize: 10, durationMinutes: length + 30 },
  ];
}

export const DEFAULT_SLOT_INTERVAL = 15; // minutes

const MS_PER_MINUTE = 60_000;

/** The venue settings the engine reads. */
export type EngineSettings = Pick<
  VenueSettings,
  | "durationRules"
  | "defaultReservationDuration"
  | "pacingRules"
  | "slotIntervalMinutes"
  | "maxPartySize"
>;

export interface TableFilter {
  id: string;
  capacity: number;
  minCovers: number;
  maxCovers: number | null;
  isActive: boolean;
  /** Floor-plan section this table belongs to, when assigned (#10485). */
  sectionId?: string | null;
}

export interface TableCandidate {
  id: string;
  capacity: number;
  priority: number;
}

export interface ReservationSlim {
  id: string;
  tableId: string;
  /** All constituent table IDs occupied when booked via a joinable combination (#10483). */
  occupiedTableIds?: readonly string[];
  startTime: Date;
  endTime: Date;
  partySize: number;
}

export interface HoldSlim {
  id: string;
  tableId: string;
  /** All constituent table IDs held when booked via a joinable combination (#10483). */
  occupiedTableIds?: readonly string[];
  startTime: Date;
  endTime: Date;
  partySize: number;
  expiresAt: Date;
}

function occupiesTable(
  entry: { tableId: string; occupiedTableIds?: readonly string[] },
  tableId: string
): boolean {
  return entry.tableId === tableId || (entry.occupiedTableIds?.includes(tableId) ?? false);
}

type DateThreshold = { lt: Date } | { gt: Date };

function passesThreshold(value: Date, threshold: DateThreshold): boolean {
  return "lt" in threshold ? value < threshold.lt : value > threshold.gt;
}

/** The rule for this party size, or null when the rules have none. */
function matchingRule(partySize: number, rules: readonly DurationRule[]): number | null {
  const rule = rules.find((r) => partySize >= r.minPartySize && partySize <= r.maxPartySize);
  return rule?.durationMinutes ?? null;
}

/** The largest rule, plus 15 minutes for every two guests past it. */
function extendLargestRule(partySize: number, rules: readonly DurationRule[]): number {
  const largest = rules.reduce((max, r) => (r.maxPartySize > max.maxPartySize ? r : max));
  return largest.durationMinutes + Math.ceil((partySize - largest.maxPartySize) / 2) * 15;
}

/**
 * How long a party holds its table: the venue's own rule for that size, else the standard lengths
 * around the venue's booking length.
 */
export function estimateDuration(partySize: number, settings?: EngineSettings | null): number {
  const standardRules = standardDurationRules(settings);
  const standard = () =>
    matchingRule(partySize, standardRules) ?? extendLargestRule(partySize, standardRules);

  // An empty array is treated as unset.
  const own = settings?.durationRules ?? [];
  if (own.length === 0) return standard();
  const matched = matchingRule(partySize, own);
  if (matched !== null) return matched;
  // Below or between the venue's rules: the standard lengths, which cover every small party.
  if (partySize < Math.max(...own.map((r) => r.maxPartySize))) return standard();
  // Larger than all of them: never less than a smaller party gets.
  const extended = extendLargestRule(partySize, own);
  return settings?.defaultReservationDuration ? Math.max(extended, standard()) : extended;
}

/**
 * Duration estimate for a booking starting in `service`: the service's own `durationRules`
 * for the party sizes they reach, and `estimateDuration(partySize, settings)` for the rest
 * (#12842, #14743). A party larger than every rule extends the service's largest one.
 */
export function estimateDurationForService(
  partySize: number,
  settings?: EngineSettings | null,
  service?: { durationRules?: readonly DurationRule[] } | null
): number {
  const rules = service?.durationRules ?? [];
  const covered = rules.some((r) => partySize >= r.minPartySize && partySize <= r.maxPartySize);
  const largerThanAll = rules.every((r) => partySize > r.maxPartySize);
  if (rules.length === 0 || !(covered || largerThanAll)) {
    return estimateDuration(partySize, settings);
  }
  // The service's lengths come before the venue's own, for a party larger than all of them too.
  return estimateDuration(partySize, {
    ...settings,
    durationRules: [...rules],
    defaultReservationDuration: undefined,
  });
}

export function filterSuitableTables<T extends TableFilter>(
  tables: T[],
  partySize: number,
  sectionId?: string | null
): T[] {
  return tables.filter(
    (t) =>
      t.isActive && partyFitsTable(t, partySize) && (sectionId == null || t.sectionId === sectionId)
  );
}

/** The double-booking overlap rule, declared once as a half-open window `[startTime, endTime)`. */
export function overlapWindow(
  startTime: Date,
  endTime: Date
): { startTime: DateThreshold; endTime: DateThreshold } {
  return {
    startTime: { lt: endTime },
    endTime: { gt: startTime },
  };
}

/** A hold guards its slot only while still active (`expiresAt` in the future). */
export function activeHoldWindow(now: Date): DateThreshold {
  return { gt: now };
}

/**
 * The buffer a table keeps empty after a booking ends (per-service rule). The earlier of two
 * bookings' buffer applies: `forNew` when the new booking ends first, `forExisting` (looked up
 * from the existing booking's start) when the existing one does.
 */
export interface ConflictBuffer {
  forNew: number;
  forExisting: (startTime: Date) => number;
}

/** Overlap, plus the earlier booking's buffer when `buffer` is given. Zero buffer is plain overlap. */
function conflictsWith(
  startTime: Date,
  endTime: Date,
  other: { startTime: Date; endTime: Date },
  buffer: ConflictBuffer | undefined,
  window: ReturnType<typeof overlapWindow>
): boolean {
  if (
    passesThreshold(other.startTime, window.startTime) &&
    passesThreshold(other.endTime, window.endTime)
  ) {
    return true;
  }
  if (!buffer) return false;
  return other.startTime <= startTime
    ? startTime.getTime() <
        other.endTime.getTime() + buffer.forExisting(other.startTime) * MS_PER_MINUTE
    : other.startTime.getTime() < endTime.getTime() + buffer.forNew * MS_PER_MINUTE;
}

export function checkTableConflict(
  tableId: string,
  startTime: Date,
  endTime: Date,
  reservations: readonly ReservationSlim[],
  holds: readonly HoldSlim[],
  now: Date,
  buffer?: ConflictBuffer
): boolean {
  const window = overlapWindow(startTime, endTime);

  const hasReservationConflict = reservations.some(
    (r) => occupiesTable(r, tableId) && conflictsWith(startTime, endTime, r, buffer, window)
  );

  if (hasReservationConflict) return true;

  const activeWindow = activeHoldWindow(now);
  return holds.some(
    (h) =>
      occupiesTable(h, tableId) &&
      passesThreshold(h.expiresAt, activeWindow) &&
      conflictsWith(startTime, endTime, h, buffer, window)
  );
}

/** Why a slot's pacing is full: the cap that refused it, and the covers already counted against it. */
export interface PacingRefusal {
  scope: "venue" | "service";
  limit: number;
  windowMinutes: number;
  covers: number;
}

/**
 * Covers starting in the pacing window, plus this party, against the cap: the
 * venue's first pacing rule, lowered by `coverCap` (Tonight) when given. A
 * `servicePacing` cap is checked on its own window besides, so a service can
 * only lower what the venue accepts. Returns the first cap that refuses, or null.
 */
export function pacingRefusal(
  startTime: Date,
  partySize: number,
  settings: EngineSettings | null | undefined,
  reservations: readonly ReservationSlim[],
  holds: readonly HoldSlim[],
  now: Date,
  coverCap?: number,
  servicePacing?: { covers: number; windowMinutes: number }
): PacingRefusal | null {
  const activeEntries: { startTime: Date; partySize: number }[] = [
    ...reservations,
    ...holds.filter((h) => h.expiresAt > now),
  ];
  const refuses = (
    scope: PacingRefusal["scope"],
    cap: number,
    windowMinutes: number
  ): PacingRefusal | null => {
    const startMs = startTime.getTime();
    const windowMs = windowMinutes * MS_PER_MINUTE;
    const nearby = activeEntries.filter((entry) => {
      const entryMs = entry.startTime.getTime();
      return entryMs > startMs - windowMs && entryMs < startMs + windowMs;
    });
    // True sliding window: every window [winStart, winStart + windowMs) that contains
    // `startTime` must stay within `cap`. Checking `startTime` plus every distinct booking
    // start inside (startTime - windowMs, startTime] covers all maximal windows.
    const candidateStarts = new Set<number>([startMs]);
    for (const entry of nearby) {
      const entryMs = entry.startTime.getTime();
      if (entryMs > startMs - windowMs && entryMs <= startMs) {
        candidateStarts.add(entryMs);
      }
    }
    let maxCovers = 0;
    for (const winStart of candidateStarts) {
      const winEnd = winStart + windowMs;
      let covers = 0;
      for (const entry of nearby) {
        const entryMs = entry.startTime.getTime();
        if (entryMs >= winStart && entryMs < winEnd) {
          covers += entry.partySize;
        }
      }
      if (covers > maxCovers) maxCovers = covers;
    }
    return maxCovers + partySize <= cap
      ? null
      : { scope, limit: cap, windowMinutes, covers: maxCovers };
  };

  const rule = settings?.pacingRules?.[0];
  const cap = Math.min(rule?.maxCoversPerSlot ?? Infinity, coverCap ?? Infinity);
  const windowMinutes =
    rule?.timeWindowMinutes ?? settings?.slotIntervalMinutes ?? DEFAULT_SLOT_INTERVAL;
  const venue = cap === Infinity ? null : refuses("venue", cap, windowMinutes);
  if (venue) return venue;
  return servicePacing === undefined
    ? null
    : refuses("service", servicePacing.covers, servicePacing.windowMinutes);
}

export function checkPacingForSlot(...args: Parameters<typeof pacingRefusal>): boolean {
  return pacingRefusal(...args) === null;
}

export interface TableSelectionOptions {
  /** Table IDs participating in active TableCombinations; softly preserved so single parties don't break large-party combos. */
  combinationMemberTableIds?: ReadonlySet<string>;
  /** Minimum usable turn duration in minutes; gaps strictly between 15 and this value are penalized as unbookable orphan gaps (default 75). */
  minUsableTurnMinutes?: number;
}

const DEFAULT_MIN_USABLE_TURN_MINUTES = 75;
const TIGHT_PACK_GAP_MINUTES = 15;
const TIGHT_PACK_BONUS = 20;
const ORPHAN_GAP_PENALTY = 25;
const COMBO_PRESERVATION_PENALTY = 15;

/**
 * Pure Tetris gap-packing & combination-preserving table score (higher is better).
 *
 * Balances:
 * 1. Base fit & priority (`priority * 10 - capacity * 10`)
 * 2. Temporal Tetris gap-packing (rewards 0-15 min tight abutment, penalizes unbookable
 *    orphan slivers strictly between 15 min and `minUsableTurnMinutes`)
 * 3. Combination preservation (softly prefers standalone tables over active combo members)
 */
export function scoreTableForSlot<T extends TableCandidate>(
  table: T,
  startTime: Date,
  endTime: Date,
  reservations: readonly ReservationSlim[],
  holds: readonly HoldSlim[],
  now: Date,
  buffer?: ConflictBuffer,
  options?: TableSelectionOptions
): number {
  const minUsableTurnMinutes = options?.minUsableTurnMinutes ?? DEFAULT_MIN_USABLE_TURN_MINUTES;
  const startMs = startTime.getTime();
  const endMs = endTime.getTime();

  let nearestPrevEndMs = -Infinity;
  let nearestNextStartMs = Infinity;

  const inspect = (entry: {
    tableId: string;
    occupiedTableIds?: readonly string[];
    startTime: Date;
    endTime: Date;
  }) => {
    if (!occupiesTable(entry, table.id)) return;
    const entryStartMs = entry.startTime.getTime();
    const entryEndMs = entry.endTime.getTime();
    if (entryEndMs <= startMs) {
      const prevBufferMs = buffer ? buffer.forExisting(entry.startTime) * MS_PER_MINUTE : 0;
      const effectiveEndMs = entryEndMs + prevBufferMs;
      if (effectiveEndMs > nearestPrevEndMs) nearestPrevEndMs = effectiveEndMs;
    } else if (entryStartMs >= endMs) {
      const newBufferMs = buffer ? buffer.forNew * MS_PER_MINUTE : 0;
      const effectiveStartMs = entryStartMs - newBufferMs;
      if (effectiveStartMs < nearestNextStartMs) nearestNextStartMs = effectiveStartMs;
    }
  };

  for (const r of reservations) inspect(r);
  for (const h of holds) {
    if (h.expiresAt > now) inspect(h);
  }

  let score = table.priority * 10 - table.capacity * 10;

  if (nearestPrevEndMs !== -Infinity) {
    const prevGapMin = (startMs - nearestPrevEndMs) / MS_PER_MINUTE;
    if (prevGapMin >= 0 && prevGapMin <= TIGHT_PACK_GAP_MINUTES) {
      score += TIGHT_PACK_BONUS;
    } else if (prevGapMin > TIGHT_PACK_GAP_MINUTES && prevGapMin < minUsableTurnMinutes) {
      score -= ORPHAN_GAP_PENALTY;
    }
  }

  if (nearestNextStartMs !== Infinity) {
    const nextGapMin = (nearestNextStartMs - endMs) / MS_PER_MINUTE;
    if (nextGapMin >= 0 && nextGapMin <= TIGHT_PACK_GAP_MINUTES) {
      score += TIGHT_PACK_BONUS;
    } else if (nextGapMin > TIGHT_PACK_GAP_MINUTES && nextGapMin < minUsableTurnMinutes) {
      score -= ORPHAN_GAP_PENALTY;
    }
  }

  if (options?.combinationMemberTableIds?.has(table.id)) {
    score -= COMBO_PRESERVATION_PENALTY;
  }

  return score;
}

export function selectBestTable<T extends TableCandidate>(
  candidates: readonly T[],
  startTime: Date,
  endTime: Date,
  reservations: readonly ReservationSlim[],
  holds: readonly HoldSlim[],
  now: Date,
  buffer?: ConflictBuffer,
  options?: TableSelectionOptions
): T | null {
  const conflictFree = candidates.filter(
    (table) => !checkTableConflict(table.id, startTime, endTime, reservations, holds, now, buffer)
  );
  if (conflictFree.length === 0) return null;

  // Operator priority, then fit, stay dominant: candidates arrive in that order, and the
  // gap/combination score only chooses among tables equal to the first on both.
  const first = conflictFree[0]!;
  const score = (table: T) =>
    scoreTableForSlot(table, startTime, endTime, reservations, holds, now, buffer, options);
  return conflictFree
    .filter((t) => t.priority === first.priority && t.capacity === first.capacity)
    .reduce((best, candidate) => (score(candidate) > score(best) ? candidate : best), first);
}
