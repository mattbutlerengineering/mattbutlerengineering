import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

const sse = vi.hoisted(() => ({
  isConnected: true,
  listener: (_event: { type: string }) => {},
}));
vi.mock("./useSSESync.js", () => ({
  useSSEStatus: () => ({ isConnected: sse.isConnected }),
  useSSEEventListener: (listener: typeof sse.listener) => {
    sse.listener = listener;
  },
}));

import { AVAILABILITY_CONFIG_QUERY_KEY, AVAILABILITY_DAYS_QUERY_KEY } from "./useAvailability.js";
import { useLiveAvailability } from "./useLiveAvailability.js";

const REREAD = [
  { queryKey: [AVAILABILITY_CONFIG_QUERY_KEY] },
  { queryKey: [AVAILABILITY_DAYS_QUERY_KEY] },
  // The new-booking form's open times and its check of the chosen table (#14966).
  { queryKey: ["staffOpenTimes"] },
  { queryKey: ["staffBookingCheck"] },
];

describe("useLiveAvailability (#14959)", () => {
  const client = new QueryClient();
  const reread = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    client.clear();
    reread.mockClear();
    sse.isConnected = true;
  });

  it("rereads availability when another device changes it", () => {
    renderHook(() => useLiveAvailability(), { wrapper });
    reread.mockClear();
    sse.listener({ type: "table:updated" });
    expect(reread).not.toHaveBeenCalled();
    sse.listener({ type: "availability:changed" });
    expect(reread.mock.calls.map(([filters]) => filters)).toEqual(REREAD);
  });

  it.each([
    "reservation:created",
    "reservation:updated",
    "reservation:cancelled",
    "hold:created",
    "hold:released",
    "hold:confirmed",
  ])(
    "rereads only the new-booking form's answers on %s, which takes or frees a time (#15008)",
    (type) => {
      renderHook(() => useLiveAvailability(), { wrapper });
      reread.mockClear();
      sse.listener({ type });
      expect(reread.mock.calls.map(([filters]) => filters)).toEqual([
        { queryKey: ["staffOpenTimes"] },
        { queryKey: ["staffBookingCheck"] },
      ]);
    }
  );

  it("shows a change made while staff were briefly on another page", async () => {
    let stored = "open";
    const queryFn = vi.fn(async () => stored);
    const useScreen = () => {
      const { data } = useQuery({
        queryKey: [AVAILABILITY_CONFIG_QUERY_KEY, "v-1"],
        queryFn,
        staleTime: 30_000,
      });
      useLiveAvailability();
      return data;
    };
    const first = renderHook(useScreen, { wrapper });
    await waitFor(() => expect(first.result.current).toBe("open"));
    expect(queryFn).toHaveBeenCalledTimes(1);
    first.unmount();

    stored = "closed";
    const { result } = renderHook(useScreen, { wrapper });
    await waitFor(() => expect(result.current).toBe("closed"));
  });

  it("rereads it once the connection is back, since nothing sent meanwhile is replayed", () => {
    const { rerender } = renderHook(() => useLiveAvailability(), { wrapper });
    reread.mockClear();
    rerender();
    expect(reread).not.toHaveBeenCalled();
    sse.isConnected = false;
    rerender();
    expect(reread).not.toHaveBeenCalled();
    sse.isConnected = true;
    rerender();
    expect(reread.mock.calls.map(([filters]) => filters)).toEqual(REREAD);
  });
});
