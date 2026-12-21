import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";

const mockApi = vi.hoisted(() => ({
  availability: {
    getConfig: vi.fn(),
    saveConfig: vi.fn(),
    getConfigV2: vi.fn(),
    saveConfigV2: vi.fn(),
    setHolidayDecision: vi.fn(),
    clearHolidayDecision: vi.fn(),
  },
}));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => mockApi,
}));

import {
  useHolidayDecision,
  type HolidaySheetRequest,
  type NamedHoliday,
} from "./use-holiday-decision.js";

const BASE_STATE = { version: 3, source: "rows", config: {} } as unknown as AvailabilityConfigState;

const SPECIAL_HOURS_HOLIDAY: NamedHoliday = {
  id: "thanksgiving",
  date: "2027-11-25",
  name: "Thanksgiving",
  dateLabel: "Thu, Nov 25",
  state: { kind: "specialHours", ruleId: "rule-tg" },
};

function makeWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return function TestWrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(ToastProvider, null, children)
    );
  };
}

describe("useHolidayDecision V2 specialHours removal path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.availability.getConfig.mockResolvedValue({ version: 10 });
    mockApi.availability.saveConfig.mockResolvedValue({ version: 11, changeId: "chg-11" });
    mockApi.availability.saveConfigV2.mockResolvedValue({ version: 12, changeId: "chg-12" });
  });

  it("removes a matching live V2 dateException via saveConfigV2 without calling legacy saveConfig", async () => {
    mockApi.availability.getConfigV2.mockResolvedValue({
      version: 9,
      source: "rows",
      config: {
        dateExceptions: [
          {
            id: "rule-tg",
            kind: "different_hours",
            startsOn: "2027-11-25",
            endsOn: "2027-11-25",
            services: null,
            source: "holiday",
          },
        ],
      },
    });

    let capturedRequest: HolidaySheetRequest | undefined;
    const { result } = renderHook(
      () =>
        useHolidayDecision({
          venueId: "venue-1",
          state: BASE_STATE,
          onDecided: vi.fn(),
          flow: {
            onClose: (_rows, _title, req) => {
              capturedRequest = req;
            },
            onSpecialHours: vi.fn(),
            onReopen: vi.fn(),
            onEditHours: vi.fn(),
          },
        }),
      { wrapper: makeWrapper() }
    );

    act(() => {
      result.current.decide(SPECIAL_HOURS_HOLIDAY, "closed");
    });

    expect(capturedRequest?.afterSaved).toBeDefined();
    await act(async () => {
      await capturedRequest?.afterSaved?.();
    });

    expect(mockApi.availability.getConfigV2).toHaveBeenCalledWith("venue-1");
    expect(mockApi.availability.saveConfigV2).toHaveBeenCalledWith("venue-1", {
      expectedVersion: 9,
      changes: { upsert: {}, remove: { dateExceptions: ["rule-tg"] } },
    });
    expect(mockApi.availability.getConfig).not.toHaveBeenCalled();
    expect(mockApi.availability.saveConfig).not.toHaveBeenCalled();
  });

  it("falls back to legacy getConfig/saveConfig when getConfigV2 rejects", async () => {
    mockApi.availability.getConfigV2.mockRejectedValue(new Error("v2 unavailable"));

    let capturedRequest: HolidaySheetRequest | undefined;
    const { result } = renderHook(
      () =>
        useHolidayDecision({
          venueId: "venue-1",
          state: BASE_STATE,
          onDecided: vi.fn(),
          flow: {
            onClose: (_rows, _title, req) => {
              capturedRequest = req;
            },
            onSpecialHours: vi.fn(),
            onReopen: vi.fn(),
            onEditHours: vi.fn(),
          },
        }),
      { wrapper: makeWrapper() }
    );

    act(() => {
      result.current.decide(SPECIAL_HOURS_HOLIDAY, "closed");
    });

    await act(async () => {
      await capturedRequest?.afterSaved?.();
    });

    expect(mockApi.availability.getConfigV2).toHaveBeenCalledWith("venue-1");
    expect(mockApi.availability.saveConfigV2).not.toHaveBeenCalled();
    expect(mockApi.availability.getConfig).toHaveBeenCalledWith("venue-1");
    expect(mockApi.availability.saveConfig).toHaveBeenCalledWith("venue-1", {
      expectedVersion: 10,
      changes: { upsert: {}, remove: { dateRules: ["rule-tg"] } },
      scopeConflicts: "keep",
    });
  });

  it("falls back to legacy removal when getConfigV2 does not contain the live rule", async () => {
    mockApi.availability.getConfigV2.mockResolvedValue({
      version: 9,
      source: "rows",
      config: {
        dateExceptions: [
          {
            id: "rule-tg",
            kind: "different_hours",
            startsOn: "2027-11-25",
            endsOn: "2027-11-25",
            services: null,
            source: "holiday",
            deletedAt: "2027-11-01T00:00:00Z",
          },
        ],
      },
    });

    let capturedRequest: HolidaySheetRequest | undefined;
    const { result } = renderHook(
      () =>
        useHolidayDecision({
          venueId: "venue-1",
          state: BASE_STATE,
          onDecided: vi.fn(),
          flow: {
            onClose: (_rows, _title, req) => {
              capturedRequest = req;
            },
            onSpecialHours: vi.fn(),
            onReopen: vi.fn(),
            onEditHours: vi.fn(),
          },
        }),
      { wrapper: makeWrapper() }
    );

    act(() => {
      result.current.decide(SPECIAL_HOURS_HOLIDAY, "closed");
    });

    await act(async () => {
      await capturedRequest?.afterSaved?.();
    });

    expect(mockApi.availability.saveConfigV2).not.toHaveBeenCalled();
    expect(mockApi.availability.getConfig).toHaveBeenCalledWith("venue-1");
    expect(mockApi.availability.saveConfig).toHaveBeenCalledWith("venue-1", {
      expectedVersion: 10,
      changes: { upsert: {}, remove: { dateRules: ["rule-tg"] } },
      scopeConflicts: "keep",
    });
  });
});
