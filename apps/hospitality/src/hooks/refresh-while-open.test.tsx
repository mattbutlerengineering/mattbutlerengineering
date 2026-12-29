import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const read = vi.hoisted(() => vi.fn());
vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({
    eventRequests: {
      newCount: read,
      list: read,
      pipeline: read,
      get: read,
      listProposals: read,
    },
    menus: { list: read, getById: read },
    preServiceNudges: { get: read },
    reservations: { getAutopilotProposals: read },
  }),
}));

import { useAutopilotProposals } from "./useAutopilotProposals.js";
import {
  useEventPipeline,
  useEventProposals,
  useEventRequest,
  useEventRequestNewCount,
  useEventRequests,
} from "./useEventRequests.js";
import { useMenu, useMenus } from "./useMenus.js";
import { usePreServiceNudges } from "./usePreServiceNudges.js";

const MINUTE = 60_000;

describe("reads no live event covers (#14970)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    read.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["the new event request count", () => useEventRequestNewCount({ venueId: "v-1" }), 5, 3],
    // #14983: the page the badge points to must not disagree with it.
    [
      "the event requests",
      () => useEventRequests({ venueId: "v-1" }),
      5,
      { data: [], meta: { page: 1, pageSize: 25, total: 0 } },
    ],
    // #14987: a guest can answer a proposal while its page is open.
    ["one event request", () => useEventRequest({ venueId: "v-1", id: "e-1" }), 1, { id: "e-1" }],
    [
      "its proposals",
      () => useEventProposals({ venueId: "v-1", requestId: "e-1" }),
      1,
      [{ id: "p-1" }],
    ],
    // A colleague may mark a dish sold out, or publish a menu.
    ["the menus", () => useMenus({ venueId: "v-1" }), 1, [{ id: "m-1" }]],
    ["one menu", () => useMenu({ venueId: "v-1", menuId: "m-1" }), 1, { id: "m-1", sections: [] }],
    ["the event totals", () => useEventPipeline({ venueId: "v-1" }), 5, { newCount: 1 }],
    [
      "the pre-service prompts",
      () => usePreServiceNudges({ venueId: "v-1" }),
      5,
      { serviceKey: null, nudges: [], suppressedSignals: [] },
    ],
    [
      "Autopilot's suggestions",
      () => useAutopilotProposals({ venueId: "v-1", date: "2026-07-10" }),
      1,
      { date: "2026-07-10", venueId: "v-1", moves: [] },
    ],
  ] as const)("rereads %s while the app stays open", async (_what, useRead, minutes, answer) => {
    read.mockResolvedValue(answer);
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    renderHook(() => useRead(), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(minutes * MINUTE);
    });
    expect(read).toHaveBeenCalledTimes(2);
  });
});
