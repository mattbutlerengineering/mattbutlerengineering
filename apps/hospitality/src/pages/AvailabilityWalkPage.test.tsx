import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from "react-router";
import { axe } from "vitest-axe";
import type { WalkResult } from "@mbe/types";
import { venue } from "../components/availability/hub/hub-rows-test-helpers.js";
import {
  AVAILABLE_WALK,
  BLOCKED_WALK,
  PACING_WALK,
} from "../components/availability/walk-test-fixtures.js";

const walk = vi.hoisted(() => ({
  value: {
    data: undefined as unknown,
    isLoading: false,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  params: vi.fn(),
}));
const scene = vi.hoisted(() => {
  const setStep = vi.fn();
  const dispose = vi.fn();
  return { setStep, dispose, start: vi.fn(() => ({ setStep, dispose })) };
});

vi.mock("../hooks/useWalkRequest.js", () => ({
  useWalkRequest: (params: unknown) => {
    walk.params(params);
    return walk.value;
  },
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

vi.mock("../components/availability/passage/passage-scene.js", () => ({
  startPassageScene: scene.start,
}));

import type { AvailabilityScope } from "../hooks/useAvailabilityScope.js";
import {
  testScope,
  type ScopeFields,
} from "../components/availability/availability-scope-test-helpers.js";
import { AvailabilityWalkPage } from "./AvailabilityWalkPage.js";

function scopeOf(rest: Partial<ScopeFields> = {}): AvailabilityScope {
  return testScope({
    venueId: "venue-1",
    timezone: "America/Los_Angeles",
    today: "2026-11-27",
    state: { config: venue(), version: 1, source: "rows" as const },
    load: "ready",
    loadError: null,
    isManager: true,
    rolePending: false,
    refresh: vi.fn(),
    offerUndo: vi.fn(),
    openClose: vi.fn(),
    openPause: vi.fn(),
    ...rest,
  });
}

function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{`${pathname}${search}`}</output>;
}

const ENTRY = "/availability/explain/walk?date=2026-12-04&time=19:00&partySize=2&channel=online";

function renderPage(entry = ENTRY, scope = scopeOf()) {
  const router = createMemoryRouter(
    [
      {
        path: "availability",
        element: (
          <>
            <Outlet context={scope} />
            <Where />
          </>
        ),
        children: [
          { path: "explain", element: <AvailabilityWalkPage /> },
          { path: "explain/walk", element: <AvailabilityWalkPage /> },
        ],
      },
    ],
    { initialEntries: [entry] }
  );
  const rendered = render(
    <main>
      <RouterProvider router={router} />
    </main>
  );
  return { ...rendered, router };
}

const serve = (data: WalkResult) => {
  walk.value = { data, isLoading: false, error: null, refetch: vi.fn() };
};

const panel = () => screen.getByRole("region", { name: /^Gate \d of 8/ });

describe("AvailabilityWalkPage", () => {
  beforeEach(() => {
    walk.params.mockClear();
    serve(BLOCKED_WALK);
  });

  it("reads the whole request from the address, with one h1", () => {
    renderPage();
    expect(walk.params).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-12-04",
      time: "19:00",
      partySize: 2,
      channel: "online",
    });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("defaults to today, 7:00 PM, a party of 2, online", () => {
    renderPage("/availability/explain/walk");
    expect(walk.params).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-11-27",
      time: "19:00",
      partySize: 2,
      channel: "online",
    });
  });

  it("writes a changed input back to the address and keeps the rest", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "Phone" }));
    expect(screen.getByTestId("where")).toHaveTextContent(
      "/availability/explain?date=2026-12-04&partySize=2&time=19:00&channel=phone"
    );
  });

  describe("a time after midnight, which belongs to the night before", () => {
    const LATE = "/availability/explain/walk?date=2026-12-04&partySize=2&time=24:30";

    it("shows the time, and that it is the next day", () => {
      renderPage(LATE);
      expect(screen.getByRole("combobox", { name: "Time" })).toHaveValue("12:30 AM");
      expect(screen.getByText("12:30 AM (next day)")).toBeInTheDocument();
    });

    it.each([
      ["another time that night", "1:00 AM", "25:00"],
      ["a time that evening", "8:00 PM", "20:00"],
    ])("picks %s", async (_what, label, time) => {
      const user = userEvent.setup();
      renderPage(LATE);
      await user.click(screen.getByRole("combobox", { name: "Time" }));
      await user.click(screen.getByRole("option", { name: label }));
      expect(screen.getByTestId("where")).toHaveTextContent(
        `/availability/explain?date=2026-12-04&partySize=2&time=${time}`
      );
    });
  });

  it("answers in one sentence, then opens on the gate that decided it", () => {
    renderPage();
    expect(
      screen.getByText(
        "7:00 PM for a party of 2 is not bookable. It stopped at Blocks: a closure covers this time."
      )
    ).toBeInTheDocument();
    expect(
      within(panel()).getByRole("heading", { level: 2, name: "Gate 6 of 8: Blocks" })
    ).toBeVisible();
    expect(within(panel()).getByText("Stopped here")).toBeVisible();
    expect(within(panel()).getByText("blocked")).toBeVisible();
    expect(within(panel()).getByText("Tables")).toBeVisible();
    expect(within(panel()).getByRole("link", { name: "Edit closures" })).toHaveAttribute(
      "href",
      "/availability/blocks"
    );
  });

  it("steps through the gates with the arrow keys, Home and End", () => {
    renderPage();
    const step = screen.getByRole("button", { name: /Blocks/ });
    step.focus();
    fireEvent.keyDown(step, { key: "ArrowRight" });
    expect(within(panel()).getByRole("heading", { level: 2, name: /Gate 7 of 8/ })).toBeVisible();
    fireEvent.keyDown(step, { key: "ArrowLeft" });
    fireEvent.keyDown(step, { key: "ArrowUp" });
    expect(within(panel()).getByRole("heading", { level: 2, name: /Gate 5 of 8/ })).toBeVisible();
    fireEvent.keyDown(step, { key: "End" });
    expect(within(panel()).getByRole("heading", { level: 2, name: /Gate 8 of 8/ })).toBeVisible();
    fireEvent.keyDown(step, { key: "Home" });
    expect(within(panel()).getByRole("heading", { level: 2, name: /Gate 1 of 8/ })).toBeVisible();
    fireEvent.keyDown(step, { key: "ArrowLeft" });
    expect(within(panel()).getByRole("heading", { level: 2, name: /Gate 1 of 8/ })).toBeVisible();
  });

  it("steps with Previous and Next, and disables each at the end of the line", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Next gate" }));
    expect(within(panel()).getByRole("heading", { level: 2, name: /Gate 7 of 8/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next gate" }));
    expect(screen.getByRole("button", { name: "Next gate" })).toBeDisabled();
  });

  it("explains a gate that did not run and a gate never reached", () => {
    serve(AVAILABLE_WALK);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Guest access/ }));
    expect(within(panel()).getByText("Skipped")).toBeVisible();
    expect(
      within(panel()).getByText("Not checked in this walk, because it depends on a guest.")
    ).toBeVisible();
    expect(within(panel()).getByText("No screen edits this rule yet.")).toBeVisible();
  });

  it("shows a soft limit with its numbers and the screen that sets it", () => {
    serve(PACING_WALK);
    renderPage();
    expect(
      within(panel()).getByRole("heading", { level: 2, name: "Gate 8 of 8: Capacity" })
    ).toBeVisible();
    expect(within(panel()).getByText("Limit reached, needs an override")).toBeVisible();
    expect(within(panel()).getByRole("link", { name: "Edit booking rules" })).toHaveAttribute(
      "href",
      "/availability/booking-rules"
    );
  });

  it("works with no WebGL: the gates stay a flat list and the canvas is decorative", () => {
    expect("WebGLRenderingContext" in window).toBe(false);
    renderPage();
    expect(document.querySelector("canvas")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    expect(within(panel()).getByText(/Closure applies to/)).toBeVisible();
  });

  it("starts the Passage on the opening gate and follows the open gate", async () => {
    renderPage();
    await waitFor(() => expect(scene.start).toHaveBeenCalledTimes(1));
    expect(scene.start).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      expect.objectContaining({ step: { gate: 6, outcome: "refused", refusedAt: 6 } })
    );
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    await waitFor(() =>
      expect(scene.setStep).toHaveBeenCalledWith({ gate: 7, outcome: "refused", refusedAt: 6 })
    );
  });

  it("does not re-send the same gate to the Passage when the page re-renders", async () => {
    const { router } = renderPage();
    await waitFor(() => expect(scene.start).toHaveBeenCalledTimes(1));
    scene.setStep.mockClear();
    await act(async () => {
      await router.navigate(`${ENTRY}&unrelated=1`);
    });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toContain("unrelated=1"));
    expect(scene.setStep).not.toHaveBeenCalled();
  });

  it("gives a Host no link to a screen only a Manager can open", () => {
    serve(PACING_WALK);
    renderPage(undefined, scopeOf({ isManager: false }));
    expect(within(panel()).queryByRole("link", { name: "Edit booking rules" })).toBeNull();
  });

  it("marks only gates that passed as complete, never the stopped gate", () => {
    renderPage();
    const step = screen.getByRole("button", { name: /Blocks/ });
    fireEvent.keyDown(step, { key: "End" });
    const item = (name: RegExp) =>
      screen.getByRole("button", { name }).closest("[role='listitem']");
    expect(item(/Venue/)?.querySelector("svg")).not.toBeNull();
    expect(item(/Blocks/)?.querySelector("svg")).toBeNull();
    expect(item(/Capacity/)?.querySelector("svg")).toBeNull();
  });

  it("tells a Host a Manager-only setting needs a Manager", () => {
    serve(PACING_WALK);
    renderPage(undefined, scopeOf({ isManager: false }));
    expect(within(panel()).getByText("Only a Manager can change this setting.")).toBeVisible();
  });

  it("says when the date has passed", () => {
    renderPage(undefined, scopeOf({ today: "2026-12-10" }));
    expect(screen.getByText(/This date has passed/)).toBeVisible();
  });

  it("shows a loading state, then an actionable error with a retry", () => {
    walk.value = { data: undefined, isLoading: true, error: null, refetch: vi.fn() };
    const { unmount } = renderPage();
    expect(
      screen.getByRole("status", { name: "Walking the request through the gates" })
    ).toBeVisible();
    unmount();

    const refetch = vi.fn();
    walk.value = { data: undefined, isLoading: false, error: new Error("boom"), refetch };
    renderPage();
    expect(screen.getByText("Couldn't walk this request")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("has no axe violations", async () => {
    renderPage();
    const results = await axe(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
