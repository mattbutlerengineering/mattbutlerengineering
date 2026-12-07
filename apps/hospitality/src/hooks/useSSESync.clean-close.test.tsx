/**
 * #11235: events sent while the stream was down are never replayed, so a
 * reconnect has to refetch the queries those events would have invalidated.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueries } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { SSESyncProvider, useSSESync, useSSEStatus } from "./useSSESync.js";
import { SSE_INVALIDATION_QUERY_KEYS } from "./sse-query-keys.js";

interface FakeCall {
  onopen: (response: Response) => Promise<void>;
  onclose: () => void;
  onerror: (err: unknown) => unknown;
}

const fakeCalls: FakeCall[] = [];

vi.mock("@microsoft/fetch-event-source", () => ({
  fetchEventSource: (_url: string, init: Record<string, unknown>) => {
    fakeCalls.push({
      onopen: init.onopen as FakeCall["onopen"],
      onclose: init.onclose as FakeCall["onclose"],
      onerror: init.onerror as FakeCall["onerror"],
    });
    return new Promise<void>(() => undefined);
  },
}));

vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ accessToken: "token" }) }));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "v1" }),
}));
vi.mock("./useApiClient.js", () => ({ useApiClient: () => ({}) }));

const latest = (): FakeCall => fakeCalls[fakeCalls.length - 1]!;

async function open(): Promise<void> {
  await act(async () => {
    await latest().onopen(
      new Response(null, { status: 200, headers: { "content-type": "text/event-stream" } })
    );
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function elapse(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const fetchers = Object.fromEntries(
  SSE_INVALIDATION_QUERY_KEYS.map((key) => [key, vi.fn(async () => key)])
);

function useHarness() {
  useSSESync();
  useQueries({
    queries: SSE_INVALIDATION_QUERY_KEYS.map((key) => ({
      queryKey: [key],
      queryFn: fetchers[key]!,
      staleTime: Infinity,
    })),
  });
  return useSSEStatus();
}

function renderSync() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      QueryClientProvider,
      { client },
      createElement(ToastProvider, null, createElement(SSESyncProvider, null, children))
    );
  return renderHook(useHarness, { wrapper });
}

const fetchCounts = () =>
  SSE_INVALIDATION_QUERY_KEYS.map((key) => fetchers[key]!.mock.calls.length);

beforeEach(() => {
  fakeCalls.length = 0;
  for (const fetcher of Object.values(fetchers)) fetcher.mockClear();
  vi.stubEnv("VITE_API_URL", "http://localhost:3000");
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("useSSESync — clean close and the refetch after it", () => {
  it("does not refetch on the first connection", async () => {
    renderSync();
    await open();

    expect(fetchCounts()).toEqual(SSE_INVALIDATION_QUERY_KEYS.map(() => 1));
  });

  it("reads disconnected after a clean close", async () => {
    const { result } = renderSync();
    await open();
    expect(result.current.isConnected).toBe(true);

    await act(async () => latest().onclose());

    expect(result.current).toEqual({ isConnected: false, error: null });
  });

  it("refetches every SSE-driven query once the stream reopens", async () => {
    const { result } = renderSync();
    await open();

    await act(async () => latest().onclose());
    await elapse(1000);
    expect(fakeCalls).toHaveLength(2);
    expect(fetchCounts()).toEqual(SSE_INVALIDATION_QUERY_KEYS.map(() => 1));
    await open();

    expect(result.current.isConnected).toBe(true);
    expect(fetchCounts()).toEqual(SSE_INVALIDATION_QUERY_KEYS.map(() => 2));
  });

  it("refetches after an errored connection reopens too", async () => {
    renderSync();
    await open();

    await act(async () => {
      expect(() => latest().onerror(new Error("boom"))).toThrow();
    });
    await elapse(1000);
    await open();

    expect(fetchCounts()).toEqual(SSE_INVALIDATION_QUERY_KEYS.map(() => 2));
  });
});
