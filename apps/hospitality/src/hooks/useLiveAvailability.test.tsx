import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
];

describe("useLiveAvailability (#14959)", () => {
  const client = new QueryClient();
  const reread = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    reread.mockClear();
    sse.isConnected = true;
  });

  it("rereads availability when another device changes it", () => {
    renderHook(() => useLiveAvailability(), { wrapper });
    sse.listener({ type: "table:updated" });
    expect(reread).not.toHaveBeenCalled();
    sse.listener({ type: "availability:changed" });
    expect(reread.mock.calls.map(([filters]) => filters)).toEqual(REREAD);
  });

  it("rereads it once the connection is back, since nothing sent meanwhile is replayed", () => {
    const { rerender } = renderHook(() => useLiveAvailability(), { wrapper });
    expect(reread).not.toHaveBeenCalled();
    sse.isConnected = false;
    rerender();
    expect(reread).not.toHaveBeenCalled();
    sse.isConnected = true;
    rerender();
    expect(reread.mock.calls.map(([filters]) => filters)).toEqual(REREAD);
  });
});
