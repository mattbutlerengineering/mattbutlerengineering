import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useStayMinutes } from "./useStayMinutes.js";

const venue = vi.hoisted(() => ({
  selectedVenueId: "main",
  selectedVenue: { settings: { defaultReservationDuration: 120 } },
}));
vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => venue }));
vi.mock("./useVenueFormat.js", () => ({ useVenueFormat: () => ({ timeZone: "UTC" }) }));
vi.mock("./useAvailabilityV2.js", () => ({ useAvailabilityConfigV2: () => ({}) }));

it("uses the new venue's booking length for walk-ins while its hours load", () => {
  const start = new Date("2026-12-15T19:00:00Z");
  const { result, rerender } = renderHook(() => useStayMinutes());
  expect(result.current(start, 2)).toBe(105);

  venue.selectedVenueId = "patio";
  venue.selectedVenue = { settings: { defaultReservationDuration: 60 } };
  rerender();
  expect(result.current(start, 2)).toBe(45);
  expect(result.current(start, 4)).toBe(60);
});
