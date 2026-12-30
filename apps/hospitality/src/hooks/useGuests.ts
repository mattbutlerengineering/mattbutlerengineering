import type {
  Guest,
  GuestSegment,
  LapsingGuest,
  PaginatedResponse,
  UpdateGuestRequest,
} from "@mbe/types";
import type { FindOrCreateGuestRequest } from "@mbe/api-client";
import {
  buildQueryKey,
  createQueryHook,
  type CreateQueryHookOptions,
  type QueryHookResult,
} from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";

export const GUESTS_QUERY_KEY = "guests" as const;
export const GUEST_SEGMENTS_QUERY_KEY = "guestSegments" as const;
export const LAPSING_GUESTS_QUERY_KEY = "lapsingGuests" as const;

/* ── useGuests ───────────────────────────────────────── */

export interface UseGuestsParams {
  venueId?: string | null;
  page?: number;
  limit?: number;
  enabled?: boolean;
}

export interface UseGuestsResult {
  /** A page of guests plus the API's pagination meta (total, page count). */
  data: PaginatedResponse<Guest> | undefined;
  isLoading: boolean;
  /** `data` is the previous query's rows, kept while the current one loads (list and lookup). */
  isPlaceholderData?: boolean;
  error: Error | null;
  refetch: () => void;
}

const EMPTY_PAGE: PaginatedResponse<Guest> = {
  data: [],
  pagination: { page: 1, limit: 50, total: 0, totalPages: 0, hasNext: false, hasPrev: false },
};

export const useGuests = createQueryHook<PaginatedResponse<Guest>, UseGuestsParams>({
  key: GUESTS_QUERY_KEY,
  fetcher: async (params, api) => {
    if (!params?.venueId) return EMPTY_PAGE;
    return api.guests.list({
      venueId: params.venueId,
      page: params.page ?? 1,
      limit: params.limit ?? 50,
    });
  },
  getEnabled: (params) => !!params?.venueId,
  // Keeps the current page's rows on screen while the next page loads, so paging
  // doesn't drop into GuestsPage's full-skeleton branch (isLoading && guests.length === 0).
  keepPreviousData: true,
});

/* ── useGuestSearch ──────────────────────────────────── */

export interface UseGuestSearchParams {
  venueId?: string | null;
  query: string;
  enabled?: boolean;
}

const guestSearchOptions: Pick<
  CreateQueryHookOptions<PaginatedResponse<Guest>, UseGuestSearchParams>,
  "fetcher" | "getEnabled"
> = {
  fetcher: async (params, api) => {
    if (!params?.venueId || !params.query) return EMPTY_PAGE;
    return api.guests.search({ venueId: params.venueId, query: params.query });
  },
  getEnabled: (params) => !!params?.venueId && !!params?.query,
};

const useGuestSearchQuery = createQueryHook<PaginatedResponse<Guest>, UseGuestSearchParams>({
  key: GUESTS_QUERY_KEY,
  ...guestSearchOptions,
});

export function useGuestSearch(params: UseGuestSearchParams): UseGuestsResult {
  return useGuestSearchQuery(params);
}

/** Same search and cache key as `useGuestSearch`, but keeps the previous rows while the next query loads (typeahead only). */
const useGuestLookupSearchQuery = createQueryHook<PaginatedResponse<Guest>, UseGuestSearchParams>({
  key: GUESTS_QUERY_KEY,
  ...guestSearchOptions,
  keepPreviousData: true,
});

export function useGuestLookupSearch(params: UseGuestSearchParams): UseGuestsResult {
  return useGuestLookupSearchQuery(params);
}

/* ── useGuestSegments ────────────────────────────────── */

export interface UseGuestSegmentsResult {
  data: GuestSegment[] | undefined;
  isLoading: boolean;
  error: Error | null;
}

const useGuestSegmentsQuery = createQueryHook<
  GuestSegment[],
  { venueId: string | null | undefined }
