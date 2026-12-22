import type { BookingSnapshotV2, ServiceDate } from "@mbe/availability";
import type { VenueSettings } from "@mbe/types";
import { prisma } from "./database.js";
import type { SnapshotLogger, SnapshotWarning } from "./availability-snapshot-shared.js";
import { loadAvailabilitySnapshotV2, type SnapshotDbV2 } from "./availability-snapshot-v2.js";

export {
  SNAPSHOT_QUERY_CONCURRENCY,
  VenueNotFoundError,
  type SnapshotLogger,
  type SnapshotWarning,
} from "./availability-snapshot-shared.js";

/**
 * Loads everything the availability engine needs for a service-date range from
 * the V2 availability tables (ADR-041).
 *
 * Venue scope: reads go through the venue-scoped `prisma`, so the caller must
 * already be inside `runWithVenueContext(venueId, …)` (or a `venueScoped` route).
 */

type SnapshotDb = SnapshotDbV2;

export interface LoadSnapshotOptions {
  /** Defaults to the venue-scoped service client; tests inject their own. */
  db?: SnapshotDb;
  /** Receives one `availability_v2_snapshot_row_invalid` entry per warning. */
  logger?: SnapshotLogger;
}

/** Where the schedules came from: rows, the legacy column (not yet backfilled), or nowhere (closed). */
export type SnapshotSource = "rows" | "legacy" | "none";

export interface LoadedSnapshot {
  snapshot: BookingSnapshotV2;
  /** Alias for `snapshot` kept for existing callers. */
  snapshotV2: BookingSnapshotV2;
  /** `Venue.availabilityVersion` at read time. */
  version: number;
  warnings: SnapshotWarning[];
  source: SnapshotSource;
  /**
   * The venue never set hours: no default weekly schedule row and no legacy
   * `operatingHours`. Distinct from hours that exist but cannot be read, which
   * are `source: "none"` with a warning. The booking gate lets staff book here.
   */
  unconfigured: boolean;
  /** The venue's full settings (booking window, phone), beyond the engine's subset. */
  venueSettings: VenueSettings | null;
}

export async function loadAvailabilitySnapshot(
  venueId: string,
  fromDate: ServiceDate,
  toDate: ServiceDate,
  now: Date,
  options: LoadSnapshotOptions = {}
): Promise<LoadedSnapshot> {
  const db = options.db ?? prisma;
  const loaded = await loadAvailabilitySnapshotV2(venueId, fromDate, toDate, now, {
    db,
    ...(options.logger ? { logger: options.logger } : {}),
  });
  return {
    snapshot: loaded.snapshot,
    snapshotV2: loaded.snapshot,
    version: loaded.version,
    warnings: loaded.warnings,
    source: loaded.source,
    unconfigured: loaded.unconfigured,
    venueSettings: loaded.venueSettings,
  };
}
