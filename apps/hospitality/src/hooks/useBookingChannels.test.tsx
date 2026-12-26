import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { BOOKING_CHANNELS_REFRESH_MS, useBookingChannels } from "./useBookingChannels.js";

const getBookingChannels = vi.hoisted(() => vi.fn());
vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({ reservations: { getBookingChannels } }),
}));

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider
    client={
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
      })
    }
  >
    {children}
  </QueryClientProvider>
);

describe("useBookingChannels", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getBookingChannels.mockReset().mockResolvedValue({ venueId: "venue-1" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("asks for nothing without a venue", async () => {
    const { result } = renderHook(() => useBookingChannels(undefined), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(BOOKING_CHANNELS_REFRESH_MS));

    expect(getBookingChannels).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
  });

  it("reads the venue's channel mix", async () => {
    const { result } = renderHook(() => useBookingChannels({ venueId: "venue-1" }), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(getBookingChannels).toHaveBeenCalledWith({ venueId: "venue-1" });
    expect(result.current.data).toEqual({ venueId: "venue-1" });
  });

  it("reads it again while the dashboard stays open", async () => {
    renderHook(() => useBookingChannels({ venueId: "venue-1" }), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(BOOKING_CHANNELS_REFRESH_MS));

    expect(getBookingChannels).toHaveBeenCalledTimes(2);
  });
});
