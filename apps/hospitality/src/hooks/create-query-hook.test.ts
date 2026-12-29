import { describe, it, expect, vi, afterEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { onlineManager, useQuery, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { createQueryHook, endpointQueryKey, endpointQueryOptions } from "./create-query-hook.js";
import { describeApiError } from "../lib/describe-api-error.js";
import { defineEndpoint, problem } from "@mbe/types";
import { z } from "zod";

/* ── Mocks ───────────────────────────────────────────── */

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => ({}),
}));

/* ── Helpers ─────────────────────────────────────────── */

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

/* ── Tests: key derivation ───────────────────────────── */

describe("createQueryHook — key derivation", () => {
  it("uses base key as single-element array when no params", async () => {
    const mockFetch = vi.fn().mockResolvedValue(["item1"]);
    const useItems = createQueryHook({ key: "items", fetcher: mockFetch });

    const { result } = renderHook(() => useItems(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(mockFetch).toHaveBeenCalledWith(undefined, expect.anything());
    expect(result.current.data).toEqual(["item1"]);
  });

  it("includes params in query key", async () => {
    const mockFetch = vi.fn().mockResolvedValue([]);
    const useItems = createQueryHook<string[], { venueId: string }>({
      key: "items",
      fetcher: mockFetch,
    });

    const { result } = renderHook(() => useItems({ venueId: "v1" }), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // Params and api passed to fetcher
    expect(mockFetch).toHaveBeenCalledWith({ venueId: "v1" }, expect.anything());
  });
});

/* ── Tests: no connection ────────────────────────────── */

describe("createQueryHook — no connection (#14688)", () => {
  afterEach(() => onlineManager.setOnline(true));

  it("reports a lost connection when nothing is loaded, then carries on by itself", async () => {
    onlineManager.setOnline(false);
    const useItems = createQueryHook({ key: "items", fetcher: async () => ["item1"] });
    const { result } = renderHook(() => useItems(), { wrapper: createWrapper() });

    expect(result.current).toMatchObject({ data: undefined, isLoading: false });
    expect(describeApiError(result.current.error).category).toBe("network");

    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(result.current.data).toEqual(["item1"]));
    expect(result.current.error).toBeNull();
  });

  it("keeps showing loaded data without an error when the connection drops", async () => {
    const useItems = createQueryHook({ key: "items", fetcher: async () => ["item1"] });
    const { result } = renderHook(() => useItems(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.data).toEqual(["item1"]));

    act(() => onlineManager.setOnline(false));
    act(() => void result.current.refetch());

    expect(result.current).toMatchObject({ data: ["item1"], error: null });
  });

  it("never passes the previous search's rows off as the new one's", async () => {
    const useSearch = createQueryHook<string[], { search: string }>({
      key: "search",
      fetcher: async (params) => [params?.search ?? ""],
      keepPreviousData: true,
    });
    const { result, rerender } = renderHook((props) => useSearch(props), {
      wrapper: createWrapper(),
      initialProps: { search: "ana" },
    });
    await waitFor(() => expect(result.current.data).toEqual(["ana"]));

    act(() => onlineManager.setOnline(false));
    rerender({ search: "ben" });

    expect(result.current.data).toBeUndefined();
    expect(describeApiError(result.current.error).category).toBe("network");
  });

  it("reports nothing for a read that is switched off", () => {
    onlineManager.setOnline(false);
    const useItems = createQueryHook({ key: "items", fetcher: async () => ["item1"] });
    const { result } = renderHook(() => useItems({ enabled: false } as never), {
      wrapper: createWrapper(),
    });
    expect(result.current.error).toBeNull();
  });
});

/* ── Tests: error mapping ────────────────────────────── */

describe("createQueryHook — error mapping", () => {
  it("returns null error on success", async () => {
    const mockFetch = vi.fn().mockResolvedValue([]);
    const useItems = createQueryHook({ key: "items", fetcher: mockFetch });

    const { result } = renderHook(() => useItems(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.error).toBeNull();
  });

  it("returns Error instance on failure", async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error("Network failure"));
    const useItems = createQueryHook({ key: "items", fetcher: mockFetch });

    const { result } = renderHook(() => useItems(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe("Network failure");
  });
});

/* ── Tests: enabled gating ───────────────────────────── */

describe("createQueryHook — enabled gating", () => {
  it("does not fetch when enabled is false", () => {
    const mockFetch = vi.fn().mockResolvedValue([]);
    const useItems = createQueryHook({ key: "items", fetcher: mockFetch });

    const { result } = renderHook(() => useItems({ enabled: false }), {
      wrapper: createWrapper(),
    });

    expect(result.current.isLoading).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("fetches when enabled is true (default)", async () => {
    const mockFetch = vi.fn().mockResolvedValue(["item"]);
    const useItems = createQueryHook({ key: "items", fetcher: mockFetch });

    const { result } = renderHook(() => useItems({ enabled: true }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockFetch).toHaveBeenCalled();
  });

  it("supports custom enabled predicate from params", () => {
    const mockFetch = vi.fn().mockResolvedValue([]);
    const useItems = createQueryHook<string[], { venueId?: string | null }>({
      key: "items",
      fetcher: mockFetch,
      getEnabled: (params) => !!params?.venueId,
    });

    const { result } = renderHook(() => useItems({ venueId: null }), {
      wrapper: createWrapper(),
    });

    expect(result.current.isLoading).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("fetches when custom enabled predicate returns true", async () => {
    const mockFetch = vi.fn().mockResolvedValue(["item"]);
    const useItems = createQueryHook<string[], { venueId?: string | null }>({
      key: "items",
      fetcher: mockFetch,
      getEnabled: (params) => !!params?.venueId,
    });

    const { result } = renderHook(() => useItems({ venueId: "v1" }), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockFetch).toHaveBeenCalledWith({ venueId: "v1" }, expect.anything());
  });
});

/* ── Tests: return shape ─────────────────────────────── */

describe("createQueryHook — return shape", () => {
  it("returns loading state initially", () => {
    const mockFetch = vi.fn().mockReturnValue(new Promise(() => {}));
    const useItems = createQueryHook({ key: "items", fetcher: mockFetch });

    const { result } = renderHook(() => useItems(), { wrapper: createWrapper() });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toBeNull();
  });

  it("exposes a refetch function", async () => {
    const mockFetch = vi.fn().mockResolvedValue([]);
    const useItems = createQueryHook({ key: "items", fetcher: mockFetch });

    const { result } = renderHook(() => useItems(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(typeof result.current.refetch).toBe("function");
  });
});

/* ── Tests: endpointQueryOptions ─────────────────────── */

describe("endpointQueryOptions", () => {
  const listItemsEndpoint = defineEndpoint({
    method: "GET",
    path: "/api/v1/items",
    query: z.object({ venueId: z.string(), date: z.string() }),
    responses: {
      200: { body: z.object({ data: z.array(z.object({ id: z.string() })) }) },
      401: problem(),
    },
  });

  const getHealthEndpoint = defineEndpoint({
    method: "GET",
    path: "/api/v1/items/summary",
    responses: {
      200: { body: z.object({ total: z.number() }) },
    },
  });

  it("derives deterministic query key [method, path, input] and omits input when undefined", () => {
    const input = { query: { venueId: "v1", date: "2026-12-21" } };
    expect(endpointQueryKey(listItemsEndpoint, input)).toEqual(["GET", "/api/v1/items", input]);
    expect(endpointQueryKey(getHealthEndpoint)).toEqual(["GET", "/api/v1/items/summary"]);
  });

  it("calls api.call(def, input) and infers EndpointSuccess<D>", async () => {
    const payload = { data: [{ id: "item-1" }] };
    const call = vi.fn().mockResolvedValue(payload);
    const input = { query: { venueId: "v1", date: "2026-12-21" } };

    const options = endpointQueryOptions({ call }, listItemsEndpoint, input);
    expect(options.queryKey).toEqual(["GET", "/api/v1/items", input]);

    const result = await options.queryFn();
    expect(call).toHaveBeenCalledWith(listItemsEndpoint, input);
    expect(result).toEqual(payload);
    expect(result.data[0]?.id).toBe("item-1");
  });

  it("works directly with TanStack useQuery", async () => {
    const payload = { data: [{ id: "item-2" }] };
    const call = vi.fn().mockResolvedValue(payload);
    const input = { query: { venueId: "v2", date: "2026-12-22" } };

    const { result } = renderHook(
      () => useQuery(endpointQueryOptions({ call }, listItemsEndpoint, input)),
      { wrapper: createWrapper() }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(call).toHaveBeenCalledWith(listItemsEndpoint, input);
    expect(result.current.data).toEqual(payload);
    expect(result.current.data?.data[0]?.id).toBe("item-2");
  });
});
