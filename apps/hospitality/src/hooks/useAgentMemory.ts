import type { AgentMemoryNote } from "@mbe/api-client";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

const AGENT_MEMORY_QUERY_KEY = "agentMemory" as const;

export const useAgentMemoryNotes = createQueryHook<AgentMemoryNote[], { venueId?: string | null }>({
  key: AGENT_MEMORY_QUERY_KEY,
  fetcher: async (params, api) => api.agentMemory.list(params!.venueId!),
  getEnabled: (params) => Boolean(params?.venueId),
});

export const useCreateAgentMemoryNote = createMutationHook<
  { venueId: string; content: string },
  AgentMemoryNote
>({
  mutationFn: async (api, { venueId, content }) => api.agentMemory.create(venueId, content),
  invalidateKeys: AGENT_MEMORY_QUERY_KEY,
});

export const useUpdateAgentMemoryNote = createMutationHook<
  { venueId: string; id: string; content: string },
  AgentMemoryNote
>({
  mutationFn: async (api, { venueId, id, content }) => api.agentMemory.update(venueId, id, content),
  invalidateKeys: AGENT_MEMORY_QUERY_KEY,
});

export const useDeleteAgentMemoryNote = createMutationHook<{ venueId: string; id: string }, void>({
  mutationFn: async (api, { venueId, id }) => {
    await api.agentMemory.delete(venueId, id);
  },
  invalidateKeys: AGENT_MEMORY_QUERY_KEY,
});
