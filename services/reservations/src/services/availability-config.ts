import { checkAvailability } from "./availability-check.js";
import { traceAvailabilityDay } from "./availability-trace.js";
import { walkAvailabilityRequest } from "./availability-walk.js";
import {
  getAvailabilityConfigV2,
  listAvailabilityDaysV2,
  previewAvailabilityConfigV2,
  saveAvailabilityConfigV2,
} from "./availability-config-v2.js";

export type { ConfigState, LegacyNotes } from "./availability-config-state.js";
export {
  futureBookings,
  refuseSeriesChanged,
  stillToServeWhere,
  toDbDate,
  toSummary,
  type SavedChange,
  type SaveOutcome,
  type StoreClient,
  type StoreDb,
} from "./availability-config-shared.js";

/**
 * Availability config domain service facade (ADR-041): delegates all reads,
 * writes, previews, day listings, traces, walks, and booking checks to the V2
 * implementation.
 */
export const availabilityConfigService = {
  listDays: listAvailabilityDaysV2,
  traceDay: traceAvailabilityDay,
  walkRequest: walkAvailabilityRequest,
  check: checkAvailability,
  getV2: getAvailabilityConfigV2,
  saveV2: saveAvailabilityConfigV2,
  previewV2: previewAvailabilityConfigV2,
};

export {
  getAvailabilityConfigV2 as getAvailabilityConfig,
  listAvailabilityDaysV2 as listAvailabilityDays,
  previewAvailabilityConfigV2 as previewAvailabilityConfig,
  saveAvailabilityConfigV2 as saveAvailabilityConfig,
};
