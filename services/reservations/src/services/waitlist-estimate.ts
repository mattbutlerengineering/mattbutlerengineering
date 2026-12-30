import { estimateDurationForService } from "@mbe/availability";
import type { DurationRule, TableStatus, VenueSettings } from "@mbe/types";
import {
  DEFAULT_WALK_IN_MINUTES,
  estimateDuration,
  filterSuitableTables,
  type TableFilter,
} from "./slot-rules.js";

const MS_PER_MINUTE = 60_000;
/** Default busser / overstay floor (minutes) for DIRTY or overstaying OCCUPIED tables. */
const DIRTY_TURN_FLOOR_MS = 10 * MS_PER_MINUTE;
/** How long after its booking ends a party still at the table counts as overstaying. */
export const OVERSTAY_LOOKBACK_MS = 4 * 60 * MS_PER_MINUTE;
/** Staff bookings default to PENDING; COMPLETED/CANCELLED/NO_SHOW free the table. */
const OCCUPYING_STATUSES: ReadonlySet<string> = new Set(["PENDING", "CONFIRMED"]);

export interface EstimateTable extends TableFilter {
  /** Live table status when known; used for DIRTY/OCCUPIED survival floors. */
  status?: TableStatus;
}

export interface EstimateReservation {
  id?: string;
  tableId: string;
  /** All constituent table IDs occupied when booked via a joinable combination. */
  occupiedTableIds?: readonly string[];
  startTime: Date;
  endTime: Date;
  status: string;
}

export interface EstimateHold {
  tableId: string;
  occupiedTableIds?: readonly string[];
  startTime: Date;
  endTime: Date;
  expiresAt: Date;
}

export interface EstimateInput {
  /** 1-based place in the waiting queue. */
  position: number;
  partySize: number;
  now: Date;
  tables: readonly EstimateTable[];
  reservations: readonly EstimateReservation[];
  holds?: readonly EstimateHold[];
  settings?: VenueSettings | null;
}

export interface EstimateQueueParty {
  id: string;
  partySize: number;
}

export interface EstimateQueueInput {
  now: Date;
  tables: readonly EstimateTable[];
  reservations: readonly EstimateReservation[];
  holds?: readonly EstimateHold[];
  blockedTableIds?: ReadonlySet<string>;
  queue: readonly EstimateQueueParty[];
  settings?: VenueSettings | null;
  /** The running service's own turn times, which come before the venue's (#14819). */
  durationRules?: readonly DurationRule[];
  /** Clean turn-time buffer (minutes) between seatings. Defaults to 0 for tight parity with turnover estimates. */
  turnBufferMinutes?: number;
}

function occupiesTable(
  entry: { tableId: string; occupiedTableIds?: readonly string[] },
  tableId: string
): boolean {
  return entry.tableId === tableId || (entry.occupiedTableIds?.includes(tableId) ?? false);
}

interface BlockingInterval {
  startMs: number;
  endMs: number;
}

function activeIntervalsForTable(
  tableId: string,
  nowMs: number,
  reservations: readonly EstimateReservation[],
  holds: readonly EstimateHold[] | undefined
): BlockingInterval[] {
  const out: BlockingInterval[] = [];
  for (const r of reservations) {
    if (OCCUPYING_STATUSES.has(r.status) && occupiesTable(r, tableId)) {
      out.push({ startMs: r.startTime.getTime(), endMs: r.endTime.getTime() });
    }
  }
  if (holds) {
    for (const h of holds) {
      if (h.expiresAt.getTime() > nowMs && occupiesTable(h, tableId)) {
        out.push({ startMs: h.startTime.getTime(), endMs: h.endTime.getTime() });
      }
    }
  }
  return out;
}

function tableEarliestFreeMs(
  table: EstimateTable,
  nowMs: number,
  defaultDurationMs: number,
  intervals: readonly BlockingInterval[]
): number {
  // Overlapping seatings: the table frees when the latest of them ends.
  const current = intervals
    .filter((iv) => iv.startMs <= nowMs && iv.endMs > nowMs)
    .reduce<BlockingInterval | null>(
      (latest, iv) => (latest && latest.endMs >= iv.endMs ? latest : iv),
      null
    );
  let freeAt = current ? current.endMs : nowMs;
  if (table.status === "DIRTY") {
    freeAt = Math.max(freeAt, nowMs + DIRTY_TURN_FLOOR_MS);
  } else if (table.status === "OCCUPIED") {
    if (current) {
      freeAt = Math.max(freeAt, nowMs + DIRTY_TURN_FLOOR_MS);
    } else {
      // Unlinked walk-in or overstaying party past scheduled endTime.
      const hadEnded = intervals.some(
        (iv) => iv.endMs <= nowMs && iv.endMs > nowMs - OVERSTAY_LOOKBACK_MS
      );
      const floorMs = hadEnded ? DIRTY_TURN_FLOOR_MS : Math.round(defaultDurationMs * 0.5);
      freeAt = Math.max(freeAt, nowMs + floorMs);
    }
  }
  return freeAt;
}

