import { vi, type Mock, type MockInstance } from "vitest";
import { act, render, type RenderResult } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { VenueContext, type VenueContextValue } from "../../contexts/venue-context-object.js";

/**
 * A fake API client for tests that run the closure screens on their real hooks. A test mocks
 * `hooks/useApiClient.js` to return `fakeApi`, calls `resetFakeApi()` before each case, and
 * overrides the answers it cares about.
 */
const fns = <K extends string>(...names: readonly K[]): Record<K, Mock> =>
  Object.fromEntries(names.map((name) => [name, vi.fn()])) as Record<K, Mock>;

export const fakeApi = {
  availability: fns(
    "listClosures",
    "closureCallList",
    "getClosureImpactV2",
    "getClosureNoticePreview",
    "createClosureV2",
    "createClosuresV2",
    "reopenClosureV2",
    "retryClosureRefunds",
    "getConfigV2",
    "saveConfigV2",
    "revertChange",
    "previewConfigV2",
    "listHolidayDecisions",
    "setHolidayDecision",
    "clearHolidayDecision"
  ),
  venueTeam: fns("get"),
  floorPlanSections: fns("list"),
  tables: fns("list"),
};

/**
 * Lets queued reads, saves and their renders run. The real hooks reach the API a turn later than a
 * mocked hook did, so an absence or an exact count read before this passes whatever the code does.
 */
export const flushPending = (): Promise<void> =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve)));

const NO_IMPACT = { reservations: 0, covers: 0, depositsHeld: 0, groups: [] };

export function resetFakeApi(): void {
  Object.values(fakeApi)
    .flatMap((group) => Object.values(group))
    .forEach((method) => method.mockReset());
  const { availability, venueTeam, floorPlanSections, tables } = fakeApi;
  availability.listClosures.mockResolvedValue([]);
  availability.closureCallList.mockResolvedValue([]);
  availability.getClosureImpactV2.mockResolvedValue(NO_IMPACT);
  availability.getClosureNoticePreview.mockReturnValue(new Promise(() => {}));
  availability.reopenClosureV2.mockResolvedValue({ version: 8, changeId: "c", notified: 0 });
  availability.retryClosureRefunds.mockResolvedValue({ enqueued: 2 });
  availability.getConfigV2.mockResolvedValue({ version: 8 });
  availability.saveConfigV2.mockResolvedValue({ version: 8, changeId: "chg-8" });
  availability.revertChange.mockResolvedValue({ version: 9, changeId: "chg-9" });
  availability.previewConfigV2.mockReturnValue(new Promise(() => {}));
  availability.listHolidayDecisions.mockResolvedValue([]);
  availability.clearHolidayDecision.mockResolvedValue(undefined);
  venueTeam.get.mockResolvedValue({ viewerRole: "manager" });
  floorPlanSections.list.mockResolvedValue([]);
  tables.list.mockResolvedValue({ data: [] });
}

const TEST_VENUE = {
  selectedVenueId: "venue-1",
  selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  isLoading: false,
} as VenueContextValue;

const newQueryClient = (): QueryClient =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** The query and venue context the real hooks read. `venue: null` renders outside a venue. */
export function apiWrapper(
  client: QueryClient = newQueryClient(),
  venue: VenueContextValue | null = TEST_VENUE
) {
  return function ApiProviders({ children }: { readonly children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        {venue ? <VenueContext.Provider value={venue}>{children}</VenueContext.Provider> : children}
      </QueryClientProvider>
    );
  };
}

/** `ui` in a toast region and `<main>`, over the fake API. `client` shows what was refetched. */
export function renderWithApi(
  ui: ReactNode,
  venue: VenueContextValue | null = TEST_VENUE
): RenderResult & {
  readonly client: QueryClient;
  readonly invalidate: MockInstance<QueryClient["invalidateQueries"]>;
} {
  const client = newQueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const view = render(
    <ToastProvider>
      <main>{ui}</main>
    </ToastProvider>,
    { wrapper: apiWrapper(client, venue) }
  );
  return { ...view, client, invalidate };
}
