import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as Rialto from "@mattbutlerengineering/rialto";

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  mutateAsync: vi.fn(),
  refetch: vi.fn(),
  error: null as Error | null,
  settings: {
    venueId: "v-1",
    timeUpgradeMode: "ACTIVE" as "DISABLED" | "OBSERVATION" | "ACTIVE",
    canManage: true,
    canPause: true,
    activeAuthorizations: 3,
    pendingNotifications: 1,
    failedNotifications: 0,
    updatedAt: "2026-07-10T18:00:00.000Z",
  },
}));

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "v-1" }),
}));

vi.mock("../../hooks/useTimeUpgrades.js", () => ({
  useVenueTimeUpgradeSettings: () => ({
    data: mocks.settings,
    isLoading: false,
    error: mocks.error,
    refetch: mocks.refetch,
  }),
  useSetVenueTimeUpgradeMode: () => ({
    mutateAsync: mocks.mutateAsync,
    isPending: false,
  }),
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => {
  const actual = await importOriginal<typeof Rialto>();
  return { ...actual, useToast: () => ({ toast: mocks.toast }) };
});

import { TimeUpgradeModeCard } from "./TimeUpgradeModeCard.js";

describe("TimeUpgradeModeCard (#13124)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.error = null;
    mocks.settings = {
      venueId: "v-1",
      timeUpgradeMode: "ACTIVE",
      canManage: true,
      canPause: true,
      activeAuthorizations: 3,
      pendingNotifications: 1,
      failedNotifications: 0,
      updatedAt: "2026-07-10T18:00:00.000Z",
    };
  });

  it("keeps the mode on screen when a later refresh fails (#14862)", () => {
    mocks.error = new Error("offline");

    render(<TimeUpgradeModeCard />);

    expect(screen.getByTestId("time-upgrade-mode-badge")).toHaveTextContent("Pilot active");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't refresh");
  });

  it("shows active mode, counts, and pause button for managers", async () => {
    const user = userEvent.setup();
    mocks.mutateAsync.mockResolvedValue({ ...mocks.settings, timeUpgradeMode: "DISABLED" });

    render(<TimeUpgradeModeCard />);

    expect(screen.getByTestId("time-upgrade-mode-badge")).toHaveTextContent("Pilot active");
    expect(screen.getByText("3 active opt-ins")).toBeInTheDocument();
    expect(screen.getByText("1 notices pending")).toBeInTheDocument();

    await user.click(screen.getByTestId("time-upgrade-pause-button"));

    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({ venueId: "v-1", mode: "DISABLED" });
    });
  });

  it("shows read-only state for hosts without pause permission", () => {
    mocks.settings = {
      ...mocks.settings,
      canManage: false,
      canPause: false,
    };

    render(<TimeUpgradeModeCard />);

    expect(screen.queryByTestId("time-upgrade-pause-button")).not.toBeInTheDocument();
    expect(screen.getByTestId("time-upgrade-readonly-hint")).toBeInTheDocument();
  });

  it("allows emergency-close hosts to pause without exposing mode selector", async () => {
    const user = userEvent.setup();
    mocks.settings = {
      ...mocks.settings,
      canManage: false,
      canPause: true,
    };
    mocks.mutateAsync.mockResolvedValue({ ...mocks.settings, timeUpgradeMode: "DISABLED" });

    render(<TimeUpgradeModeCard />);

    expect(screen.queryByLabelText("Venue mode")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("time-upgrade-pause-button"));

    await waitFor(() => {
      expect(mocks.mutateAsync).toHaveBeenCalledWith({ venueId: "v-1", mode: "DISABLED" });
    });
  });
});
