import type {
  AvailabilityChangesPage,
  AvailabilityChangesQuery,
  AvailabilityConfigSaveResult,
  AvailabilityConfigV2State,
  AvailabilityDaySummary,
  PutAvailabilityConfigV2Body,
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

/** The V2 config the day drawer and availability screens read. */
export const useAvailabilityConfig = createQueryHook<
  AvailabilityConfigV2State | null,
  { venueId: string | null }
>({
  key: AVAILABILITY_CONFIG_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId ? api.availability.getConfigV2(params.venueId) : null,
  getEnabled: (params) => !!params?.venueId && params.enabled !== false,
});

/** What the editors send to the V2 config endpoint. */
export type SaveAvailabilityConfigVariables = {
  venueId: string;
  body: PutAvailabilityConfigV2Body;
};

/**
 * Saves a V2 config change (Manager only), against the `expectedVersion` the caller names; it never
 * re-reads one, so an overwrite cannot land on a change its Manager did not see.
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
    trackOwnSave(venueId, () => api.availability.saveConfigV2(venueId, body)),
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
