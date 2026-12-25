import { partyFitsTable, type DurationRule, type VenueSettings } from "@mbe/types";

/**
 * Table fit, conflict and pacing — the per-slot rules, moved here from the
 * reservations service's `slot-rules.ts` so every booking path judges a slot
 * the same way (ADR-030). Pure: the current instant is always an argument.
 */

const DEFAULT_DURATION_RULES: DurationRule[] = [
  { minPartySize: 1, maxPartySize: 2, durationMinutes: 75 },
  { minPartySize: 3, maxPartySize: 4, durationMinutes: 90 },
  { minPartySize: 5, maxPartySize: 6, durationMinutes: 105 },
  { minPartySize: 7, maxPartySize: 10, durationMinutes: 120 },
];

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

export function estimateDuration(partySize: number, settings?: EngineSettings | null): number {
  // An empty array is treated as unset: reduce() below needs at least one rule.
  const configured = settings?.durationRules;
  const rules = configured && configured.length > 0 ? configured : DEFAULT_DURATION_RULES;
  const rule = rules.find((r) => partySize >= r.minPartySize && partySize <= r.maxPartySize);

  if (rule) return rule.durationMinutes;

  if (settings?.defaultReservationDuration) {
    return settings.defaultReservationDuration;
  }

  const largestRule = rules.reduce((max, r) => (r.maxPartySize > max.maxPartySize ? r : max));
  const extraGuests = partySize - largestRule.maxPartySize;
  const extraTime = Math.ceil(extraGuests / 2) * 15;
  return largestRule.durationMinutes + extraTime;
}

/**
 * Duration estimate for a booking starting in `service`: uses the service's own
 * `durationRules` when non-empty, otherwise falls back identically to
 * `estimateDuration(partySize, settings)` (#12842).
 */
export function estimateDurationForService(
  partySize: number,
  settings?: EngineSettings | null,
  service?: { durationRules?: readonly DurationRule[] } | null
): number {
  const serviceRules = service?.durationRules;
  if (serviceRules && serviceRules.length > 0) {
    return estimateDuration(partySize, {
      ...settings,
      durationRules: [...serviceRules],
    });
  }
  return estimateDuration(partySize, settings);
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

  const hasComboPreservation =
    options?.combinationMemberTableIds !== undefined && options.combinationMemberTableIds.size > 0;
  const hasAnySurrounding =
    hasComboPreservation ||
    conflictFree.some(
      (table) =>
        reservations.some((r) => occupiesTable(r, table.id)) ||
        holds.some((h) => h.expiresAt > now && occupiesTable(h, table.id))
    );
  if (!hasAnySurrounding) {
    return conflictFree[0] ?? null;
  }

  let best = conflictFree[0]!;
  let bestScore = scoreTableForSlot(
    best,
    startTime,
    endTime,
    reservations,
    holds,
    now,
    buffer,
    options
  );
  for (let i = 1; i < conflictFree.length; i += 1) {
    const candidate = conflictFree[i]!;
    const score = scoreTableForSlot(
      candidate,
      startTime,
      endTime,
      reservations,
      holds,
      now,
      buffer,
      options
    );
    if (
      score > bestScore ||
      (score === bestScore &&
        (candidate.capacity < best.capacity ||
          (candidate.capacity === best.capacity && candidate.priority > best.priority)))
    ) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}
