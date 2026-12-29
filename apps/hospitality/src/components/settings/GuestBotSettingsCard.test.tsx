import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  toast: vi.fn(),
  viewerRole: "manager" as "manager" | "host",
  selectedVenue: {
    id: "v-1",
    name: "The Oak Table",
    settings: { maxPartySize: 8, guestBotEnabled: false } as Record<string, unknown> | undefined,
  },
}));

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: mocks.selectedVenue.id, selectedVenue: mocks.selectedVenue }),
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

  it("sends top-level guestBotEnabled without spreading full settings (#12949)", async () => {
    const user = userEvent.setup();
    render(<GuestBotSettingsCard />);

    const toggle = screen.getByRole("switch", { name: "Enable Guest Concierge" });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);

    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { guestBotEnabled: true },
      });
    });
    expect(mocks.toast).toHaveBeenCalled();
  });

  it("can disable guestBotEnabled when already enabled", async () => {
    const user = userEvent.setup();
    mocks.selectedVenue = {
      id: "v-1",
      name: "The Oak Table",
      settings: { maxPartySize: 8, guestBotEnabled: true },
    };
    render(<GuestBotSettingsCard />);

    const toggle = screen.getByRole("switch", { name: "Enable Guest Concierge" });
    expect(toggle).toBeChecked();
    await user.click(toggle);

    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { guestBotEnabled: false },
      });
    });
  });

  it("handles legacy venues with settings: undefined", async () => {
    const user = userEvent.setup();
    mocks.selectedVenue = {
      id: "v-1",
      name: "The Oak Table",
      settings: undefined,
    };
    render(<GuestBotSettingsCard />);

    const toggle = screen.getByRole("switch", { name: "Enable Guest Concierge" });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);

    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { guestBotEnabled: true },
      });
    });
  });

  it("shows an error alert when saving fails", async () => {
    const user = userEvent.setup();
    mocks.mutateAsync.mockRejectedValueOnce(new Error("network failure"));
    render(<GuestBotSettingsCard />);

    await user.click(screen.getByRole("switch", { name: "Enable Guest Concierge" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("keeps a running save and its failure with the venue it was for (#14958)", async () => {
    let failFirst: (error: Error) => void = () => {};
    mocks.mutateAsync.mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject)));
    const user = userEvent.setup();
    const { rerender } = render(<GuestBotSettingsCard />);
    await user.click(screen.getByRole("switch", { name: "Enable Guest Concierge" }));

    const first = mocks.selectedVenue;
    mocks.selectedVenue = { ...first, id: "v-2" };
    rerender(<GuestBotSettingsCard />);
    expect(screen.getByRole("switch", { name: "Enable Guest Concierge" })).toBeEnabled();

    await act(async () => failFirst(new Error("boom")));
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
    mocks.selectedVenue = first;
    rerender(<GuestBotSettingsCard />);
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();
  });
});
