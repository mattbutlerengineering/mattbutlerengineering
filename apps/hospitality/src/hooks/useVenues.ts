import type { Venue, PublicVenue, UpdateVenueRequest } from "@mbe/types";
import { createQueryHook, type QueryHookResult } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

export const VENUES_QUERY_KEY = "venues" as const;
export const VENUE_GROUPS_QUERY_KEY = "venueGroups" as const;
const VENUE_BY_SLUG_QUERY_KEY = "venueBySlug" as const;

/* ── useVenues ───────────────────────────────────────── */

export interface UseVenuesParams {
  limit?: number;
  enabled?: boolean;
}

export const useVenues = createQueryHook<Venue[], UseVenuesParams>({
  key: VENUES_QUERY_KEY,
  fetcher: async (params, api) => {
    const response = await api.venues.list({ limit: params?.limit ?? 50 });
    return response.data;
  },
});

/* ── useUpdateVenue mutation ─────────────────────────── */

export const useUpdateVenue = createMutationHook<{ venueId: string; data: UpdateVenueRequest }>({
  // The API lists only the groups the caller's venues are in, so linking a venue changes both.
  invalidateKeys: [VENUES_QUERY_KEY, VENUE_GROUPS_QUERY_KEY],
  mutationFn: (api, { venueId, data }) => api.venues.update(venueId, data),
});

/* ── useVenueBySlug ──────────────────────────────────── */
// `api.venues.getBySlug` resolves the curated public projection, not the
// internal `Venue` — see PublicVenue (#4022).

export interface UseVenueBySlugResult {
  data: PublicVenue | null | undefined;
  isLoading: boolean;
  error: Error | null;
}

const useVenueBySlugQuery = createQueryHook<PublicVenue | null, { slug: string | undefined }>({
  key: VENUE_BY_SLUG_QUERY_KEY,
  fetcher: async (params, api) => {
    if (!params?.slug) return null;
    return api.venues.getBySlug(params.slug);
  },
  getEnabled: (params) => !!params?.slug,
  select: (data) => data ?? null,
});

export function useVenueBySlug(slug: string | undefined): UseVenueBySlugResult {
  return useVenueBySlugQuery({ slug }) as QueryHookResult<PublicVenue | null>;
}
