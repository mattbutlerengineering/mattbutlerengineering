import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { useReservationById } from "./useReservationById.js";

const mockGet = vi.fn();

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({ reservations: { get: mockGet } }),
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(QueryClientProvider, { client }, children);
}

describe("useReservationById", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads the booking as it stands now", async () => {
    mockGet.mockResolvedValue({ id: "res-1", date: "2026-11-27", status: "CONFIRMED" });
    const { result } = renderHook(() => useReservationById("res-1"), { wrapper });

    await waitFor(() => expect(result.current.data?.date).toBe("2026-11-27"));
    expect(mockGet).toHaveBeenCalledWith("res-1");
  });

  it("does not fetch without an id", () => {
    const { result } = renderHook(() => useReservationById(null), { wrapper });

    expect(result.current.data).toBeUndefined();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("surfaces a failed read (another venue's id answers 404) with no data", async () => {
    mockGet.mockRejectedValue(new Error("not found"));
    const { result } = renderHook(() => useReservationById("res-9"), { wrapper });

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.data).toBeUndefined();
  });
});
