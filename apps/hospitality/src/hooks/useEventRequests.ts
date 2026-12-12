import type { EventRequestList, EventRequestStatus, EventRequestSummary } from "@mbe/types/schemas";
import { createQueryHook } from "./create-query-hook.js";

const EVENT_REQUESTS_QUERY_KEY = "eventRequests" as const;
const EVENT_REQUEST_QUERY_KEY = "eventRequest" as const;
const EVENT_REQUEST_NEW_COUNT_QUERY_KEY = "eventRequestNewCount" as const;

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
});
