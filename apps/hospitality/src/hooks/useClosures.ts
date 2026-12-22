import { useQueries } from "@tanstack/react-query";
import type {
  ClosureAlongsideV2,
  ClosureCallListEntry,
  ClosureImpact,
  ClosureNoticePreview,
  ClosureNoticePreviewBody,
  ClosureResult,
  ClosuresResult,
  ClosureSummary,
  ClosureTargetV2,
  ReopenResult,
  RetryRefundsResult,
} from "@mbe/types";
import type { AvailabilityClient } from "@mbe/api-client";
import {
  AVAILABILITY_CONFIG_QUERY_KEY,
  AVAILABILITY_DAYS_QUERY_KEY,
  AVAILABILITY_DAY_TRACE_QUERY_KEY,
  CLOSURE_SUMMARIES_QUERY_KEY,
} from "./useAvailability.js";
import { trackOwnSave } from "../components/availability/use-reload-hold.js";
import { createMutationHook } from "./create-mutation-hook.js";
import { buildQueryKey, createQueryHook } from "./create-query-hook.js";
import { useApiClient } from "./useApiClient.js";

const CLOSURE_IMPACT_QUERY_KEY = "closureImpact" as const;

/** Which future bookings a draft V2 closure target would affect (read-only; Manager). */
export const useClosureImpact = createQueryHook<
  ClosureImpact | null,
  {
    venueId: string | null;
    target: ClosureTargetV2 | null;
    alongside?: ClosureAlongsideV2 | undefined;
  }
>({
  key: CLOSURE_IMPACT_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId && params.target
      ? api.availability.getClosureImpactV2(params.venueId, params.target, params.alongside)
      : null,
  getEnabled: (params) => !!params?.venueId && !!params.target && params.enabled !== false,
});

/**
 * Which future bookings each of several draft V2 closure targets would affect, one lookup per
 * target. Each shares its cache entry with `useClosureImpact`.
 */
export function useClosureImpacts(params: {
  readonly venueId: string | null;
  readonly targets: readonly ClosureTargetV2[];
}): {
  data: ClosureImpact[] | undefined;
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<unknown>;
} {
  const api = useApiClient();
  const { venueId, targets } = params;
  const queries = useQueries({
    queries: targets.map((target) => ({
      queryKey: buildQueryKey(CLOSURE_IMPACT_QUERY_KEY, { venueId, target }),
      queryFn: () => api.availability.getClosureImpactV2(venueId!, target),
      enabled: venueId !== null,
    })),
  });
  const answered = queries.length > 0 && queries.every((q) => q.data !== undefined);
  return {
    data: answered ? queries.map((q) => q.data!) : undefined,
    isLoading: queries.some((q) => q.isLoading),
    error: queries.find((q) => q.error)?.error ?? null,
    refetch: () => Promise.all(queries.map((q) => q.refetch())),
  };
}

/**
 * The email and text a guest would be sent for one Step 2 outcome, rendered by the server. Asked
 * only once a Manager opens the preview, and cached by the booking it was asked about.
 */
export const useClosureNoticePreview = createQueryHook<
  ClosureNoticePreview | null,
  { venueId: string; body: ClosureNoticePreviewBody }
>({
  key: "closureNoticePreview",
  fetcher: async (params, api) =>
    params ? api.availability.getClosureNoticePreview(params.venueId, params.body) : null,
  getEnabled: (params) => !!params?.venueId && params.enabled !== false,
});

export type PreviewClosureImpactVariables = {
  venueId: string;
  target: ClosureTargetV2;
  alongside?: ClosureAlongsideV2;
};

/** The same impact, asked when a Manager saves (not on every render). */
export const usePreviewClosureImpact = createMutationHook<
  PreviewClosureImpactVariables,
  ClosureImpact
>({
  invalidateKeys: [],
  mutationFn: (api, { venueId, target, alongside }) =>
    api.availability.getClosureImpactV2(venueId, target, alongside),
});

type CreateClosureRequest = Parameters<AvailabilityClient["createClosureV2"]>[1];

export type CreateClosureVariables = {
  venueId: string;
  body: CreateClosureRequest;
  /** One key per attempt: a retry of the same attempt replays the first result. */
  idempotencyKey: string;
};

