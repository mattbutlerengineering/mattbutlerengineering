import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import {
  useGuests,
  useGuestSegments,
  useGuestSearch,
  useGuestLookupSearch,
  useLapsingGuests,
  useSendWinBack,
  useAddGuest,
  useGuest,
  useAddStaffNote,
} from "./useGuests.js";
import type { Guest, GuestSegment, LapsingGuest } from "@mbe/types";

/* ── Mocks ──────────────────────────────────────────── */

const mockList = vi.fn();
const mockSearch = vi.fn();
const mockGetSegments = vi.fn();
const mockGetLapsing = vi.fn();
const mockSendWinBack = vi.fn();
const mockFindOrCreate = vi.fn();
const mockGet = vi.fn();
const mockAddNote = vi.fn();

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({
    guests: {
      list: mockList,
      search: mockSearch,
      getSegments: mockGetSegments,
      getLapsing: mockGetLapsing,
      sendWinBack: mockSendWinBack,
      findOrCreate: mockFindOrCreate,
      get: mockGet,
      addNote: mockAddNote,
    },
  }),
}));

/* ── Helpers ────────────────────────────────────────── */

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "guest-1",
    name: "John Doe",
    email: "john@example.com",
    phone: null,
    notes: null,
    tags: [],
    visitCount: 3,
    lastVisit: "2026-01-01T00:00:00Z",
    lifetimeSpend: null,
    venueId: "venue-1",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    noShowCount: 0,
    riskScore: "standard",
    dietaryRestrictions: [],
    communicationPreference: "both",
    staffNotes: [],
    ...overrides,
  };
}

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

/* ── Tests: useGuests ───────────────────────────────── */

