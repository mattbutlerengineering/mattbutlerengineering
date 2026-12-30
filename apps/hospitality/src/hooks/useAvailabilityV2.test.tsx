import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { ApiClientError } from "@mbe/api-client";
import type {
  AvailabilityConfigSaveResult,
  AvailabilityConfigV2State,
  ClosureResult,
  CreateClosureV2Body,
  ReopenResult,
} from "@mbe/types";

const mockApi = vi.hoisted(() => ({
  availability: {
    getConfigV2: vi.fn(),
    saveConfigV2: vi.fn(),
    previewConfigV2: vi.fn(),
    getClosureImpactV2: vi.fn(),
    createClosureV2: vi.fn(),
    reopenClosureV2: vi.fn(),
  },
}));

const trackOwnSaveSpy = vi.hoisted(() =>
  vi.fn(<T extends { readonly version: number }>(_venueId: string, run: () => Promise<T>) => run())
);

vi.mock("./useApiClient.js", () => ({
  useApiClient: () => mockApi,
}));

vi.mock("../components/availability/use-reload-hold.js", () => ({
  trackOwnSave: trackOwnSaveSpy,
}));

import {
  AVAILABILITY_CONFIG_QUERY_KEY,
  AVAILABILITY_DAYS_QUERY_KEY,
  AVAILABILITY_DAY_TRACE_QUERY_KEY,
  AVAILABILITY_WALK_QUERY_KEY,
  CLOSURE_SUMMARIES_QUERY_KEY,
} from "./useAvailability.js";
import { VENUES_QUERY_KEY } from "./useVenues.js";
import {
  useAvailabilityConfigV2,
  useCreateClosureV2,
  usePreviewAvailabilityV2,
  usePreviewClosureImpactV2,
  useReopenClosureV2,
  useSaveAvailabilityConfigV2,
} from "./useAvailabilityV2.js";

const EXPECTED_INVALIDATE_KEYS = [
  AVAILABILITY_CONFIG_QUERY_KEY,
  AVAILABILITY_DAYS_QUERY_KEY,
  AVAILABILITY_DAY_TRACE_QUERY_KEY,
  AVAILABILITY_WALK_QUERY_KEY,
  "availabilityChanges",
  CLOSURE_SUMMARIES_QUERY_KEY,
  VENUES_QUERY_KEY,
];

function makeWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client: queryClient }, children);
  return { wrapper, invalidate };
}

