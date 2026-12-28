import { describe, it, expect, vi, onTestFinished } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

const revertChange = vi.hoisted(() => vi.fn());
const listChanges = vi.hoisted(() => vi.fn());
vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({ availability: { revertChange, listChanges } }),
}));

import { useAvailabilityChanges, useRevertAvailabilityChange } from "./useAvailability.js";

describe("useRevertAvailabilityChange", () => {
  it("refreshes the closure counts, which an Undo of a series growth moves between rules (#7984)", async () => {
    revertChange.mockResolvedValue({ version: 9, changeId: "chg-9" });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useRevertAvailabilityChange(), { wrapper });

    await act(async () => {
      result.current.mutate({ venueId: "venue-1", changeId: "chg-8", expectedVersion: 8 });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["closureSummaries"] });
  });
});

describe("useAvailabilityChanges", () => {
  /** A history of `total` entries, served the way the API does: never more than 100 at once. */
  const serve = (total: number) =>
    listChanges.mockImplementation(
      (_venueId: string, { limit = 25, offset = 0 }: { limit?: number; offset?: number }) => {
        if (limit > 100) return Promise.reject(new Error("limit must be at most 100"));
        const ids = Array.from({ length: total }, (_, i) => ({ id: `chg-${i}` }));
        return Promise.resolve({ total, offset, items: ids.slice(offset, offset + limit) });
      }
    );

  const read = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    return renderHook(
      () => useAvailabilityChanges({ venueId: "venue-1", query: { limit: 25, kind: "closure" } }),
      { wrapper }
    );
  };

  it("reads to the end of a history longer than one request may ask for", async () => {
    serve(130);
    const { result } = read();
    await waitFor(() => expect(result.current.items).toHaveLength(25));

    for (const shown of [50, 75, 100, 125, 130]) {
      expect(result.current.hasMore).toBe(true);
      act(() => void result.current.showMore());
      await waitFor(() => expect(result.current.items).toHaveLength(shown));
    }

    expect(result.current.hasMore).toBe(false);
    expect(result.current.error).toBeNull();
    expect(listChanges).toHaveBeenLastCalledWith("venue-1", {
      limit: 25,
      kind: "closure",
      offset: 125,
    });
  });

  it("is still loading, not empty, while the browser is offline", async () => {
    serve(30);
    onTestFinished(() => onlineManager.setOnline(true));
    onlineManager.setOnline(false);
    const { result } = read();
    expect(result.current).toMatchObject({ items: [], error: null, isLoading: true });
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(result.current.items).toHaveLength(25));
    expect(result.current.isLoading).toBe(false);
  });

  it("shows an entry once when a new change shifts the pages", async () => {
    serve(30);
    const { result } = read();
    await waitFor(() => expect(result.current.items).toHaveLength(25));
    listChanges.mockResolvedValueOnce({
      total: 31,
      offset: 25,
      items: [{ id: "chg-24" }, { id: "chg-25" }],
    });

    act(() => void result.current.showMore());

    await waitFor(() => expect(result.current.items).toHaveLength(26));
    expect(new Set(result.current.items.map((entry) => entry.id)).size).toBe(26);
  });

  it("keeps what was read when the next page fails, and tries that page again", async () => {
    serve(30);
    const { result } = read();
    await waitFor(() => expect(result.current.items).toHaveLength(25));
    listChanges.mockRejectedValueOnce(new Error("offline"));

    act(() => void result.current.showMore());
    await waitFor(() => expect(result.current.error?.message).toBe("offline"));
    expect(result.current.items).toHaveLength(25);

    act(() => void result.current.retry());
    await waitFor(() => expect(result.current.items).toHaveLength(30));
    expect(result.current.error).toBeNull();
  });
});