describe("useGuests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns loading state initially", () => {
    mockList.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useGuests({ venueId: "venue-1" }), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(true);
  });

  it("returns guests on success", async () => {
    const guests = [makeGuest({ id: "g1" }), makeGuest({ id: "g2" })];
    mockList.mockResolvedValue({ data: guests, pagination: {} });

    const { result } = renderHook(() => useGuests({ venueId: "venue-1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data?.data).toEqual(guests);
    expect(result.current.error).toBeNull();
  });

  it("returns error on failure", async () => {
    mockList.mockRejectedValue(new Error("Network error"));

    const { result } = renderHook(() => useGuests({ venueId: "venue-1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.error).toBeInstanceOf(Error);
  });

  it("does not fetch when venueId is null", () => {
    const { result } = renderHook(() => useGuests({ venueId: null }), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(false);
    expect(mockList).not.toHaveBeenCalled();
  });
});

/* ── Tests: useGuestSegments ────────────────────────── */

describe("useGuestSegments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns segments on success", async () => {
    const segments: GuestSegment[] = [
      { name: "VIP", description: "Most frequent guests", count: 5 },
      { name: "Regular", description: "Repeat guests", count: 20 },
    ];
    mockGetSegments.mockResolvedValue(segments);

    const { result } = renderHook(() => useGuestSegments("venue-1"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(segments);
  });

  it("does not fetch when venueId is null", () => {
    const { result } = renderHook(() => useGuestSegments(null), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(false);
    expect(mockGetSegments).not.toHaveBeenCalled();
  });
});

/* ── Tests: useGuestSearch ──────────────────────────── */

describe("useGuestSearch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not search when query is empty", () => {
    const { result } = renderHook(() => useGuestSearch({ venueId: "venue-1", query: "" }), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(false);
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it("searches when query is provided", async () => {
    const guests = [makeGuest({ name: "John" })];
    mockSearch.mockResolvedValue({ data: guests, pagination: {} });

    const { result } = renderHook(() => useGuestSearch({ venueId: "venue-1", query: "John" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data?.data).toEqual(guests);
  });
});

/* ── Tests: useLapsingGuests ─────────────────────────── */

function makeLapsingGuest(overrides: Partial<LapsingGuest> = {}): LapsingGuest {
  return {
    guestId: "g-1",
    name: "Jane Doe",
    email: "jane@example.com",
    phone: null,
    communicationPreference: "both",
    avgFrequencyDays: 7,
    daysSinceLastVisit: 21,
    canReceiveWinBack: true,
    daysOverdue: 7,
    ...overrides,
  };
}

describe("useLapsingGuests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns lapsing guests on success", async () => {
    const guests = [makeLapsingGuest()];
    mockGetLapsing.mockResolvedValue(guests);

    const { result } = renderHook(() => useLapsingGuests("venue-1"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data).toEqual(guests);
    expect(mockGetLapsing).toHaveBeenCalledWith("venue-1");
  });

  it("does not fetch when venueId is null", () => {
    const { result } = renderHook(() => useLapsingGuests(null), {
      wrapper: createWrapper(),
    });
    expect(result.current.isLoading).toBe(false);
    expect(mockGetLapsing).not.toHaveBeenCalled();
  });
});

/* ── Tests: useSendWinBack ────────────────────────────── */

describe("useSendWinBack", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls api.guests.sendWinBack with the guest id", async () => {
    mockSendWinBack.mockResolvedValue({ sent: true });

    const { result } = renderHook(() => useSendWinBack(), {
      wrapper: createWrapper(),
    });

    await result.current.mutateAsync("g-1");
    expect(mockSendWinBack).toHaveBeenCalledWith("g-1");
  });

  it("refreshes the lapsing list after a failed send, whose row says who was already sent one (#15095)", async () => {
    const lapsingKey = ["lapsingGuests", { venueId: "venue-1" }];
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(lapsingKey, []);
    mockSendWinBack.mockRejectedValue(new Error("Not confirmed"));

    const { result } = renderHook(() => useSendWinBack(), {
      wrapper: ({ children }) =>
        createElement(QueryClientProvider, { client: queryClient }, children),
    });

    await expect(result.current.mutateAsync("g-1")).rejects.toThrow("Not confirmed");
    expect(queryClient.getQueryState(lapsingKey)?.isInvalidated).toBe(true);
  });
});

/* ── Tests: useAddGuest invalidates the segments cache entry ── */

describe("useAddGuest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("invalidates the cached useGuestSegments entry for the venue", async () => {
    // The exact key useGuestSegments("venue-1") caches under (createQueryHook: [key, params]).
    const segmentsKey = ["guestSegments", { venueId: "venue-1" }];
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(segmentsKey, []);
    mockFindOrCreate.mockResolvedValue(makeGuest());

    const { result } = renderHook(() => useAddGuest(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children),
    });

    await result.current.mutateAsync({ venueId: "venue-1", name: "Jane Doe" });

    expect(queryClient.getQueryState(segmentsKey)?.isInvalidated).toBe(true);
  });
});

/* ── Tests: useAddStaffNote invalidates the guest detail entry ── */

describe("useAddStaffNote", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("invalidates the guest detail query useGuest(id) reads from", async () => {
    mockGet.mockResolvedValue(makeGuest({ id: "g-1" }));
    mockAddNote.mockResolvedValue(makeGuest({ id: "g-1" }));
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const detail = renderHook(() => useGuest("g-1"), { wrapper });
    await waitFor(() => expect(detail.result.current.data?.id).toBe("g-1"));
    const detailKey = queryClient.getQueryCache().findAll()[0]!.queryKey;

    const mutation = renderHook(() => useAddStaffNote(), { wrapper });
    await mutation.result.current.mutateAsync({ guestId: "g-1", text: "Allergic to nuts" });

    expect(mockAddNote).toHaveBeenCalledWith("g-1", "Allergic to nuts");
    // One prefix invalidation (`guests`) refetches the detail once; a second, redundant
    // invalidation of the same entry restarts the in-flight refetch (3 calls, not 2).
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(queryClient.getQueryState(detailKey)?.isInvalidated).toBe(false);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });
});

