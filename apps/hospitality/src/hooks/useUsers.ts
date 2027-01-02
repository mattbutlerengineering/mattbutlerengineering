import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { User, UpdateUserRequest, UpdatePreferencesRequest } from "@mbe/types";
import { useApiClient } from "./useApiClient.js";
import { createQueryHook, type QueryHookResult } from "./create-query-hook.js";
import { isDemoSessionActive } from "../lib/demo-session.js";

const CURRENT_USER_QUERY_KEY = "currentUser" as const;

/* ── useCurrentUser ──────────────────────────────────── */

export interface UseCurrentUserResult {
  data: User | null | undefined;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

const useCurrentUserQuery = createQueryHook<User | null>({
  key: CURRENT_USER_QUERY_KEY,
  fetcher: (_params, api) => api.users.me(),
  select: (data) => data ?? null,
  getEnabled: () => !isDemoSessionActive(),
});

export function useCurrentUser(): UseCurrentUserResult {
  return useCurrentUserQuery() as QueryHookResult<User | null>;
}

/* ── useUpdateCurrentUser mutation ───────────────────── */

export function useUpdateCurrentUser() {
  const api = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateUserRequest }) =>
      api.users.update(id, data),
    onSuccess: (updatedUser) => {
      queryClient.setQueryData([CURRENT_USER_QUERY_KEY], updatedUser);
    },
  });
}

/* ── useUpdatePreferences mutation ───────────────────── */

export function useUpdatePreferences() {
  const api = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (preferences: UpdatePreferencesRequest) => api.users.updatePreferences(preferences),
    onSuccess: (updatedUser) => {
      queryClient.setQueryData([CURRENT_USER_QUERY_KEY], updatedUser);
    },
  });
}
