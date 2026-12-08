import { StrictMode } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { RouterProvider, createMemoryRouter } from "react-router";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { AvailabilityConfigState, DateRule } from "@mbe/types";

vi.mock("../../hooks/useIsManager.js", () => ({ useIsManager: () => true }));
vi.mock("../../hooks/useSectionNames.js", () => ({ useSectionNames: () => new Map() }));
vi.mock("../../hooks/useAvailability.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSaveAvailabilityConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRevertAvailabilityChange: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../../hooks/useClosures.js", () => ({
  useClosureSummaries: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useClosureCallList: () => ({ data: [], isLoading: false, error: null }),
  useRetryClosureRefunds: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReopenClosure: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useClosureImpact: () => ({ data: undefined, isLoading: true, error: null, refetch: vi.fn() }),
  useClosureImpacts: () => ({ data: undefined, isLoading: false, error: null, refetch: vi.fn() }),
  useCreateClosure: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateClosures: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePreviewClosureImpact: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => ({ user: { id: "auth0|me" } }) }));
vi.mock("./AvailabilityGuestPreview.js", () => ({ AvailabilityGuestPreview: () => null }));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

import { isEditorOpen } from "./editor-open.js";
import { SpecialHoursEditDrawer } from "./SpecialHoursEditDrawer.js";
import {
  EARLY_DINNER,
  FIXTURE_DATE,
  FIXTURE_TIMEZONE,
  fixtureConfig,
} from "./resolved-day-fixtures.js";

describe("SpecialHoursEditDrawer", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  it("makes Copy wait as soon as its editor is open, like the calendar's drawer", () => {
    const state: AvailabilityConfigState = {
      config: fixtureConfig(EARLY_DINNER),
      version: 4,
      source: "rows",
    };
    render(
      <ToastProvider>
        <main>
          <SpecialHoursEditDrawer
            venueId="venue-1"
            state={state}
            timezone={FIXTURE_TIMEZONE}
            today="2026-10-28"
            date={FIXTURE_DATE}
            onStale={vi.fn()}
            onClose={vi.fn()}
          />
        </main>
      </ToastProvider>
    );
    const copy = () => screen.getByRole("button", { name: "Copy hours…" });
    expect(copy()).not.toHaveAttribute("aria-disabled");
    fireEvent.click(screen.getAllByRole("button", { name: /^Edit (Lunch|Dinner)/ })[0]!);
    expect(copy()).toHaveAttribute("aria-disabled", "true");
  });

  // main.tsx renders under StrictMode, whose extra effect cleanup must not drop the mark.
  it("holds the editor-open mark from a startEditing open until it closes, in StrictMode", () => {
    const state: AvailabilityConfigState = {
      config: fixtureConfig(EARLY_DINNER),
      version: 4,
      source: "rows",
    };
    const { unmount } = render(
      <StrictMode>
        <ToastProvider>
          <main>
            <SpecialHoursEditDrawer
              venueId="venue-1"
              state={state}
              timezone={FIXTURE_TIMEZONE}
              today="2026-10-28"
              date={FIXTURE_DATE}
              startEditing
              onStale={vi.fn()}
              onClose={vi.fn()}
            />
          </main>
        </ToastProvider>
      </StrictMode>
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy hours…" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(isEditorOpen()).toBe(true);
    unmount();
    expect(isEditorOpen()).toBe(false);
  });

  it("names a section closure on the same date by its section", () => {
    const section = {
      id: "bar",
      kind: "closure",
      targetKind: "tables",
      sectionId: "sec-bar",
      tableIds: ["t1"],
      startsOn: FIXTURE_DATE,
      endsOn: FIXTURE_DATE,
    } as DateRule;
    const state: AvailabilityConfigState = {
      config: fixtureConfig(EARLY_DINNER, section),
      version: 4,
      source: "rows",
    };
    render(
      <ToastProvider>
        <main>
          <SpecialHoursEditDrawer
            venueId="venue-1"
            state={state}
            timezone={FIXTURE_TIMEZONE}
            today="2026-10-28"
            date={FIXTURE_DATE}
            sectionNames={new Map([["sec-bar", "Bar"]])}
            onStale={vi.fn()}
            onClose={vi.fn()}
          />
        </main>
      </ToastProvider>
    );
    expect(screen.getByText("Bar closed")).toBeInTheDocument();
  });

  describe("leaving the page", () => {
    function renderRouted() {
      const state: AvailabilityConfigState = {
        config: fixtureConfig(EARLY_DINNER),
        version: 4,
        source: "rows",
      };
      const router = createMemoryRouter(
        [
          { path: "/availability", element: <p>Availability hub</p> },
          {
            path: "/availability/special-dates",
            element: (
              <ToastProvider>
                <main>
                  <SpecialHoursEditDrawer
                    venueId="venue-1"
                    state={state}
                    timezone={FIXTURE_TIMEZONE}
                    today="2026-10-28"
                    date={FIXTURE_DATE}
                    onStale={vi.fn()}
                    onClose={vi.fn()}
                  />
                </main>
              </ToastProvider>
            ),
          },
        ],
        { initialEntries: ["/availability", "/availability/special-dates"], initialIndex: 1 }
      );
      render(<RouterProvider router={router} />);
      return router;
    }

    const openRow = () =>
      fireEvent.click(screen.getAllByRole("button", { name: /^Edit (Lunch|Dinner)/ })[0]!);
    const makeDraft = () => {
      openRow();
      fireEvent.click(screen.getAllByRole("button", { name: /^Remove (Lunch|Dinner)/ })[0]!);
    };
    const closeTab = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    it("asks before Back throws away an unsaved draft", async () => {
      const router = renderRouted();
      makeDraft();
      await act(() => router.navigate(-1));
      expect(screen.getByRole("alertdialog")).toHaveTextContent(
        "All unsaved changes on this page will be lost."
      );
      expect(router.state.location.pathname).toBe("/availability/special-dates");
    });

    it("keeps the draft on Keep editing and leaves on Discard", async () => {
      const router = renderRouted();
      makeDraft();
      await act(() => router.navigate(-1));
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(router.state.location.pathname).toBe("/availability/special-dates");
      await act(() => router.navigate(-1));
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      });
      expect(screen.getByText("Availability hub")).toBeInTheDocument();
    });

    it("has the browser ask before the tab closes on an unsaved draft", () => {
      renderRouted();
      expect(closeTab()).toBe(false);
      makeDraft();
      expect(closeTab()).toBe(true);
    });

    // Copy's "Every week…" opens a drawer with a blocker of its own, which would shadow this one.
    it("keeps Copy from opening a second draft over an unsaved one", async () => {
      const router = renderRouted();
      makeDraft();
      const copy = screen.getByRole("button", { name: "Copy hours…" });
      fireEvent.click(copy);
      expect(screen.queryByRole("dialog", { name: /^Copy / })).not.toBeInTheDocument();
      expect(copy).toHaveAccessibleDescription(/\S/);
      await act(() => router.navigate(-1));
      expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
      expect(router.state.location.pathname).toBe("/availability/special-dates");
    });

    it("lets an editor with no edits go without asking", async () => {
      const router = renderRouted();
      openRow();
      expect(closeTab()).toBe(false);
      await act(() => router.navigate(-1));
      expect(screen.getByText("Availability hub")).toBeInTheDocument();
    });
  });
});
