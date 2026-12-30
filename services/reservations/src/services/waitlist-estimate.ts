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

/** Tables that can be pushed together for one party. */
export interface EstimateCombination {
  tableIds: readonly string[];
  minSeats: number;
  maxSeats: number;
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
  /** Joins a party may take when all of their tables are in `tables` and none is blocked. */
  combinations?: readonly EstimateCombination[];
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
    combinations = [],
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

  type SimTable = (typeof simTables)[number];
  const byId = new Map(simTables.map((st) => [st.table.id, st]));
  const joins = combinations.flatMap(({ tableIds, minSeats, maxSeats }) => {
    const seats = tableIds.flatMap((id) => byId.get(id) ?? []);
    return seats.length > 0 && seats.length === tableIds.length
      ? [{ seats, minSeats, maxSeats }]
      : [];
  });

  /** The first moment all of `seats` are free together for at least `neededMs`. */
  const earliestStart = (seats: readonly SimTable[], neededMs: number): number => {
    let start = Math.max(...seats.map((st) => st.availableAtMs));
    const blocks = seats.flatMap((st) => st.future).sort((a, b) => a.startMs - b.startMs);
    for (const block of blocks) {
      if (block.endMs <= start) continue;
      if (block.startMs >= start + neededMs + bufferMs) break;
      start = block.endMs;
    }
    return start;
  };

  for (const party of queue) {
    const fittingIds = new Set(
      filterSuitableTables(
        simTables.map((st) => st.table),
        party.partySize
      ).map((t) => t.id)
    );
    // A party takes one table before tables that join, and the tightest fit before a roomier one.
    const options = [
      ...simTables
        .filter((st) => fittingIds.has(st.table.id))
        .map((st) => ({ seats: [st], waste: st.table.capacity - party.partySize })),
      ...joins
        .filter((join) => join.minSeats <= party.partySize && party.partySize <= join.maxSeats)
        .map((join) => ({ seats: join.seats, waste: join.maxSeats - party.partySize })),
    ];

    const durationMs = stayMs(party.partySize);
    // As when they are seated: a longer stay alone does not keep them from a table.
    const neededMs = Math.min(durationMs, DEFAULT_WALK_IN_MINUTES * MS_PER_MINUTE);
    const best = options
      .map((option) => ({ ...option, startMs: earliestStart(option.seats, neededMs) }))
      .sort(
        (a, b) =>
          a.startMs - b.startMs ||
          a.seats.length - b.seats.length ||
          a.waste - b.waste ||
          (a.seats[0]!.table.id < b.seats[0]!.table.id ? -1 : 1)
      )[0];

    if (!best) {
      results.set(party.id, null);
      continue;
    }

    const endMs = best.startMs + durationMs + bufferMs;
    if (best.seats.length === 1) best.seats[0]!.availableAtMs = endMs;
    // Joined tables rarely free together: parties behind may use one until the join starts.
    else for (const st of best.seats) st.future.push({ startMs: best.startMs, endMs });
    results.set(party.id, Math.max(0, Math.round((best.startMs - nowMs) / MS_PER_MINUTE)));
  }

  return results;
}
