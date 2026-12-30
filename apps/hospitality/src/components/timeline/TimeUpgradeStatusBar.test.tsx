import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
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
    isLoading: false,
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

  it("opens drawer showing empty state when no changes exist", async () => {
    const user = userEvent.setup();
    renderBar();

    await user.click(screen.getByTestId("time-upgrade-changes-trigger"));
    expect(screen.getByText("No time-upgrade changes")).toBeInTheDocument();
  });
});
