import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { createApiClient } from "@mbe/api-client";
import { useVenuePolicy } from "./useVenuePolicy.js";

/* ── Mock transport ─────────────────────────────────── */

// The hook consumes the real typed api-client; only the HTTP transport is
// stubbed, so the canonical `api.venues.getPublicConfig` parse runs end-to-end
// rather than against a hand-built envelope stub.
const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

const { mockReportHandledError } = vi.hoisted(() => ({ mockReportHandledError: vi.fn() }));
vi.mock("@mbe/sentry/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  reportHandledError: mockReportHandledError,
}));

vi.mock("./usePublicApiClient.js", () => ({
  usePublicApiClient: () => createApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 }),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Wraps a deposit block in a full, schema-valid public venue-config envelope. */
function publicConfigEnvelope(deposit: Record<string, unknown>): { data: unknown } {
  return {
    data: {
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: {},
      deposit,
    },
  };
}

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

beforeEach(() => {
  mockFetch.mockReset();
  mockReportHandledError.mockClear();
});

describe("useVenuePolicy", () => {
  it("maps a flat deposit and exposes depositType", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        publicConfigEnvelope({
          enabled: true,
          depositType: "flat",
          amountCents: 5000,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        })
      )
    );

    const { result } = renderHook(() => useVenuePolicy("the-oak-table"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.policy).not.toBeNull();
    });

    // Canonical public venue-config seam — same path the booking widget uses.
    const [url] = mockFetch.mock.calls[0]!;
    expect(new URL(url as string).pathname).toBe("/public/v1/venues/the-oak-table");
    expect(result.current.policy).toEqual({
      depositAmountCents: 5000,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });
    expect(result.current.depositType).toBe("flat");
  });

  it("exposes per_person depositType from public venue config", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        publicConfigEnvelope({
          enabled: true,
          depositType: "per_person",
          amountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        })
      )
    );

    const { result } = renderHook(() => useVenuePolicy("the-oak-table"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.policy).not.toBeNull());
    expect(result.current.depositType).toBe("per_person");
    expect(result.current.policy?.depositAmountCents).toBe(2500);
  });

  it("reports a failed fetch to Sentry before degrading to no policy", async () => {
    const failure = new TypeError("Failed to fetch");
    mockFetch.mockRejectedValueOnce(failure);

    const { result } = renderHook(() => useVenuePolicy("the-oak-table"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.policy).toBeNull();
    expect(mockReportHandledError).toHaveBeenCalledTimes(1);
    expect(mockReportHandledError).toHaveBeenCalledWith(failure, "venue-policy");
  });

  it("says the terms are unknown after a failed read, and learns them on refetch (#14704)", async () => {
    mockFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { result } = renderHook(() => useVenuePolicy("the-oak-table"), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isUnknown).toBe(true);

    let answer: (response: Response) => void = () => undefined;
    mockFetch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    act(() => result.current.refetch());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    // Only the first read holds the Cancel button: disabled under its own dialog, it can't take
    // the focus back when the dialog closes.
    await act(() => Promise.resolve());
    expect(result.current.isLoading).toBe(false);

    answer(
      jsonResponse(
        publicConfigEnvelope({
          enabled: true,
          amountCents: 2500,
          depositType: "flat",
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        })
      )
    );
    await waitFor(() => expect(result.current.policy?.depositAmountCents).toBe(2500));
    expect(result.current.isUnknown).toBe(false);
  });

  it("does not report a 404 for an unknown venue slug (expected, not a fault, #10945)", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        {
          type: "about:blank",
          title: "Not Found",
          status: 404,
          detail: "No venue found with slug 'asdf'.",
        },
        404
      )
    );

    const { result } = renderHook(() => useVenuePolicy("asdf"), { wrapper: createWrapper() });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.policy).toBeNull();
    expect(mockReportHandledError).not.toHaveBeenCalled();
  });

  it("returns null when the deposit is disabled", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        publicConfigEnvelope({
          enabled: false,
          depositType: null,
          amountCents: null,
          freeCancellationHours: null,
          lateCancellationFeePercent: null,
          noShowFeePercent: null,
        })
      )
    );

    const { result } = renderHook(() => useVenuePolicy("the-oak-table"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.policy).toBeNull();
    expect(result.current.depositType).toBeNull();
  });

  it("does not fetch when slug is undefined", () => {
    const { result } = renderHook(() => useVenuePolicy(undefined), {
      wrapper: createWrapper(),
    });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.policy).toBeNull();
  });

  it("swallows fetch errors to a null policy (non-critical staff-dialog lookup)", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "Not Found", message: "Venue not found", statusCode: 404 }, 404)
    );

    const { result } = renderHook(() => useVenuePolicy("the-oak-table"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
    });

    expect(result.current.policy).toBeNull();
  });

  it("exposes the venue's theme from the same public venue-config fetch (#12872)", async () => {
    const theme = { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" as const };
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        data: {
          ...(publicConfigEnvelope({
            enabled: false,
            depositType: null,
            amountCents: null,
            freeCancellationHours: null,
            lateCancellationFeePercent: null,
            noShowFeePercent: null,
          }).data as object),
          theme,
        },
      })
    );

    const { result } = renderHook(() => useVenuePolicy("the-oak-table"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.theme).toEqual(theme);
  });

  it("exposes cancellationTerms even when deposits are disabled so already-paid bookings still quote", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse(
        publicConfigEnvelope({
          enabled: false,
          depositType: null,
          amountCents: null,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        })
      )
    );

    const { result } = renderHook(() => useVenuePolicy("the-oak-table"), {
      wrapper: createWrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.policy).toBeNull();
    expect(result.current.cancellationTerms).toEqual({
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });
  });
});
