import type {
  AvailabilityConfigSaveResult,
  AvailabilityConfigV2State,
  ClosureAlongsideV2,
  ClosureImpact,
  ClosureResult,
  ClosuresResult,
  ClosureTargetV2,
  CreateClosureV2Body,
  CreateClosuresV2Body,
  PreviewAvailabilityV2Body,
  PreviewResult,
  PutAvailabilityConfigV2Body,
  ReopenResult,
} from "@mbe/types";
import {
  AVAILABILITY_CONFIG_QUERY_KEY,
  AVAILABILITY_DAYS_QUERY_KEY,
  AVAILABILITY_DAY_TRACE_QUERY_KEY,
  AVAILABILITY_WALK_QUERY_KEY,
  CLOSURE_SUMMARIES_QUERY_KEY,
} from "./useAvailability.js";
import { trackOwnSave } from "../components/availability/use-reload-hold.js";
import { createMutationHook } from "./create-mutation-hook.js";
import { createQueryHook } from "./create-query-hook.js";
import { VENUES_QUERY_KEY } from "./useVenues.js";

export const AVAILABILITY_CONFIG_V2_QUERY_KEY = "availabilityConfigV2" as const;
const AVAILABILITY_CHANGES_QUERY_KEY = "availabilityChanges" as const;
const CLOSURE_IMPACT_V2_QUERY_KEY = "closureImpactV2" as const;

const INVALIDATE_CONFIG = [
  AVAILABILITY_CONFIG_V2_QUERY_KEY,
  AVAILABILITY_CONFIG_QUERY_KEY,
  AVAILABILITY_DAYS_QUERY_KEY,
  AVAILABILITY_DAY_TRACE_QUERY_KEY,
  AVAILABILITY_WALK_QUERY_KEY,
  AVAILABILITY_CHANGES_QUERY_KEY,
  CLOSURE_SUMMARIES_QUERY_KEY,
  VENUES_QUERY_KEY,
];

/** Fetches the venue's ADR-041 folded V2 availability configuration. */
export const useAvailabilityConfigV2 = createQueryHook<
  AvailabilityConfigV2State | null,
  { venueId: string | null }
>({
  key: AVAILABILITY_CONFIG_V2_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId ? api.availability.getConfigV2(params.venueId) : null,
  getEnabled: (params) => !!params?.venueId && params.enabled !== false,
});

export type SaveAvailabilityConfigV2Variables = {
  venueId: string;
  body: PutAvailabilityConfigV2Body;
};

/** Saves V2 config changes with CAS on `expectedVersion`. */
export const useSaveAvailabilityConfigV2 = createMutationHook<
  SaveAvailabilityConfigV2Variables,
  AvailabilityConfigSaveResult
>({
  invalidateKeys: INVALIDATE_CONFIG,
  mutationFn: (api, { venueId, body }) =>
    trackOwnSave(venueId, () => api.availability.saveConfigV2(venueId, body)),
});

/** Previews an unsaved V2 availability draft over 30 days. */
export const usePreviewAvailabilityV2 = createMutationHook<
  { venueId: string; body: PreviewAvailabilityV2Body },
  PreviewResult
>({
  invalidateKeys: [],
  mutationFn: (api, { venueId, body }) => api.availability.previewConfigV2(venueId, body),
});

/** Read-only impact preview for a draft V2 DateException or AvailabilityBlock. */
export const useClosureImpactV2 = createQueryHook<
  ClosureImpact | null,
  {
    venueId: string | null;
    target: ClosureTargetV2 | null;
    alongside?: ClosureAlongsideV2 | undefined;
  }
>({
  key: CLOSURE_IMPACT_V2_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId && params.target
      ? api.availability.getClosureImpactV2(params.venueId, params.target, params.alongside)
      : null,
  getEnabled: (params) => !!params?.venueId && !!params.target && params.enabled !== false,
});

/** Imperative impact preview for Step 1 → Step 2 transition checks. */
export const usePreviewClosureImpactV2 = createMutationHook<
  { venueId: string; target: ClosureTargetV2; alongside?: ClosureAlongsideV2 | undefined },
  ClosureImpact
>({
  invalidateKeys: [],
  mutationFn: (api, { venueId, target, alongside }) =>
    api.availability.getClosureImpactV2(venueId, target, alongside),
});

export type CreateClosureV2Variables = {
  venueId: string;
  body: CreateClosureV2Body;
  idempotencyKey: string;
};

/** Saves a V2 DateException or AvailabilityBlock with Step 2 decisions and Idempotency-Key. */
export const useCreateClosureV2 = createMutationHook<CreateClosureV2Variables, ClosureResult>({
  invalidateKeys: INVALIDATE_CONFIG,
  mutationFn: (api, { venueId, body, idempotencyKey }) =>
    trackOwnSave(venueId, () => api.availability.createClosureV2(venueId, body, idempotencyKey)),
});

export type CreateClosuresV2Variables = {
  venueId: string;
  body: CreateClosuresV2Body;
  idempotencyKey: string;
};

/** Saves multiple V2 date exceptions or blocks atomically. */
export const useCreateClosuresV2 = createMutationHook<CreateClosuresV2Variables, ClosuresResult>({
  invalidateKeys: INVALIDATE_CONFIG,
  mutationFn: (api, { venueId, body, idempotencyKey }) =>
    trackOwnSave(venueId, () => api.availability.createClosuresV2(venueId, body, idempotencyKey)),
});

export type ReopenClosureV2Variables = {
  venueId: string;
  ruleId: string;
  tellCancelledGuests: boolean;
  seen?: ClosureTargetV2;
  date?: string;
};

/** Reopens a V2 DateException or AvailabilityBlock (whole rule or single date of a range). */
export const useReopenClosureV2 = createMutationHook<ReopenClosureV2Variables, ReopenResult>({
  invalidateKeys: INVALIDATE_CONFIG,
  mutationFn: (api, { venueId, ruleId, tellCancelledGuests, seen, date }) =>
    trackOwnSave(venueId, () =>
      api.availability.reopenClosureV2(venueId, ruleId, tellCancelledGuests, undefined, seen, date)
    ),
});
