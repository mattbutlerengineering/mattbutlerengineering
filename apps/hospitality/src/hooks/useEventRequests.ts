import type {
  EventPipelineSummary,
  EventProposalBody,
  EventProposalSent,
  EventProposalSummary,
  EventRequestBody,
  EventRequestList,
  EventRequestStatus,
  EventRequestSummary,
} from "@mbe/types/schemas";
import { createMutationHook } from "./create-mutation-hook.js";
import { createQueryHook } from "./create-query-hook.js";

const EVENT_REQUESTS_QUERY_KEY = "eventRequests" as const;
const EVENT_REQUEST_QUERY_KEY = "eventRequest" as const;
const EVENT_REQUEST_NEW_COUNT_QUERY_KEY = "eventRequestNewCount" as const;
const EVENT_PIPELINE_QUERY_KEY = "eventPipeline" as const;
const EVENT_PROPOSALS_QUERY_KEY = "eventProposals" as const;

/** No live event says an inquiry came in, or that a guest answered a proposal (#14970). */
const EVENTS_REFETCH_MS = 5 * 60_000;

/** One request is open while staff wait on its guest, so it is asked for more often (#14987). */
const OPEN_EVENT_REFETCH_MS = 60_000;

const EMPTY_PIPELINE: EventPipelineSummary = {
  newCount: 0,
  newRevenueCents: 0,
  proposedCount: 0,
  proposedRevenueCents: 0,
  acceptedCount: 0,
  acceptedRevenueCents: 0,
  totalRevenueCents: 0,
};

export interface UseEventRequestsParams {
  venueId: string | null | undefined;
  status?: EventRequestStatus;
  page?: number;
  pageSize?: number;
}

/** A page of the venue's event requests, newest first (The Big Table owner inbox). */
export const useEventRequests = createQueryHook<EventRequestList, UseEventRequestsParams>({
  key: EVENT_REQUESTS_QUERY_KEY,
  fetcher: async (params, api) => {
    const { venueId, ...rest } = params ?? { venueId: null };
    if (!venueId) return { data: [], meta: { page: 1, pageSize: 25, total: 0 } };
    return api.eventRequests.list({ venueId, ...rest });
  },
  getEnabled: (params) => Boolean(params?.venueId),
  keepPreviousData: true,
  refetchInterval: EVENTS_REFETCH_MS,
});

export interface UseEventRequestParams {
  venueId: string | null | undefined;
  id: string | undefined;
}

export const useEventRequest = createQueryHook<EventRequestSummary | null, UseEventRequestParams>({
  key: EVENT_REQUEST_QUERY_KEY,
  fetcher: async (params, api) => {
    if (!params?.venueId || !params.id) return null;
    return api.eventRequests.get(params.venueId, params.id);
  },
  getEnabled: (params) => Boolean(params?.venueId && params.id),
  refetchInterval: OPEN_EVENT_REFETCH_MS,
});

export interface UseEventRequestNewCountParams {
  venueId: string | null | undefined;
}

/** Requests awaiting a response, for the nav entry's badge. Enable only for managers. */
export const useEventRequestNewCount = createQueryHook<number, UseEventRequestNewCountParams>({
  key: EVENT_REQUEST_NEW_COUNT_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId ? api.eventRequests.newCount(params.venueId) : 0,
  getEnabled: (params) => Boolean(params?.venueId),
  refetchInterval: EVENTS_REFETCH_MS,
});

export interface UseEventPipelineParams {
  venueId: string | null | undefined;
}

/** Venue-wide Big Table pipeline revenue rollup (`NEW` / `PROPOSED` / `ACCEPTED`). */
export const useEventPipeline = createQueryHook<EventPipelineSummary, UseEventPipelineParams>({
  key: EVENT_PIPELINE_QUERY_KEY,
  fetcher: async (params, api) =>
    params?.venueId ? api.eventRequests.pipeline(params.venueId) : EMPTY_PIPELINE,
  getEnabled: (params) => Boolean(params?.venueId),
  refetchInterval: EVENTS_REFETCH_MS,
});

