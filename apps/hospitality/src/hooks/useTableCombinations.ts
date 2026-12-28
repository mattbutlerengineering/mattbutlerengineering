import type {
  CreateTableCombinationRequest,
  TableCombination,
  UpdateTableCombinationRequest,
} from "@mbe/types";
import { createQueryHook } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";

export const TABLE_COMBINATIONS_QUERY_KEY = "tableCombinations" as const;

export const useTableCombinations = createQueryHook<
  TableCombination[],
  { venueId?: string | null }
>({
  key: TABLE_COMBINATIONS_QUERY_KEY,
  fetcher: async (params, api) => api.tableCombinations.list(params!.venueId!),
  getEnabled: (params) => Boolean(params?.venueId),
});

export const useCreateTableCombination = createMutationHook<
  { venueId: string; data: CreateTableCombinationRequest },
  TableCombination
>({
  mutationFn: async (api, { venueId, data }) => api.tableCombinations.create(venueId, data),
  invalidateKeys: TABLE_COMBINATIONS_QUERY_KEY,
});

export const useUpdateTableCombination = createMutationHook<
  { venueId: string; combinationId: string; data: UpdateTableCombinationRequest },
  TableCombination
>({
  mutationFn: async (api, { venueId, combinationId, data }) =>
    api.tableCombinations.update(venueId, combinationId, data),
  invalidateKeys: TABLE_COMBINATIONS_QUERY_KEY,
});

export const useDeleteTableCombination = createMutationHook<
  { venueId: string; combinationId: string },
  void
>({
  mutationFn: async (api, { venueId, combinationId }) => {
    await api.tableCombinations.delete(venueId, combinationId);
  },
  invalidateKeys: TABLE_COMBINATIONS_QUERY_KEY,
});
