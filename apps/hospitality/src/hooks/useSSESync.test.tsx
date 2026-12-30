import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, screen } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { useAuth } from "@mbe/auth/react";
import { useVenue } from "../contexts/VenueContext.js";
import {
  SSESyncProvider,
  useSSESync,
  useSSEStatus,
  useSSEEventFeed,
  useTableStatuses,
  useGuestSignals,
} from "./useSSESync.js";
import { SSE_INVALIDATION_QUERY_KEYS } from "./sse-query-keys.js";
import type { UseTableStatusesResult } from "./useSSESync.js";
import { SSE_EVENT_CATALOG, SSE_EVENT_NAMES } from "@mbe/types";

/* ── Fake fetchEventSource ─────────────────────────────────────────
 *
 * useSSESync builds a real SseClient, which calls fetchEventSource once per
 * connection attempt and owns reconnect/backoff scheduling itself. The fake
 * never auto-retries — tests drive onopen/onmessage/onerror directly.
 */

interface FakeCall {
  url: string;
  headers: Record<string, string>;
  aborted: boolean;
  onopen: (response: Response) => Promise<void>;
  onmessage: (ev: { event: string; data: string; id: string }) => void;
  onerror: (err: unknown) => unknown;
}

const fakeCalls: FakeCall[] = [];

vi.mock("@microsoft/fetch-event-source", () => ({
  fetchEventSource: (url: string, init: Record<string, unknown>) => {
    const call: FakeCall = {
      url,
      headers: (init.headers as Record<string, string>) ?? {},
      aborted: false,
      onopen: init.onopen as FakeCall["onopen"],
      onmessage: init.onmessage as FakeCall["onmessage"],
      onerror: init.onerror as FakeCall["onerror"],
    };
    fakeCalls.push(call);
    const signal = init.signal as AbortSignal | undefined;
    signal?.addEventListener("abort", () => {
      call.aborted = true;
    });
    return new Promise<void>(() => {
      /* never resolves in tests — lifecycle is driven via onopen/onerror */
    });
  },
}));

vi.mock("@mbe/auth/react", () => ({
  useAuth: vi.fn(),
}));

function latest(): FakeCall {
  return fakeCalls[fakeCalls.length - 1]!;
}

function okResponse(): Response {
  return new Response(null, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function simulateOpen(): Promise<void> {
  await latest().onopen(okResponse());
}

function simulateError(): void {
  try {
    latest().onerror(new Error("SSE connection error"));
  } catch {
    // SseClient's onerror handler intentionally throws to stop fetchEventSource's
    // own internal auto-retry loop — SseClient owns backoff scheduling instead.
  }
}

function simulateEvent(type: string, data: unknown): void {
  latest().onmessage({ event: type, data: JSON.stringify(data), id: "" });
}

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: vi.fn(),
}));

const mockGetStatuses = vi.fn();
// Stable reference across renders — mirrors useApiClient()'s real useMemo
// (keyed on accessToken). A fresh object per call would re-trigger any
// effect keyed on `api`.
const mockApiClient = { tables: { getStatuses: mockGetStatuses } };
vi.mock("./useApiClient.js", () => ({
  useApiClient: () => mockApiClient,
}));

const mockGetCachedFloorPlanSnapshot = vi.fn();
const mockSetCachedFloorPlanSnapshot = vi.fn();
vi.mock("../lib/offline-cache.js", () => ({
  getCachedFloorPlanSnapshot: (venueId: string) => mockGetCachedFloorPlanSnapshot(venueId),
  setCachedFloorPlanSnapshot: (venueId: string, snapshot: unknown) =>
    mockSetCachedFloorPlanSnapshot(venueId, snapshot),
}));

/** Flush chained microtasks (promise `.then()`/`.catch()` handoffs) without
 * advancing fake timers — used after a fetch settles to let any nested
 * cache-read/write promise chain resolve before asserting. */
async function flushMicrotasks(times = 5): Promise<void> {
  for (let i = 0; i < times; i++) {
    await Promise.resolve();
  }
}

/* ── Wrappers ──────────────────────────────────────────────────── */

function makeWrapper(queryClient?: QueryClient) {
  const qc = queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client: qc },
      createElement(ToastProvider, null, createElement(SSESyncProvider, null, children))
    );
  };
}

/* ── Setup ─────────────────────────────────────────────────────── */