describe("useAvailabilityV2", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gates useAvailabilityConfigV2 on venueId and enabled", async () => {
    const sample = { version: 1, source: "rows" } as AvailabilityConfigV2State;
    mockApi.availability.getConfigV2.mockResolvedValue(sample);
    const { wrapper } = makeWrapper();

    renderHook(() => useAvailabilityConfigV2({ venueId: null }), { wrapper });
    renderHook(() => useAvailabilityConfigV2({ venueId: "venue-1", enabled: false }), { wrapper });
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockApi.availability.getConfigV2).not.toHaveBeenCalled();

    const { result } = renderHook(() => useAvailabilityConfigV2({ venueId: "venue-1" }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toEqual(sample));
    expect(mockApi.availability.getConfigV2).toHaveBeenCalledWith("venue-1");
  });

  it("wraps useSaveAvailabilityConfigV2 in trackOwnSave and invalidates all config keys", async () => {
    const saveResult: AvailabilityConfigSaveResult = { version: 4, changeId: "chg-4" };
    mockApi.availability.saveConfigV2.mockResolvedValue(saveResult);
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useSaveAvailabilityConfigV2(), { wrapper });

    const body = { expectedVersion: 3, changes: { upsert: {}, remove: {} } };
    await act(async () => {
      await result.current.mutateAsync({ venueId: "venue-1", body });
    });

    expect(trackOwnSaveSpy).toHaveBeenCalledWith("venue-1", expect.any(Function));
    expect(mockApi.availability.saveConfigV2).toHaveBeenCalledWith("venue-1", body);
    for (const key of EXPECTED_INVALIDATE_KEYS) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
    }
  });

  it("forwards idempotencyKey in useCreateClosureV2, wraps in trackOwnSave, and invalidates config keys", async () => {
    const closureResult = {
      ruleId: "ex-1",
      version: 5,
      changeId: "chg-5",
    } as unknown as ClosureResult;
    mockApi.availability.createClosureV2.mockResolvedValue(closureResult);
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useCreateClosureV2(), { wrapper });

    const body = {
      expectedVersion: 4,
      target: {
        kind: "exception" as const,
        exception: {
          id: "ex-1",
          kind: "closed" as const,
          startsOn: "2027-07-04",
          endsOn: "2027-07-04",
          source: "manual" as const,
        },
      },
      decisions: [],
    };
    await act(async () => {
      await result.current.mutateAsync({
        venueId: "venue-1",
        body,
        idempotencyKey: "idem-abc-123",
      });
    });

    expect(trackOwnSaveSpy).toHaveBeenCalledWith("venue-1", expect.any(Function));
    expect(mockApi.availability.createClosureV2).toHaveBeenCalledWith(
      "venue-1",
      body,
      "idem-abc-123"
    );
    for (const key of EXPECTED_INVALIDATE_KEYS) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
    }
  });

  it("wraps useReopenClosureV2 in trackOwnSave, forwards seen/date, and invalidates config keys", async () => {
    const reopenResult = {
      ruleId: "ex-1",
      version: 6,
      changeId: "chg-6",
      cancelled: 0,
    } as unknown as ReopenResult;
    mockApi.availability.reopenClosureV2.mockResolvedValue(reopenResult);
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useReopenClosureV2(), { wrapper });

    const seen = {
      kind: "exception" as const,
      exception: {
        id: "ex-1",
        kind: "closed" as const,
        startsOn: "2027-07-04",
        endsOn: "2027-07-06",
        source: "manual" as const,
      },
    };
    await act(async () => {
      await result.current.mutateAsync({
        venueId: "venue-1",
        ruleId: "ex-1",
        tellCancelledGuests: true,
        seen,
        date: "2027-07-05",
      });
    });

    expect(trackOwnSaveSpy).toHaveBeenCalledWith("venue-1", expect.any(Function));
    expect(mockApi.availability.reopenClosureV2).toHaveBeenCalledWith(
      "venue-1",
      "ex-1",
      true,
      undefined,
      seen,
      "2027-07-05"
    );
    for (const key of EXPECTED_INVALIDATE_KEYS) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
    }
  });

  it("reads the config again when a colleague saved first, so the next try can land (#15123)", async () => {
    const refused = new ApiClientError({
      type: "about:blank",
      title: "Conflict",
      status: 409,
      detail: "x",
    });
    mockApi.availability.saveConfigV2.mockRejectedValue(refused);
    mockApi.availability.createClosureV2.mockRejectedValue(refused);
    mockApi.availability.reopenClosureV2.mockRejectedValue(refused);
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(
      () => ({
        save: useSaveAvailabilityConfigV2(),
        create: useCreateClosureV2(),
        reopen: useReopenClosureV2(),
      }),
      { wrapper }
    );
    const venueId = "venue-1";
    const attempts = [
      () =>
        result.current.save.mutateAsync({
          venueId,
          body: { expectedVersion: 3, changes: { upsert: {}, remove: {} } },
        }),
      () =>
        result.current.create.mutateAsync({
          venueId,
          body: {} as CreateClosureV2Body,
          idempotencyKey: "k",
        }),
      () =>
        result.current.reopen.mutateAsync({ venueId, ruleId: "ex-1", tellCancelledGuests: false }),
    ];
    for (const attempt of attempts) {
      invalidate.mockClear();
      await act(async () => {
        await attempt().catch(() => undefined);
      });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [AVAILABILITY_CONFIG_QUERY_KEY] });
    }
  });

  it("does not invalidate queries on preview mutations", async () => {
    mockApi.availability.previewConfigV2.mockResolvedValue({
      focusDate: "2027-07-01",
      days: [],
      stranded: [],
      strandedTotal: 0,
    });
    mockApi.availability.getClosureImpactV2.mockResolvedValue({
      reservations: 0,
      covers: 0,
      depositsHeld: 0,
      groups: [],
    });
    const { wrapper, invalidate } = makeWrapper();
    const previewCfg = renderHook(() => usePreviewAvailabilityV2(), { wrapper });
    const previewImpact = renderHook(() => usePreviewClosureImpactV2(), { wrapper });

    await act(async () => {
      await previewCfg.result.current.mutateAsync({
        venueId: "venue-1",
        body: {
          draft: { changes: { upsert: {}, remove: {} } },
          scope: { from: "2027-07-01" },
          focusDate: "2027-07-01",
        },
      });
      await previewImpact.result.current.mutateAsync({
        venueId: "venue-1",
        target: {
          kind: "exception",
          exception: {
            id: "ex-1",
            kind: "closed",
            startsOn: "2027-07-04",
            endsOn: "2027-07-04",
            source: "manual",
          },
        },
      });
    });

    expect(trackOwnSaveSpy).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});
