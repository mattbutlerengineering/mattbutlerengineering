import type {
  AgentAutonomyLevel,
  AgentAutonomySettings,
  AgentAutonomyTaskType,
} from "@mbe/api-client";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

const AGENT_AUTONOMY_QUERY_KEY = "agentAutonomy" as const;

export const useAgentAutonomy = createQueryHook<AgentAutonomySettings, { venueId?: string | null }>(
  {
    key: AGENT_AUTONOMY_QUERY_KEY,
    fetcher: async (params, api) => api.agentAutonomy.get(params!.venueId!),
    getEnabled: (params) => Boolean(params?.venueId),
  }
);

export const useUpdateAgentAutonomy = createMutationHook<
  { venueId: string; settings: Partial<Record<AgentAutonomyTaskType, AgentAutonomyLevel>> },
  AgentAutonomySettings
>({
  mutationFn: async (api, { venueId, settings }) => api.agentAutonomy.update(venueId, settings),
  invalidateKeys: AGENT_AUTONOMY_QUERY_KEY,
});
