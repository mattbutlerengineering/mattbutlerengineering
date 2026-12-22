import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { Dialog, ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState } from "@mbe/types";
import { venue } from "../components/availability/hub/hub-rows-test-helpers.js";
import type { VenueReadiness } from "../hooks/useVenueReadiness.js";
import { AvailabilityHubPage } from "./AvailabilityHubPage.js";
import { AvailabilityLayout } from "./AvailabilityLayout.js";
import { apiWrapper, resetFakeApi } from "../components/availability/closure-api-test-helpers.js";

// The production arrival that mounts a modal dialog together with the hub: the layout hosts the
// Close dialog from `?close=`, and the hub is the index route under it (main.tsx). The hub's
// heading focus passes UNLESS_COVERED, so it must not pull focus from that dialog (#10347).

const venueCtx = vi.hoisted(() => ({
  selectedVenueId: "venue-1",
  selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", settings: {} },
}));
const config = vi.hoisted(() => ({ data: undefined as unknown }));
const NOW = vi.hoisted(() => new Date("2026-11-12T18:00:00Z"));
const OPERATIONAL: VenueReadiness = {
  status: "operational",
  completedSteps: ["onboarding", "operating-hours", "floor-plan"],
  nextStep: null,
  progress: 100,
};

vi.mock("../hooks/useApiClient.js", async () => {
  const { fakeApi } = await import("../components/availability/closure-api-test-helpers.js");
  return { useApiClient: () => fakeApi };
});
vi.mock("../contexts/VenueContext.js", () => ({ useVenue: () => venueCtx }));
vi.mock("../hooks/useNow.js", () => ({ useNow: () => NOW }));
vi.mock("../hooks/useVenueReadiness.js", () => ({ useVenueReadiness: () => OPERATIONAL }));
vi.mock("../hooks/useIsManager.js", () => ({
  useManagerAccess: () => ({ isManager: true, isPending: false }),
}));
vi.mock("../hooks/useFloorPlans.js", () => ({
  useFloorPlans: () => ({ data: undefined }),
  useVenueFloorPlanSections: () => ({ data: [{ id: "sec-patio", name: "Patio" }] }),
}));
vi.mock("../hooks/useAvailabilityV2.js", () => ({
  useAvailabilityConfigV2: () => ({ data: config.data, error: null, refetch: vi.fn() }),
  useSaveAvailabilityConfigV2: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../hooks/useAvailability.js", () => ({
  useAvailabilityConfig: () => ({ data: config.data, error: null, refetch: vi.fn() }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSaveAvailabilityConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../hooks/useAvailabilityUndo.js", () => ({ useAvailabilityUndo: () => vi.fn() }));
vi.mock("../hooks/useHolidayDecisions.js", () => ({ useHolidayDecisions: () => ({ data: [] }) }));
vi.mock("../components/availability/use-holidays.js", () => ({ useHolidayCountry: () => null }));
vi.mock("../components/availability/TodayLine.js", () => ({ TodayLine: () => <p /> }));
// The real dialog is rialto's `Dialog`, a modal with its own focus trap; its form has its own suite.
vi.mock("../components/availability/CloseDialog.js", () => ({
  CloseDialog: ({ onClose }: { onClose: () => void }) => (
    <Dialog open onClose={onClose} title="Close stub">
      <button type="button">Close field</button>
    </Dialog>
  ),
}));

function renderArrival(url: string) {
  const router = createMemoryRouter(
    [
      { path: "setup", element: <div>Setup</div> },
      {
        path: "availability",
        element: <AvailabilityLayout />,
        children: [{ index: true, element: <AvailabilityHubPage /> }],
      },
    ],
    { initialEntries: ["/setup", url], initialIndex: 1 }
  );
  render(
    <ToastProvider>
      <main>
        <RouterProvider router={router} />
      </main>
    </ToastProvider>,
    { wrapper: apiWrapper() }
  );
}

beforeEach(resetFakeApi);

describe("Availability hub: arriving at an address that opens a dialog over it", () => {
  beforeEach(() => {
    config.data = { config: venue(), version: 1, source: "rows" } as AvailabilityConfigState;
  });

  async function expectFocusInDialogNotHeading() {
    const dialog = await screen.findByRole("dialog", { name: "Close stub" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const heading = screen.getByRole("heading", { level: 1, name: "Availability" });
    await vi.waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    expect(heading).not.toHaveFocus();
  }

  it("leaves focus inside the Close dialog opened by ?close=venue, not on the hub heading", async () => {
    renderArrival("/availability?close=venue");
    await expectFocusInDialogNotHeading();
  });

  // Once the dialog's chunk has loaded (the Manager closed something earlier this session), the
  // dialog mounts in the same commit as the hub, so the hub's heading request lands on a covered
  // target: the case the guard exists for.
  it("does the same when the dialog's chunk is already loaded and it mounts with the hub", async () => {
    renderArrival("/availability?close=venue");
    await screen.findByRole("dialog", { name: "Close stub" });
    cleanup();
    renderArrival("/availability?close=venue");
    await expectFocusInDialogNotHeading();
  });
});
