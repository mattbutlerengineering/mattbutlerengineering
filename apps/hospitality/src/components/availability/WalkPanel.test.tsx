import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { axe } from "vitest-axe";
import type { WalkResult } from "@mbe/types";
import { AVAILABLE_WALK, BLOCKED_WALK, PACING_WALK } from "./walk-test-fixtures.js";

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

vi.mock("../../hooks/useWalkRequest.js", () => ({
  useWalkRequest: (params: unknown) => {
    walk.params(params);
    return walk.value;
  },
}));
vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenue: { id: "venue-1", ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

vi.mock("./passage/passage-scene.js", () => ({
  startPassageScene: scene.start,
}));

import { WalkPanel } from "./WalkPanel.js";

const REQUEST = {
  venueId: "venue-1",
  date: "2026-12-04",
  time: "19:00",
  partySize: 2,
  channel: "online",
} as const;

const onChannelChange = vi.fn();
const ui = (isManager: boolean) => (
  <MemoryRouter>
    <main>
      <WalkPanel request={{ ...REQUEST }} isManager={isManager} onChannelChange={onChannelChange} />
    </main>
  </MemoryRouter>
);
const renderPanel = (isManager = true) => render(ui(isManager));

const serve = (data: WalkResult) => {
  walk.value = { data, isLoading: false, error: null, refetch: vi.fn() };
};

const panel = () => screen.getByRole("region", { name: /^Gate \d of 8/ });

describe("WalkPanel", () => {
  beforeEach(() => {
    walk.params.mockClear();
    serve(BLOCKED_WALK);
  });

  it("walks the request it is given, and asks for it again as a phone booking", () => {
    renderPanel();
    expect(walk.params).toHaveBeenCalledWith(REQUEST);
    fireEvent.click(screen.getByRole("radio", { name: "Phone" }));
    expect(onChannelChange).toHaveBeenCalledWith("phone");
  });

  it("answers in one sentence, then opens on the gate that decided it", () => {
    renderPanel();
    expect(
      screen.getByText(
        "7:00 PM for a party of 2 is not bookable. It stopped at Blocks: a closure covers this time."
      )
    ).toBeInTheDocument();
    expect(
      within(panel()).getByRole("heading", { level: 4, name: "Gate 6 of 8: Blocks" })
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
    renderPanel();
    const step = screen.getByRole("button", { name: /Blocks/ });
    step.focus();
    fireEvent.keyDown(step, { key: "ArrowRight" });
    expect(within(panel()).getByRole("heading", { level: 4, name: /Gate 7 of 8/ })).toBeVisible();
    fireEvent.keyDown(step, { key: "ArrowLeft" });
    fireEvent.keyDown(step, { key: "ArrowUp" });
    expect(within(panel()).getByRole("heading", { level: 4, name: /Gate 5 of 8/ })).toBeVisible();
    fireEvent.keyDown(step, { key: "End" });
    expect(within(panel()).getByRole("heading", { level: 4, name: /Gate 8 of 8/ })).toBeVisible();
    fireEvent.keyDown(step, { key: "Home" });
    expect(within(panel()).getByRole("heading", { level: 4, name: /Gate 1 of 8/ })).toBeVisible();
    fireEvent.keyDown(step, { key: "ArrowLeft" });
    expect(within(panel()).getByRole("heading", { level: 4, name: /Gate 1 of 8/ })).toBeVisible();
  });

  it("steps with Previous and Next, and disables each at the end of the line", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Next gate" }));
    expect(within(panel()).getByRole("heading", { level: 4, name: /Gate 7 of 8/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next gate" }));
    expect(screen.getByRole("button", { name: "Next gate" })).toBeDisabled();
  });

  it("explains a gate that did not run and a gate never reached", () => {
    serve(AVAILABLE_WALK);
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Guest access/ }));
    expect(within(panel()).getByText("Skipped")).toBeVisible();
    expect(
      within(panel()).getByText("Not checked in this walk, because it depends on a guest.")
    ).toBeVisible();
    expect(within(panel()).getByText("No screen edits this rule yet.")).toBeVisible();
  });

  it("shows a soft limit with its numbers and the screen that sets it", () => {
    serve(PACING_WALK);
    renderPanel();
    expect(
      within(panel()).getByRole("heading", { level: 4, name: "Gate 8 of 8: Capacity" })
    ).toBeVisible();
    expect(within(panel()).getByText("Limit reached, needs an override")).toBeVisible();
    expect(within(panel()).getByRole("link", { name: "Edit booking rules" })).toHaveAttribute(
      "href",
      "/availability/booking-rules"
    );
  });

  it("works with no WebGL: the gates stay a flat list and the canvas is decorative", () => {
    expect("WebGLRenderingContext" in window).toBe(false);
    renderPanel();
    expect(document.querySelector("canvas")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    expect(within(panel()).getByText(/Closure applies to/)).toBeVisible();
  });

  it("starts the Passage on the opening gate and follows the open gate", async () => {
    renderPanel();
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

  it("does not re-send the same gate to the Passage when it re-renders", async () => {
    const { rerender } = renderPanel();
    await waitFor(() => expect(scene.start).toHaveBeenCalledTimes(1));
    scene.setStep.mockClear();
    rerender(ui(true));
    expect(scene.setStep).not.toHaveBeenCalled();
  });

  it("gives a Host no link to a screen only a Manager can open", () => {
    serve(PACING_WALK);
    renderPanel(false);
    expect(within(panel()).queryByRole("link", { name: "Edit booking rules" })).toBeNull();
  });

  it("marks only gates that passed as complete, never the stopped gate", () => {
    renderPanel();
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
    renderPanel(false);
    expect(within(panel()).getByText("Only a Manager can change this setting.")).toBeVisible();
  });

  it("shows a loading state, then an actionable error with a retry", () => {
    walk.value = { data: undefined, isLoading: true, error: null, refetch: vi.fn() };
    const { unmount } = renderPanel();
    expect(
      screen.getByRole("status", { name: "Walking the request through the gates" })
    ).toBeVisible();
    unmount();

    const refetch = vi.fn();
    walk.value = { data: undefined, isLoading: false, error: new Error("boom"), refetch };
    renderPanel();
    expect(screen.getByText("Couldn't walk this request")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("has no axe violations", async () => {
    renderPanel();
    const results = await axe(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
