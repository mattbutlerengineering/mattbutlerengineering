import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const listChanges = vi.hoisted(() => vi.fn());
vi.mock("./useApiClient.js", () => ({ useApiClient: () => ({ timeUpgrades: { listChanges } }) }));

import { TIME_UPGRADE_CHANGES_REFRESH_MS, useVenueTimeUpgradeChanges } from "./useTimeUpgrades.js";

describe("useVenueTimeUpgradeChanges", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    listChanges.mockResolvedValue([]);
  });
  afterEach(() => vi.useRealTimers());

  it("rereads the changes while the page stays open, since a failed notice sends no event (#14957)", async () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    renderHook(() => useVenueTimeUpgradeChanges({ venueId: "v-1", date: "2026-07-10" }), {
      wrapper,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(listChanges).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIME_UPGRADE_CHANGES_REFRESH_MS);
    });
    expect(listChanges).toHaveBeenCalledTimes(2);
  });
});
