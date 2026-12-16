import { describe, it, expect, vi, beforeEach } from "vitest";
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
  notify: vi.fn(),
  seatReservation: vi.fn(),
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
  useSeatReservation: () => ({ seat: h.seatReservation }),
}));
vi.mock("../hooks/useFloorPlans.js", () => ({ useFloorPlans: h.floorPlans }));
vi.mock("../hooks/useTables.js", () => ({ useTables: h.tables }));
vi.mock("../hooks/useWaitlist.js", () => ({
  useWaitlist: h.waitlist,
  useNotifyWaitlistEntry: () => ({ mutateAsync: h.notify }),
}));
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
    focusTableId,
    onCandidateKey,
  }: {
    focusTableId?: string | null;
    onCandidateKey?: (action: "next" | "prev" | "place" | "cancel") => void;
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
      data-focus={focusTableId ?? "none"}
      data-keys={onCandidateKey ? "on" : "off"}
    >
      <button type="button" onClick={() => onCandidateKey?.("next")}>
        key-next
      </button>
      <button type="button" onClick={() => onCandidateKey?.("place")}>
        key-place
      </button>
      <button type="button" onClick={() => onCandidateKey?.("cancel")}>
        key-cancel
      </button>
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
  guestPhone: "+15555550100",
  status: "waiting",
  estimatedWaitMinutes: 5,
};

