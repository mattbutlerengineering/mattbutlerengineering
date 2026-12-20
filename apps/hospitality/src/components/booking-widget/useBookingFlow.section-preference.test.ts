import { describe, it, expect, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { PublicSection, PublicVenueConfig, ReservationHold, TimeSlot } from "@mbe/types";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import { useBookingFlow } from "./useBookingFlow.js";

const SECTIONS: PublicSection[] = [
  { id: "sec-patio", name: "Patio", color: "#2d8659", sortOrder: 0 },
  { id: "sec-main", name: "Main Dining", color: "#4a6fa5", sortOrder: 1 },
];

const SLOT_1800: TimeSlot = { time: "2026-06-15T18:00:00.000Z", available: true };

const VENUE_CONFIG: PublicVenueConfig = {
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "UTC",
  currencyCode: "USD",
  operatingHours: null,
  settings: {},
  deposit: {
    enabled: false,
    depositType: null,
    amountCents: null,
    freeCancellationHours: null,
    lateCancellationFeePercent: null,
    noShowFeePercent: null,
  },
};

const HOLD: ReservationHold = {
  id: "hold-1",
  venueId: "v1",
  tableId: "patio-1",
  preferredSectionId: "sec-patio",
  date: "2026-06-15",
  startTime: "2026-06-15T18:00:00.000Z",
  endTime: "2026-06-15T19:30:00.000Z",
  partySize: 2,
  sessionId: "sess-1",
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  createdAt: new Date().toISOString(),
};

function makeApi() {
  return {
    venues: {
      getPublicConfig: vi.fn().mockResolvedValue(VENUE_CONFIG),
    },
    availability: {
      getPublicAvailability: vi.fn().mockResolvedValue({ data: [SLOT_1800] }),
      getClosedDates: vi.fn().mockResolvedValue([]),
      getPublicTableMap: vi.fn().mockResolvedValue({ enabled: false, tables: [] }),
      getPublicSections: vi.fn().mockResolvedValue(SECTIONS),
    },
    holds: {
      createForVenue: vi.fn().mockResolvedValue({ hold: HOLD, sessionId: "sess-1" }),
      releaseForVenue: vi.fn().mockResolvedValue(undefined),
      confirmForVenue: vi.fn(),
      getSessionId: vi.fn().mockReturnValue("sess-1"),
    },
  } as unknown as BookingWidgetApiClient;
}

describe("useBookingFlow section preference (#10485)", () => {
  it("loads public selectable sections, refreshes availability on section change, and passes sectionId to hold creation", async () => {
    const api = makeApi();
    const { result } = renderHook(() =>
      useBookingFlow({
        api,
        venueSlug: "the-oak-table",
        venueTimezone: "UTC",
        initialDraft: { date: "2026-06-15", partySize: 2 },
      })
    );

    await waitFor(() => {
      expect(result.current.data.publicSections).toEqual(SECTIONS);
    });
    expect(result.current.data.selectedSectionId).toBeNull();

    // Advance to time-slot step (unrestricted)
    act(() => {
      result.current.actions.goToTimeSlot();
    });
    await waitFor(() => {
      expect(result.current.data.slotsLoading).toBe(false);
    });
    expect(api.availability.getPublicAvailability).toHaveBeenCalledWith("the-oak-table", {
      date: "2026-06-15",
      partySize: 2,
    });

    // Pick Patio -> refreshes times with sectionId
    vi.mocked(api.availability.getPublicAvailability).mockResolvedValueOnce({ data: [] });
    act(() => {
      result.current.actions.setSelectedSectionId("sec-patio");
    });
    await waitFor(() => {
      expect(result.current.data.slotsLoading).toBe(false);
    });
    expect(result.current.data.selectedSectionId).toBe("sec-patio");
    expect(result.current.data.slots).toEqual([]);
    expect(api.availability.getPublicAvailability).toHaveBeenLastCalledWith("the-oak-table", {
      date: "2026-06-15",
      partySize: 2,
      sectionId: "sec-patio",
    });

    // Holding a slot passes sectionId to createForVenue
    await act(async () => {
      await result.current.actions.selectSlotAndHold(SLOT_1800);
    });
    expect(api.holds.createForVenue).toHaveBeenCalledWith("the-oak-table", {
      date: "2026-06-15",
      startTime: SLOT_1800.time,
      partySize: 2,
      sectionId: "sec-patio",
    });

    // Back to time-slot and tap "Any section" (null) -> refreshes without sectionId
    vi.mocked(api.availability.getPublicAvailability).mockResolvedValueOnce({ data: [SLOT_1800] });
    act(() => {
      result.current.actions.goToTimeSlot();
    });
    await waitFor(() => {
      expect(result.current.data.slotsLoading).toBe(false);
    });
    vi.mocked(api.availability.getPublicAvailability).mockResolvedValueOnce({ data: [SLOT_1800] });
    act(() => {
      result.current.actions.setSelectedSectionId(null);
    });
    await waitFor(() => {
      expect(result.current.data.slotsLoading).toBe(false);
    });
    expect(result.current.data.selectedSectionId).toBeNull();
    expect(api.availability.getPublicAvailability).toHaveBeenLastCalledWith("the-oak-table", {
      date: "2026-06-15",
      partySize: 2,
    });
  });
});