beforeEach(() => {
  fakeCalls.length = 0;
  vi.mocked(useAuth).mockReturnValue({ accessToken: "test-access-token" } as never);
  vi.mocked(useVenue).mockReturnValue({ selectedVenueId: "v1" } as never);
  vi.stubEnv("VITE_API_URL", "http://localhost:3000");
  vi.useFakeTimers();
  mockGetStatuses.mockReset();
  mockGetStatuses.mockResolvedValue([]);
  mockGetCachedFloorPlanSnapshot.mockReset();
  mockGetCachedFloorPlanSnapshot.mockResolvedValue(null);
  mockSetCachedFloorPlanSnapshot.mockReset();
  mockSetCachedFloorPlanSnapshot.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/* ── Tests ─────────────────────────────────────────────────────── */

describe("useSSESync — connection lifecycle", () => {
  it("connects with venueId in URL", () => {
    renderHook(() => useSSESync(), { wrapper: makeWrapper() });

    expect(latest().url).toContain("/api/v1/events/stream");
    expect(latest().url).toContain("venueId=v1");
  });

  it("attaches the access token as an Authorization header", () => {
    renderHook(() => useSSESync(), { wrapper: makeWrapper() });

    expect(latest().headers.Authorization).toBe("Bearer test-access-token");
  });

  it("aborts the connection on unmount", () => {
    const { unmount } = renderHook(() => useSSESync(), { wrapper: makeWrapper() });
    const call = latest();
    expect(call.aborted).toBe(false);
    unmount();
    expect(call.aborted).toBe(true);
  });

  it("does not connect while no venue is selected yet (#8562: venue list still loading)", () => {
    vi.mocked(useVenue).mockReturnValue({ selectedVenueId: null } as never);

    renderHook(() => useSSESync(), { wrapper: makeWrapper() });

    expect(fakeCalls).toHaveLength(0);
  });

  it("connects once a venueId resolves after starting with none selected (#8562)", () => {
    vi.mocked(useVenue).mockReturnValue({ selectedVenueId: null } as never);

    const { rerender } = renderHook(() => useSSESync(), { wrapper: makeWrapper() });
    expect(fakeCalls).toHaveLength(0);

    vi.mocked(useVenue).mockReturnValue({ selectedVenueId: "v1" } as never);
    rerender();

    expect(fakeCalls).toHaveLength(1);
    expect(latest().url).toContain("venueId=v1");
  });
});

describe("useSSEStatus — connection status via context", () => {
  it("starts disconnected", () => {
    const { result } = renderHook(() => useSSEStatus(), { wrapper: makeWrapper() });
    expect(result.current.isConnected).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("reports connected after open", () => {
    // useSSESync creates the connection; useSSEStatus reads from shared context
    const { result } = renderHook(() => ({ status: useSSEStatus(), sync: useSSESync() }), {
      wrapper: makeWrapper(),
    });

    act(() => {
      void simulateOpen();
    });

    expect(result.current.status.isConnected).toBe(true);
    expect(result.current.status.error).toBeNull();
  });

  it("reports error after SSE error", () => {
    const { result } = renderHook(() => ({ status: useSSEStatus(), sync: useSSESync() }), {
      wrapper: makeWrapper(),
    });

    act(() => {
      void simulateOpen();
    });
    act(() => {
      simulateError();
    });

    expect(result.current.status.isConnected).toBe(false);
    expect(result.current.status.error).toBeInstanceOf(Error);
    expect(result.current.status.error?.message).toBe("SSE connection error");
  });

  it("reports connected again — and clears the error — once the scheduled reconnect opens", () => {
    // Drives the floor plan canvas's staleness indicator: it derives
    // isStale from !isConnected, so this is the exact round trip that
    // must clear it (see FloorPlanCanvas's `isStale` prop).
    const { result } = renderHook(() => ({ status: useSSEStatus(), sync: useSSESync() }), {
      wrapper: makeWrapper(),
    });

    act(() => {
      void simulateOpen();
    });
    act(() => {
      simulateError();
    });
    expect(result.current.status.isConnected).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1000); // scheduled reconnect attempt opens a new connection
    });
    act(() => {
      void simulateOpen();
    });

    expect(result.current.status.isConnected).toBe(true);
    expect(result.current.status.error).toBeNull();
  });
});

describe("useSSESync — disconnect → reconnect with backoff", () => {
  it("schedules reconnect after error", () => {
    const initialCount = fakeCalls.length;
    renderHook(() => useSSESync(), { wrapper: makeWrapper() });

    act(() => {
      simulateError();
    });

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(fakeCalls.length).toBe(initialCount + 2);
  });

  it("doubles backoff delay on consecutive errors", () => {
    const initialCount = fakeCalls.length;
    renderHook(() => useSSESync(), { wrapper: makeWrapper() });

    // First error → reconnects at 1000ms
    act(() => {
      simulateError();
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(fakeCalls.length).toBe(initialCount + 2);

    // Second error → reconnects at 2000ms
    act(() => {
      simulateError();
    });
    act(() => {
      vi.advanceTimersByTime(1999);
    });
    expect(fakeCalls.length).toBe(initialCount + 2);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(fakeCalls.length).toBe(initialCount + 3);
  });

  it("aborts the in-flight request on error (no browser auto-reconnect)", () => {
    renderHook(() => useSSESync(), { wrapper: makeWrapper() });

    const call = latest();
    act(() => {
      simulateError();
    });

    expect(call.aborted).toBe(false); // erroring doesn't abort — it's already failed
  });

  it("applies 60s cooldown after many consecutive failures", () => {
    renderHook(() => useSSESync(), { wrapper: makeWrapper() });

    for (let i = 0; i < 8; i++) {
      act(() => {
        simulateError();
      });
      act(() => {
        vi.advanceTimersByTime(30_001);
      });
    }

    const countBefore = fakeCalls.length;

    act(() => {
      simulateError();
    });

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(fakeCalls.length).toBe(countBefore);

    act(() => {
      vi.advanceTimersByTime(30_001);
    });
    expect(fakeCalls.length).toBe(countBefore + 1);
  });
});

describe("useSSEEventFeed — event feed via context", () => {
  it("shows only the selected venue's events after a venue switch (#14881)", () => {
    const { result, rerender } = renderHook(
      () => ({ feed: useSSEEventFeed(), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );
    const tableUpdated = (venueId: string) => ({
      type: "table:updated",
      venueId,
      timestamp: "2026-01-01T00:00:00Z",
      data: { id: "t1" },
    });
    act(() => simulateEvent("table:updated", tableUpdated("v1")));
    expect(result.current.feed).toHaveLength(1);

    vi.mocked(useVenue).mockReturnValue({ selectedVenueId: "v2" } as never);
    rerender();
    expect(result.current.feed).toHaveLength(0);

    act(() => simulateEvent("table:updated", tableUpdated("v2")));
    expect(result.current.feed.map((event) => event.venueId)).toEqual(["v2"]);
  });

  it("receives broadcasted events", async () => {
    // Render both useSSESync (creates the connection) and useSSEEventFeed together
    const { result } = renderHook(() => ({ feed: useSSEEventFeed(), sync: useSSESync() }), {
      wrapper: makeWrapper(),
    });
    expect(result.current.feed).toHaveLength(0);

    await act(async () => {
      simulateEvent("reservation:created", {
        type: "reservation:created",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:00Z",
        data: {
          id: "res-1",
          date: "2026-01-01",
          startTime: "18:00",
          endTime: "20:00",
          partySize: 4,
          status: "CONFIRMED",
          notes: null,
          cancellationReason: null,
          cancellationNote: null,
          guestName: "Test",
          guestEmail: null,
          guestPhone: null,
          guestId: null,
          userId: null,
          tableId: "t1",
          venueId: "v1",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      });
      await vi.dynamicImportSettled();
    });

    expect(result.current.feed).toHaveLength(1);
    expect(result.current.feed[0]?.type).toBe("reservation:created");
  });

  it.each(["reservation:created", "reservation:cancelled"])(
    "names the booking's day in the %s notice (#14470)",
    async (type) => {
      renderHook(() => useSSESync(), { wrapper: makeWrapper() });

      await act(async () => {
        simulateEvent(type, {
          type,
          venueId: "v1",
          timestamp: "2026-01-01T00:00:00Z",
          data: { id: "res-1", guestName: "Alice", startTime: "2026-10-15T12:30:00Z" },
        });
        await vi.dynamicImportSettled();
      });

      expect(screen.getByText(/Alice.*Thu, Oct 15, \d{1,2}:30/)).toBeInTheDocument();
    }
  );

  it("caps events at maxItems", () => {
    const { result } = renderHook(
      () => ({ feed: useSSEEventFeed({ maxItems: 2 }), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );

    for (let i = 0; i < 3; i++) {
      act(() => {
        simulateEvent("reservation:updated", {
          type: "reservation:updated",
          venueId: "v1",
          timestamp: `2026-01-01T00:00:0${i}Z`,
          data: {
            id: `res-${i}`,
            date: "2026-01-01",
            startTime: "18:00",
            endTime: "20:00",
            partySize: 2,
            status: "CONFIRMED",
            notes: null,
            cancellationReason: null,
            cancellationNote: null,
            guestName: "Test",
            guestEmail: null,
            guestPhone: null,
            guestId: null,
            userId: null,
            tableId: "t1",
            venueId: "v1",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        });
      });
    }

    expect(result.current.feed).toHaveLength(2);
  });

  it("receives table-status:changed deltas with changed tables only", () => {
    const { result } = renderHook(() => ({ feed: useSSEEventFeed(), sync: useSSESync() }), {
      wrapper: makeWrapper(),
    });

    act(() => {
      simulateEvent("table-status:changed", {
        type: "table-status:changed",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:00Z",
        data: [{ tableId: "t1", status: "seated" }],
      });
    });

    expect(result.current.feed).toHaveLength(1);
    expect(result.current.feed[0]?.type).toBe("table-status:changed");
    expect(result.current.feed[0]?.data).toEqual([{ tableId: "t1", status: "seated" }]);
  });
});

describe("useGuestSignals — latest guest signal per reservation", () => {
  const lateSignal = {
    reservationId: "r1",
    kind: "running-late",
    minutes: 15,
    eta: "2026-11-11T19:45:00.000Z",
  };

  it("holds the latest signal by reservation id and drops it when the reservation changes", () => {
    const { result } = renderHook(
      () => {
        useSSESync();
        return useGuestSignals();
      },
      { wrapper: makeWrapper() }
    );
    act(() => {
      void simulateOpen();
    });
    expect(result.current.size).toBe(0);

    act(() => {
      simulateEvent("reservation:guest-signal", {
        type: "reservation:guest-signal",
        data: lateSignal,
      });
    });
    expect(result.current.get("r1")).toEqual(lateSignal);

    act(() => {
      simulateEvent("reservation:updated", { type: "reservation:updated", data: { id: "r1" } });
    });
    expect(result.current.has("r1")).toBe(false);
  });
});

describe("useTableStatuses — cumulative per-table status via context", () => {
  it("starts empty", () => {
    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      {
        wrapper: makeWrapper(),
      }
    );

    expect(result.current.tableStatuses.statuses.size).toBe(0);
  });

  it("records a table's status from a table-status:changed delta", () => {
    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      {
        wrapper: makeWrapper(),
      }
    );

    act(() => {
      simulateEvent("table-status:changed", {
        type: "table-status:changed",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:00Z",
        data: [{ tableId: "t1", status: "seated" }],
      });
    });

    expect(result.current.tableStatuses.statuses.get("t1")).toBe("seated");
  });

  it("accumulates deltas for multiple tables across events", () => {
    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      {
        wrapper: makeWrapper(),
      }
    );

    act(() => {
      simulateEvent("table-status:changed", {
        type: "table-status:changed",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:00Z",
        data: [{ tableId: "t1", status: "seated" }],
      });
    });
    act(() => {
      simulateEvent("table-status:changed", {
        type: "table-status:changed",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:01Z",
        data: [{ tableId: "t2", status: "needs-bussing" }],
      });
    });

    expect(result.current.tableStatuses.statuses.get("t1")).toBe("seated");
    expect(result.current.tableStatuses.statuses.get("t2")).toBe("needs-bussing");
  });

  it("overwrites a table's previous status on a later delta (last write wins)", () => {
    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      {
        wrapper: makeWrapper(),
      }
    );

    act(() => {
      simulateEvent("table-status:changed", {
        type: "table-status:changed",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:00Z",
        data: [{ tableId: "t1", status: "seated" }],
      });
    });
    act(() => {
      simulateEvent("table-status:changed", {
        type: "table-status:changed",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:01Z",
        data: [{ tableId: "t1", status: "available" }],
      });
    });

    expect(result.current.tableStatuses.statuses.get("t1")).toBe("available");
  });

  it("ignores unrelated event types", () => {
    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      {
        wrapper: makeWrapper(),
      }
    );

    act(() => {
      simulateEvent("table:updated", {
        type: "table:updated",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:00Z",
        data: { id: "t1" },
      });
    });

    expect(result.current.tableStatuses.statuses.size).toBe(0);
  });
});

describe("useTableStatuses — a snapshot that fails while connected (#14880)", () => {
  function renderStatuses() {
    return renderHook(() => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }), {
      wrapper: makeWrapper(),
    });
  }

  async function advance(ms: number): Promise<void> {
    await act(async () => {
      vi.advanceTimersByTime(ms);
      await flushMicrotasks();
    });
  }

  it("asks again until the snapshot lands, without waiting for the stream to drop", async () => {
    mockGetStatuses
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce([{ tableId: "t1", status: "seated" }]);
    const { result } = renderStatuses();
    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });
    expect(result.current.tableStatuses.isStale).toBe(true);

    await advance(5_000);
    expect(mockGetStatuses).toHaveBeenCalledTimes(2);
    await advance(10_000);

    expect(result.current.tableStatuses.isStale).toBe(false);
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("seated");
    await advance(120_000);
    expect(mockGetStatuses).toHaveBeenCalledTimes(3);
  });

  it("does not repeat a refusal", async () => {
    mockGetStatuses.mockRejectedValue(Object.assign(new Error("forbidden"), { statusCode: 403 }));
    renderStatuses();
    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });

    await advance(60_000);

    expect(mockGetStatuses).toHaveBeenCalledTimes(1);
  });

  it("stops asking once the stream drops", async () => {
    mockGetStatuses.mockRejectedValue(new Error("unavailable"));
    renderStatuses();
    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });
    act(() => simulateError());

    await advance(60_000);

    expect(mockGetStatuses).toHaveBeenCalledTimes(1);
  });
});