export interface UseEventProposalsParams {
  venueId: string | null | undefined;
  requestId: string | undefined;
}

/** Proposals created for one event request, newest first. */
export const useEventProposals = createQueryHook<EventProposalSummary[], UseEventProposalsParams>({
  key: EVENT_PROPOSALS_QUERY_KEY,
  fetcher: async (params, api) => {
    if (!params?.venueId || !params.requestId) return [];
    return api.eventRequests.listProposals(params.venueId, params.requestId);
  },
  getEnabled: (params) => Boolean(params?.venueId && params.requestId),
  refetchInterval: OPEN_EVENT_REFETCH_MS,
});

export interface CreateEventRequestVariables {
  venueId: string;
  body: EventRequestBody;
}

/** Staff-entered event inquiry (phone/email lead). */
export const useCreateEventRequest = createMutationHook<
  CreateEventRequestVariables,
  EventRequestSummary
>({
  invalidateKeys: [
    EVENT_REQUESTS_QUERY_KEY,
    EVENT_REQUEST_NEW_COUNT_QUERY_KEY,
    EVENT_PIPELINE_QUERY_KEY,
  ],
  mutationFn: (api, { venueId, body }) => api.eventRequests.create(venueId, body),
});

export interface DeclineEventRequestVariables {
  venueId: string;
  id: string;
}

/** Declines an event request and any open proposals attached to it. */
export const useDeclineEventRequest = createMutationHook<
  DeclineEventRequestVariables,
  EventRequestSummary
>({
  invalidateKeys: [
    EVENT_REQUEST_QUERY_KEY,
    EVENT_REQUESTS_QUERY_KEY,
    EVENT_REQUEST_NEW_COUNT_QUERY_KEY,
    EVENT_PIPELINE_QUERY_KEY,
    EVENT_PROPOSALS_QUERY_KEY,
  ],
  mutationFn: (api, { venueId, id }) => api.eventRequests.decline(venueId, id),
});

export interface SaveEventProposalVariables {
  venueId: string;
  requestId: string;
  body: EventProposalBody;
}

/** Create or revise the draft proposal for a request (The Big Table builder). */
export const useSaveEventProposal = createMutationHook<
  SaveEventProposalVariables,
  EventProposalSummary
>({
  invalidateKeys: [EVENT_REQUEST_QUERY_KEY, EVENT_PROPOSALS_QUERY_KEY, EVENT_PIPELINE_QUERY_KEY],
  mutationFn: (api, { venueId, requestId, body }) =>
    api.eventRequests.saveProposal(venueId, requestId, body),
});

export interface SendEventProposalVariables {
  venueId: string;
  requestId: string;
  proposalId: string;
}

/** Mint the proposal's public link; the request moves to PROPOSED. */
export const useSendEventProposal = createMutationHook<
  SendEventProposalVariables,
  EventProposalSent
>({
  invalidateKeys: [
    EVENT_REQUEST_QUERY_KEY,
    EVENT_REQUESTS_QUERY_KEY,
    EVENT_REQUEST_NEW_COUNT_QUERY_KEY,
    EVENT_PIPELINE_QUERY_KEY,
    EVENT_PROPOSALS_QUERY_KEY,
  ],
  mutationFn: (api, { venueId, requestId, proposalId }) =>
    api.eventRequests.sendProposal(venueId, requestId, proposalId),
});

export interface ReissueProposalLinkVariables {
  venueId: string;
  requestId: string;
  proposalId: string;
}

/** Rotates and returns a fresh shareable link for a SENT proposal. */
export const useReissueProposalLink = createMutationHook<
  ReissueProposalLinkVariables,
  EventProposalSent
>({
  invalidateKeys: [EVENT_PROPOSALS_QUERY_KEY],
  mutationFn: (api, { venueId, requestId, proposalId }) =>
    api.eventRequests.reissueProposalLink(venueId, requestId, proposalId),
});
