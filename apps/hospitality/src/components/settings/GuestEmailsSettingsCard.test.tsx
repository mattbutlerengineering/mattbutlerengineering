import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  toast: vi.fn(),
  viewerRole: "manager" as "manager" | "host",
  selectedVenueId: "v-1" as string | null,
  selectedVenue: {
    id: "v-1",
    name: "The Oak Table",
    settings: { maxPartySize: 8 } as Record<string, unknown> | null | undefined,
  },
}));

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenueId: mocks.selectedVenueId,
    selectedVenue: mocks.selectedVenue,
  }),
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

import { GuestEmailsSettingsCard } from "./GuestEmailsSettingsCard.js";

describe("GuestEmailsSettingsCard (#13791)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.viewerRole = "manager";
    mocks.selectedVenueId = "v-1";
    mocks.selectedVenue = {
      id: "v-1",
      name: "The Oak Table",
      settings: { maxPartySize: 8 },
    };
    mocks.mutateAsync.mockResolvedValue({
      id: "v-1",
      name: "The Oak Table",
      settings: { maxPartySize: 8 },
    });
  });

  it("says which bookings get reminders instead of promising them for all (#13925)", () => {
    render(<GuestEmailsSettingsCard />);
    expect(screen.getByText(/booking widget or by staff don't get reminders yet/)).toBeDefined();
    expect(screen.getByText(/phone-only guests get none/)).toBeDefined();
  });

  it("hides the card for non-manager hosts", () => {
    mocks.viewerRole = "host";
    const { container } = render(<GuestEmailsSettingsCard />);
    expect(container.firstChild).toBeNull();
  });

  it("hides the card when no venue is selected", () => {
    mocks.selectedVenueId = null;
    const { container } = render(<GuestEmailsSettingsCard />);
    expect(container.firstChild).toBeNull();
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["empty object", {}],
    ["null keys", { confirmationEmailEnabled: null, reminderEmailEnabled: null }],
  ])("defaults both switches to checked when settings is %s", (_label, settings) => {
    mocks.selectedVenue = { id: "v-1", name: "The Oak Table", settings };
    render(<GuestEmailsSettingsCard />);

    expect(screen.getByRole("switch", { name: "Send confirmation emails" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Send reminder emails" })).toBeChecked();
  });

  it("reflects false independently for each switch", () => {
    mocks.selectedVenue = {
      id: "v-1",
      name: "The Oak Table",
      settings: { confirmationEmailEnabled: false, reminderEmailEnabled: true },
    };
    const { rerender } = render(<GuestEmailsSettingsCard />);

    expect(screen.getByRole("switch", { name: "Send confirmation emails" })).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Send reminder emails" })).toBeChecked();

    mocks.selectedVenue = {
      id: "v-1",
      name: "The Oak Table",
      settings: { confirmationEmailEnabled: true, reminderEmailEnabled: false },
    };
    rerender(<GuestEmailsSettingsCard />);

    expect(screen.getByRole("switch", { name: "Send confirmation emails" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Send reminder emails" })).not.toBeChecked();
  });

  it("saves confirmationEmailEnabled via settingsPatch in both directions without spreading sibling settings", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<GuestEmailsSettingsCard />);

    await user.click(screen.getByRole("switch", { name: "Send confirmation emails" }));
    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { settingsPatch: { confirmationEmailEnabled: false } },
      });
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Guest email settings saved.", variant: "success" })
    );

    mocks.selectedVenue = {
      id: "v-1",
      name: "The Oak Table",
      settings: { maxPartySize: 8, confirmationEmailEnabled: false },
    };
    rerender(<GuestEmailsSettingsCard />);

    await user.click(screen.getByRole("switch", { name: "Send confirmation emails" }));
    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { settingsPatch: { confirmationEmailEnabled: true } },
      });
    });
  });

  it("saves reminderEmailEnabled via settingsPatch in both directions without spreading sibling settings", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<GuestEmailsSettingsCard />);

    await user.click(screen.getByRole("switch", { name: "Send reminder emails" }));
    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { settingsPatch: { reminderEmailEnabled: false } },
      });
    });
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Guest email settings saved.", variant: "success" })
    );

    mocks.selectedVenue = {
      id: "v-1",
      name: "The Oak Table",
      settings: { maxPartySize: 8, reminderEmailEnabled: false },
    };
    rerender(<GuestEmailsSettingsCard />);

    await user.click(screen.getByRole("switch", { name: "Send reminder emails" }));
    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { settingsPatch: { reminderEmailEnabled: true } },
      });
    });
  });

  it("shows an error alert and skips toast when saving fails", async () => {
    const user = userEvent.setup();
    mocks.mutateAsync.mockRejectedValueOnce(new Error("network failure"));
    render(<GuestEmailsSettingsCard />);

    await user.click(screen.getByRole("switch", { name: "Send confirmation emails" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
