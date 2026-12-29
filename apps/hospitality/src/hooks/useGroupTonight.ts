import { useQuery } from "@tanstack/react-query";
import type { VenueGroupTonight } from "@mbe/types";
import { readError } from "./create-query-hook.js";
import { useApiClient } from "./useApiClient.js";

const GROUP_TONIGHT_QUERY_KEY = "groupTonight" as const;
const GROUP_TONIGHT_POLL_MS = 30_000;

export interface UseGroupTonightResult {
  data: VenueGroupTonight | undefined;
  isLoading: boolean;
  isFetching: boolean;
  error: Error | null;
  refetch: () => Promise<{ error: Error | null }>;
}

/**
 * Polls the counts-only Group Tonight portfolio aggregator (#13699) for a
 * venue group so multi-venue operators see live room-by-room service health.
 */
export function useGroupTonight(groupId: string | null | undefined): UseGroupTonightResult {
  const api = useApiClient();

  const query = useQuery<VenueGroupTonight, Error>({
    queryKey: [GROUP_TONIGHT_QUERY_KEY, groupId],
    queryFn: () => api.venueGroups.getVenueGroupTonight(groupId!),
    enabled: Boolean(groupId),
    refetchInterval: GROUP_TONIGHT_POLL_MS,
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: readError(query),
    refetch: query.refetch,
  };
}
