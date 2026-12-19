import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { PreServiceNudgesResponse } from "@mbe/types";
import { PreServiceNudges } from "./PreServiceNudges.js";

const hooks = vi.hoisted(() => ({
  query: vi.fn(),
  dismiss: vi.fn(),
  reenable: vi.fn(),
}));
vi.mock("../hooks/usePreServiceNudges.js", () => ({
  usePreServiceNudges: hooks.query,
  useDismissPreServiceNudge: () => ({ mutate: hooks.dismiss, isPending: false }),
  useReenablePreServiceNudge: () => ({ mutate: hooks.reenable, isPending: false }),
}));

const KEY = "2026-12-19:v1";

function load(data: PreServiceNudgesResponse | undefined, isLoading = false) {
  hooks.query.mockReturnValue({ data, isLoading, error: null, refetch: vi.fn() });
}

beforeEach(() => vi.clearAllMocks());

describe("PreServiceNudges", () => {
  it("renders each nudge with a one-click dismiss for its service", () => {
    load({
      serviceKey: KEY,
      nudges: [
        { signal: "overbooking", serviceKey: KEY, count: 4 },
        { signal: "vip_arrivals", serviceKey: KEY, count: 1 },
      ],
      suppressedSignals: [],
    });
    render(<PreServiceNudges venueId="venue-1" />);

    expect(screen.getByText("4 covers over your pacing cap")).toBeTruthy();
    expect(screen.getByText("1 VIP guest arriving")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss VIP arrivals" }));
    expect(hooks.dismiss).toHaveBeenCalledWith({
      venueId: "venue-1",
      signal: "vip_arrivals",
      serviceKey: KEY,
    });
  });

  it("shows a quiet state when a service is upcoming and nothing applies", () => {
    load({ serviceKey: KEY, nudges: [], suppressedSignals: [] });
    render(<PreServiceNudges venueId="venue-1" />);
    expect(screen.getByText("Nothing needs a heads-up before service.")).toBeTruthy();
  });

  it("renders nothing once service has started (no service key)", () => {
    load({ serviceKey: null, nudges: [], suppressedSignals: [] });
    const { container } = render(<PreServiceNudges venueId="venue-1" />);
    expect(container.textContent).toBe("");
  });

  it("renders nothing while loading or when the read fails", () => {
    load(undefined, true);
    const { container } = render(<PreServiceNudges venueId="venue-1" />);
    expect(container.textContent).toBe("");
  });

  it("offers a re-enable control for a suppressed signal", () => {
    load({ serviceKey: KEY, nudges: [], suppressedSignals: ["eighty_sixed_items"] });
    render(<PreServiceNudges venueId="venue-1" />);

    fireEvent.click(screen.getByRole("button", { name: "Show 86'd items again" }));
    expect(hooks.reenable).toHaveBeenCalledWith({
      venueId: "venue-1",
      signal: "eighty_sixed_items",
    });
  });
});
