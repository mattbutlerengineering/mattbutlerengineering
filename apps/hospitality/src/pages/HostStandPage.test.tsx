import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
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
  presence: vi.fn(),
  setFocus: vi.fn(),
  toast: vi.fn(),
  onSeating: { current: null as null | ((m: unknown, tableId: string) => void) },
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useToast: () => ({ toast: h.toast }),
}));
vi.mock("../hooks/usePresence.js", () => ({
  usePresence: (options: { onSeating?: (m: unknown, tableId: string) => void }) => {
    h.onSeating.current = options.onSeating ?? null;
    return h.presence();
  },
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
  FloorPlanCanvas: ({
    isStale,
    readOnly,
    presence,
    onTableFocus,
  }: {
    isStale?: boolean;
    readOnly?: boolean;
    presence?: ReadonlyMap<string, unknown>;
    onTableFocus?: (id: string | null) => void;
  }) => (
    <div
      data-testid="canvas"
      data-stale={String(!!isStale)}
      data-readonly={String(!!readOnly)}
      data-presence={presence ? String(presence.size) : "none"}
    >
      <button type="button" onClick={() => onTableFocus?.("t1")}>
        focus-t1
      </button>
      <button type="button" onClick={() => onTableFocus?.(null)}>
        blur
      </button>
    </div>
  ),
}));

const plan = {
  id: "fp1",
  venueId: "v1",
  name: "Main",
  isActive: true,
  layoutJson: { walls: [] },
} as unknown as FloorPlan;
const table = { id: "t1", floorPlanId: "fp1", isActive: true, tableNumber: "T12" } as Table;

const ok = <T,>(data: T) => ({ data, isLoading: false, error: null, refetch: vi.fn() });

beforeEach(() => {
  h.floorPlans.mockReturnValue(ok([plan]));
  h.tables.mockReturnValue(ok([table]));
  h.waitlist.mockReturnValue(ok([]));
  h.reservations.mockReturnValue({ ...ok([]), isFromCache: false, lastSyncedAt: undefined });
  h.statuses.mockReturnValue({ statuses: new Map(), isStale: false });
  h.sse.mockReturnValue({ isConnected: true, error: null });
  h.presence.mockReturnValue({ presence: new Map(), setFocus: h.setFocus });
  h.setFocus.mockReset();
  h.toast.mockReset();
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

  it("passes the presence map to the canvas", () => {
    h.presence.mockReturnValue({
      presence: new Map([["t1", []]]),
      setFocus: h.setFocus,
    });
    renderPage();
    expect(screen.getByTestId("canvas").dataset.presence).toBe("1");
  });

  it("sets table focus on hover or focus and clears it on leave", () => {
    renderPage();
    act(() => screen.getByRole("button", { name: "focus-t1" }).click());
    expect(h.setFocus).toHaveBeenLastCalledWith({ kind: "table", id: "t1" }, "viewing");
    act(() => screen.getByRole("button", { name: "blur" }).click());
    expect(h.setFocus).toHaveBeenLastCalledWith(null, "viewing");
  });

  describe("seating notices", () => {
    const maya = { userId: "u1", name: "Maya", colorIndex: 0, focus: null, action: "seating" };

    it("announces once through the live region and shows a toast", () => {
      renderPage();
      act(() => h.onSeating.current?.(maya, "t1"));
      expect(screen.getByRole("status").textContent).toBe("Maya is seating T12");
      expect(h.toast).toHaveBeenCalledTimes(1);
    });

    it("uses the translated fallback when the coworker has no name", () => {
      renderPage();
      act(() => h.onSeating.current?.({ ...maya, name: null }, "t1"));
      expect(screen.getByRole("status").textContent).toBe("A coworker is seating T12");
    });

    it("toasts at most once per person per table per 10 s but still announces", () => {
      vi.useFakeTimers();
      try {
        renderPage();
        act(() => h.onSeating.current?.(maya, "t1"));
        act(() => {
          vi.advanceTimersByTime(5_000);
        });
        act(() => h.onSeating.current?.(maya, "t1"));
        expect(h.toast).toHaveBeenCalledTimes(1);
        act(() => {
          vi.advanceTimersByTime(6_000);
        });
        act(() => h.onSeating.current?.(maya, "t1"));
        expect(h.toast).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("ignores a table id that is not on the plan", () => {
      renderPage();
      act(() => h.onSeating.current?.(maya, "gone"));
      expect(h.toast).not.toHaveBeenCalled();
    });
  });
});
