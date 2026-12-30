import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as Rialto from "@mattbutlerengineering/rialto";
import type { Venue, VenueGroup } from "@mbe/types";

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  createGroup: vi.fn(),
  updateGroup: vi.fn(),
  updateVenue: vi.fn(),
  refetchGroups: vi.fn(),
  venueContext: {
    venues: [] as Venue[],
    selectedVenue: null as Venue | null,
    selectedVenueId: "v-1" as string | null,
    isMultiVenue: false,
  },
  team: {
    viewerRole: "manager" as "manager" | "host",
    viewerCanChangeOwners: true,
  },
  groups: [] as VenueGroup[],
  groupsLoading: false,
  groupsError: null as Error | null,
}));

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => mocks.venueContext,
}));

vi.mock("../../hooks/useVenueTeam.js", () => ({
  useVenueTeam: () => ({
    data: mocks.team,
    isLoading: false,
    error: null,
  }),
}));

vi.mock("../../hooks/useVenues.js", () => ({
  useUpdateVenue: () => ({
    mutateAsync: mocks.updateVenue,
    isPending: false,
  }),
}));

vi.mock("../../hooks/useVenueGroups.js", () => ({
  useVenueGroups: () => ({
    data: mocks.groups,
    isLoading: mocks.groupsLoading,
    error: mocks.groupsError,
    refetch: mocks.refetchGroups,
  }),
  useCreateVenueGroup: () => ({
    mutateAsync: mocks.createGroup,
    isPending: false,
  }),
  useUpdateVenueGroup: () => ({
    mutateAsync: mocks.updateGroup,
    isPending: false,
  }),
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => {
  const actual = await importOriginal<typeof Rialto>();
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});

import { VenueGroupSettingsCard } from "./VenueGroupSettingsCard.js";

const venue1: Venue = {
  id: "v-1",
  venueGroupId: null,
  name: "Bistro North",
  slug: "bistro-north",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const venue2: Venue = {
  id: "v-2",
  venueGroupId: "g-1",
  name: "Bistro South",
  slug: "bistro-south",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const group1: VenueGroup = {
  id: "g-1",
  name: "Bistro Group",
  slug: "bistro-group",
  settings: {
    crossVenueOverflowEnabled: true,
    overflowWindowMinutes: 45,
    crossVenueRecognitionEnabled: false,
  },
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("VenueGroupSettingsCard (#13698)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.venueContext = {
      venues: [venue1],
      selectedVenue: venue1,
      selectedVenueId: "v-1",
      isMultiVenue: false,
    };
    mocks.team = { viewerRole: "manager", viewerCanChangeOwners: true };
    mocks.groups = [];
    mocks.groupsLoading = false;
    mocks.groupsError = null;
  });

  it("hides the card for host (staff) role", () => {
    mocks.team = { viewerRole: "host", viewerCanChangeOwners: false };

    const { container } = render(<VenueGroupSettingsCard />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a clean collapsed optional state for single-venue operators without a group", async () => {
    const user = userEvent.setup();
    render(<VenueGroupSettingsCard />);

    expect(
      screen.getByText(
        "Running one location today. Create a group whenever you are ready to link another venue."
      )
    ).toBeInTheDocument();
    expect(screen.queryByTestId("venue-group-create-button")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("venue-group-expand-button"));
    expect(screen.getByTestId("venue-group-create-button")).toBeInTheDocument();
  });

  it("creates a group and links the selected ungrouped venue", async () => {
    const user = userEvent.setup();
    mocks.createGroup.mockResolvedValueOnce(group1);
    mocks.updateVenue.mockResolvedValueOnce({ ...venue1, venueGroupId: "g-1" });

    render(<VenueGroupSettingsCard />);
    await user.click(screen.getByTestId("venue-group-expand-button"));

    await user.type(screen.getByLabelText("Group name"), "Bistro Group");
    expect(screen.getByLabelText("Group slug")).toHaveValue("bistro-group");

    await user.click(screen.getByTestId("venue-group-create-button"));

    await waitFor(() => {
      expect(mocks.createGroup).toHaveBeenCalledWith({
        name: "Bistro Group",
        slug: "bistro-group",
        settings: {
          crossVenueOverflowEnabled: false,
          overflowWindowMinutes: 45,
          crossVenueRecognitionEnabled: false,
        },
      });
      expect(mocks.updateVenue).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { venueGroupId: "g-1" },
      });
    });
  });

  it("shows the new group and its Link button when only the link failed (#14856)", async () => {
    const user = userEvent.setup();
    // The API lists only groups that hold one of the caller's venues, so not this one yet.
    mocks.createGroup.mockResolvedValueOnce(group1);
    mocks.updateVenue.mockRejectedValueOnce(new Error("offline"));

    render(<VenueGroupSettingsCard />);
    await user.click(screen.getByTestId("venue-group-expand-button"));
    await user.type(screen.getByLabelText("Group name"), "Bistro Group");
    await user.click(screen.getByTestId("venue-group-create-button"));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Group name")).toHaveValue("");
    expect(screen.getByLabelText("Group slug")).toHaveValue("");
    expect(screen.getByText("Bistro Group")).toBeInTheDocument();
    // The API refuses settings for a group none of the caller's venues is in.
    expect(screen.getByTestId("venue-group-save-button")).toBeDisabled();

    mocks.updateVenue.mockResolvedValueOnce({ ...venue1, venueGroupId: "g-1" });
    await user.click(screen.getByTestId("venue-group-toggle-v-1"));
    expect(mocks.updateVenue).toHaveBeenLastCalledWith({
      venueId: "v-1",
      data: { venueGroupId: "g-1" },
    });
  });

  it("keeps unsaved settings on screen when a refresh fails", () => {
    mocks.groups = [group1];
    const { rerender } = render(<VenueGroupSettingsCard />);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "30" } });
    mocks.groupsError = new Error("offline");
    rerender(<VenueGroupSettingsCard />);

    expect(screen.getByRole("spinbutton")).toHaveValue(30);
    expect(screen.getByText("Couldn't refresh")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.refetchGroups).toHaveBeenCalledTimes(1);
  });

  it("shows the new venue's own group after a venue switch", async () => {
    const user = userEvent.setup();
    Element.prototype.scrollIntoView = vi.fn();
    const group2: VenueGroup = { ...group1, id: "g-2", name: "Pizza Group", slug: "pizza-group" };
    const pizza = { ...venue1, venueGroupId: "g-2" };
    mocks.groups = [group1, group2];
    mocks.venueContext = {
      venues: [pizza, venue2],
      selectedVenue: pizza,
      selectedVenueId: "v-1",
      isMultiVenue: true,
    };
    mocks.updateGroup.mockRejectedValueOnce(new Error("offline"));
    const { rerender } = render(<VenueGroupSettingsCard />);
    const chosen = () => screen.getByTestId("venue-group-active-badge").parentElement;
    const pick = async (name: string) => {
      await user.click(screen.getByLabelText("Active venue group"));
      await user.click(await screen.findByRole("option", { name }));
      expect(chosen()).toHaveTextContent(name);
    };
    await pick("Bistro Group");
    await pick("Pizza Group");
    await user.click(screen.getByTestId("venue-group-save-button"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    mocks.venueContext = { ...mocks.venueContext, selectedVenue: venue2, selectedVenueId: "v-2" };
    rerender(<VenueGroupSettingsCard />);

    expect(chosen()).toHaveTextContent("Bistro Group");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves the venue switched to alone when a new group's link fails late", async () => {
    const user = userEvent.setup();
    const created: VenueGroup = { ...group1, id: "g-9", name: "Late Group", slug: "late" };
    mocks.groups = [group1];
    mocks.venueContext = {
      venues: [venue1, venue2],
      selectedVenue: venue1,
      selectedVenueId: "v-1",
      isMultiVenue: true,
    };
    let finish = (_group: VenueGroup) => {};
    mocks.createGroup.mockReturnValueOnce(
      new Promise<VenueGroup>((resolve) => {
        finish = resolve;
      })
    );
    mocks.updateVenue.mockRejectedValueOnce(new Error("offline"));
    const { rerender } = render(<VenueGroupSettingsCard />);
    await user.type(screen.getByLabelText("Group name"), "Late Group");
    await user.click(screen.getByTestId("venue-group-create-button"));

    mocks.venueContext = { ...mocks.venueContext, selectedVenue: venue2, selectedVenueId: "v-2" };
    rerender(<VenueGroupSettingsCard />);
    await act(async () => finish(created));

    expect(screen.getByTestId("venue-group-active-badge").parentElement).toHaveTextContent(
      "Bistro Group"
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the letters of an accented name in the slug", async () => {
    const user = userEvent.setup();
    render(<VenueGroupSettingsCard />);
    await user.click(screen.getByTestId("venue-group-expand-button"));

    await user.type(screen.getByLabelText("Group name"), "Café Olé & Père");

    expect(screen.getByLabelText("Group slug")).toHaveValue("cafe-ole-pere");
  });

  it("validates overflowWindowMinutes bounds and saves group settings", async () => {
    const user = userEvent.setup();
    mocks.venueContext = {
      venues: [venue1, venue2],
      selectedVenue: venue2,
      selectedVenueId: "v-2",
      isMultiVenue: true,
    };
    mocks.groups = [group1];
    mocks.updateGroup.mockResolvedValueOnce(group1);

    render(<VenueGroupSettingsCard />);

    const windowInput = screen.getByLabelText("Overflow window (minutes)");
    fireEvent.change(windowInput, { target: { value: "300" } });
    await user.click(screen.getByTestId("venue-group-save-button"));

    expect(screen.getByText("Enter a whole number between 5 and 240 minutes.")).toBeInTheDocument();
    expect(mocks.updateGroup).not.toHaveBeenCalled();

    fireEvent.change(windowInput, { target: { value: "60" } });
    await user.click(screen.getByLabelText("Enable cross-venue guest recognition"));
    await user.click(screen.getByTestId("venue-group-save-button"));

    await waitFor(() => {
      expect(mocks.updateGroup).toHaveBeenCalledWith({
        id: "g-1",
        data: {
          settings: {
            crossVenueOverflowEnabled: true,
            overflowWindowMinutes: 60,
            crossVenueRecognitionEnabled: true,
          },
        },
      });
    });
  });

  it("allows owners to link and unlink venues, and hides link buttons for non-owner managers", async () => {
    const user = userEvent.setup();
    mocks.venueContext = {
      venues: [venue1, venue2],
      selectedVenue: venue2,
      selectedVenueId: "v-2",
      isMultiVenue: true,
    };
    mocks.groups = [group1];
    mocks.updateVenue.mockResolvedValue(venue1);

    const { rerender } = render(<VenueGroupSettingsCard />);

    await user.click(screen.getByTestId("venue-group-toggle-v-1"));
    await waitFor(() => {
      expect(mocks.updateVenue).toHaveBeenCalledWith({
        venueId: "v-1",
        data: { venueGroupId: "g-1" },
      });
    });

    await user.click(screen.getByTestId("venue-group-toggle-v-2"));
    await waitFor(() => {
      expect(mocks.updateVenue).toHaveBeenCalledWith({
        venueId: "v-2",
        data: { venueGroupId: null },
      });
    });

    mocks.team = { viewerRole: "manager", viewerCanChangeOwners: false };
    rerender(<VenueGroupSettingsCard />);

    expect(screen.queryByTestId("venue-group-toggle-v-1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("venue-group-create-button")).not.toBeInTheDocument();
    expect(screen.getByTestId("venue-group-save-button")).toBeInTheDocument();
  });
});
