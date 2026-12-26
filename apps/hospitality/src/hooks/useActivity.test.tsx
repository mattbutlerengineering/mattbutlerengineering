import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ActivityPage } from "@mbe/types";
import { useActivity, ACTIVITY_QUERY_KEY } from "./useActivity.js";

const mockList = vi.fn();
const mockApiClient = { activity: { list: mockList } };

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => mockApiClient,
}));

function makeWrapper(qc?: QueryClient) {
  const client = qc ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

const PAGE_1: ActivityPage = {
  items: [
    {
      id: "reservation:r1",
      category: "reservation",
      kind: "created",
      occurredAt: "2026-12-25T20:00:00.000Z",
      venueId: "v1",
      venueName: "Bistro Alpha",
      actorType: "guest",
      actorId: "g1",
      actorName: null,
      actedVia: null,
      summary: "Reservation created for party of 2",
    },
  ],
  nextCursor: "cursor-2",
  venues: [{ id: "v1", name: "Bistro Alpha" }],
  venueGroup: { id: "grp-1", name: "Alpha Group" },
};

const PAGE_2: ActivityPage = {
  items: [
    {
      id: "table:t1",
      category: "table",
      kind: "status_changed",
      occurredAt: "2026-12-25T19:00:00.000Z",
      venueId: "v1",
      venueName: "Bistro Alpha",
      actorType: "staff",
      actorId: "s1",
      actorName: null,
      actedVia: null,
      summary: "T1 status AVAILABLE → OCCUPIED",
    },
  ],
  nextCursor: null,
  venues: [{ id: "v1", name: "Bistro Alpha" }],
  venueGroup: { id: "grp-1", name: "Alpha Group" },
};

describe("useActivity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exports activity query key", () => {
    expect(ACTIVITY_QUERY_KEY).toBe("activity");
  });

  it("stays disabled when neither venueGroupId nor venueId is set", () => {
    renderHook(() => useActivity({}), { wrapper: makeWrapper() });
    expect(mockList).not.toHaveBeenCalled();
  });

  it("fetches initial page and paginates older entries with nextCursor", async () => {
    mockList.mockResolvedValueOnce(PAGE_1).mockResolvedValueOnce(PAGE_2);

    const { result } = renderHook(() => useActivity({ venueGroupId: "grp-1" }), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => {
      expect(result.current.pages).toHaveLength(1);
    });
    expect(result.current.hasNextPage).toBe(true);
    expect(mockList).toHaveBeenCalledWith({ venueGroupId: "grp-1", cursor: undefined });

    await act(async () => {
      await result.current.fetchNextPage();
    });

    await waitFor(() => {
      expect(result.current.pages).toHaveLength(2);
    });
    expect(result.current.hasNextPage).toBe(false);
    expect(mockList).toHaveBeenNthCalledWith(2, { venueGroupId: "grp-1", cursor: "cursor-2" });
  });
});