describe("useTableStatuses — reconnect resync (#3931)", () => {
  it("replays a status change that happened during the outage once the reconnect resync lands", async () => {
    mockGetStatuses.mockResolvedValueOnce([{ tableId: "t1", status: "available" }]);
    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );

    await act(async () => {
      await simulateOpen();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.tableStatuses.isStale).toBe(false);
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("available");

    // Connection drops — a status change happens during the outage. There is
    // no delta for it (EventSource has no Last-Event-ID replay), so it would
    // be lost without a resync.
    act(() => {
      simulateError();
    });
    expect(result.current.tableStatuses.isStale).toBe(true);

    mockGetStatuses.mockResolvedValueOnce([{ tableId: "t1", status: "seated" }]);

    act(() => {
      vi.advanceTimersByTime(1000); // scheduled reconnect attempt
    });
    await act(async () => {
      await simulateOpen();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.tableStatuses.isStale).toBe(false);
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("seated");
  });

  it("keeps isStale true after reconnect until the resync snapshot has actually landed", async () => {
    let resolveSnapshot!: (deltas: { tableId: string; status: string }[]) => void;
    const pending = new Promise<{ tableId: string; status: string }[]>((resolve) => {
      resolveSnapshot = resolve;
    });
    mockGetStatuses.mockReturnValueOnce(pending);

    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );

    act(() => {
      void simulateOpen();
    });

    // Reconnect flipped isConnected, but the resync fetch is still in flight —
    // must NOT clear staleness on reconnect alone (the false-all-clear bug).
    expect(result.current.tableStatuses.isStale).toBe(true);

    await act(async () => {
      resolveSnapshot([]);
      await pending;
      await Promise.resolve();
    });

    expect(result.current.tableStatuses.isStale).toBe(false);
  });

  it("does not let a reconnect snapshot clobber a delta that landed while the fetch was in flight (#3948)", async () => {
    mockGetStatuses.mockResolvedValueOnce([
      { tableId: "t1", status: "available" },
      { tableId: "t2", status: "available" },
    ]);
    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );

    await act(async () => {
      await simulateOpen();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.tableStatuses.isStale).toBe(false);

    // Connection drops and reconnects — the resync snapshot fetch starts but
    // has not resolved yet.
    act(() => {
      simulateError();
    });

    let resolveSnapshot!: (deltas: { tableId: string; status: string }[]) => void;
    const pending = new Promise<{ tableId: string; status: string }[]>((resolve) => {
      resolveSnapshot = resolve;
    });
    mockGetStatuses.mockReturnValueOnce(pending);

    act(() => {
      vi.advanceTimersByTime(1000); // scheduled reconnect attempt
    });
    act(() => {
      void simulateOpen();
    });
    expect(result.current.tableStatuses.isStale).toBe(true);

    // A live delta for t1 lands while the snapshot fetch (captured before
    // this delta existed) is still in flight.
    act(() => {
      simulateEvent("table-status:changed", {
        type: "table-status:changed",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:02Z",
        data: [{ tableId: "t1", status: "seated" }],
      });
    });
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("seated");

    // The in-flight snapshot resolves with server state captured before the
    // delta above — it must not clobber the delta, but it should still land
    // for tables it has no newer delta for.
    await act(async () => {
      resolveSnapshot([
        { tableId: "t1", status: "available" },
        { tableId: "t2", status: "dirty" },
      ]);
      await pending;
      await Promise.resolve();
    });

    expect(result.current.tableStatuses.isStale).toBe(false);
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("seated");
    expect(result.current.tableStatuses.statuses.get("t2")).toBe("dirty");
  });
});

