import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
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
    expect(screen.getByText(/book in your booking widget get a reminder 24 hours/)).toBeDefined();
    expect(screen.getByText(/made by staff don't get them yet/)).toBeDefined();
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

  describe("post-visit feedback email (#14092)", () => {
    const switchName = "Send post-visit feedback emails";
    const delayName = "Hours after the visit";

    const withSettings = (settings: Record<string, unknown>) => {
      mocks.selectedVenue = { id: "v-1", name: "The Oak Table", settings };
    };

    const saveDelay = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
      const input = screen.getByRole("spinbutton", { name: delayName });
      await user.clear(input);
      if (value) await user.type(input, value);
      await user.click(screen.getByRole("button", { name: "Save delay" }));
    };

    it.each([
      ["unset", {}],
      ["null", { postVisitEmailEnabled: null }],
      ["false", { postVisitEmailEnabled: false }],
    ])("is off when the setting is %s", (_label, settings) => {
      withSettings(settings);
      render(<GuestEmailsSettingsCard />);

      expect(screen.getByRole("switch", { name: switchName })).not.toBeChecked();
    });

    it("persists postVisitEmailEnabled: true when turned on", async () => {
      const user = userEvent.setup();
      render(<GuestEmailsSettingsCard />);

      await user.click(screen.getByRole("switch", { name: switchName }));

      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { settingsPatch: { postVisitEmailEnabled: true } },
      });
    });

    it("keeps the stored value and shows an alert when saving the switch fails", async () => {
      const user = userEvent.setup();
      mocks.mutateAsync.mockRejectedValueOnce(new Error("network failure"));
      render(<GuestEmailsSettingsCard />);

      await user.click(screen.getByRole("switch", { name: switchName }));

      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: switchName })).not.toBeChecked();
      expect(mocks.toast).not.toHaveBeenCalled();
    });

    it("shows the default delay when unset and the stored delay when set", () => {
      const { rerender } = render(<GuestEmailsSettingsCard />);
      expect(screen.getByRole("spinbutton", { name: delayName })).toHaveValue(3);

      withSettings({ postVisitDelayHours: 24 });
      rerender(<GuestEmailsSettingsCard />);
      expect(screen.getByRole("spinbutton", { name: delayName })).toHaveValue(24);
    });

    it.each(["1", "48"])("saves a delay of %s hours as postVisitDelayHours", async (value) => {
      const user = userEvent.setup();
      render(<GuestEmailsSettingsCard />);

      await saveDelay(user, value);

      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { settingsPatch: { postVisitDelayHours: Number(value) } },
      });
      expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
    });

    it.each(["", "0", "49", "2.5", "-1"])(
      "shows an error and saves nothing for a delay of '%s'",
      async (value) => {
        const user = userEvent.setup();
        render(<GuestEmailsSettingsCard />);

        await saveDelay(user, value);

        expect(screen.getByRole("alert")).toHaveTextContent(
          "Enter a whole number of hours from 1 to 48."
        );
        expect(mocks.mutateAsync).not.toHaveBeenCalled();
      }
    );

    it("clears the range error once the delay is edited", async () => {
      const user = userEvent.setup();
      render(<GuestEmailsSettingsCard />);

      await saveDelay(user, "49");
      await user.type(screen.getByRole("spinbutton", { name: delayName }), "{Backspace}");

      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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

  it("leaves the next venue's switches usable while the last venue's save runs (#14958)", async () => {
    let finishFirst: (value: unknown) => void = () => {};
    mocks.mutateAsync.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)));
    const user = userEvent.setup();
    const { rerender } = render(<GuestEmailsSettingsCard />);
    await user.click(screen.getAllByRole("switch")[0]!);
    expect(screen.getAllByRole("switch")[0]).toBeDisabled();

    mocks.selectedVenueId = "v-2";
    rerender(<GuestEmailsSettingsCard />);
    expect(screen.getAllByRole("switch")[0]).toBeEnabled();
    await act(async () => finishFirst({}));
  });
});
