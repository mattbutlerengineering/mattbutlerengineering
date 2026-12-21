import { resolveConnectionLimit } from "@mbe/database";

/**
 * Snapshot queries in flight at once: the pool cap, so one request cannot queue
 * on itself for a connection (#11131). Read from `@mbe/database`, which sizes the pool.
 */
export const SNAPSHOT_QUERY_CONCURRENCY = Math.max(1, resolveConnectionLimit());

export interface SnapshotWarning {
  table: string;
  id: string;
  reason: string;
}

export interface SnapshotLogger {
  warn(obj: object, msg: string): void;
}

/**
 * ADR-041 Stage 4 (#12838): V2 folded tables are the default source of truth.
 * Set `AVAILABILITY_CONFIG_V2_READ=false` only for an emergency rollback.
 */
export function isV2ReadEnabled(): boolean {
  return process.env.AVAILABILITY_CONFIG_V2_READ !== "false";
}

/** True when `db` exposes the four V2 config Prisma delegates (always true on real Prisma). */
export function hasV2SnapshotDelegates(db: unknown): boolean {
  if (typeof db !== "object" || db === null) return false;
  const d = db as Record<string, unknown>;
  return (
    d["weeklySchedule"] != null &&
    d["weeklyScheduleService"] != null &&
    d["dateException"] != null &&
    d["availabilityBlock"] != null
  );
}

export class VenueNotFoundError extends Error {
  constructor(venueId: string) {
    super(`Venue ${venueId} not found`);
    this.name = "VenueNotFoundError";
  }
}

/** Runs at most `max` tasks at once; each call resolves with its own task's result. */
export function createSnapshotLimiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= max) {
      // The finishing task hands its slot straight to us, so `active` never dips.
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      active += 1;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}
