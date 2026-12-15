import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { FloorPlan, Table } from "@mbe/types";
import { HostStandPage } from "./HostStandPage.js";

const h = vi.hoisted(() => ({
  floorPlans: vi.fn(),
  tables: vi.fn(),
  waitlist: vi.fn(),
  reservations: vi.fn(),
  statuses: vi.fn(),
  sse: vi.fn(),
}));

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "v1" }),
}));
vi.mock("../hooks/useFloorPlans.js", () => ({ useFloorPlans: h.floorPlans }));
vi.mock("../hooks/useTables.js", () => ({ useTables: h.tables }));
vi.mock("../hooks/useWaitlist.js", () => ({ useWaitlist: h.waitlist }));
vi.mock("../hooks/useReservations.js", () => ({ useReservations: h.reservations }));
vi.mock("../hooks/useSSESync.js", () => ({
  useTableStatuses: h.statuses,
  useSSEStatus: h.sse,
}));
vi.mock("../hooks/useVenueFormat.js", () => ({
  useVenueFormat: () => ({
    timeZone: "UTC",
    formatTime: (iso: string) => iso.slice(11, 16),
    formatInstant: () => "6:00 PM",
  }),
}));
vi.mock("../components/floor-plan", () => ({
  FloorPlanCanvas: ({ isStale, readOnly }: { isStale?: boolean; readOnly?: boolean }) => (
    <div data-testid="canvas" data-stale={String(!!isStale)} data-readonly={String(!!readOnly)} />
  ),
}));

const plan = {
  id: "fp1",
  venueId: "v1",
  name: "Main",
  isActive: true,
  layoutJson: { walls: [] },
} as unknown as FloorPlan;
const table = { id: "t1", floorPlanId: "fp1", isActive: true } as Table;

const ok = <T,>(data: T) => ({ data, isLoading: false, error: null, refetch: vi.fn() });

beforeEach(() => {
  h.floorPlans.mockReturnValue(ok([plan]));
  h.tables.mockReturnValue(ok([table]));
  h.waitlist.mockReturnValue(ok([]));
  h.reservations.mockReturnValue({ ...ok([]), isFromCache: false, lastSyncedAt: undefined });
  h.statuses.mockReturnValue({ statuses: new Map(), isStale: false });
  h.sse.mockReturnValue({ isConnected: true, error: null });
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <HostStandPage />
    </MemoryRouter>
  );

describe("HostStandPage", () => {
  it("renders the read-only live plan, the clock and both lists", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Host stand" })).toBeTruthy();
    expect(screen.getByTestId("canvas").dataset.readonly).toBe("true");
    expect(screen.getByTestId("host-stand-clock").textContent).toBe("6:00 PM");
    expect(screen.getByTestId("host-stand-waitlist")).toBeTruthy();
    expect(screen.getByTestId("host-stand-arrivals")).toBeTruthy();
    expect(screen.queryByTestId("offline-banner")).toBeNull();
  });

  it("passes stale to the canvas and shows the offline banner when SSE is down", () => {
    h.statuses.mockReturnValue({ statuses: new Map(), isStale: true });
    h.sse.mockReturnValue({ isConnected: false, error: null });
    renderPage();
    expect(screen.getByTestId("canvas").dataset.stale).toBe("true");
    expect(screen.getByTestId("offline-banner")).toBeTruthy();
  });

  it("links to floor plans when the venue has no active plan", () => {
    h.floorPlans.mockReturnValue(ok([]));
    renderPage();
    expect(screen.queryByTestId("canvas")).toBeNull();
    expect(screen.getByRole("link", { name: "Go to floor plans" }).getAttribute("href")).toBe(
      "/floor-plans"
    );
  });

  it("links to floor plans when the active plan has no tables", () => {
    h.tables.mockReturnValue(ok([]));
    renderPage();
    expect(screen.queryByTestId("canvas")).toBeNull();
    expect(screen.getByRole("link", { name: "Go to floor plans" })).toBeTruthy();
  });

  it("shows a retry banner when a query fails", () => {
    const refetch = vi.fn();
    h.waitlist.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch,
    });
    renderPage();
    expect(screen.getByRole("button", { name: /retry/i })).toBeTruthy();
  });

  it("shows skeletons while loading", () => {
    h.floorPlans.mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTestId("canvas")).toBeNull();
    expect(screen.getByTestId("host-stand-loading")).toBeTruthy();
  });
});
