import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import type { PreServiceNudgesResponse } from "@mbe/types";
import { PreServiceNudges, PreServiceNudgesIndicator } from "./PreServiceNudges.js";

const hooks = vi.hoisted(() => ({
  query: vi.fn(),
  dismiss: vi.fn(),
  reenable: vi.fn(),
  isManager: vi.fn(() => true),
  launchChat: vi.fn(),
  dismissState: { isPending: false, error: null as Error | null },
  reenableState: { isPending: false, error: null as Error | null },
}));
vi.mock("../hooks/useChatLaunch.js", () => ({
  launchChat: hooks.launchChat,
}));
vi.mock("../hooks/usePreServiceNudges.js", () => ({
  usePreServiceNudges: hooks.query,
  useDismissPreServiceNudge: () => ({ mutate: hooks.dismiss, ...hooks.dismissState }),
  useReenablePreServiceNudge: () => ({ mutate: hooks.reenable, ...hooks.reenableState }),
}));
vi.mock("../hooks/useIsManager.js", () => ({
  useIsManager: hooks.isManager,
}));

const KEY = "2026-12-19:v1";

function load(
  data: PreServiceNudgesResponse | undefined,
  isLoading = false,
  error: Error | null = null
) {
  hooks.query.mockReturnValue({ data, isLoading, error, refetch: vi.fn() });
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

beforeEach(() => {
  vi.clearAllMocks();
  hooks.isManager.mockReturnValue(true);
  hooks.dismissState = { isPending: false, error: null };
  hooks.reenableState = { isPending: false, error: null };
});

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

  it("falls back to legacy routes when action is omitted", () => {
    load({
      serviceKey: KEY,
      nudges: [
        { signal: "overbooking", serviceKey: KEY, count: 3 },
        { signal: "vip_arrivals", serviceKey: KEY, count: 2 },
        { signal: "eighty_sixed_items", serviceKey: KEY, count: 1 },
      ],
      suppressedSignals: [],
    });
    renderNudges();

    fireEvent.click(screen.getByRole("button", { name: "Pause online booking" }));
    expect(screen.getByTestId("location").textContent).toBe("/availability?pause=1");

    fireEvent.click(screen.getByRole("button", { name: "View VIP arrivals" }));
    expect(screen.getByTestId("location").textContent).toBe("/briefing");

    fireEvent.click(screen.getByRole("button", { name: "Review 86'd items" }));
    expect(screen.getByTestId("location").textContent).toBe("/menus");
  });

  it("hides Pause online booking for Host-role users while keeping the message, other actions, and dismiss", () => {
    hooks.isManager.mockReturnValue(false);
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
    expect(screen.queryByRole("button", { name: "Pause online booking" })).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss overbooking" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "View VIP arrivals" })).toBeTruthy();
  });
});

