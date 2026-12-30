import type {
  FloorPlan,
  FloorPlanLayout,
  FloorPlanSection,
  UpdateFloorPlanSectionRequest,
  CreateTableRequest,
  Table,
  UpdateTableRequest,
  FloorPlanProposalRow,
  FloorPlanProposalResult,
} from "@mbe/types";
import { useQueryClient } from "@tanstack/react-query";
import type { useApiClient } from "./useApiClient.js";
import { buildQueryKey, createQueryHook, type QueryHookResult } from "./create-query-hook.js";
import { createMutationHook } from "./create-mutation-hook.js";
import { TABLES_QUERY_KEY } from "./useTables.js";
import { TABLE_COMBINATIONS_QUERY_KEY } from "./useTableCombinations.js";

export const FLOOR_PLANS_QUERY_KEY = "floorPlans" as const;
export const FLOOR_PLAN_QUERY_KEY = "floorPlan" as const;

/* ── useFloorPlans ───────────────────────────────────── */

export interface UseFloorPlansParams {
  venueId?: string | null;
  limit?: number;
  enabled?: boolean;
}

export const useFloorPlans = createQueryHook<FloorPlan[], UseFloorPlansParams>({
  key: FLOOR_PLANS_QUERY_KEY,
  fetcher: async (params, api) => {
    const response = await api.floorPlans.list({
      venueId: params?.venueId ?? undefined,
      limit: params?.limit ?? 50,
    });
    return response.data;
  },
  getEnabled: (params) => Boolean(params?.venueId),
});

/* ── useFloorPlan (single) ───────────────────────────── */

export interface UseFloorPlanResult {
  data: FloorPlan | null | undefined;
  isLoading: boolean;
  error: Error | null;
  refetch: () => void;
}

const useFloorPlanQuery = createQueryHook<FloorPlan | null, { id: string | undefined }>({
  key: FLOOR_PLAN_QUERY_KEY,
  fetcher: async (params, api) => {
    const fp = await api.floorPlans.getById(params!.id!);
    return fp;
  },
  getEnabled: (params) => !!params?.id,
  select: (data) => data ?? null,
});

export function useFloorPlan(id: string | undefined): UseFloorPlanResult {
  return useFloorPlanQuery({ id }) as QueryHookResult<FloorPlan | null>;
}

/** The cache key useFloorPlan(id) reads from — invalidate through this, never a hand-built array. */
function floorPlanQueryKey(id: string | undefined): readonly unknown[] {
  return buildQueryKey(FLOOR_PLAN_QUERY_KEY, { id });
}

/* ── useCloneFloorPlan mutation ──────────────────────── */

export const useCloneFloorPlan = createMutationHook<string, FloorPlan>({
  invalidateKeys: [FLOOR_PLANS_QUERY_KEY, TABLE_COMBINATIONS_QUERY_KEY],
  mutationFn: (api, id) => api.floorPlans.clone(id),
});

/* ── useActivateFloorPlan mutation ───────────────────── */

export const useActivateFloorPlan = createMutationHook<string>({
  // Tables too: the Timeline and its siblings list the active plan's.
  invalidateKeys: [FLOOR_PLANS_QUERY_KEY, TABLES_QUERY_KEY],
  mutationFn: (api, id) => api.floorPlans.setActive(id),
  onSuccess: (queryClient, _data, id) => {
    void queryClient.invalidateQueries({ queryKey: floorPlanQueryKey(id) });
  },
});

/* ── useDeleteFloorPlan mutation ─────────────────────── */

/**
 * Deletes a plan (the server archives one with booking history, #8254). The
 * list re-reads; the plan's own detail entry is dropped, since it is gone.
 */
export const useDeleteFloorPlan = createMutationHook<string>({
  invalidateKeys: [FLOOR_PLANS_QUERY_KEY, TABLE_COMBINATIONS_QUERY_KEY],
  mutationFn: (api, id) => api.floorPlans.delete(id),
  onSuccess: (queryClient, _data, id) => {
    queryClient.removeQueries({ queryKey: floorPlanQueryKey(id) });
  },
});

/* ── useBulkUpdatePositions mutation ─────────────────── */

export interface BulkUpdatePositionsPayload {
  floorPlanId: string;
  positions: Parameters<ReturnType<typeof useApiClient>["floorPlans"]["bulkUpdatePositions"]>[1];
}

export const useBulkUpdatePositions = createMutationHook<BulkUpdatePositionsPayload>({
  invalidateKeys: [],
  mutationFn: (api, { floorPlanId, positions }) =>
    api.floorPlans.bulkUpdatePositions(floorPlanId, positions),
  onSuccess: (queryClient, _data, variables) => {
    void queryClient.invalidateQueries({ queryKey: floorPlanQueryKey(variables.floorPlanId) });
  },
});

/* ── useApplyFloorPlanProposal mutation ──────────────── */

