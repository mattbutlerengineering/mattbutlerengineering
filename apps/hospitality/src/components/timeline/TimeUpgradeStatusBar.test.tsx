import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as Rialto from "@mattbutlerengineering/rialto";

const mocks = vi.hoisted(() => ({
  toast: vi.fn(),
  mutateAsync: vi.fn(),
  refetchSettings: vi.fn(),
  refetchChanges: vi.fn(),
  settings: null as null | {
    venueId: string;
    timeUpgradeMode: "DISABLED" | "OBSERVATION" | "ACTIVE";
    canManage: boolean;
    canPause: boolean;
    activeAuthorizations: number;
    pendingNotifications: number;
    failedNotifications: number;
    updatedAt: string;
  },
  settingsError: null as Error | null,
  changes: [] as Array<Record<string, unknown>> | undefined,
  changesError: null as Error | null,
  changesIsLoading: false,
}));

vi.mock("../../hooks/useSSESync.js", () => ({
  useSSEEventListener: () => undefined,
}));

vi.mock("../../hooks/useTimeUpgrades.js", () => ({
  TIME_UPGRADE_CHANGES_QUERY_KEY: "timeUpgradeChanges",
  TIME_UPGRADE_SETTINGS_QUERY_KEY: "timeUpgradeSettings",
  useVenueTimeUpgradeSettings: () => ({
    data: mocks.settings,
    isLoading: false,
    error: mocks.settingsError,
    refetch: mocks.refetchSettings,
  }),
  useVenueTimeUpgradeChanges: () => ({
    data: mocks.changes,
    isLoading: mocks.changesIsLoading,
    error: mocks.changesError,
    refetch: mocks.refetchChanges,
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

import { TimeUpgradeStatusBar } from "./TimeUpgradeStatusBar.js";

function renderBar(venueId: string | null = "v-1") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TimeUpgradeStatusBar
        venueId={venueId}
        date="2026-07-10"
        reservations={[
          { id: "res-1", guestName: "Dana Reyes" } as never,
          { id: "res-2", guestName: "Ana Ruiz" } as never,
        ]}
        tables={[{ id: "tbl-orig", name: "T1" } as never, { id: "tbl-early", name: "T2" } as never]}
        onSelectReservation={vi.fn()}
      />
    </QueryClientProvider>
  );
}

describe("TimeUpgradeStatusBar (#13124)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settingsError = null;
    mocks.changes = [];
    mocks.changesError = null;
    mocks.changesIsLoading = false;
    mocks.settings = {
      venueId: "v-1",
      timeUpgradeMode: "ACTIVE",
      canManage: true,
      canPause: true,
      activeAuthorizations: 1,
      pendingNotifications: 0,
      failedNotifications: 0,
      updatedAt: "2026-07-10T18:00:00.000Z",
    };
  });

  it("renders retry banner instead of null when settings fail to load", async () => {
    const user = userEvent.setup();
    mocks.settings = null;
    mocks.settingsError = new Error("Network down");

    renderBar();

    expect(screen.getByTestId("time-upgrade-status-bar-error")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(mocks.refetchSettings).toHaveBeenCalledTimes(1);
  });

  it("keeps the bar on screen when a later refresh fails (#14862)", () => {
    mocks.settingsError = new Error("Network down");

    renderBar();

    expect(screen.getByTestId("time-upgrade-status-bar")).toBeInTheDocument();
    expect(screen.queryByTestId("time-upgrade-status-bar-error")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't refresh");
  });

  it("shows pause error scoped to the venue and clears it when switching venues", async () => {
    const user = userEvent.setup();
    mocks.mutateAsync.mockRejectedValueOnce(new Error("Pause refused"));

    const { rerender } = renderBar("v-1");
    await user.click(screen.getByTestId("timeline-time-upgrade-pause"));

    expect(await screen.findByRole("alert")).toBeInTheDocument();

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rerender(
      <QueryClientProvider client={qc}>
        <TimeUpgradeStatusBar
          venueId="v-2"
          date="2026-07-10"
          tables={[]}
          reservations={[]}
          onSelectReservation={vi.fn()}
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("says the moved bookings could not be loaded instead of counting 0 (#14464)", () => {
    mocks.changes = undefined;
    mocks.changesError = new Error("Network down");
    renderBar();
    const bar = screen.getByTestId("time-upgrade-status-bar");
    expect(bar).not.toHaveTextContent("0 moved");
    expect(bar).toHaveTextContent("Unable to load time-upgrade changes");
    expect(screen.getByRole("button", { name: "View changes" })).toBeEnabled();
  });

  it("counts 0 moved when the read finds none", () => {
    renderBar();
    expect(screen.getByTestId("time-upgrade-status-bar")).toHaveTextContent("0 moved");
  });

  it("shows while time upgrades are off only if something is left to see", () => {
    mocks.settings = { ...mocks.settings!, timeUpgradeMode: "DISABLED", activeAuthorizations: 0 };
    const { unmount } = renderBar();
    expect(screen.queryByTestId("time-upgrade-status-bar")).toBeNull();
    unmount();

    mocks.settings = { ...mocks.settings!, failedNotifications: 1 };
    const failed = renderBar();
    expect(screen.getByTestId("time-upgrade-status-bar")).toBeInTheDocument();
    failed.unmount();

    mocks.settings = { ...mocks.settings!, failedNotifications: 0 };
    mocks.changesError = new Error("down");
    const unread = renderBar();
    expect(screen.getByTestId("time-upgrade-status-bar")).toBeInTheDocument();
    unread.unmount();

    mocks.changesError = null;
    mocks.changes = [{ authorizationId: "auth-1", status: "CONSUMED", consistent: true }];
    renderBar();
    expect(screen.getByTestId("time-upgrade-status-bar")).toHaveTextContent("1 moved");
  });

  it("stays, with focus on its other button, after a pause leaves nothing to see", async () => {
    const user = userEvent.setup();
    mocks.settings = { ...mocks.settings!, activeAuthorizations: 0 };
    mocks.mutateAsync.mockImplementationOnce(async () => {
      mocks.settings = { ...mocks.settings!, timeUpgradeMode: "DISABLED" };
    });
    renderBar();
    await user.click(screen.getByTestId("timeline-time-upgrade-pause"));

    await waitFor(() => expect(screen.getByTestId("time-upgrade-changes-trigger")).toHaveFocus());
    expect(screen.queryByTestId("timeline-time-upgrade-pause")).toBeNull();
  });

  it("opens drawer showing empty state when no changes exist", async () => {
    const user = userEvent.setup();
    renderBar();

    await user.click(screen.getByTestId("time-upgrade-changes-trigger"));
    expect(screen.getByText("No time-upgrade changes")).toBeInTheDocument();
  });

  it("shows a loading state in the drawer instead of going blank while changes refetch (#15428)", async () => {
    const user = userEvent.setup();
    mocks.changes = undefined;
    mocks.changesIsLoading = true;
    renderBar();

    await user.click(screen.getByTestId("time-upgrade-changes-trigger"));

    const drawer = screen.getByRole("dialog");
    expect(within(drawer).getByRole("status")).toBeInTheDocument();
    expect(within(drawer).queryByText("No time-upgrade changes")).not.toBeInTheDocument();
    expect(within(drawer).queryByTestId("time-upgrade-changes-list")).not.toBeInTheDocument();
  });

  it("names each guest, and says why an opt-in ended in words (#15090)", async () => {
    const user = userEvent.setup();
    const change = (id: number, overrides: Record<string, unknown>) => ({
      authorizationId: `auth-${id}`,
      reservationId: `res-${id}`,
      originalStartTime: "2026-07-10T23:00:00.000Z",
      currentStartTime: "2026-07-10T23:00:00.000Z",
      targetStartTime: "2026-07-10T22:00:00.000Z",
      originalTableId: null,
      currentTableId: "tbl-early",
      partySize: 4,
      status: "EXPIRED",
      reason: "time_upgrade_expired",
      consistent: true,
      notification: null,
      ...overrides,
    });
    mocks.changes = [
      change(1, { detailReason: "manual_edit" }),
      change(2, {
        status: "WITHDRAWN",
        reason: "time_upgrade_withdrawn",
        detailReason: "Guest called",
      }),
    ];
    renderBar();
    await user.click(screen.getByTestId("time-upgrade-changes-trigger"));

    const drawer = screen.getByRole("dialog");
    expect(within(drawer).getByText("Dana Reyes")).toBeInTheDocument();
    expect(within(drawer).getByText("Ana Ruiz")).toBeInTheDocument();
    expect(drawer).toHaveTextContent("Reason: staff changed the booking");
    expect(drawer).toHaveTextContent("Reason: Guest called");
    expect(drawer).not.toHaveTextContent("manual_edit");
    expect(
      within(drawer).getByRole("button", { name: "Open reservation for Dana Reyes" })
    ).toBeInTheDocument();
  });

  it("counts a single failed notice as one (#15090)", () => {
    mocks.settings = { ...mocks.settings!, failedNotifications: 1 };
    renderBar();
    expect(screen.getByText("1 notice failed")).toBeInTheDocument();
  });
});