describe("useGuests — previous page across a page change", () => {
  it("keeps the old rows, flagged as placeholder, until the new page lands", async () => {
    mockList.mockImplementation(
      ({ page }: { page: number }) =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                data: [makeGuest({ id: `page-${page}` })],
                pagination: {
                  page,
                  limit: 50,
                  total: 2,
                  totalPages: 2,
                  hasNext: page < 2,
                  hasPrev: page > 1,
                },
              }),
            30
          )
        )
    );

    const { result, rerender } = renderHook(({ page }) => useGuests({ venueId: "venue-1", page }), {
      wrapper: createWrapper(),
      initialProps: { page: 1 },
    });

    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("page-1"));
    rerender({ page: 2 });

    expect(result.current.data?.data[0]?.id).toBe("page-1");
    expect(result.current.isPlaceholderData).toBe(true);
    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("page-2"));
    expect(result.current.isPlaceholderData).toBe(false);
  });

  it("never shows one venue's rows under another venue while the switch is in flight", async () => {
    mockList.mockImplementation(
      ({ venueId }: { venueId: string }) =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                data: [makeGuest({ id: `${venueId}-guest`, venueId })],
                pagination: {
                  page: 1,
                  limit: 50,
                  total: 1,
                  totalPages: 1,
                  hasNext: false,
                  hasPrev: false,
                },
              }),
            30
          )
        )
    );

    const { result, rerender } = renderHook(({ venueId }) => useGuests({ venueId, page: 1 }), {
      wrapper: createWrapper(),
      initialProps: { venueId: "venue-A" },
    });

    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("venue-A-guest"));
    rerender({ venueId: "venue-B" });

    // No cross-tenant leak: venue A's rows must not render as venue B's while B's page loads.
    expect(result.current.data?.data[0]?.id).not.toBe("venue-A-guest");
    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("venue-B-guest"));
  });
});

describe("useGuestSearch vs useGuestLookupSearch — previous data", () => {
  const rerenderTo = (hook: typeof useGuestSearch) => {
    mockSearch.mockImplementation(
      ({ query }: { query: string }) =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                data: [makeGuest({ id: query, name: query })],
                pagination: {
                  page: 1,
                  limit: 50,
                  total: 1,
                  totalPages: 1,
                  hasNext: false,
                  hasPrev: false,
                },
              }),
            30
          )
        )
    );
    return renderHook(({ query }) => hook({ venueId: "venue-1", query, enabled: true }), {
      wrapper: createWrapper(),
      initialProps: { query: "al" },
    });
  };

  it("directory search drops the old rows when the query changes", async () => {
    const { result, rerender } = rerenderTo(useGuestSearch);
    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("al"));
    rerender({ query: "ali" });
    expect(result.current.data).toBeUndefined();
    expect(result.current.isPlaceholderData).toBe(false);
  });

  it("lookup search keeps the old rows, flagged as placeholder, until the new ones land", async () => {
    const { result, rerender } = rerenderTo(useGuestLookupSearch);
    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("al"));
    rerender({ query: "ali" });
    expect(result.current.data?.data[0]?.id).toBe("al");
    expect(result.current.isPlaceholderData).toBe(true);
    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("ali"));
    expect(result.current.isPlaceholderData).toBe(false);
  });
});

describe("guest queries across a venue change", () => {
  const pageOf = (id: string) => ({
    data: [makeGuest({ id })],
    pagination: { page: 1, limit: 50, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // venue-1 answers; every other venue stays in flight, so only held-over rows could show.
    const answerVenueOne = ({ venueId }: { venueId: string }) =>
      venueId === "venue-1" ? Promise.resolve(pageOf("venue-1-guest")) : new Promise(() => {});
    mockList.mockImplementation(answerVenueOne);
    mockSearch.mockImplementation(answerVenueOne);
  });

  it("useGuests holds nothing over when the venue changed while disabled by a search", async () => {
    const { result, rerender } = renderHook((params) => useGuests(params), {
      wrapper: createWrapper(),
      initialProps: { venueId: "venue-1", enabled: true },
    });
    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("venue-1-guest"));
    rerender({ venueId: "venue-1", enabled: false });
    rerender({ venueId: "venue-2", enabled: false });
    rerender({ venueId: "venue-2", enabled: true });

    expect(result.current.data).toBeUndefined();
    expect(result.current.isPlaceholderData).toBe(false);
  });

  it("useGuestLookupSearch holds nothing over from another venue", async () => {
    const { result, rerender } = renderHook(
      ({ venueId }) => useGuestLookupSearch({ venueId, query: "al" }),
      { wrapper: createWrapper(), initialProps: { venueId: "venue-1" } }
    );
    await waitFor(() => expect(result.current.data?.data[0]?.id).toBe("venue-1-guest"));
    rerender({ venueId: "venue-2" });

    expect(result.current.data).toBeUndefined();
    expect(result.current.isPlaceholderData).toBe(false);
  });
});