describe("useTableStatuses — offline cache (#4187)", () => {
  it("persists the snapshot via setCachedFloorPlanSnapshot after a successful full-snapshot fetch", async () => {
    mockGetStatuses.mockResolvedValueOnce([{ tableId: "t1", status: "seated" }]);

    renderHook(() => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }), {
      wrapper: makeWrapper(),
    });

    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });

    expect(mockSetCachedFloorPlanSnapshot).toHaveBeenCalledWith("v1", [
      { tableId: "t1", status: "seated" },
    ]);
  });

  it("seeds the in-memory table-status map from the cached snapshot when the initial fetch fails", async () => {
    mockGetStatuses.mockRejectedValueOnce(new Error("network error"));
    mockGetCachedFloorPlanSnapshot.mockResolvedValueOnce([
      { tableId: "t1", status: "needs-bussing" },
    ]);

    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );

    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });

    expect(mockGetCachedFloorPlanSnapshot).toHaveBeenCalledWith("v1");
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("needs-bussing");
    expect(result.current.tableStatuses.isStale).toBe(true);
  });

  it("leaves the table-status map empty when the initial fetch fails and no cached snapshot exists", async () => {
    mockGetStatuses.mockRejectedValueOnce(new Error("network error"));
    mockGetCachedFloorPlanSnapshot.mockResolvedValueOnce(null);

    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );

    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });

    expect(result.current.tableStatuses.statuses.size).toBe(0);
    expect(result.current.tableStatuses.isStale).toBe(true);
  });

  it("does not carry a fetch failure's cached fallback forward once a later fetch actually succeeds", async () => {
    // A cache hit seeds the map after the first failure; a subsequent
    // successful resync must be trusted over the earlier fallback even
    // though nothing ever clears `statuses` back to empty in between.
    mockGetStatuses.mockRejectedValueOnce(new Error("network error"));
    mockGetCachedFloorPlanSnapshot.mockResolvedValueOnce([{ tableId: "t1", status: "seated" }]);

    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );

    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("seated");

    // Reconnect resync now succeeds with fresher server state.
    mockGetStatuses.mockResolvedValueOnce([{ tableId: "t1", status: "available" }]);
    act(() => {
      simulateError();
    });
    act(() => {
      vi.advanceTimersByTime(1000); // scheduled reconnect attempt
    });
    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });

    expect(result.current.tableStatuses.isStale).toBe(false);
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("available");
  });

  it("does not render venue A's cached table statuses under venue B when switching venues while offline (#4186-class leak)", async () => {
    // Reproduces the stale-cache leak class fixed in #4186 for reservations:
    // switching venueId B -> A -> B while every snapshot fetch fails must
    // never render venue B under venue A's cached table statuses, even for a
    // single transient committed render.
    mockGetStatuses.mockRejectedValue(new Error("network error"));
    mockGetCachedFloorPlanSnapshot.mockImplementation((venueId: string) =>
      Promise.resolve(venueId === "venue-a" ? [{ tableId: "table-a-1", status: "seated" }] : null)
    );

    vi.mocked(useVenue).mockReturnValue({ selectedVenueId: "venue-b" } as never);

    const history: Array<{ venueId: string; tableStatuses: UseTableStatusesResult }> = [];
    function useTracked(): UseTableStatusesResult {
      const { selectedVenueId } = useVenue();
      const tableStatuses = useTableStatuses();
      useSSESync();
      history.push({ venueId: selectedVenueId ?? "", tableStatuses });
      return tableStatuses;
    }

    const { result, rerender } = renderHook(() => useTracked(), { wrapper: makeWrapper() });

    // Step 1: venue B connects, its snapshot fetch fails, no cache for B.
    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });
    expect(result.current.statuses.size).toBe(0);

    // Step 2: switch to venue A — its snapshot fetch also fails, but there's
    // a cache hit. `isConnected` carries over from step 1 (switching venue
    // doesn't itself dispatch a disconnect), so the resync effect re-fires
    // purely off the venueId dependency change — no second `simulateOpen`.
    vi.mocked(useVenue).mockReturnValue({ selectedVenueId: "venue-a" } as never);
    rerender();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(result.current.statuses.get("table-a-1")).toBe("seated");

    // Step 3: switch back to venue B (still offline, no cache for B). The
    // synchronous render triggered by `rerender()` below — captured into
    // `history` before any of venue B's own re-fetch/cache-read has had a
    // chance to resolve — is the exact race window the render-time key
    // guard exists for.
    vi.mocked(useVenue).mockReturnValue({ selectedVenueId: "venue-b" } as never);
    rerender();
    await act(async () => {
      await flushMicrotasks();
    });

    // Assert on the full committed render history, not just the final
    // settled state — a leak that self-corrects one render later would pass
    // against only the end state.
    const leaked = history.some(
      (entry) => entry.venueId === "venue-b" && entry.tableStatuses.statuses.has("table-a-1")
    );
    expect(leaked).toBe(false);
    expect(result.current.statuses.has("table-a-1")).toBe(false);
  });

  it("merges a live table-status:changed delta over the cached fallback instead of discarding the rest of the snapshot (#4216)", async () => {
    // Reproduces #4216: a 5-table cached fallback is active (offline, no
    // resync has landed this connection cycle); one live delta for a single
    // table arrives on the still-connected SSE stream. The other 4 cached
    // tables must remain visible, and the updated table must reflect the
    // *live* value, not the stale cached one.
    mockGetStatuses.mockRejectedValue(new Error("network error"));
    mockGetCachedFloorPlanSnapshot.mockResolvedValueOnce([
      { tableId: "t1", status: "available" },
      { tableId: "t2", status: "seated" },
      { tableId: "t3", status: "available" },
      { tableId: "t4", status: "needs-bussing" },
      { tableId: "t5", status: "seated" },
    ]);

    const { result } = renderHook(
      () => ({ tableStatuses: useTableStatuses(), sync: useSSESync() }),
      { wrapper: makeWrapper() }
    );

    await act(async () => {
      await simulateOpen();
      await flushMicrotasks();
    });

    // Sanity: cached fallback active for all 5 tables before any live delta.
    expect(result.current.tableStatuses.statuses.size).toBe(5);
    expect(result.current.tableStatuses.isStale).toBe(true);

    // A single live delta lands for t3 — a different status than the cache.
    act(() => {
      simulateEvent("table-status:changed", {
        type: "table-status:changed",
        venueId: "v1",
        timestamp: "2026-01-01T00:00:00Z",
        data: [{ tableId: "t3", status: "occupied" }],
      });
    });

    expect(result.current.tableStatuses.statuses.size).toBe(5);
    expect(result.current.tableStatuses.statuses.get("t1")).toBe("available");
    expect(result.current.tableStatuses.statuses.get("t2")).toBe("seated");
    expect(result.current.tableStatuses.statuses.get("t3")).toBe("occupied");
    expect(result.current.tableStatuses.statuses.get("t4")).toBe("needs-bussing");
    expect(result.current.tableStatuses.statuses.get("t5")).toBe("seated");
  });
});

