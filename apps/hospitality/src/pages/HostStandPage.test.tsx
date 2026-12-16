import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
  seat: vi.fn(),
  seatRes: vi.fn(),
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
vi.mock("../hooks/useSeatWaitlistEntry.js", () => ({
  useSeatWaitlistEntry: () => ({ seat: h.seat }),
}));
vi.mock("../hooks/useSeatReservation.js", () => ({
  useSeatReservation: () => ({ seat: h.seatRes }),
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
    dragCandidateTableIds,
    onTableDrop,
    tableStatuses,
    pickFocusTableId,
    onPickKey,
  }: {
    pickFocusTableId?: string | null;
    onPickKey?: (action: "next" | "prev" | "choose" | "cancel") => void;
    dragCandidateTableIds?: ReadonlySet<string>;
    onTableDrop?: (id: string | null) => void;
    tableStatuses?: ReadonlyMap<string, string>;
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
      data-candidates={dragCandidateTableIds ? [...dragCandidateTableIds].join(",") : "none"}
      data-t1-status={tableStatuses?.get("t1") ?? "none"}
      data-pick-focus={pickFocusTableId ?? "none"}
    >
      {onPickKey && (
        <>
          <button type="button" onClick={() => onPickKey("choose")}>
            key-choose
          </button>
          <button type="button" onClick={() => onPickKey("cancel")}>
            key-cancel
          </button>
        </>
      )}
      <button type="button" onClick={() => onTableDrop?.("t1")}>
        drop-t1
      </button>
      <button type="button" onClick={() => onTableDrop?.(null)}>
        drop-floor
      </button>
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
const table = {
  id: "t1",
  floorPlanId: "fp1",
  isActive: true,
  tableNumber: "T12",
  status: "AVAILABLE",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
} as Table;
const maya = {
  id: "w1",
  guestName: "Maya",
  partySize: 4,
  position: 1,
  status: "waiting",
  estimatedWaitMinutes: 5,
};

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

  describe("seat by drag", () => {
    function startDrag() {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.pointerDown(screen.getByText("Maya"), { clientX: 5, clientY: 5, button: 0 });
      act(() => {
        window.dispatchEvent(new MouseEvent("pointermove", { clientX: 60, clientY: 5 }));
      });
    }

    it("a tap on a waiting row neither drags nor toasts", () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.pointerDown(screen.getByText("Maya"), { clientX: 5, clientY: 5, button: 0 });
      act(() => {
        window.dispatchEvent(new MouseEvent("pointerup", { clientX: 5, clientY: 5 }));
      });
      expect(screen.getByTestId("canvas").dataset.candidates).toBe("none");
      expect(h.toast).not.toHaveBeenCalled();
    });

    it("highlights only fitting tables while dragging", () => {
      startDrag();
      expect(screen.getByTestId("canvas").dataset.candidates).toBe("t1");
    });

    it("opens the confirm dialog on a fitting drop and seats on Seat now", async () => {
      h.seat.mockResolvedValue({ kind: "seated", reservation: { id: "r1" } });
      startDrag();
      fireEvent.click(screen.getByText("drop-t1"));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      expect(h.seat).toHaveBeenCalledWith({
        entryId: "w1",
        guestName: "Maya",
        partySize: 4,
        tableId: "t1",
        venueId: "v1",
      });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByTestId("canvas").dataset.t1Status).toBe("seated");
    });

    it("rolls back and says why when the table was just taken", async () => {
      h.seat.mockResolvedValue({ kind: "table-unavailable", error: new Error("409") });
      startDrag();
      fireEvent.click(screen.getByText("drop-t1"));
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "T12 was just taken." })
        )
      );
      expect(screen.getByTestId("canvas").dataset.t1Status).toBe("none");
      expect(screen.getAllByText("T12 was just taken.").length).toBeGreaterThan(0);
    });

    it("says the party was already seated on another device", async () => {
      h.seat.mockResolvedValue({ kind: "already-seated", error: new Error("409") });
      startDrag();
      fireEvent.click(screen.getByText("drop-t1"));
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "Maya was already seated on another device." })
        )
      );
    });

    it("cancels with an explanation and no dialog when dropped on empty floor", () => {
      startDrag();
      fireEvent.click(screen.getByText("drop-floor"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(h.toast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Drop Maya on a highlighted table to seat them." })
      );
    });

    it("warns in the dialog when live updates are paused", () => {
      h.statuses.mockReturnValue({ statuses: new Map(), isStale: true });
      startDrag();
      fireEvent.click(screen.getByText("drop-t1"));
      expect(screen.getByText(/may be out of date/)).toBeTruthy();
    });
  });
  describe("keyboard and screen-reader seating", () => {
    beforeAll(() => {
      // jsdom has no layout; the Select scrolls its active option into view.
      Element.prototype.scrollIntoView = vi.fn();
    });
    beforeEach(() => {
      h.seat.mockReset();
      h.seatRes.mockReset();
    });

    it("seats from a row's Seat at control through the same dialog and mutation", async () => {
      h.seat.mockResolvedValue({ kind: "seated", reservation: { id: "r1" } });
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      await userEvent.click(screen.getByRole("combobox", { name: /Seat Maya, party of 4/ }));
      await userEvent.click(screen.getByRole("option", { name: "T12, seats 4" }));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      expect(h.seat).toHaveBeenCalledTimes(1);
      expect(h.seat).toHaveBeenCalledWith(
        expect.objectContaining({ entryId: "w1", tableId: "t1" })
      );
    });

    it("picks up with Space, announces once, then Enter opens the dialog", async () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(screen.getByTestId("host-stand-waitlist-row-w1"), { key: " " });
      expect(screen.getByRole("status").textContent).toBe(
        "Maya, party of 4, picked up. Choose a table with the arrow keys, Enter to seat, Escape to cancel."
      );
      expect(screen.getByTestId("canvas").dataset.pickFocus).toBe("t1");
      expect(screen.getByTestId("canvas").dataset.candidates).toBe("t1");
      fireEvent.click(screen.getByText("key-choose"));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })).toBeTruthy();
      expect(screen.getByTestId("canvas").dataset.pickFocus).toBe("none");
    });

    it("Escape puts the party back, announces it and returns focus to the row", async () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(screen.getByTestId("host-stand-waitlist-row-w1"), { key: " " });
      fireEvent.click(screen.getByText("key-cancel"));
      expect(screen.getByRole("status").textContent).toBe("Maya put back on the waitlist.");
      await waitFor(() => expect(screen.getByTestId("host-stand-waitlist-row-w1")).toHaveFocus());
    });

    it("says why when no table fits and never picks up", () => {
      h.tables.mockReturnValue(ok([{ ...table, capacity: 2, maxCovers: 2 }]));
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(screen.getByTestId("host-stand-waitlist-row-w1"), { key: " " });
      expect(screen.getByRole("status").textContent).toBe("No table fits a party of 4.");
      expect(screen.getByTestId("canvas").dataset.pickFocus).toBe("none");
    });

    describe("arrivals", () => {
      const soon = new Date(Date.now() + 30 * 60_000).toISOString();
      const grace = {
        id: "r1",
        guestName: "Grace",
        partySize: 2,
        status: "CONFIRMED",
        startTime: soon,
        tableId: "t1",
      };

      it("seats an arrival through the same dialog", async () => {
        h.seatRes.mockResolvedValue({ kind: "seated", reservation: grace });
        h.reservations.mockReturnValue({
          ...ok([grace]),
          isFromCache: false,
          lastSyncedAt: undefined,
        });
        renderPage();
        await userEvent.click(screen.getByRole("button", { name: "Seat Grace at T12" }));
        expect(screen.getByRole("dialog", { name: "Seat Grace, party of 2, at T12" })).toBeTruthy();
        await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
        expect(h.seatRes).toHaveBeenCalledTimes(1);
        expect(h.seatRes).toHaveBeenCalledWith(grace, table);
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      });

      it("refuses with a sentence when the table was just taken", async () => {
        h.seatRes.mockResolvedValue({ kind: "table-unavailable" });
        h.reservations.mockReturnValue({
          ...ok([grace]),
          isFromCache: false,
          lastSyncedAt: undefined,
        });
        renderPage();
        await userEvent.click(screen.getByRole("button", { name: "Seat Grace at T12" }));
        await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
        await waitFor(() =>
          expect(h.toast).toHaveBeenCalledWith(
            expect.objectContaining({ title: "T12 was just taken." })
          )
        );
      });

      it("offers no Seat action when the arrival's table is occupied", () => {
        h.tables.mockReturnValue(ok([{ ...table, status: "OCCUPIED" }]));
        h.reservations.mockReturnValue({
          ...ok([grace]),
          isFromCache: false,
          lastSyncedAt: undefined,
        });
        renderPage();
        expect(screen.queryByRole("button", { name: "Seat Grace at T12" })).toBeNull();
      });
    });
  });
});
