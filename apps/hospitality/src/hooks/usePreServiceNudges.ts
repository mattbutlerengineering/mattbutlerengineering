import type {
  PreServiceNudgeDismissRequest,
  PreServiceNudgeReenableRequest,
  PreServiceNudgesResponse,
} from "@mbe/types";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

const PRE_SERVICE_NUDGES_QUERY_KEY = "preServiceNudges" as const;

/** The nudges for the venue's next service; the server answers an empty list once service starts. */
export const usePreServiceNudges = createQueryHook<PreServiceNudgesResponse, { venueId: string }>({
  key: PRE_SERVICE_NUDGES_QUERY_KEY,
  fetcher: (params, api) => api.preServiceNudges.get(params!.venueId),
  getEnabled: (params) => Boolean(params?.venueId),
  // So the prompts clear once service starts on a screen that stays open (#14970).
  refetchInterval: 5 * 60_000,
});

export const useDismissPreServiceNudge = createMutationHook<
  PreServiceNudgeDismissRequest,
  { readonly suppressed: boolean }
>({
  invalidateKeys: PRE_SERVICE_NUDGES_QUERY_KEY,
  mutationFn: (api, variables) => api.preServiceNudges.dismiss(variables),
});

export const useReenablePreServiceNudge = createMutationHook<PreServiceNudgeReenableRequest>({
  invalidateKeys: PRE_SERVICE_NUDGES_QUERY_KEY,
  mutationFn: (api, variables) => api.preServiceNudges.reenable(variables),
});
