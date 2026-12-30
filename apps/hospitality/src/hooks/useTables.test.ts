import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { ApiClientError } from "@mbe/api-client";
import { RESERVATIONS_QUERY_KEY } from "./useReservations.js";
import { TABLES_QUERY_KEY, useTables, useUpdateTableStatus } from "./useTables.js";
import type { Table, PaginatedResponse } from "@mbe/types";

/* ── Mocks ──────────────────────────────────────────── */

const mockList = vi.fn();
const mockUpdateStatus = vi.fn();

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({
    tables: { list: mockList, changeStatus: mockUpdateStatus },
  }),
}));

/* ── Helpers ────────────────────────────────────────── */

function makeTable(overrides: Partial<Table> = {}): Table {
  return {
    id: "table-1",
    name: "Table 1",
    tableNumber: "1",
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    location: null,
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: "2026-01-15T00:00:00Z",
    updatedAt: "2026-01-15T00:00:00Z",
    ...overrides,
  };
}

function makePaginatedResponse(tables: Table[]): PaginatedResponse<Table> {
  return {
    data: tables,
    pagination: {
      page: 1,
      limit: 50,
      total: tables.length,
      totalPages: 1,
      hasNext: false,
      hasPrev: false,
    },
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

/* ── Tests ──────────────────────────────────────────── */

describe("useTables", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists tables by number, not as text (#14442)", async () => {
    const names = ["Table 1", "Table 10", "Table 2"];
    mockList.mockResolvedValue(
      makePaginatedResponse(names.map((name) => makeTable({ id: name, name })))
    );
    const { result } = renderHook(() => useTables({ venueId: "venue-1" }), {
      wrapper: createWrapper(),
    });
    await waitFor(() =>
      expect(result.current.data?.map((t) => t.name)).toEqual(["Table 1", "Table 2", "Table 10"])
    );
  });

  it("loads every page when the caller sets no limit", async () => {
    const paged = (id: string, hasNext: boolean) => {
      const page = makePaginatedResponse([makeTable({ id })]);
      return { ...page, pagination: { ...page.pagination, hasNext } };
    };
    mockList.mockImplementation(async ({ page = 1 }: { page?: number }) =>
      page === 1 ? paged("first", true) : paged("second", false)
    );

    const { result } = renderHook(() => useTables({ venueId: "venue-1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(result.current.data?.map((row) => row.id)).toEqual(["first", "second"]);
    expect(mockList).toHaveBeenCalledTimes(2);
    expect(mockList).toHaveBeenCalledWith(expect.objectContaining({ limit: 100 }));
  });

  it("loads only the asked page when the caller sets a limit", async () => {
    const page = makePaginatedResponse([makeTable()]);
    mockList.mockResolvedValue({ ...page, pagination: { ...page.pagination, hasNext: true } });

    const { result } = renderHook(() => useTables({ venueId: "venue-1", limit: 5 }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it("returns loading state initially", () => {
    mockList.mockReturnValue(new Promise(() => {})); // never resolves
    const { result } = renderHook(() => useTables({ venueId: "v1" }), {
      wrapper: createWrapper(),
    });

    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toBeNull();
  });

  it("returns table data on success", async () => {
    const tables = [makeTable({ id: "t1" }), makeTable({ id: "t2" })];
    mockList.mockResolvedValue(makePaginatedResponse(tables));

    const { result } = renderHook(() => useTables({ venueId: "v1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.data).toEqual(tables);
    expect(result.current.error).toBeNull();
  });

  it("returns error state on failure", async () => {
    mockList.mockRejectedValue(new Error("Server error"));

    const { result } = renderHook(() => useTables({ venueId: "v1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe("Server error");
    expect(result.current.data).toBeUndefined();
  });

  it("passes params to api client", async () => {
    mockList.mockResolvedValue(makePaginatedResponse([]));

    renderHook(() => useTables({ venueId: "v1", activeOnly: true }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(mockList).toHaveBeenCalledWith({
        venueId: "v1",
        activeOnly: true,
        page: 1,
        limit: 100,
      });
    });
  });

  it("exposes a refetch function", async () => {
    mockList.mockResolvedValue(makePaginatedResponse([]));

    const { result } = renderHook(() => useTables({ venueId: "v1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(typeof result.current.refetch).toBe("function");
  });

  it("does not fetch when enabled is false", async () => {
    const { result } = renderHook(() => useTables({ venueId: "v1", enabled: false }), {
      wrapper: createWrapper(),
    });

    expect(result.current.isLoading).toBe(false);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("does not fetch when venueId is missing or empty", () => {
    const missing = renderHook(() => useTables({ venueId: undefined }), {
      wrapper: createWrapper(),
    });
    expect(missing.result.current.isLoading).toBe(false);

    const empty = renderHook(() => useTables({ venueId: "" }), {
      wrapper: createWrapper(),
    });
    expect(empty.result.current.isLoading).toBe(false);

    expect(mockList).not.toHaveBeenCalled();
  });

  it("fetches tables once venueId resolves", async () => {
    mockList.mockResolvedValue(makePaginatedResponse([]));

    const { rerender } = renderHook(
      ({ venueId }: { venueId: string | undefined }) => useTables({ venueId }),
      {
        initialProps: { venueId: undefined as string | undefined },
        wrapper: createWrapper(),
      }
    );
    expect(mockList).not.toHaveBeenCalled();

    rerender({ venueId: "v1" });

    await waitFor(() => {
      expect(mockList).toHaveBeenCalledTimes(1);
    });
    expect(mockList).toHaveBeenCalledWith({ venueId: "v1", page: 1, limit: 100 });
  });
});

describe("useUpdateTableStatus", () => {
  it("reads the bookings again too: clearing a table completes the one that sat there (#14793)", async () => {
    mockUpdateStatus.mockResolvedValue({ table: makeTable({ status: "DIRTY" }) });
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useUpdateTableStatus(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children),
    });

    await result.current.mutateAsync({ tableId: "table-1", status: "DIRTY" });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [TABLES_QUERY_KEY] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [RESERVATIONS_QUERY_KEY] });
  });

  it("reads the tables and bookings again when the table has already moved on (#14733)", async () => {
    mockUpdateStatus.mockRejectedValue(
      new ApiClientError({ type: "about:blank", title: "Err", status: 409, detail: "nope" })
    );
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useUpdateTableStatus(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children),
    });

    await expect(
      result.current.mutateAsync({ tableId: "table-1", status: "READY" })
    ).rejects.toThrow();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [TABLES_QUERY_KEY] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [RESERVATIONS_QUERY_KEY] });
  });
});
