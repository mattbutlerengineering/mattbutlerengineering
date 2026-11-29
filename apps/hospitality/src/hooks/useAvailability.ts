import type {
  AvailabilityChangesPage,
  AvailabilityChangesQuery,
  AvailabilityConfigSaveResult,
  AvailabilityConfigState,
  AvailabilityDaySummary,
  PutAvailabilityConfigBody,
  ScopeConflictMode,
} from "@mbe/types";
import { trackOwnSave } from "../components/availability/use-reload-hold.js";
import { createMutationHook } from "./create-mutation-hook.js";
import { createQueryHook } from "./create-query-hook.js";
import { VENUES_QUERY_KEY } from "./useVenues.js";

export const AVAILABILITY_DAYS_QUERY_KEY = "availabilityDays" as const;
export const AVAILABILITY_CONFIG_QUERY_KEY = "availabilityConfig" as const;
/** Explain this day's trace: it reads the config, so it refreshes wherever the config does. */
export const AVAILABILITY_DAY_TRACE_QUERY_KEY = "availabilityDayTrace" as const;
/** The gate walkthrough reads the config the same way, so it refreshes with the trace. */
export const AVAILABILITY_WALK_QUERY_KEY = "availabilityWalk" as const;
const AVAILABILITY_CHANGES_QUERY_KEY = "availabilityChanges" as const;
/** Here rather than in `useClosures`, which imports this file. */
export const CLOSURE_SUMMARIES_QUERY_KEY = "closureSummaries" as const;

/** Calendar cells: one summary per service date from `from` to `to` (<= 62 days). */
export const useAvailabilityDays = createQueryHook<
  AvailabilityDaySummary[] | null,
  { venueId: string | null; from: string; to: string }
>({
  key: AVAILABILITY_DAYS_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId
      ? api.availability.listDays(params.venueId, { from: params.from, to: params.to })
      : null,
  getEnabled: (params) => !!params?.venueId && params.enabled !== false,
});

/** The config the day drawer resolves "Why this day" against. */
export const useAvailabilityConfig = createQueryHook<
  AvailabilityConfigState | null,
  { venueId: string | null }
>({
  key: AVAILABILITY_CONFIG_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId ? api.availability.getConfig(params.venueId) : null,
  getEnabled: (params) => !!params?.venueId && params.enabled !== false,
});

/** What the editors send; `scopeConflicts` defaults to `keep` on the server (quick setup omits it). */
export type SaveAvailabilityConfigVariables = {
  venueId: string;
  body: Omit<PutAvailabilityConfigBody, "scopeConflicts"> & {
    scopeConflicts?: ScopeConflictMode;
  };
};

/**
 * Saves a config change (Manager only), against the `expectedVersion` the caller names; it never
 * re-reads one, so an overwrite cannot land on a change its Manager did not see. Venue readiness reads the legacy hours the server projects from the regular
 * week, so the venues list refreshes with the config and the days.
 */
export const useSaveAvailabilityConfig = createMutationHook<
  SaveAvailabilityConfigVariables,
  AvailabilityConfigSaveResult
>({
  invalidateKeys: [
    AVAILABILITY_CONFIG_QUERY_KEY,
    AVAILABILITY_DAYS_QUERY_KEY,
    AVAILABILITY_DAY_TRACE_QUERY_KEY,
    AVAILABILITY_WALK_QUERY_KEY,
    AVAILABILITY_CHANGES_QUERY_KEY,
    VENUES_QUERY_KEY,
  ],
  mutationFn: (api, { venueId, body }) =>
    trackOwnSave(venueId, () => api.availability.saveConfig(venueId, body)),
});

/** The History drawer (F12): who changed availability, newest first. */
export const useAvailabilityChanges = createQueryHook<
  AvailabilityChangesPage | null,
  { venueId: string | null; query: AvailabilityChangesQuery }
>({
  key: AVAILABILITY_CHANGES_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId ? api.availability.listChanges(params.venueId, params.query) : null,
  getEnabled: (params) => !!params?.venueId && params.enabled !== false,
});

/**
 * Undoes a change (Manager only): the server applies its stored inverse as a new save, so
 * everything a save refreshes refreshes here too.
 */
export const useRevertAvailabilityChange = createMutationHook<
  { venueId: string; changeId: string; expectedVersion: number },
  AvailabilityConfigSaveResult
>({
  invalidateKeys: [
    AVAILABILITY_CONFIG_QUERY_KEY,
    AVAILABILITY_DAYS_QUERY_KEY,
    AVAILABILITY_DAY_TRACE_QUERY_KEY,
    AVAILABILITY_WALK_QUERY_KEY,
    AVAILABILITY_CHANGES_QUERY_KEY,
    // Undo of a series growth moves its carried outcomes back to the rule they came from.
    CLOSURE_SUMMARIES_QUERY_KEY,
    VENUES_QUERY_KEY,
  ],
  mutationFn: (api, { venueId, changeId, expectedVersion }) =>
    trackOwnSave(venueId, () => api.availability.revertChange(venueId, changeId, expectedVersion)),
});
