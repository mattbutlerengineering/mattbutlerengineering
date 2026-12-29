import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { useGuestUsualTable } from "./useGuestUsualTable.js";

const mockList = vi.fn();
vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({ reservations: { list: mockList } }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
}

const visit = (tableId: string) => ({ tableId, status: "COMPLETED" });

describe("useGuestUsualTable (#14612)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads the picked guest's finished visits and names the table they sat at most", async () => {
    mockList.mockResolvedValue({ data: [visit("t1"), visit("t2"), visit("t2")] });
    const { result } = renderHook(() => useGuestUsualTable("venue-1", "guest-1"), { wrapper });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe("t2"));
    expect(mockList).toHaveBeenCalledExactlyOnceWith({
      venueId: "venue-1",
      guestId: "guest-1",
      status: "COMPLETED",
      limit: 100,
    });
  });

  it("asks nothing while no guest is picked", () => {
    const { result } = renderHook(() => useGuestUsualTable("venue-1", undefined), { wrapper });
    expect(result.current).toBeNull();
    expect(mockList).not.toHaveBeenCalled();
  });

  it("suggests no usual table when the visits can't be read", async () => {
    mockList.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useGuestUsualTable("venue-1", "guest-1"), { wrapper });
    await waitFor(() => expect(mockList).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });
});
