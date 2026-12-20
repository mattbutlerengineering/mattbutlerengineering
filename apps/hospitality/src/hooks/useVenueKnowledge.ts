import type {
  CreateVenueKnowledgeRequest,
  UpdateVenueKnowledgeRequest,
  VenueKnowledgeEntry,
} from "@mbe/api-client";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

const VENUE_KNOWLEDGE_QUERY_KEY = "venueKnowledge" as const;

export const useVenueKnowledgeEntries = createQueryHook<
  VenueKnowledgeEntry[],
  { venueId?: string | null }
>({
  key: VENUE_KNOWLEDGE_QUERY_KEY,
  fetcher: async (params, api) => api.venueKnowledge.list(params!.venueId!),
  getEnabled: (params) => Boolean(params?.venueId),
});

export const useCreateVenueKnowledgeEntry = createMutationHook<
  CreateVenueKnowledgeRequest,
  VenueKnowledgeEntry
>({
  mutationFn: async (api, data) => api.venueKnowledge.create(data),
  invalidateKeys: VENUE_KNOWLEDGE_QUERY_KEY,
});

export const useUpdateVenueKnowledgeEntry = createMutationHook<
  { venueId: string; id: string; data: UpdateVenueKnowledgeRequest },
  VenueKnowledgeEntry
>({
  mutationFn: async (api, { venueId, id, data }) => api.venueKnowledge.update(venueId, id, data),
  invalidateKeys: VENUE_KNOWLEDGE_QUERY_KEY,
});

export const useDeleteVenueKnowledgeEntry = createMutationHook<
  { venueId: string; id: string },
  void
>({
  mutationFn: async (api, { venueId, id }) => {
    await api.venueKnowledge.delete(venueId, id);
  },
  invalidateKeys: VENUE_KNOWLEDGE_QUERY_KEY,
});
