import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Venue } from "@mbe/types";

const mutateAsync = vi.fn().mockResolvedValue({ id: "v1" });
const venue: Venue = {
  id: "v1",
  venueGroupId: null,
  name: "Test Venue",
  slug: "test-venue",
  ianaTimezone: "UTC",
  currencyCode: "USD",
  operatingHours: null,
  settings: {
    maxPartySize: 8,
    goldenHourExperiences: [
      {
        id: "exp-1",
        name: "Pre-theatre",
        durationMinutes: 75,
        minPartySize: 2,
        maxPartySize: 4,
        from: "17:00",
        until: "19:30",
        spend: 55,
      },
    ],
  },
  createdAt: "",
  updatedAt: "",
};

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenue: venue, selectedVenueId: "v1" }),
}));
vi.mock("../../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({ data: { viewerRole: "manager" } }),
}));
vi.mock("../../hooks/useVenues.js", () => ({
  useUpdateVenue: () => ({ mutateAsync, isPending: false }),
}));

import { ExperienceSettings } from "./experience-settings.js";

describe("ExperienceSettings", () => {
  it("submits goldenHourExperiences via settingsPatch without replacing sibling settings", async () => {
    render(<ExperienceSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Save experiences" }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "v1",
      data: {
        settingsPatch: {
          goldenHourExperiences: venue.settings?.goldenHourExperiences,
        },
      },
    });
  });
});

describe("ExperienceSettings fields", () => {
  it("saves edited values with numbers as numbers and times as strings", async () => {
    mutateAsync.mockClear();
    render(<ExperienceSettings />);
    fireEvent.change(screen.getByLabelText(/^Minutes/), { target: { value: "60" } });
    fireEvent.change(screen.getByLabelText(/^Latest departure/), { target: { value: "20:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save experiences" }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(
      mutateAsync.mock.calls[0]?.[0].data.settingsPatch.goldenHourExperiences[0]
    ).toMatchObject({ durationMinutes: 60, until: "20:00" });
  });
});

describe("ExperienceSettings cleared number field", () => {
  it("stays empty and blocks the save", () => {
    mutateAsync.mockClear();
    render(<ExperienceSettings />);
    const spend = screen.getByLabelText(/^Average spend/);
    fireEvent.change(spend, { target: { value: "" } });
    expect(spend).toHaveProperty("value", "");
    fireEvent.click(screen.getByRole("button", { name: "Save experiences" }));
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("Check the name");
  });
});
