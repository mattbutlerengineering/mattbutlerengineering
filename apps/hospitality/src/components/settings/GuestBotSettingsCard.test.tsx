import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  toast: vi.fn(),
  viewerRole: "manager" as "manager" | "host",
  selectedVenue: {
    id: "v-1",
    name: "The Oak Table",
    settings: { maxPartySize: 8, guestBotEnabled: false },
  },
}));

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "v-1", selectedVenue: mocks.selectedVenue }),
}));

vi.mock("../../hooks/useVenues.js", () => ({
  useUpdateVenue: () => ({ mutateAsync: mocks.mutateAsync }),
}));

vi.mock("../../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({ data: { viewerRole: mocks.viewerRole } }),
}));

import type * as Rialto from "@mattbutlerengineering/rialto";

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => {
  const actual = await importOriginal<typeof Rialto>();
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});

import { GuestBotSettingsCard } from "./GuestBotSettingsCard.js";

describe("GuestBotSettingsCard (#12949)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.viewerRole = "manager";
    mocks.selectedVenue = {
      id: "v-1",
      name: "The Oak Table",
      settings: { maxPartySize: 8, guestBotEnabled: false },
    };
    mocks.mutateAsync.mockResolvedValue({
      id: "v-1",
      name: "The Oak Table",
      settings: { maxPartySize: 8, guestBotEnabled: true },
    });
  });

  it("hides the card for non-manager hosts", () => {
    mocks.viewerRole = "host";
    const { container } = render(<GuestBotSettingsCard />);
    expect(container.firstChild).toBeNull();
  });

  it("toggles guestBotEnabled while preserving sibling venue settings", async () => {
    const user = userEvent.setup();
    render(<GuestBotSettingsCard />);

    const toggle = screen.getByRole("switch", { name: "Enable Guest Concierge" });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);

    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: {
          settings: {
            maxPartySize: 8,
            guestBotEnabled: true,
          },
        },
      });
    });
    expect(mocks.toast).toHaveBeenCalled();
  });
});