>({
  key: GUEST_SEGMENTS_QUERY_KEY,
  fetcher: async (params, api) => {
    if (!params?.venueId) return [];
    return api.guests.getSegments(params.venueId);
  },
  getEnabled: (params) => !!params?.venueId,
});

export function useGuestSegments(venueId: string | null | undefined): UseGuestSegmentsResult {
  return useGuestSegmentsQuery({ venueId }) as QueryHookResult<GuestSegment[]>;
}

/** The cache key useGuestSegments(venueId) reads from — invalidate through this, never a hand-built array. */
export function guestSegmentsQueryKey(venueId: string | null | undefined): readonly unknown[] {
  return buildQueryKey(GUEST_SEGMENTS_QUERY_KEY, { venueId });
}

/* ── useLapsingGuests ─────────────────────────────────── */

export interface UseLapsingGuestsResult {
  data: LapsingGuest[] | undefined;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

const useLapsingGuestsQuery = createQueryHook<
  LapsingGuest[],
  { venueId: string | null | undefined }
>({
  key: LAPSING_GUESTS_QUERY_KEY,
  fetcher: async (params, api) => {
    if (!params?.venueId) return [];
    return api.guests.getLapsing(params.venueId);
  },
  getEnabled: (params) => !!params?.venueId,
});

export function useLapsingGuests(venueId: string | null | undefined): UseLapsingGuestsResult {
  return useLapsingGuestsQuery({ venueId }) as QueryHookResult<LapsingGuest[]>;
}

/* ── useSendWinBack mutation ──────────────────────────── */

export const useSendWinBack = createMutationHook<string, { sent: boolean }>({
  invalidateKeys: LAPSING_GUESTS_QUERY_KEY,
  // The rows say who was already sent one, and which sends were never confirmed.
  failureKeys: [LAPSING_GUESTS_QUERY_KEY],
  mutationFn: (api, guestId) => api.guests.sendWinBack(guestId),
});

/* ── useGuest (single) ───────────────────────────────── */

export interface UseGuestResult {
  data: Guest | undefined;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

const useGuestQuery = createQueryHook<Guest, { id: string | null | undefined }>({
  key: GUESTS_QUERY_KEY,
  fetcher: (params, api) => api.guests.get(params!.id!),
  getEnabled: (params) => !!params?.id,
});

export function useGuest(guestId: string | null | undefined): UseGuestResult {
  return useGuestQuery({ id: guestId });
}

/* ── useAddGuest mutation ────────────────────────────── */

export const useAddGuest = createMutationHook<FindOrCreateGuestRequest>({
  invalidateKeys: GUESTS_QUERY_KEY,
  mutationFn: (api, data) => api.guests.findOrCreate(data),
  onSuccess: (queryClient, _data, variables) => {
    void queryClient.invalidateQueries({ queryKey: guestSegmentsQueryKey(variables.venueId) });
  },
});

/** A profile shows with the guest and with their bookings: the Briefing lists allergies and notes. */
const GUEST_PROFILE_QUERY_KEYS = [GUESTS_QUERY_KEY, RESERVATIONS_QUERY_KEY] as const;

/* ── useUpdateGuest mutation ─────────────────────────── */

export const useUpdateGuest = createMutationHook<{ guestId: string; data: UpdateGuestRequest }>({
  invalidateKeys: GUEST_PROFILE_QUERY_KEYS,
  mutationFn: (api, { guestId, data }) => api.guests.update(guestId, data),
});

/* ── useAddStaffNote mutation ────────────────────────── */

export const useAddStaffNote = createMutationHook<{ guestId: string; text: string }>({
  invalidateKeys: GUEST_PROFILE_QUERY_KEYS,
  // The `guests` prefix already covers the `[guests, { id }]` detail entry; no per-guest key needed.
  mutationFn: (api, { guestId, text }) => api.guests.addNote(guestId, text),
});
