import { useInfiniteQuery } from "@tanstack/react-query";
import type { ActivityPage, ActivityQuery } from "@mbe/types";
import { readError } from "./create-query-hook.js";
import { useApiClient } from "./useApiClient.js";

export const ACTIVITY_QUERY_KEY = "activity" as const;

export type UseActivityParams = Omit<ActivityQuery, "cursor">;

export interface UseActivityResult {
  pages: readonly ActivityPage[];
  isLoading: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  error: Error | null;
  fetchNextPage: () => Promise<unknown>;
  refetch: () => Promise<{ error: Error | null }>;
}

/**
 * Cursor-paginated venue group activity timeline (#13898).
 * Keyed on `["activity", params]` so SSE invalidation refreshes active views.
 */
export function useActivity(params: UseActivityParams): UseActivityResult {
  const api = useApiClient();
  const enabled = Boolean(params.venueGroupId || params.venueId);

  const query = useInfiniteQuery<ActivityPage, Error>({
    queryKey: [ACTIVITY_QUERY_KEY, params],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.activity.list({
        ...params,
        cursor: typeof pageParam === "string" ? pageParam : undefined,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });

  return {
    pages: query.data?.pages ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: Boolean(query.hasNextPage),
    error: readError(query),
    fetchNextPage: query.fetchNextPage,
    refetch: query.refetch,
  };
}