describe("PreServiceNudgesIndicator (#12944)", () => {
  function renderIndicator(initialPath: string, venueId = "venue-1") {
    return render(
      <MemoryRouter initialEntries={[initialPath]}>
        <LocationEcho />
        <PreServiceNudgesIndicator venueId={venueId} />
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
    expect(screen.getByText("Before service · 2").className).toMatch(/warning/);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss overbooking" }));
    expect(hooks.dismiss).toHaveBeenCalledWith({
      venueId: "venue-1",
      signal: "overbooking",
      serviceKey: KEY,
    });

    fireEvent.click(screen.getByRole("button", { name: "Pause online booking" }));
    expect(screen.getByTestId("location").textContent).toBe("/availability?pause=1");
  });

  it("opens chat pre-seeded with the active nudge context when 'Ask agent' is clicked (#13633)", () => {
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
    renderIndicator("/host");

    fireEvent.click(screen.getByRole("button", { name: "Ask agent" }));
    expect(hooks.launchChat).toHaveBeenCalledWith({
      prompt: "We are 4 covers over our pacing cap before service. What should we adjust?",
      contextLabel: "Before service · 4 covers over your pacing cap",
      nudge: { signal: "overbooking", count: 4, serviceKey: KEY },
    });
  });

  it("uses accent badge variant for non-overbooking top nudges", () => {
    load({
      serviceKey: KEY,
      nudges: [
        {
          signal: "vip_arrivals",
          serviceKey: KEY,
          count: 2,
          action: { kind: "view_vip_arrivals", path: "/timeline?selected=res-1" },
        },
      ],
      suppressedSignals: [],
    });
    renderIndicator("/timeline");

    expect(screen.getByText("Before service · 1").className).toMatch(/accent/);
  });

  it("hides Pause online booking on the indicator for Host-role users", () => {
    hooks.isManager.mockReturnValue(false);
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
    renderIndicator("/host");

    expect(screen.getByTestId("pre-service-nudges-indicator")).toBeTruthy();
    expect(screen.getByText("4 covers over your pacing cap")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause online booking" })).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss overbooking" })).toBeTruthy();
  });

  it.each([
    ["/briefing", false],
    ["/menus", false],
    ["/host", true],
    ["/timeline", true],
    ["/hospitality/host", true],
    ["/", true],
  ])("gates the query on route %s (enabled: %s)", (path, expectedEnabled) => {
    load({ serviceKey: KEY, nudges: [], suppressedSignals: [] });
    renderIndicator(path);

    expect(hooks.query).toHaveBeenCalledWith({
      venueId: "venue-1",
      enabled: expectedEnabled,
    });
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

  it("renders nothing when quiet, in service, loading, errored, or missing venueId", () => {
    load({ serviceKey: KEY, nudges: [], suppressedSignals: [] });
    const quiet = renderIndicator("/host");
    expect(screen.queryByTestId("pre-service-nudges-indicator")).toBeNull();
    quiet.unmount();

    load({ serviceKey: null, nudges: [], suppressedSignals: [] });
    const inService = renderIndicator("/host");
    expect(screen.queryByTestId("pre-service-nudges-indicator")).toBeNull();
    inService.unmount();

    load(undefined, true);
    const loading = renderIndicator("/host");
    expect(screen.queryByTestId("pre-service-nudges-indicator")).toBeNull();
    loading.unmount();

    load(undefined, false, new Error("network"));
    const errored = renderIndicator("/host");
    expect(screen.queryByTestId("pre-service-nudges-indicator")).toBeNull();
    errored.unmount();

    load({
      serviceKey: KEY,
      nudges: [{ signal: "vip_arrivals", serviceKey: KEY, count: 1 }],
      suppressedSignals: [],
    });
    renderIndicator("/host", "");
    expect(hooks.query).toHaveBeenLastCalledWith({ venueId: "", enabled: false });
    expect(screen.queryByTestId("pre-service-nudges-indicator")).toBeNull();
  });
});

describe("nudge update states (#13767)", () => {
  const data: PreServiceNudgesResponse = {
    serviceKey: KEY,
    nudges: [
      {
        signal: "overbooking",
        serviceKey: KEY,
        count: 4,
        action: { kind: "pause_online_booking", path: "/availability?pause=1" },
      },
    ],
    suppressedSignals: ["eighty_sixed_items"],
  };

  function renderBoth() {
    load(data);
    return render(
      <MemoryRouter initialEntries={["/host"]}>
        <PreServiceNudges venueId="venue-1" />
        <PreServiceNudgesIndicator venueId="venue-1" />
      </MemoryRouter>
    );
  }

  it("says a failed dismiss did not save, on the card and the indicator", () => {
    hooks.dismissState = { isPending: false, error: new Error("boom") };
    renderBoth();

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(2);
    for (const alert of alerts) expect(alert.textContent).toMatch(/update the nudge/i);
  });

  it("says a failed re-enable did not save", () => {
    hooks.reenableState = { isPending: false, error: new Error("boom") };
    renderBoth();

    expect(screen.getByRole("alert").textContent).toMatch(/update the nudge/i);
  });

  it("disables dismiss and re-enable while their writes are in flight", () => {
    hooks.dismissState = { isPending: true, error: null };
    hooks.reenableState = { isPending: true, error: null };
    renderBoth();

    const dismissButtons = screen.getAllByRole("button", { name: "Dismiss overbooking" });
    expect(dismissButtons).toHaveLength(2);
    for (const button of dismissButtons) expect(button).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /86/ })).toHaveProperty("disabled", true);
  });
});
