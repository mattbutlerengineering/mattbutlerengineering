import { createElement, type ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { describeApiError } from "../lib/describe-api-error.js";
import { useActivity } from "./useActivity.js";
import { useBriefing } from "./useBriefing.js";
import { useClosureImpacts } from "./useClosures.js";
import { useDashboardStatsQuery } from "./useDashboardStatsQuery.js";
import { useGroupTonight } from "./useGroupTonight.js";

vi.mock("./useApiClient.js", () => ({ useApiClient: () => ({ client: {} }) }));
vi.mock("./useStaffTonight.js", () => ({ useStaffTonight: () => ({ serviceDate: "2026-12-29" }) }));
vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => ({ selectedVenueId: "v1" }) }));

/** #14688: these hooks call TanStack themselves, so each has to report a paused read. */
const READS: ReadonlyArray<readonly [string, () => { error: Error | null }]> = [
  ["activity", () => useActivity({ venueId: "v1" })],
  ["pre-service notes", () => useBriefing({ venueId: "v1", date: "2026-12-29" })],
  [
    "closure impact",
    () =>
      useClosureImpacts({
        venueId: "v1",
        targets: [{ kind: "closed", serviceDate: "2026-12-29" } as never],
      }),
  ],
  ["home page figures", () => useDashboardStatsQuery()],
  ["group overview", () => useGroupTonight("g1")],
];

beforeEach(() => onlineManager.setOnline(false));
afterEach(() => onlineManager.setOnline(true));

function wrapper({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: new QueryClient() }, children);
}

it.each(READS)("%s: no connection is an error, not an empty answer", (_name, useRead) => {
  const { result } = renderHook(useRead, { wrapper });
  expect(result.current.error).not.toBeNull();
  expect(describeApiError(result.current.error).category).toBe("network");
});

it("home page figures: names the waitlist and deposits as not loaded", () => {
  const { result } = renderHook(() => useDashboardStatsQuery(), { wrapper });
  expect(result.current.failedReads.map(({ read }) => read)).toEqual(["waitlist", "deposits"]);
});
