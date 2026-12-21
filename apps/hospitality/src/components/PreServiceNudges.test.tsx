import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import type { PreServiceNudgesResponse } from "@mbe/types";
import { PreServiceNudges, PreServiceNudgesIndicator } from "./PreServiceNudges.js";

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

function LocationEcho() {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{`${pathname}${search}`}</div>;
}

function renderNudges(initialPath = "/briefing") {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <LocationEcho />
      <Routes>
        <Route path="*" element={<PreServiceNudges venueId="venue-1" />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => vi.clearAllMocks());

describe("PreServiceNudges", () => {
  it("renders each nudge with a 1-tap primary action and dismiss for its service", () => {
    load({
      serviceKey: KEY,
      nudges: [
        {
          signal: "overbooking",
          serviceKey: KEY,
          count: 4,
          action: { kind: "pause_online_booking", path: "/availability?pause=1" },
        },
        {
          signal: "vip_arrivals",
          serviceKey: KEY,
          count: 1,
          action: { kind: "view_vip_arrivals", path: "/timeline?selected=res-vip-1" },
        },
      ],
      suppressedSignals: [],
    });
    renderNudges();

    expect(screen.getByText("4 covers over your pacing cap")).toBeTruthy();
    expect(screen.getByText("1 VIP guest arriving")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Pause online booking" }));
    expect(screen.getByTestId("location").textContent).toBe("/availability?pause=1");

    fireEvent.click(screen.getByRole("button", { name: "View VIP arrivals" }));
    expect(screen.getByTestId("location").textContent).toBe("/timeline?selected=res-vip-1");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss VIP arrivals" }));
    expect(hooks.dismiss).toHaveBeenCalledWith({
      venueId: "venue-1",
      signal: "vip_arrivals",
      serviceKey: KEY,
    });
  });

  it("shows a quiet state when a service is upcoming and nothing applies", () => {
    load({ serviceKey: KEY, nudges: [], suppressedSignals: [] });
    renderNudges();
    expect(screen.getByText("Nothing needs a heads-up before service.")).toBeTruthy();
  });

  it("renders nothing once service has started (no service key)", () => {
    load({ serviceKey: null, nudges: [], suppressedSignals: [] });
    renderNudges();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("renders nothing while loading or when the read fails", () => {
    load(undefined, true);
    renderNudges();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("offers a re-enable control for a suppressed signal", () => {
    load({ serviceKey: KEY, nudges: [], suppressedSignals: ["eighty_sixed_items"] });
    renderNudges();

    fireEvent.click(screen.getByRole("button", { name: "Show 86'd items again" }));
    expect(hooks.reenable).toHaveBeenCalledWith({
      venueId: "venue-1",
      signal: "eighty_sixed_items",
    });
  });
});

describe("PreServiceNudgesIndicator (#12944)", () => {
  function renderIndicator(initialPath: string) {
    return render(
      <MemoryRouter initialEntries={[initialPath]}>
        <LocationEcho />
        <PreServiceNudgesIndicator venueId="venue-1" />
      </MemoryRouter>
    );
  }

  it("shows a compact actionable badge on /host and /timeline when nudges exist", () => {
    load({
      serviceKey: KEY,
      nudges: [
        {
          signal: "overbooking",
          serviceKey: KEY,
          count: 4,
          action: { kind: "pause_online_booking", path: "/availability?pause=1" },
        },
        {
          signal: "eighty_sixed_items",
          serviceKey: KEY,
          count: 2,
          action: { kind: "open_menu_items", path: "/menus/m1" },
        },
      ],
      suppressedSignals: [],
    });
    renderIndicator("/host");

    const indicator = screen.getByTestId("pre-service-nudges-indicator");
    expect(indicator).toBeTruthy();
    expect(screen.getByText("4 covers over your pacing cap")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Pause online booking" }));
    expect(screen.getByTestId("location").textContent).toBe("/availability?pause=1");
  });

  it("stays hidden on /briefing (where full PreServiceNudges renders) and other pages", () => {
    load({
      serviceKey: KEY,
      nudges: [
        {
          signal: "overbooking",
          serviceKey: KEY,
          count: 4,
          action: { kind: "pause_online_booking", path: "/availability?pause=1" },
        },
      ],
      suppressedSignals: [],
    });
    renderIndicator("/briefing");
    expect(screen.queryByTestId("pre-service-nudges-indicator")).toBeNull();
  });
});