// jsdom does not implement scrollIntoView (rialto Select)
window.HTMLElement.prototype.scrollIntoView = vi.fn();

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
  h.notify.mockReset();
  h.seat.mockReset();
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

    describe("text them first", () => {
      const NOW_ISO = new Date().toISOString();
      const texted = { ...maya, status: "notified", notifiedAt: NOW_ISO, expiresAt: NOW_ISO };
      async function openConfirm() {
        startDrag();
        fireEvent.click(screen.getByText("drop-t1"));
        await userEvent.click(screen.getByRole("button", { name: "Text them first" }));
      }

      it("texts exactly once on confirm, closes the dialog and announces it", async () => {
        h.notify.mockResolvedValue(texted);
        await openConfirm();
        expect(h.notify).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole("button", { name: "Send text" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(h.notify).toHaveBeenCalledTimes(1);
        expect(h.notify).toHaveBeenCalledWith("w1");
        expect(h.seat).not.toHaveBeenCalled();
        expect(screen.getAllByText(/Texted Maya/).length).toBeGreaterThan(0);
      });

      it("sends one request when the confirm button is activated twice", async () => {
        let release: (value: unknown) => void = () => {};
        h.notify.mockReturnValue(new Promise((resolve) => (release = resolve)));
        await openConfirm();
        const send = screen.getByRole("button", { name: "Send text" });
        fireEvent.click(send);
        fireEvent.click(send);
        expect(h.notify).toHaveBeenCalledTimes(1);
        await act(async () => release(texted));
      });

      it("keeps the dialog open and the party waiting when the text fails", async () => {
        h.notify.mockRejectedValue(new TypeError("Failed to fetch"));
        await openConfirm();
        await userEvent.click(screen.getByRole("button", { name: "Send text" }));
        await waitFor(() =>
          expect(screen.getAllByText(/Maya was not texted/).length).toBeGreaterThan(0)
        );
        expect(screen.getByRole("dialog")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Send text" })).toBeEnabled();
      });

      it("says the party is no longer waiting when the server did not text them", async () => {
        h.notify.mockResolvedValue({ ...maya, status: "seated" });
        await openConfirm();
        await userEvent.click(screen.getByRole("button", { name: "Send text" }));
        await waitFor(() =>
          expect(screen.getAllByText("Maya is no longer waiting.").length).toBeGreaterThan(0)
        );
        expect(screen.getByRole("dialog")).toBeTruthy();
      });

      it("reports the text as sent even when the browser clock runs ahead of the server", async () => {
        h.notify.mockResolvedValue({
          ...texted,
          notifiedAt: new Date(Date.now() - 10_000).toISOString(),
        });
        await openConfirm();
        await userEvent.click(screen.getByRole("button", { name: "Send text" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(screen.getAllByText(/Texted Maya/).length).toBeGreaterThan(0);
        expect(screen.queryByText(/already texted/)).toBeNull();
      });
    });
  });

  describe("seat by keyboard", () => {
    const row = () => screen.getByTestId("waitlist-row-w1");

    it("Seat at... opens the same dialog and runs the same mutation", async () => {
      h.seat.mockResolvedValue({ kind: "seated", reservation: { id: "r1" } });
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      await userEvent.click(screen.getByRole("combobox", { name: /seat maya/i }));
      await userEvent.click(screen.getByRole("option", { name: "T12 (seats 4)" }));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      expect(h.seat).toHaveBeenCalledWith({
        entryId: "w1",
        guestName: "Maya",
        partySize: 4,
        tableId: "t1",
        venueId: "v1",
      });
    });

    it("Space picks up, announces once in the page live region, and focuses a candidate", () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(row(), { key: " " });
      expect(
        screen.getAllByText(
          "Maya, party of 4, picked up. Choose a table with the arrow keys, Enter to seat, Escape to cancel."
        )
      ).toHaveLength(1);
      const canvas = screen.getByTestId("canvas");
      expect(canvas.dataset.candidates).toBe("t1");
      expect(canvas.dataset.focus).toBe("t1");
      expect(canvas.dataset.keys).toBe("on");
      expect(h.toast).not.toHaveBeenCalled();
    });

    it("Enter on a candidate opens the dialog; Escape cancels and returns focus to the row", async () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(row(), { key: " " });
      fireEvent.click(screen.getByText("key-place"));
      expect(screen.getByRole("dialog", { name: "Seat Maya, party of 4, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(document.activeElement).toBe(row()));
    });

    it("Escape while picked up says it was put down and focuses the row", async () => {
      h.waitlist.mockReturnValue(ok([maya]));
      renderPage();
      fireEvent.keyDown(row(), { key: " " });
      fireEvent.click(screen.getByText("key-cancel"));
      expect(screen.getAllByText("Maya put down. Nobody was seated.")).toHaveLength(1);
      expect(screen.getByTestId("canvas").dataset.keys).toBe("off");
      await waitFor(() => expect(document.activeElement).toBe(row()));
    });

    it("ends the pick-up when another host seats the party", () => {
      h.waitlist.mockReturnValue(ok([maya]));
      const { rerender } = renderPage();
      fireEvent.keyDown(row(), { key: " " });
      h.waitlist.mockReturnValue(ok([]));
      rerender(
        <MemoryRouter>
          <HostStandPage />
        </MemoryRouter>
      );
      expect(
        screen.getAllByText("Maya was already seated on another device.").length
      ).toBeGreaterThan(0);
      expect(screen.getByTestId("canvas").dataset.keys).toBe("off");
    });
  });

  describe("seat an arrival", () => {
    const arrival = {
      id: "r1",
      date: "2026-12-15",
      startTime: new Date(Date.now() + 10 * 60_000).toISOString(),
      endTime: new Date(Date.now() + 90 * 60_000).toISOString(),
      partySize: 2,
      status: "PENDING",
      guestName: "Grace",
      tableId: "t1",
    };

    it("seats from the row through the dialog", async () => {
      h.seatReservation.mockResolvedValue({ kind: "seated", reservation: arrival });
      h.reservations.mockReturnValue({
        ...ok([arrival]),
        isFromCache: false,
        lastSyncedAt: undefined,
      });
      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "Seat Grace, party of 2" }));
      expect(screen.getByRole("dialog", { name: "Seat Grace, party of 2, at T12" })).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      expect(h.seatReservation).toHaveBeenCalledWith(arrival, table);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getAllByText("Seated Grace at T12.").length).toBeGreaterThan(0);
    });

    it("says why when the table was taken, with no second write", async () => {
      h.seatReservation.mockResolvedValue({ kind: "table-unavailable" });
      h.reservations.mockReturnValue({
        ...ok([arrival]),
        isFromCache: false,
        lastSyncedAt: undefined,
      });
      renderPage();
      await userEvent.click(screen.getByRole("button", { name: "Seat Grace, party of 2" }));
      await userEvent.click(screen.getByRole("button", { name: "Seat now" }));
      await waitFor(() =>
        expect(h.toast).toHaveBeenCalledWith(
          expect.objectContaining({ title: "T12 was just taken." })
        )
      );
      expect(h.seatReservation).toHaveBeenCalledTimes(1);
    });
  });
});
