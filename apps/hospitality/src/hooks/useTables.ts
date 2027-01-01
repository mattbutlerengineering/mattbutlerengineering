import type { Table, TableStatus } from "@mbe/types";
import type { ListTablesParams, TableStatusChange } from "@mbe/api-client";
import { createMutationHook } from "./create-mutation-hook.js";
import { createQueryHook } from "./create-query-hook.js";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";
import { fetchRows } from "./fetch-all-pages.js";
import { compareTableNames } from "../utils/table-order.js";

export const TABLES_QUERY_KEY = "tables" as const;

export interface UseTablesParams extends ListTablesParams {
  enabled?: boolean;
}

export const useTables = createQueryHook<Table[], UseTablesParams>({
  key: TABLES_QUERY_KEY,
  fetcher: async (params, api) => {
    const rows = await fetchRows(params, (page) => api.tables.list(page));
    // The API orders names as text, which puts Table 10 before Table 2.
    return [...rows].sort((a, b) => compareTableNames(a.name, b.name));
  },
  getEnabled: (params) => Boolean(params?.venueId),
});

/** Transitions a table's operational status (`AVAILABLE` / `OCCUPIED` / `DIRTY` / `READY`). */
export const useUpdateTableStatus = createMutationHook<
  { tableId: string; status: TableStatus; reservationId?: string },
  TableStatusChange
>({
  // Clearing a table also completes the booking that sat there, a few minutes later.
  invalidateKeys: [TABLES_QUERY_KEY, RESERVATIONS_QUERY_KEY],
  // Another host moved the table on, perhaps by seating a booking there.
  conflictKeys: [TABLES_QUERY_KEY, RESERVATIONS_QUERY_KEY],
  mutationFn: (api, { tableId, status, reservationId }) =>
    api.tables.changeStatus(tableId, status, reservationId),
});

/** Takes a table's latest status change back to the status before it (ADR-099). */
export const useStepTableStatusBack = createMutationHook<
  { tableId: string; status: TableStatus },
  Table
>({
  invalidateKeys: [TABLES_QUERY_KEY, RESERVATIONS_QUERY_KEY],
  conflictKeys: [TABLES_QUERY_KEY, RESERVATIONS_QUERY_KEY],
  mutationFn: (api, { tableId, status }) => api.tables.stepStatusBack(tableId, status),
});
