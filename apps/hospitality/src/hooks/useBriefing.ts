import { useQuery } from "@tanstack/react-query";
import type { ApiBriefingEntry } from "@mbe/api-client";
import { briefingEndpoints } from "@mbe/types";
import { endpointQueryOptions, readError, type QueryHookResult } from "./create-query-hook.js";
import { useApiClient } from "./useApiClient.js";

// Re-export api-client types under the names consumers already import
export type BriefingEntry = ApiBriefingEntry;

export interface UseBriefingParams {
  date: string;
  venueId: string;
  enabled?: boolean;
}

export function useBriefing(params?: UseBriefingParams): QueryHookResult<BriefingEntry[]> {
  const api = useApiClient();
  const date = params?.date ?? "";
  const venueId = params?.venueId ?? "";
  const enabled = Boolean(date && venueId) && params?.enabled !== false;

  const query = useQuery({
    ...endpointQueryOptions(api.client, briefingEndpoints.list, { query: { date, venueId } }),
    enabled,
    select: (res) => res.data,
  });

  return {
    data: query.data,
    isLoading: query.isLoading,
    error: readError(query),
    isPlaceholderData: query.isPlaceholderData,
    refetch: query.refetch,
  };
}