const useApplyProposalMutation = createMutationHook<
  { floorPlanId: string; rows: FloorPlanProposalRow[] },
  FloorPlanProposalResult
>({
  invalidateKeys: [TABLES_QUERY_KEY, TABLE_COMBINATIONS_QUERY_KEY],
  mutationFn: (api, { floorPlanId, rows }) => api.floorPlans.propose(floorPlanId, { rows }),
  onSuccess: (queryClient, _data, variables) => {
    void queryClient.invalidateQueries({ queryKey: floorPlanQueryKey(variables.floorPlanId) });
  },
});

/** Applies a proposal's rows, all or none; a refusal re-reads the plan to show what changed. */
export function useApplyFloorPlanProposal() {
  const mutation = useApplyProposalMutation();
  const queryClient = useQueryClient();
  const mutateAsync = async (variables: { floorPlanId: string; rows: FloorPlanProposalRow[] }) => {
    try {
      return await mutation.mutateAsync(variables);
    } catch (err) {
      void queryClient.invalidateQueries({ queryKey: floorPlanQueryKey(variables.floorPlanId) });
      throw err;
    }
  };
  return { mutateAsync, isPending: mutation.isPending };
}

/* ── useAddTable mutation ────────────────────────────── */

export const useAddTable = createMutationHook<CreateTableRequest, Table>({
  invalidateKeys: TABLES_QUERY_KEY,
  mutationFn: (api, data) => api.tables.create(data),
  onSuccess: (queryClient, _data, variables) => {
    void queryClient.invalidateQueries({ queryKey: floorPlanQueryKey(variables.floorPlanId) });
  },
});

/* ── useDeleteTable mutation ─────────────────────────── */

export const useDeleteTable = createMutationHook<string>({
  // Invalidate all floor plan detail queries since we don't know which plan
  invalidateKeys: [FLOOR_PLAN_QUERY_KEY, TABLES_QUERY_KEY, TABLE_COMBINATIONS_QUERY_KEY],
  mutationFn: (api, tableId) => api.tables.delete(tableId),
});

/* ── useUpdateTable mutation ─────────────────────────── */

export interface UpdateTablePayload {
  tableId: string;
  changes: UpdateTableRequest;
}

export const useUpdateTable = createMutationHook<UpdateTablePayload, Table>({
  // Invalidate all floor plan detail queries since the payload carries no plan id
  invalidateKeys: [FLOOR_PLAN_QUERY_KEY, TABLES_QUERY_KEY],
  mutationFn: (api, { tableId, changes }) => api.tables.update(tableId, changes),
});

/* ── useUpdateFloorPlanLayout mutation ───────────────── */

export const useUpdateFloorPlanLayout = createMutationHook<
  { floorPlanId: string; layoutJson: FloorPlanLayout },
  FloorPlan
>({
  invalidateKeys: [],
  mutationFn: (api, { floorPlanId, layoutJson }) =>
    api.floorPlans.update(floorPlanId, { layoutJson }),
  onSuccess: (queryClient, _data, { floorPlanId, layoutJson }) => {
    const queryKey = floorPlanQueryKey(floorPlanId);
    // What was saved is on screen at once, so the editor can drop its draft (#14886).
    queryClient.setQueryData<FloorPlan | null>(queryKey, (plan) => plan && { ...plan, layoutJson });
    void queryClient.invalidateQueries({ queryKey });
  },
});

/* ── useFloorPlanSections ────────────────────────────── */

export const FLOOR_PLAN_SECTIONS_QUERY_KEY = "floorPlanSections" as const;

export const useFloorPlanSections = createQueryHook<
  FloorPlanSection[],
  { venueId?: string | null; floorPlanId?: string | null }
>({
  key: FLOOR_PLAN_SECTIONS_QUERY_KEY,
  fetcher: (params, api) => api.floorPlanSections.list(params!.venueId!, params!.floorPlanId!),
  getEnabled: (params) => !!params?.venueId && !!params?.floorPlanId,
});

/** Every section of the venue across its floor plans (Tonight groups tables by these). */
export const useVenueFloorPlanSections = createQueryHook<
  FloorPlanSection[],
  { venueId?: string | null }
>({
  key: FLOOR_PLAN_SECTIONS_QUERY_KEY,
  fetcher: (params, api) => api.floorPlanSections.list(params!.venueId!),
  getEnabled: (params) => !!params?.venueId,
});

/* ── useUpdateFloorPlanSection mutation ──────────────── */

/** Patches one section (name, colour, floor material). Re-reads the section list on success. */
export const useUpdateFloorPlanSection = createMutationHook<
  { venueId: string; sectionId: string; data: UpdateFloorPlanSectionRequest },
  FloorPlanSection
>({
  invalidateKeys: FLOOR_PLAN_SECTIONS_QUERY_KEY,
  mutationFn: (api, { venueId, sectionId, data }) =>
    api.floorPlanSections.update(venueId, sectionId, data),
});
