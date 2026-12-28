import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import {
  useFloorPlans,
  useFloorPlan,
  useActivateFloorPlan,
  useBulkUpdatePositions,
  useAddTable,
  useUpdateTable,
  useDeleteTable,
  useDeleteFloorPlan,
  useCloneFloorPlan,
  useApplyFloorPlanProposal,
} from "./useFloorPlans.js";
import type { FloorPlan } from "@mbe/types";

/* ── Mocks ──────────────────────────────────────────── */

const mockList = vi.fn();
const mockGetById = vi.fn();
const mockSetActive = vi.fn();
const mockBulkUpdatePositions = vi.fn();
const mockCreateTable = vi.fn();
const mockUpdateTable = vi.fn();
const mockDeleteTable = vi.fn().mockResolvedValue(undefined);
const mockPropose = vi.fn();
const mockDeleteFloorPlan = vi.fn();
const mockCloneFloorPlan = vi.fn();

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({
    floorPlans: {
      list: mockList,
      getById: mockGetById,
      setActive: mockSetActive,
      bulkUpdatePositions: mockBulkUpdatePositions,
      delete: mockDeleteFloorPlan,
      clone: mockCloneFloorPlan,
      propose: mockPropose,
    },
    tables: {
      create: mockCreateTable,
      update: mockUpdateTable,
      delete: mockDeleteTable,
    },
  }),
}));

/* ── Helpers ────────────────────────────────────────── */