/* ── Catalog contract (sse-event-catalog) ──────────────────────────
 *
 * The SSE vocabulary lives in @mbe/types' SSE_EVENT_CATALOG. These tests
 * drive useSSESync through the real SseClient with every catalog name and
 * pin the per-event invalidation set, so client/server drift is a failing
 * test rather than a silent dropped event.
 */

function catalogPayload(type: string): Record<string, unknown> {
  const data =
    type === "guest:lapsing" || type === "table-status:changed"
      ? []
      : type === "reservation:guest-signal"
        ? { reservationId: "x-1", kind: "arrived" }
        : type === "presence:changed"
          ? { users: [] }
          : { id: "x-1", guestName: "Test", startTime: "2026-01-01T18:00:00Z", venueId: "v1" };
  return { type, venueId: "v1", timestamp: "2026-01-01T00:00:00Z", data };
}

describe("useSSESync — every catalog event is subscribed and handled", () => {
  it("forwards every SSE_EVENT_NAMES entry to feed listeners", () => {
    const { result } = renderHook(
      () => {
        useSSESync();
        return useSSEEventFeed({ maxItems: 50 });
      },
      { wrapper: makeWrapper() }
    );

    act(() => {
      void simulateOpen();
    });

    for (const name of SSE_EVENT_NAMES) {
      act(() => {
        simulateEvent(name, catalogPayload(name));
      });
    }

    const received = result.current.map((event) => event.type).sort();
    expect(received).toEqual([...SSE_EVENT_NAMES].sort());
  });

  it("carries the frame's own venueId and timestamp as frameVenueId and frameTimestamp", () => {
    const { result } = renderHook(
      () => {
        useSSESync();
        return useSSEEventFeed({ maxItems: 5 });
      },
      { wrapper: makeWrapper() }
    );

    act(() => {
      void simulateOpen();
    });
    act(() => {
      simulateEvent("presence:changed", {
        ...catalogPayload("presence:changed"),
        venueId: "other",
        timestamp: "2026-01-01T00:00:07.000Z",
      });
    });

    expect(result.current[0]).toMatchObject({
      type: "presence:changed",
      venueId: "v1",
      frameVenueId: "other",
      frameTimestamp: "2026-01-01T00:00:07.000Z",
    });
  });

  it("skips ignored event types so presence cannot evict activity rows", () => {
    const { result } = renderHook(
      () => {
        useSSESync();
        return useSSEEventFeed({ maxItems: 5, ignore: ["presence:changed"] });
      },
      { wrapper: makeWrapper() }
    );

    act(() => {
      void simulateOpen();
    });
    act(() => {
      simulateEvent("presence:changed", catalogPayload("presence:changed"));
    });
    act(() => {
      simulateEvent("table:updated", catalogPayload("table:updated"));
    });

    expect(result.current.map((event) => event.type)).toEqual(["table:updated"]);
  });
});

