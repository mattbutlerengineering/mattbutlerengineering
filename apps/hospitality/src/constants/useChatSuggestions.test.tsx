import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useChatSuggestions } from "./copilotContext.js";

const state = vi.hoisted(() => ({
  serviceDate: null as string | null,
  useReservations: vi.fn((_params: { date?: string }) => ({ data: undefined })),
}));

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("react-router", () => ({ useLocation: () => ({ pathname: "/" }) }));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue: { id: "v1", ianaTimezone: "America/New_York" } }),
}));
vi.mock("../hooks/useStaffTonight.js", () => ({
  useStaffTonight: () => ({ serviceDate: state.serviceDate }),
}));
vi.mock("../hooks/useReservations.js", () => ({ useReservations: state.useReservations }));
vi.mock("../hooks/usePreServiceNudges.js", () => ({
  usePreServiceNudges: () => ({ data: undefined }),
}));
vi.mock("../hooks/useWaitlist.js", () => ({ useWaitlist: () => ({ data: undefined }) }));
vi.mock("../hooks/useTables.js", () => ({ useTables: () => ({ data: undefined }) }));

describe("useChatSuggestions", () => {
  beforeEach(() => {
    // 00:30 on Saturday in New York.
    vi.useFakeTimers({ now: new Date("2026-03-07T05:30:00Z") });
    state.useReservations.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("counts the service still running after midnight, not the new calendar date", () => {
    state.serviceDate = "2026-03-06";
    renderHook(() => useChatSuggestions());
    expect(state.useReservations).toHaveBeenLastCalledWith(
      expect.objectContaining({ date: "2026-03-06" })
    );
  });

  it("uses the venue's date until its hours load", () => {
    state.serviceDate = null;
    renderHook(() => useChatSuggestions());
    expect(state.useReservations).toHaveBeenLastCalledWith(
      expect.objectContaining({ date: "2026-03-07" })
    );
  });
});
