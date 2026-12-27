import type { Table, TableStatus } from "@mbe/types";
import type { ListTablesParams } from "@mbe/api-client";
import { createMutationHook } from "./create-mutation-hook.js";
import { createQueryHook } from "./create-query-hook.js";
import { fetchRows } from "./fetch-all-pages.js";

export const TABLES_QUERY_KEY = "tables" as const;

export interface UseTablesParams extends ListTablesParams {
  enabled?: boolean;
}

export const useTables = createQueryHook<Table[], UseTablesParams>({
  key: TABLES_QUERY_KEY,
  fetcher: (params, api) => fetchRows(params, (page) => api.tables.list(page)),
  getEnabled: (params) => Boolean(params?.venueId),
});

/** Transitions a table's operational status (`AVAILABLE` / `OCCUPIED` / `DIRTY` / `READY`). */
export const useUpdateTableStatus = createMutationHook<
  { tableId: string; status: TableStatus },
  Table
>({
  invalidateKeys: [TABLES_QUERY_KEY],
  mutationFn: (api, { tableId, status }) => api.tables.updateStatus(tableId, status),
});