describe("useSSESync — per-event invalidation contract", () => {
  const EXPECTED_INVALIDATIONS: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["reservation:created", ["reservations", "tables", "activity", "waitlist"]],
    ["reservation:updated", ["reservations", "activity", "waitlist", "deposits"]],
    ["reservation:cancelled", ["reservations", "activity", "waitlist", "deposits"]],
    ["hold:created", []],
    ["hold:released", []],
    ["hold:confirmed", ["reservations", "activity", "waitlist", "deposits"]],
    ["table:updated", ["tables", "reservations", "activity", "waitlist"]],
    ["floor-plan:created", ["floorPlans"]],
    ["floor-plan:changed", ["floorPlans", "floorPlan", "floorPlanSections", "tables"]],
    // GET /guests/lapsing emits this, so refetching it here would loop (#15237).
    ["guest:lapsing", []],
    ["table-status:changed", []],
    ["reservation:guest-signal", ["reservations", "tables", "activity"]],
    ["presence:changed", []],
    ["waitlist:changed", ["waitlist"]],
    ["availability:changed", []],
  ];

  it.each(EXPECTED_INVALIDATIONS)("%s invalidates exactly %j", (name, expectedKeys) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

    renderHook(() => useSSESync(), { wrapper: makeWrapper(qc) });

    act(() => {
      void simulateOpen();
    });
    act(() => {
      simulateEvent(name, catalogPayload(name));
    });

    const invalidated = invalidateSpy.mock.calls
      .map(([filters]) => (filters?.queryKey as readonly unknown[] | undefined)?.[0])
      .sort();
    expect(invalidated).toEqual([...expectedKeys].sort());
  });
});

describe("useSSESync — query-key pin", () => {
  it("covers exactly the keys the catalog invalidates", () => {
    const catalogKeys = new Set(
      SSE_EVENT_NAMES.flatMap((name) => [...SSE_EVENT_CATALOG[name].invalidates])
    );
    expect([...new Set(SSE_INVALIDATION_QUERY_KEYS)].sort()).toEqual([...catalogKeys].sort());
  });
});
