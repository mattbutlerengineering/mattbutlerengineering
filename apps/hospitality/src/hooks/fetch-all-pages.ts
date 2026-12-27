import type { PaginatedResponse } from "@mbe/types";

/** The most rows the API returns in one page. */
const MAX_PAGE_SIZE = 100;

interface PageParams {
  page?: number;
  limit?: number;
}

/**
 * Lists rows for a view: the asked page when the caller sets `page` or `limit`, otherwise every
 * page. Without either the API answers only its default 10, which reads as the whole list.
 */
export async function fetchRows<Row, Params extends PageParams>(
  params: Params | undefined,
  list: (params: Params & PageParams) => Promise<PaginatedResponse<Row>>
): Promise<Row[]> {
  const base = { ...params } as Params;
  if (base.page !== undefined || base.limit !== undefined) return (await list(base)).data;
  const rows: Row[] = [];
  for (let page = 1; ; page += 1) {
    const response = await list({ ...base, page, limit: MAX_PAGE_SIZE });
    rows.push(...response.data);
    if (!response.pagination?.hasNext) return rows;
  }
}
