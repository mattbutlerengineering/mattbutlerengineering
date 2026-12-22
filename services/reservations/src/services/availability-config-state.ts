import type { AvailabilityConfigSource, AvailabilityConfigV2 } from "@mbe/types";

/**
 * A venue's V2 availability config as the store read it.
 */
export interface ConfigState {
  /** The rows as stored (empty for a venue with none). */
  stored: AvailabilityConfigV2;
  /** What the venue runs on: the rows, or the legacy-derived config. */
  effective: AvailabilityConfigV2;
  source: AvailabilityConfigSource;
  /** `legacy` only: days the lenient reader closed, and values it coerced. */
  legacyNotes?: LegacyNotes;
  /** `unreadable` only: why even the lenient reader could not read the hours. */
  legacyProblem?: { reason: string; detail: string };
  version: number;
  timezone: string;
  operatingHours: unknown;
}

export interface LegacyNotes {
  unreadableDays: string[];
  coercions: string[];
}
