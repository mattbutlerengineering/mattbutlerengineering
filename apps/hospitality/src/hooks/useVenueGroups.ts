import type { CreateVenueGroupRequest, UpdateVenueGroupRequest, VenueGroup } from "@mbe/types";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

const VENUE_GROUPS_QUERY_KEY = "venueGroups" as const;
const VENUES_KEY = "venues" as const;

export const useVenueGroups = createQueryHook<VenueGroup[], { limit?: number }>({
  key: VENUE_GROUPS_QUERY_KEY,
  fetcher: async (params, api) => {
    const response = await api.venueGroups.list(1, params?.limit ?? 50);
    return response.data;
  },
});

export const useCreateVenueGroup = createMutationHook<CreateVenueGroupRequest, VenueGroup>({
  invalidateKeys: [VENUE_GROUPS_QUERY_KEY, VENUES_KEY],
  mutationFn: (api, data) => api.venueGroups.create(data),
});

export const useUpdateVenueGroup = createMutationHook<
  { id: string; data: UpdateVenueGroupRequest },
  VenueGroup
>({
  invalidateKeys: [VENUE_GROUPS_QUERY_KEY, VENUES_KEY],
  mutationFn: (api, { id, data }) => api.venueGroups.update(id, data),
});