/** Saves a V2 closure target with one decision per affected group. */
export const useCreateClosure = createMutationHook<CreateClosureVariables, ClosureResult>({
  invalidateKeys: [
    AVAILABILITY_CONFIG_QUERY_KEY,
    AVAILABILITY_DAYS_QUERY_KEY,
    AVAILABILITY_DAY_TRACE_QUERY_KEY,
    CLOSURE_SUMMARIES_QUERY_KEY,
  ],
  mutationFn: (api, { venueId, body, idempotencyKey }) =>
    trackOwnSave(venueId, () => api.availability.createClosureV2(venueId, body, idempotencyKey)),
});

const CLOSURE_CALL_LIST_QUERY_KEY = "closureCallList" as const;

/** Sent / Rebooked / Unreachable and refund counts per closure. */
export const useClosureSummaries = createQueryHook<
  ClosureSummary[] | null,
  { venueId: string | null }
>({
  key: CLOSURE_SUMMARIES_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId ? api.availability.listClosures(params.venueId) : null,
  getEnabled: (params) => !!params?.venueId && params.enabled !== false,
});

/** One closure's call list: guests told without a confirmed delivery or rebooking. */
export const useClosureCallList = createQueryHook<
  ClosureCallListEntry[] | null,
  { venueId: string | null; ruleId: string | null }
>({
  key: CLOSURE_CALL_LIST_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId && params.ruleId
      ? api.availability.closureCallList(params.venueId, params.ruleId)
      : null,
  getEnabled: (params) => !!params?.venueId && !!params.ruleId && params.enabled !== false,
});

export type RetryClosureRefundsVariables = { venueId: string; ruleId: string };

/** Re-enqueues a closure's pending / failed refunds (Manager). */
export const useRetryClosureRefunds = createMutationHook<
  RetryClosureRefundsVariables,
  RetryRefundsResult
>({
  invalidateKeys: [CLOSURE_SUMMARIES_QUERY_KEY],
  mutationFn: (api, { venueId, ruleId }) => api.availability.retryClosureRefunds(venueId, ruleId),
});

export type ReopenClosureVariables = {
  venueId: string;
  ruleId: string;
  tellCancelledGuests: boolean;
  /** The V2 exception or block as the screen read it; a change since is refused. */
  seen?: ClosureTargetV2;
  /** Reopen only this date of a bounded range. */
  date?: string;
};

/** Reopens a V2 closure (exception or block). */
export const useReopenClosure = createMutationHook<ReopenClosureVariables, ReopenResult>({
  invalidateKeys: [
    AVAILABILITY_CONFIG_QUERY_KEY,
    AVAILABILITY_DAYS_QUERY_KEY,
    AVAILABILITY_DAY_TRACE_QUERY_KEY,
    CLOSURE_SUMMARIES_QUERY_KEY,
  ],
  mutationFn: (api, { venueId, ruleId, tellCancelledGuests, seen, date }) =>
    trackOwnSave(venueId, () =>
      api.availability.reopenClosureV2(venueId, ruleId, tellCancelledGuests, undefined, seen, date)
    ),
});

export type PreviewClosureImpactsVariables = {
  venueId: string;
  targets: readonly ClosureTargetV2[];
};

/** Which bookings each draft V2 closure target would affect, asked when moving on. */
export const usePreviewClosureImpacts = createMutationHook<
  PreviewClosureImpactsVariables,
  ClosureImpact[]
>({
  invalidateKeys: [],
  mutationFn: (api, { venueId, targets }) =>
    Promise.all(targets.map((target) => api.availability.getClosureImpactV2(venueId, target))),
});

type CreateClosuresRequest = Parameters<AvailabilityClient["createClosuresV2"]>[1];

export type CreateClosuresVariables = {
  venueId: string;
  body: CreateClosuresRequest;
  /** One key per attempt: a retry of the same attempt replays the first results. */
  idempotencyKey: string;
};

/** Saves several V2 closures, all or none, each with its decisions. */
export const useCreateClosures = createMutationHook<CreateClosuresVariables, ClosuresResult>({
  invalidateKeys: [
    AVAILABILITY_CONFIG_QUERY_KEY,
    AVAILABILITY_DAYS_QUERY_KEY,
    AVAILABILITY_DAY_TRACE_QUERY_KEY,
    CLOSURE_SUMMARIES_QUERY_KEY,
  ],
  mutationFn: (api, { venueId, body, idempotencyKey }) =>
    trackOwnSave(venueId, () => api.availability.createClosuresV2(venueId, body, idempotencyKey)),
});
