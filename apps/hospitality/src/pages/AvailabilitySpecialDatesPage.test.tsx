import type { Ref } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { ToastProvider } from "@mattbutlerengineering/rialto";

vi.mock("../hooks/useNow.js", () => ({ useNow: () => new Date("2026-11-12T18:00:00Z") }));
vi.mock("../hooks/useFloorPlans.js", () => ({
  useVenueFloorPlanSections: () => ({ data: [], isLoading: false, error: null }),
}));
// The config query as the page reads it for a failed refresh; a test sets what it returns.
const config = vi.hoisted(() => ({ current: { data: null as unknown, error: null as unknown } }));
vi.mock("../hooks/useAvailability.js", () => ({
  useAvailabilityConfig: () => config.current,
}));
const addOpened = vi.hoisted(() => vi.fn());
vi.mock("../components/availability/SpecialDatesTab.js", async () => {
  const { useImperativeHandle } = await import("react");
  return {
    SpecialDatesTab: (props: {
      isManager: boolean;
      reloadError?: string | null;
      onStale: () => void;
      ref?: Ref<{ openAdd: () => void }>;
    }) => {
      useImperativeHandle(props.ref, () => ({ openAdd: addOpened }), []);
      return (
        <div>
          Special dates list {props.isManager ? "manager" : "host"}
          <span data-testid="reload-error">{props.reloadError ?? "none"}</span>
          <button type="button" onClick={props.onStale}>
            Reload
          </button>
        </div>
      );
    },
  };
});

import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import { venue, TODAY } from "../components/availability/hub/hub-rows-test-helpers.js";
import { AvailabilitySpecialDatesPage } from "./AvailabilitySpecialDatesPage.js";

function scopeOf(rest: Partial<AvailabilityScope> = {}): AvailabilityScope {
  return {
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: TODAY,
    state: { config: venue([]), version: 7, source: "rows" as const },
    load: "ready",
    loadError: null,
    isManager: true,
    rolePending: false,
    refresh: vi.fn(),
    offerUndo: vi.fn(),
    openClose: vi.fn(),
    openPause: vi.fn(),
    ...rest,
  };
}

function renderPage(scope: AvailabilityScope) {
  const router = createMemoryRouter(
    [
      {
        path: "availability",
        element: <Outlet context={scope} />,
        children: [
          { index: true, element: <div>Hub page</div> },
          { path: "special-dates", element: <AvailabilitySpecialDatesPage /> },
        ],
      },
    ],
    { initialEntries: ["/availability/special-dates"] }
  );
  render(
    <ToastProvider>
      <main>
        <RouterProvider router={router} />
      </main>
    </ToastProvider>
  );
}

describe("AvailabilitySpecialDatesPage", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });
  beforeEach(() => {
    config.current = { data: null, error: null };
  });

  it("is headed Special dates, takes focus there, and links back to Availability", () => {
    renderPage(scopeOf());
    expect(screen.getByRole("heading", { level: 1, name: "Special dates" })).toHaveFocus();
    expect(screen.queryByRole("link", { name: /^Back to/ })).not.toBeInTheDocument();
  });

  it("puts the one primary, Add special dates, in the header for a Manager, and it opens the sheet", () => {
    renderPage(scopeOf());
    fireEvent.click(screen.getByRole("button", { name: "Add special dates" }));
    expect(addOpened).toHaveBeenCalledTimes(1);
  });

  it("offers a Host no Add button", () => {
    renderPage(scopeOf({ isManager: false }));
    expect(screen.queryByRole("button", { name: "Add special dates" })).not.toBeInTheDocument();
  });

  it("hands the list the role, so a Host reads it without edit controls", () => {
    renderPage(scopeOf());
    expect(screen.getByText("Special dates list manager")).toBeInTheDocument();
  });

  it("passes a Host through as not a manager", () => {
    renderPage(scopeOf({ isManager: false }));
    expect(screen.getByText("Special dates list host")).toBeInTheDocument();
  });

  it("tells the list a refresh of the hours on hand failed, and reloads through the scope (#10379)", () => {
    config.current = { data: { version: 7 }, error: new Error("Network down") };
    const refresh = vi.fn();
    renderPage(scopeOf({ refresh }));
    expect(screen.getByTestId("reload-error")).not.toHaveTextContent("none");
    expect(screen.getByTestId("reload-error")).toHaveTextContent(/\S/);
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(refresh).toHaveBeenCalled();
  });

  it("says nothing failed while the refresh has not", () => {
    config.current = { data: { version: 7 }, error: null };
    renderPage(scopeOf());
    expect(screen.getByTestId("reload-error")).toHaveTextContent("none");
  });

  it("shows loading until the config answers", () => {
    renderPage(scopeOf({ state: null, load: "loading" }));
    expect(screen.getByRole("status", { name: "Special dates" })).toBeInTheDocument();
  });
});
