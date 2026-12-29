import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const venueState = vi.hoisted(() => ({ selectedVenueId: "venue-1" as string | null }));
const list = vi.fn();
const waitlistList = vi.fn();
const listByVenueAndDate = vi.fn();

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: venueState.selectedVenueId }),
}));
vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({
    reservations: { list },
    waitlist: { list: waitlistList },
    deposits: { listByVenueAndDate },
  }),
}));

const tonight = vi.hoisted(() => ({ serviceDate: null as string | null }));
vi.mock("./useStaffTonight.js", () => ({ useStaffTonight: () => tonight }));

import { useDashboardStatsQuery } from "./useDashboardStatsQuery.js";
import { withTimeZone } from "../test/with-time-zone.js";

withTimeZone("America/Los_Angeles");

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useDashboardStatsQuery today", () => {
  beforeEach(() => {
    venueState.selectedVenueId = "venue-1";
    list.mockResolvedValue({ data: [] });
    waitlistList.mockResolvedValue([]);
    listByVenueAndDate.mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("requests the local service day at 18:00 Pacific, not the UTC day (tomorrow)", async () => {
    // 18:00 PDT on 2026-10-12 is 01:00Z on 2026-10-13.
    const now = new Date(2026, 9, 12, 18, 0);
    expect(now.toISOString().slice(0, 10)).toBe("2026-10-13");
    vi.useFakeTimers({ toFake: ["Date"], now });
    try {
      renderHook(() => useDashboardStatsQuery(), { wrapper });
      await waitFor(() => expect(list).toHaveBeenCalled());
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ date: "2026-10-12" }));
      await waitFor(() => expect(listByVenueAndDate).toHaveBeenCalledWith("venue-1", "2026-10-12"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays on the service still open after midnight", async () => {
    tonight.serviceDate = "2026-10-12";
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 13, 0, 30) });
    try {
      const { result } = renderHook(() => useDashboardStatsQuery(), { wrapper });
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ date: "2026-10-12" }));
      expect(listByVenueAndDate).toHaveBeenCalledWith("venue-1", "2026-10-12");
    } finally {
      tonight.serviceDate = null;
    }
  });

  it("requests the device-local date at 01:00Z (still the previous evening in Los Angeles)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-04T01:00:00Z"));

    const { result } = renderHook(() => useDashboardStatsQuery(), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(list).toHaveBeenCalledWith(expect.objectContaining({ date: "2026-09-03" }));
    expect(listByVenueAndDate).toHaveBeenCalledWith("venue-1", "2026-09-03");
  });
});

describe("useDashboardStatsQuery venue gating", () => {
  beforeEach(() => {
    venueState.selectedVenueId = null;
    list.mockResolvedValue({ data: [] });
    waitlistList.mockResolvedValue([]);
    listByVenueAndDate.mockResolvedValue([]);
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("does not fetch reservations, waitlist, or deposits before selectedVenueId resolves", () => {
    const { result } = renderHook(() => useDashboardStatsQuery(), { wrapper });

    expect(result.current.isLoading).toBe(false);
    expect(list).not.toHaveBeenCalled();
    expect(waitlistList).not.toHaveBeenCalled();
    expect(listByVenueAndDate).not.toHaveBeenCalled();
  });

  it("fetches reservations with venueId once selectedVenueId resolves", async () => {
    const { result, rerender } = renderHook(() => useDashboardStatsQuery(), { wrapper });
    expect(list).not.toHaveBeenCalled();

    venueState.selectedVenueId = "venue-42";
    rerender();

    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    expect(list).toHaveBeenCalledWith(expect.objectContaining({ venueId: "venue-42", limit: 100 }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });
});

describe("useDashboardStatsQuery with a read that failed (#14663)", () => {
  beforeEach(() => {
    venueState.selectedVenueId = "venue-1";
    list.mockResolvedValue({ data: [] });
    waitlistList.mockRejectedValue(new Error("offline"));
    listByVenueAndDate.mockRejectedValue(new Error("offline"));
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("leaves those figures unknown and says which reads failed", async () => {
    const { result } = renderHook(() => useDashboardStatsQuery(), { wrapper });
    await waitFor(() => expect(result.current.failedReads).toHaveLength(2));

    expect(result.current.error).toBeNull();
    expect(result.current.failedReads.map((r) => r.read)).toEqual(["waitlist", "deposits"]);
    expect(result.current.stats).toMatchObject({
      totalReservations: 0,
      waitlistCount: null,
      longestWaitMinutes: null,
      depositAtRiskCount: null,
      noShowExposureCents: null,
    });

    waitlistList.mockResolvedValue([]);
    result.current.failedReads[0]!.retry();
    await waitFor(() => expect(result.current.stats.waitlistCount).toBe(0));
    expect(result.current.failedReads.map((r) => r.read)).toEqual(["deposits"]);
  });
});