function makeFloorPlan(overrides: Partial<FloorPlan> = {}): FloorPlan {
  return {
    id: "fp-1",
    name: "Main Floor",
    venueId: "venue-1",
    isActive: true,
    layoutJson: { width: 800, height: 600 },
    tables: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

/* ── Tests: useFloorPlans ───────────────────────────── */

describe("useFloorPlans", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns loading state initially", () => {
    mockList.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useFloorPlans({ venueId: "venue-1" }), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toBeNull();
  });

  it("returns floor plans on success", async () => {
    const plans = [makeFloorPlan({ id: "fp-1" }), makeFloorPlan({ id: "fp-2" })];
    mockList.mockResolvedValue({ data: plans, pagination: {} });

    const { result } = renderHook(() => useFloorPlans({ venueId: "venue-1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(plans);
    expect(result.current.error).toBeNull();
  });

  it("returns error on failure", async () => {
    mockList.mockRejectedValue(new Error("Network error"));

    const { result } = renderHook(() => useFloorPlans({ venueId: "venue-1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.data).toBeUndefined();
  });

  it("does not fetch when enabled is false", () => {
    const { result } = renderHook(() => useFloorPlans({ venueId: "venue-1", enabled: false }), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(false);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("does not fetch when venueId is missing, null, or empty", () => {
    const missing = renderHook(() => useFloorPlans({ venueId: undefined }), {
      wrapper: createWrapper(),
    });
    expect(missing.result.current.isLoading).toBe(false);

    const nullVenue = renderHook(() => useFloorPlans({ venueId: null }), {
      wrapper: createWrapper(),
    });
    expect(nullVenue.result.current.isLoading).toBe(false);

    const empty = renderHook(() => useFloorPlans({ venueId: "" }), {
      wrapper: createWrapper(),
    });
    expect(empty.result.current.isLoading).toBe(false);

    expect(mockList).not.toHaveBeenCalled();
  });

  it("fetches floor plans once venueId resolves", async () => {
    mockList.mockResolvedValue({ data: [], pagination: {} });

    const { rerender } = renderHook(
      ({ venueId }: { venueId: string | null }) => useFloorPlans({ venueId }),
      {
        initialProps: { venueId: null as string | null },
        wrapper: createWrapper(),
      }
    );
    expect(mockList).not.toHaveBeenCalled();

    rerender({ venueId: "venue-1" });

    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(1));
    expect(mockList).toHaveBeenCalledWith({ venueId: "venue-1", limit: 50 });
  });
});

/* ── Tests: useFloorPlan ────────────────────────────── */

describe("useFloorPlan", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns loading state initially", () => {
    mockGetById.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useFloorPlan("fp-1"), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(true);
  });

  it("returns floor plan on success", async () => {
    const plan = makeFloorPlan();
    mockGetById.mockResolvedValue(plan);

    const { result } = renderHook(() => useFloorPlan("fp-1"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(plan);
    expect(result.current.error).toBeNull();
  });

  it("does not fetch when id is undefined", () => {
    const { result } = renderHook(() => useFloorPlan(undefined), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(false);
    expect(mockGetById).not.toHaveBeenCalled();
  });

  it("returns null data when id is undefined", () => {
    const { result } = renderHook(() => useFloorPlan(undefined), {
      wrapper: createWrapper(),
    });
    expect(result.current.data).toBeNull();
  });
});

/* ── Tests: mutations invalidate the detail query's real cache key ── */

describe("floor-plan mutations invalidate the cached useFloorPlan entry", () => {
  // The exact key useFloorPlan("fp-1") caches under (createQueryHook: [key, params]).
  const detailKey = ["floorPlan", { id: "fp-1" }];

  function seededClient() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(detailKey, makeFloorPlan({ id: "fp-1", isActive: false }));
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    return { queryClient, wrapper };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("useActivateFloorPlan invalidates the detail entry", async () => {
    mockSetActive.mockResolvedValue(undefined);
    const { queryClient, wrapper } = seededClient();
    const { result } = renderHook(() => useActivateFloorPlan(), { wrapper });

    await result.current.mutateAsync("fp-1");

    expect(queryClient.getQueryState(detailKey)?.isInvalidated).toBe(true);
  });

  it("useActivateFloorPlan re-reads the tables, which follow the active plan (#14610)", async () => {
    mockSetActive.mockResolvedValue(undefined);
    const { queryClient, wrapper } = seededClient();
    const tablesKey = ["tables", { venueId: "venue-1", activeOnly: true }];
    queryClient.setQueryData(tablesKey, []);
    const { result } = renderHook(() => useActivateFloorPlan(), { wrapper });

    await result.current.mutateAsync("fp-1");

    expect(queryClient.getQueryState(tablesKey)?.isInvalidated).toBe(true);
  });

  it("useBulkUpdatePositions invalidates the detail entry", async () => {
    mockBulkUpdatePositions.mockResolvedValue(undefined);
    const { queryClient, wrapper } = seededClient();
    const { result } = renderHook(() => useBulkUpdatePositions(), { wrapper });

    await result.current.mutateAsync({ floorPlanId: "fp-1", positions: [] });

    expect(queryClient.getQueryState(detailKey)?.isInvalidated).toBe(true);
  });

  it("useUpdateTable PATCHes only the delta and invalidates the detail entry", async () => {
    mockUpdateTable.mockResolvedValue({ id: "t-1", name: "Patio 1" });
    const { queryClient, wrapper } = seededClient();
    const { result } = renderHook(() => useUpdateTable(), { wrapper });

    await result.current.mutateAsync({ tableId: "t-1", changes: { name: "Patio 1" } });

    expect(mockUpdateTable).toHaveBeenCalledWith("t-1", { name: "Patio 1" });
    expect(queryClient.getQueryState(detailKey)?.isInvalidated).toBe(true);
  });

  it.each([
    [
      "deleting a table",
      mockDeleteTable,
      () => {
        const { mutateAsync } = useDeleteTable();
        return () => mutateAsync("t-1");
      },
    ],
    [
      "deleting a floor plan",
      mockDeleteFloorPlan,
      () => {
        const { mutateAsync } = useDeleteFloorPlan();
        return () => mutateAsync("fp-1");
      },
    ],
    [
      "copying a floor plan",
      mockCloneFloorPlan,
      () => {
        const { mutateAsync } = useCloneFloorPlan();
        return () => mutateAsync("fp-1");
      },
    ],
    [
      "applying a proposal",
      mockPropose,
      () => {
        const { mutateAsync } = useApplyFloorPlanProposal();
        return () => mutateAsync({ floorPlanId: "fp-1", rows: [] });
      },
    ],
  ])(
    "%s refreshes the joined sets it may change (#14434, #14578)",
    async (_label, request, useRun) => {
      request.mockResolvedValue(undefined);
      const { queryClient, wrapper } = seededClient();
      const setsKey = ["tableCombinations", { venueId: "v-1" }];
      queryClient.setQueryData(setsKey, []);
      const { result } = renderHook(useRun, { wrapper });

      await result.current();

      expect(queryClient.getQueryState(setsKey)?.isInvalidated).toBe(true);
    }
  );

  it("useAddTable invalidates the detail entry", async () => {
    mockCreateTable.mockResolvedValue({ id: "t-1" });
    const { queryClient, wrapper } = seededClient();
    const { result } = renderHook(() => useAddTable(), { wrapper });

    await result.current.mutateAsync({ name: "T1", capacity: 2, floorPlanId: "fp-1" });

    expect(queryClient.getQueryState(detailKey)?.isInvalidated).toBe(true);
  });
});

describe("table edits", () => {
  it("re-read the tables other screens offer (#14331)", async () => {
    mockCreateTable.mockResolvedValue({ id: "t-1" });
    mockUpdateTable.mockResolvedValue({ id: "t-1" });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const tablesKey = ["tables", { venueId: "venue-1" }];
    const { result } = renderHook(
      () => ({ add: useAddTable(), update: useUpdateTable(), remove: useDeleteTable() }),
      { wrapper }
    );
    const edits = [
      () => result.current.add.mutateAsync({ name: "T1", capacity: 2, floorPlanId: "fp-1" }),
      () => result.current.update.mutateAsync({ tableId: "t-1", changes: { capacity: 4 } }),
      () => result.current.remove.mutateAsync("t-1"),
    ];
    for (const edit of edits) {
      queryClient.setQueryData(tablesKey, []);
      expect(queryClient.getQueryState(tablesKey)?.isInvalidated).toBe(false);
      await edit();
      expect(queryClient.getQueryState(tablesKey)?.isInvalidated).toBe(true);
    }
  });
});

describe("useDeleteFloorPlan", () => {
  it("deletes the plan, re-reads the list and drops the plan's own entry", async () => {
    mockDeleteFloorPlan.mockResolvedValue(undefined);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const listKey = ["floorPlans", { venueId: "venue-1" }];
    const detailKey = ["floorPlan", { id: "fp-1" }];
    queryClient.setQueryData(listKey, [makeFloorPlan()]);
    queryClient.setQueryData(detailKey, makeFloorPlan());
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useDeleteFloorPlan(), { wrapper });

    await result.current.mutateAsync("fp-1");

    expect(mockDeleteFloorPlan).toHaveBeenCalledWith("fp-1");
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(detailKey)).toBeUndefined();
  });
});