/** When one table next frees, in ms from `now`; null if a booking starts in [freeAt, freeAt + duration). */
function freeInMs(
  table: EstimateTable,
  now: number,
  durationMs: number,
  reservations: readonly EstimateReservation[],
  holds?: readonly EstimateHold[]
): number | null {
  const own = activeIntervalsForTable(table.id, now, reservations, holds);
  const freeAt = tableEarliestFreeMs(table, now, durationMs, own);
  const blocked = own.some((iv) => iv.startMs >= freeAt && iv.startMs < freeAt + durationMs);
  return blocked ? null : freeAt - now;
}

/**
 * Minutes a waiting party should expect to wait, derived from table turnover:
 * the k-th earliest moment a table that fits the party frees up, cycling by one
 * party-size duration once k passes the table count. Computed from live data on
 * every read - never frozen. Returns null when no table can seat the party.
 */
export function estimateWaitFromTurnover(input: EstimateInput): number | null {
  const { position, partySize, now, tables, reservations, holds, settings } = input;
  if (!Number.isInteger(position) || position < 1) return null;
  const durationMs = estimateDuration(partySize, settings) * MS_PER_MINUTE;

  const freeTimes = filterSuitableTables([...tables], partySize)
    .map((t) => freeInMs(t, now.getTime(), durationMs, reservations, holds))
    .filter((ms): ms is number => ms !== null)
    .sort((a, b) => a - b);

  if (freeTimes.length === 0) return null;

  const index = (position - 1) % freeTimes.length;
  const cycles = Math.floor((position - 1) / freeTimes.length);
  const waitMs = (freeTimes[index] ?? 0) + cycles * durationMs;
  return Math.round(waitMs / MS_PER_MINUTE);
}

/**
 * Multi-class discrete-event waitlist queue simulator (DES).
 *
 * Simulates the entire waiting queue in FIFO order over live table states,
 * combination-occupied reservations, unexpired holds, and future booking gaps.
 * Unlike single-class turnover division, a party of 2 never inflates a 6-top's
 * wait and each simulated party packs onto the tightest-fitting earliest table.
 */
export function estimateWaitlistQueue(input: EstimateQueueInput): Map<string, number | null> {
  const {
    now,
    tables,
    reservations,
    holds,
    blockedTableIds,
    queue,
    settings,
    durationRules,
    turnBufferMinutes = 0,
  } = input;
  const stayMs = (size: number) =>
    estimateDurationForService(size, settings, { durationRules }) * MS_PER_MINUTE;
  const nowMs = now.getTime();
  const bufferMs = Math.max(0, turnBufferMinutes) * MS_PER_MINUTE;
  const results = new Map<string, number | null>();

  if (queue.length === 0) return results;

  const simTables = tables
    .filter((t) => t.isActive && !blockedTableIds?.has(t.id))
    .map((table) => {
      const own = activeIntervalsForTable(table.id, nowMs, reservations, holds);
      const defaultDurationMs = stayMs(table.capacity);
      const availableAtMs = tableEarliestFreeMs(table, nowMs, defaultDurationMs, own);
      const future = own
        .filter((iv) => iv.endMs + bufferMs > availableAtMs)
        .map((iv) => ({ startMs: iv.startMs, endMs: iv.endMs + bufferMs }))
        .sort((a, b) => a.startMs - b.startMs);
      return { table, availableAtMs, future };
    });

  for (const party of queue) {
    const fittingIds = new Set(
      filterSuitableTables(
        simTables.map((st) => st.table),
        party.partySize
      ).map((t) => t.id)
    );
    if (fittingIds.size === 0) {
      results.set(party.id, null);
      continue;
    }

    const durationMs = stayMs(party.partySize);
    // As when they are seated: a longer stay alone does not keep them from a table.
    const neededMs = Math.min(durationMs, DEFAULT_WALK_IN_MINUTES * MS_PER_MINUTE);
    let bestTable: (typeof simTables)[number] | null = null;
    let bestStartMs = Infinity;
    let bestWaste = Infinity;

    for (const st of simTables) {
      if (!fittingIds.has(st.table.id)) continue;
      let candidateStart = st.availableAtMs;
      for (const block of st.future) {
        if (block.endMs <= candidateStart) continue;
        if (block.startMs >= candidateStart + neededMs + bufferMs) break;
        candidateStart = block.endMs;
      }
      const waste = st.table.capacity - party.partySize;
      if (
        candidateStart < bestStartMs ||
        (candidateStart === bestStartMs &&
          (waste < bestWaste || (waste === bestWaste && st.table.id < (bestTable?.table.id ?? ""))))
      ) {
        bestTable = st;
        bestStartMs = candidateStart;
        bestWaste = waste;
      }
    }

    if (!bestTable) {
      results.set(party.id, null);
      continue;
    }

    bestTable.availableAtMs = bestStartMs + durationMs + bufferMs;
    results.set(party.id, Math.max(0, Math.round((bestStartMs - nowMs) / MS_PER_MINUTE)));
  }

  return results;
}
