import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { TimelineGrid } from "./TimelineGrid.js";
import { deviceDate } from "../../utils/service-day.js";
import type { Table, Reservation, TableStatus } from "@mbe/types";

// Mock CSS modules
vi.mock("./TimelineGrid.module.css", () => ({
  default: {
    gridFrame: "gridFrame",
    gridWrapper: "gridWrapper",
    gridCanvas: "gridCanvas",
    gridWrapperMobile: "gridWrapperMobile",
    headerRow: "headerRow",
    tableColumnHeader: "tableColumnHeader",
    hourHeader: "hourHeader",
    tableRow: "tableRow",
    tableNameCell: "tableNameCell",
    tableMeta: "tableMeta",
    tableNameLine: "tableNameLine",
    tableName: "tableName",
    tableCapacity: "tableCapacity",
    reservationArea: "reservationArea",
    hourGrid: "hourGrid",
    hourGridLine: "hourGridLine",
    hourGridLineActive: "hourGridLineActive",
    currentTimeIndicator: "currentTimeIndicator",
    currentTimeDot: "currentTimeDot",
    currentTimeLabel: "currentTimeLabel",
    mobileNavHint: "mobileNavHint",
  },
}));

vi.mock("./ReservationBlock", () => ({
  ReservationBlock: ({
    reservation,
    style,
    isSelected,
    isFocused,
    isSeated,
    isRepeat,
    guestSignalBadge,
    onClick,
  }: {
    isRepeat?: boolean;
    guestSignalBadge?: { minutes: number } | null;
    reservation: Reservation;
    style: { left: number; width: number };
    isSelected?: boolean;
    isFocused?: boolean;
    isSeated?: boolean;
    onClick?: (reservation: Reservation) => void;
  }) => (
    <button
      data-testid={`reservation-${reservation.id}`}
      data-selected={isSelected}
      data-focused={isFocused}
      data-seated={isSeated}
      data-repeat={isRepeat}
      data-late-minutes={guestSignalBadge?.minutes}
      style={{ left: style.left, width: style.width }}
      onClick={() => onClick?.(reservation)}
    >
      {reservation.guestName ?? "Guest"}
    </button>
  ),
}));

// The menu owns the transitions (item 14); the grid only wires it up, so the mock
// exposes exactly what the grid hands it: id, name, status, pending, onChange(next).
vi.mock("./TableStatusMenu.js", () => ({
  TableStatusMenu: ({
    tableId,
    tableName,
    status,
    pending,
    side,
    onChange,
  }: {
    tableId: string;
    tableName: string;
    status: TableStatus;
    pending?: boolean;
    side?: "bottom" | "top";
    onChange: (next: TableStatus) => void;
  }) => (
    <div>
      <button
        type="button"
        data-testid={`table-status-${tableId}`}
        data-pending={pending ? "true" : "false"}
        data-side={side ?? "bottom"}
        aria-haspopup="menu"
      >
        {tableName}: {status}. Change status
      </button>
      <button
        type="button"
        data-testid={`table-status-item-${tableId}`}
        onClick={() => onChange("DIRTY")}
      >
        Mark needs bussing
      </button>
    </div>
  ),
}));

// Mock matchMedia for useIsMobile hook
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

function makeTable(overrides: Partial<Table> = {}): Table {
  return {
    id: "table-1",
    name: "Table 1",
    tableNumber: "T1",
    capacity: 4,
    minCovers: 2,
    maxCovers: 4,
    location: null,
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: null,
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: "2026-05-14T10:00:00.000Z",
    updatedAt: "2026-05-14T10:00:00.000Z",
    ...overrides,
  };
}

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res-1",
    date: "2026-05-14",
    startTime: "2026-05-14T18:00:00.000Z",
    endTime: "2026-05-14T20:00:00.000Z",
    partySize: 4,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Jane Doe",
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "table-1",
    venueId: null,
    createdAt: "2026-05-14T10:00:00.000Z",
    updatedAt: "2026-05-14T10:00:00.000Z",
    ...overrides,
  };
}

describe("TimelineGrid", () => {
  const defaultTables = [
    makeTable({ id: "table-1", name: "Table 1", tableNumber: "T1" }),
    makeTable({
      id: "table-2",
      name: "Table 2",
      tableNumber: "T2",
      minCovers: 4,
      maxCovers: 8,
      capacity: 8,
    }),
  ];

  const defaultReservations = [
    makeReservation({ id: "res-1", tableId: "table-1", guestName: "Jane Doe" }),
    makeReservation({
      id: "res-2",
      tableId: "table-1",
      guestName: "John Smith",
      startTime: "2026-05-14T20:00:00.000Z",
      endTime: "2026-05-14T21:30:00.000Z",
    }),
    makeReservation({
      id: "res-3",
      tableId: "table-2",
      guestName: "Alice Johnson",
      startTime: "2026-05-14T19:00:00.000Z",
      endTime: "2026-05-14T21:00:00.000Z",
    }),
  ];

  const defaultProps = {
    tables: defaultTables,
    reservations: defaultReservations,
    date: "2026-05-14",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    // Reset matchMedia to desktop
    vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  it("draws a hidden opportunity only on the matching table", () => {
    render(
      <TimelineGrid
        {...defaultProps}
        openings={[
          {
            tableId: "table-1",
            table: "Window",
            partySize: 2,
            time: "2026-05-14T17:00:00Z",
            end: "2026-05-14T18:00:00Z",
            buffer: 0,
            experience: {
              id: "show",
              name: "Express lunch",
              from: "12:00",
              until: "18:00",
              minPartySize: 1,
              maxPartySize: 3,
              spend: 40,
              durationMinutes: 60,
            },
          },
        ]}
      />
    );
    expect(screen.getByTestId("table-row-table-1")).toContainElement(
      screen.getByText("Express lunch")
    );
  });
  describe("rendering", () => {
    it("renders the grid with correct role and label", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid", { name: "Reservation timeline" });
      expect(grid).toBeDefined();
    });

    it("renders Tables column header", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByText("Tables")).toBeDefined();
    });

    it("renders hour headers with AM/PM format on desktop", () => {
      render(<TimelineGrid {...defaultProps} startHour={11} endHour={14} />);
      expect(screen.getByText("11 AM")).toBeDefined();
      expect(screen.getByText("12 PM")).toBeDefined();
      expect(screen.getByText("1 PM")).toBeDefined();
      expect(screen.getByText("2 PM")).toBeDefined();
    });

    it("renders default hour range (11-23) when not specified", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByText("11 AM")).toBeDefined();
      expect(screen.getByText("12 PM")).toBeDefined();
      expect(screen.getByText("11 PM")).toBeDefined();
    });

    it("renders table rows with table numbers", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByText("T1")).toBeDefined();
      expect(screen.getByText("T2")).toBeDefined();
    });

    it("falls back to table name when tableNumber is null", () => {
      const tables = [makeTable({ id: "table-1", name: "Patio A", tableNumber: null })];
      render(<TimelineGrid {...defaultProps} tables={tables} />);
      expect(screen.getByText("Patio A")).toBeDefined();
    });

    it("renders capacity info on desktop", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByText("2-4 guests")).toBeDefined();
      expect(screen.getByText("4-8 guests")).toBeDefined();
    });

    it("renders table row aria labels", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByRole("row", { name: "Table Table 1" })).toBeDefined();
      expect(screen.getByRole("row", { name: "Table Table 2" })).toBeDefined();
    });

    it("renders reservation blocks for each table", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByTestId("reservation-res-1")).toBeDefined();
      expect(screen.getByTestId("reservation-res-2")).toBeDefined();
      expect(screen.getByTestId("reservation-res-3")).toBeDefined();
    });

    it("renders with empty tables list", () => {
      render(<TimelineGrid {...defaultProps} tables={[]} reservations={[]} />);
      const grid = screen.getByRole("grid", { name: "Reservation timeline" });
      expect(grid).toBeDefined();
      expect(screen.getByText("Tables")).toBeDefined();
    });

    it("renders with tables but no reservations", () => {
      render(<TimelineGrid {...defaultProps} reservations={[]} />);
      expect(screen.getByText("T1")).toBeDefined();
      expect(screen.getByText("T2")).toBeDefined();
      expect(screen.queryByTestId("reservation-res-1")).toBeNull();
    });
  });

  describe("table status menu", () => {
    it("renders a status trigger for each table, named by the row's table name", () => {
      render(<TimelineGrid {...defaultProps} onTableStatusChange={vi.fn()} />);
      expect(screen.getByTestId("table-status-table-1")).toHaveTextContent(
        "Table 1: AVAILABLE. Change status"
      );
      expect(screen.getByTestId("table-status-table-2")).toHaveTextContent(
        "Table 2: AVAILABLE. Change status"
      );
      expect(screen.queryByTestId(/status-badge-/)).toBeNull();
    });

    it("forwards the menu's chosen status as onTableStatusChange(tableId, next)", () => {
      const onTableStatusChange = vi.fn();
      render(<TimelineGrid {...defaultProps} onTableStatusChange={onTableStatusChange} />);

      fireEvent.click(screen.getByTestId("table-status-item-table-2"));

      expect(onTableStatusChange).toHaveBeenCalledTimes(1);
      expect(onTableStatusChange).toHaveBeenCalledWith("table-2", "DIRTY");
    });

    it("does not pick the next status itself — the menu does", () => {
      const onTableStatusChange = vi.fn();
      render(<TimelineGrid {...defaultProps} onTableStatusChange={onTableStatusChange} />);

      fireEvent.click(screen.getByTestId("table-status-table-1"));

      expect(onTableStatusChange).not.toHaveBeenCalled();
    });

    it("marks only the pending table's trigger as pending", () => {
      render(
        <TimelineGrid {...defaultProps} onTableStatusChange={vi.fn()} pendingTableId="table-2" />
      );
      expect(screen.getByTestId("table-status-table-1")).toHaveAttribute("data-pending", "false");
      expect(screen.getByTestId("table-status-table-2")).toHaveAttribute("data-pending", "true");
    });
  });

  describe("reservation selection", () => {
    it("passes selectedReservationId to ReservationBlock", () => {
      render(<TimelineGrid {...defaultProps} selectedReservationId="res-1" />);
      const block = screen.getByTestId("reservation-res-1");
      expect(block.dataset.selected).toBe("true");
    });

    it("marks non-selected reservations as not selected", () => {
      render(<TimelineGrid {...defaultProps} selectedReservationId="res-1" />);
      const block = screen.getByTestId("reservation-res-2");
      expect(block.dataset.selected).toBe("false");
    });

    it("calls onReservationClick when reservation is clicked", () => {
      const onClick = vi.fn();
      render(<TimelineGrid {...defaultProps} onReservationClick={onClick} />);

      fireEvent.click(screen.getByTestId("reservation-res-1"));
      expect(onClick).toHaveBeenCalledWith(
        expect.objectContaining({ id: "res-1", guestName: "Jane Doe" })
      );
    });
  });

  describe("keyboard navigation", () => {
    /** The page's part: it holds which booking is open. */
    function OpenBooking() {
      const [openId, setOpenId] = useState<string | undefined>();
      return (
        <>
          <button onClick={() => setOpenId(undefined)}>Close details</button>
          <p>Open: {openId ?? "none"}</p>
          <TimelineGrid
            {...defaultProps}
            selectedReservationId={openId}
            onReservationClick={(reservation) => setOpenId(reservation.id)}
          />
        </>
      );
    }

    it("lets a click open another booking after the arrow keys (#14530)", () => {
      render(<OpenBooking />);
      const grid = screen.getByRole("grid");
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(screen.getByText("Open: res-1")).toBeInTheDocument();

      fireEvent.click(screen.getByTestId("reservation-res-3"));
      expect(screen.getByText("Open: res-3")).toBeInTheDocument();

      // The keys go on from the booking that is open.
      fireEvent.keyDown(grid, { key: "ArrowLeft" });
      expect(screen.getByText("Open: res-2")).toBeInTheDocument();
    });

    it("goes on from a booking opened by a click alone (#14530)", () => {
      render(<OpenBooking />);
      const grid = screen.getByRole("grid");
      fireEvent.click(screen.getByTestId("reservation-res-2"));
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(screen.getByText("Open: res-3")).toBeInTheDocument();

      fireEvent.keyDown(grid, { key: "Escape" });
      fireEvent.click(screen.getByTestId("reservation-res-2"));
      fireEvent.keyDown(grid, { key: "ArrowLeft" });
      expect(screen.getByText("Open: res-1")).toBeInTheDocument();
    });

    it("lets the details close after the arrow keys (#14530)", () => {
      render(<OpenBooking />);
      fireEvent.keyDown(screen.getByRole("grid"), { key: "ArrowRight" });
      fireEvent.click(screen.getByRole("button", { name: "Close details" }));
      expect(screen.getByText("Open: none")).toBeInTheDocument();
    });

    it("focuses first reservation on ArrowRight when nothing focused", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowRight" });

      const block = screen.getByTestId("reservation-res-1");
      expect(block.dataset.focused).toBe("true");
    });

    it("focuses last reservation on ArrowLeft when nothing focused", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowLeft" });

      const block = screen.getByTestId("reservation-res-3");
      expect(block.dataset.focused).toBe("true");
    });

    it("moves focus right through reservations", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      // Focus first
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(screen.getByTestId("reservation-res-1").dataset.focused).toBe("true");

      // Move right
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(screen.getByTestId("reservation-res-2").dataset.focused).toBe("true");
      expect(screen.getByTestId("reservation-res-1").dataset.focused).toBe("false");
    });

    it("clamps right at last reservation", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      // Focus last via ArrowLeft
      fireEvent.keyDown(grid, { key: "ArrowLeft" });
      // Try to go further right
      fireEvent.keyDown(grid, { key: "ArrowRight" });

      // Should still be on last reservation
      expect(screen.getByTestId("reservation-res-3").dataset.focused).toBe("true");
    });

    it("moves focus left through reservations", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      // Focus first, then move right, then move left back
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      fireEvent.keyDown(grid, { key: "ArrowLeft" });

      expect(screen.getByTestId("reservation-res-1").dataset.focused).toBe("true");
    });

    it("clamps left at first reservation", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowRight" });
      fireEvent.keyDown(grid, { key: "ArrowLeft" });

      expect(screen.getByTestId("reservation-res-1").dataset.focused).toBe("true");
    });

    it("moves focus down to next table row", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      // Focus first reservation on table-1
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(screen.getByTestId("reservation-res-1").dataset.focused).toBe("true");

      // Move down to table-2
      fireEvent.keyDown(grid, { key: "ArrowDown" });
      expect(screen.getByTestId("reservation-res-3").dataset.focused).toBe("true");
    });

    it("moves focus up to previous table row", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      // Focus first, move down, then back up
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      fireEvent.keyDown(grid, { key: "ArrowDown" });
      fireEvent.keyDown(grid, { key: "ArrowUp" });

      // Should be back on table-1 (last reservation on that table)
      expect(screen.getByTestId("reservation-res-2").dataset.focused).toBe("true");
    });

    it("triggers onReservationClick on Enter key", () => {
      const onClick = vi.fn();
      render(<TimelineGrid {...defaultProps} onReservationClick={onClick} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowRight" });
      fireEvent.keyDown(grid, { key: "Enter" });

      expect(onClick).toHaveBeenCalledWith(expect.objectContaining({ id: "res-1" }));
    });

    it("triggers onReservationClick on Space key", () => {
      const onClick = vi.fn();
      render(<TimelineGrid {...defaultProps} onReservationClick={onClick} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowRight" });
      fireEvent.keyDown(grid, { key: " " });

      expect(onClick).toHaveBeenCalledWith(expect.objectContaining({ id: "res-1" }));
    });

    it("prevents default on Space so the page does not scroll", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowRight" });
      const notCancelled = fireEvent.keyDown(grid, { key: " " });

      // fireEvent returns false when preventDefault() was called on a cancelable event
      expect(notCancelled).toBe(false);
    });

    it("clears focus on Escape", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(screen.getByTestId("reservation-res-1").dataset.focused).toBe("true");

      fireEvent.keyDown(grid, { key: "Escape" });
      expect(screen.getByTestId("reservation-res-1").dataset.focused).toBe("false");
    });

    it("does nothing on ArrowRight with empty reservations", () => {
      render(<TimelineGrid {...defaultProps} reservations={[]} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowRight" });

      // Cell navigation is driven by tables, not reservations, so the ring
      // still advances with an empty list. The bare fireEvent this replaced
      // passed even if the ring had wedged.
      expect(screen.getByTestId("grid-cell-0-1").className).toContain("hourGridLineActive");
    });
  });

  describe("active cell focus ring", () => {
    it("marks the initial cell (0, 0) as active", () => {
      render(<TimelineGrid {...defaultProps} />);
      const cell = screen.getByTestId("grid-cell-0-0");
      expect(cell.className).toContain("hourGridLineActive");
    });

    it("moves the focus ring right on ArrowRight", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowRight" });

      expect(screen.getByTestId("grid-cell-0-1").className).toContain("hourGridLineActive");
      expect(screen.getByTestId("grid-cell-0-0").className).not.toContain("hourGridLineActive");
    });

    it("moves the focus ring down to the next table row on ArrowDown", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");

      fireEvent.keyDown(grid, { key: "ArrowDown" });

      expect(screen.getByTestId("grid-cell-1-0").className).toContain("hourGridLineActive");
      expect(screen.getByTestId("grid-cell-0-0").className).not.toContain("hourGridLineActive");
    });
  });

  describe("mobile view", () => {
    beforeEach(() => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    });

    it("renders hour headers without AM/PM on mobile", () => {
      render(<TimelineGrid {...defaultProps} startHour={11} endHour={13} />);
      expect(screen.getByText("11")).toBeDefined();
      expect(screen.getByText("12")).toBeDefined();
      expect(screen.getByText("1")).toBeDefined();
      expect(screen.queryByText("11 AM")).toBeNull();
    });

    it("hides capacity info on mobile", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.queryByText("2-4 guests")).toBeNull();
    });

    it("shows mobile nav hint when tables and reservations exist", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByText("Use arrow keys to navigate reservations")).toBeDefined();
    });

    it("hides mobile nav hint when no reservations", () => {
      render(<TimelineGrid {...defaultProps} reservations={[]} />);
      expect(screen.queryByText("Use arrow keys to navigate reservations")).toBeNull();
    });

    it("applies mobile wrapper class", () => {
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");
      expect(grid.className).toContain("gridWrapperMobile");
    });
  });

  describe("now-line", () => {
    // Local wall-clock: P01 fixes the clock at 20:00 / 14:00 local, and the sweep walks
    // every service hour. `date` is the browser-local day of that clock (ux.md decision (a)).
    function atLocal(hour: number, minute = 0) {
      const now = new Date(2026, 4, 14, hour, minute, 0, 0);
      vi.setSystemTime(now);
      return { now, today: deviceDate(now) };
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("renders the now-line at 20:00 local on today's date", () => {
      const { today } = atLocal(20);
      render(<TimelineGrid {...defaultProps} date={today} />);
      const line = screen.getByTestId("now-line");
      // left = tableColumn (120) + ((20 - 11) * 60 / 60) * 120 = 1200
      expect(parseFloat(line.style.left)).toBe(1200);
    });

    it("renders the now-line at 14:00 local on today's date", () => {
      const { today } = atLocal(14);
      render(<TimelineGrid {...defaultProps} date={today} />);
      expect(parseFloat(screen.getByTestId("now-line").style.left)).toBe(120 + 3 * 120);
    });

    it.each([11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23])(
      "renders the now-line for local hour %i and keeps it inside the grid width",
      (hour) => {
        const { today } = atLocal(hour, 30);
        render(<TimelineGrid {...defaultProps} date={today} />);
        const line = screen.getByTestId("now-line");
        const left = parseFloat(line.style.left);
        expect(left).toBeGreaterThanOrEqual(120);
        // 13 hour columns (11..23) × 120 + the 120 table column
        expect(left).toBeLessThan(120 + 13 * 120);
      }
    );

    it("labels the now-line with the local clock time, hidden from assistive tech", () => {
      const { now, today } = atLocal(20, 4);
      render(<TimelineGrid {...defaultProps} date={today} />);
      const line = screen.getByTestId("now-line");
      const label = line.querySelector("[aria-hidden='true']");
      expect(label).not.toBeNull();
      expect(label).toHaveTextContent(
        now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })
      );
    });

    it("hands the now-line the header row's height, so its label centres in the header band (#10036)", () => {
      const { today } = atLocal(19, 10);
      render(<TimelineGrid {...defaultProps} date={today} />);
      const header = screen.getByRole("grid").querySelector(".headerRow") as HTMLElement;
      expect(
        screen.getByTestId("now-line").style.getPropertyValue("--timeline-header-height")
      ).toBe(header.style.height);
    });

    // #10086: jsdom has no layout, so the chip's box is computed from what a browser would use —
    // the inline lengths the grid renders, the chip's own CSS rule, and rialto's token values.
    it.each([
      ["1280px", false],
      ["375px", true],
    ])(
      "keeps the now chip in its own header strip at %s, clear of the hour headings and the first row (#10086)",
      (_viewport, mobile) => {
        vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
          matches: mobile,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }));
        const here = dirname(fileURLToPath(import.meta.url));
        const read = (path: string) =>
          readFileSync(resolve(here, path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
        const css = read("TimelineGrid.module.css");
        const declaration = (selector: string, property: string) =>
          css
            .match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`))?.[1]
            ?.match(new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`))?.[1]
            ?.trim();

        const { today } = atLocal(19, 10);
        render(<TimelineGrid {...defaultProps} date={today} />);
        const header = screen.getByRole("grid").querySelector(".headerRow") as HTMLElement;

        // Custom properties the chip can see: rialto's tokens, then every inline one on its ancestors.
        const vars = new Map<string, string>();
        const tokens = ["spacing", "typography"]
          .map((name) => read(`../../../../../packages/rialto/src/tokens/${name}.css`))
          .join("\n");
        for (const [, name, value] of tokens.matchAll(/(--rialto-[\w-]+):\s*([^;]+);/g)) {
          if (name && value) vars.set(name, value.trim());
        }
        for (
          let el: HTMLElement | null = screen.getByTestId("now-line");
          el;
          el = el.parentElement
        ) {
          for (const name of Array.from(el.style)) {
            if (name.startsWith("--") && !vars.has(name)) {
              vars.set(name, el.style.getPropertyValue(name));
            }
          }
        }
        const toPx = (value: string | undefined): number => {
          expect(value, "a CSS length").toBeDefined();
          const resolved = (value ?? "").replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
            const found = vars.get(name);
            if (found === undefined) throw new Error(`${name} is not defined for the now chip`);
            return found;
          });
          let total = 0;
          for (const [, sign, amount, unit] of resolved.matchAll(/([+-]\s+)?([\d.]+)(px|rem)/g)) {
            const px = Number(amount) * (unit === "rem" ? 16 : 1);
            total += sign?.trim() === "-" ? -px : px;
          }
          return total;
        };

        const headerHeight = parseFloat(header.style.height);
        const headingBottom =
          headerHeight - toPx(declaration("hourHeader", "padding-block-end") ?? "0px");
        expect(declaration("currentTimeLabel", "line-height")).toBe("1");
        const chipTop = toPx(declaration("currentTimeLabel", "inset-block-start"));
        const chipBottom =
          chipTop +
          toPx(declaration("currentTimeLabel", "font-size")) +
          2 * toPx(declaration("currentTimeLabel", "padding-block"));

        // Hour headings fill [0, headingBottom]; the first row (and its booking) starts at headerHeight.
        expect(chipTop).toBeGreaterThanOrEqual(headingBottom);
        expect(chipBottom).toBeLessThanOrEqual(headerHeight);
      }
    );

    it("does not render the now-line for another date, even at 20:00 local", () => {
      atLocal(20);
      render(<TimelineGrid {...defaultProps} date="2020-01-01" />);
      expect(screen.queryByTestId("now-line")).toBeNull();
      expect(screen.getByRole("grid").querySelector(".currentTimeIndicator")).toBeNull();
    });

    it("does not render the now-line outside service hours", () => {
      const { today } = atLocal(9);
      render(<TimelineGrid {...defaultProps} date={today} />);
      expect(screen.queryByTestId("now-line")).toBeNull();
    });

    it("scrolls the grid so the now-line sits a quarter of the way across on mount (A5.1)", () => {
      const { today } = atLocal(20);
      const scrollTo = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollTo", {
        value: scrollTo,
        configurable: true,
      });
      Object.defineProperty(HTMLElement.prototype, "clientWidth", {
        value: 800,
        configurable: true,
      });
      try {
        render(<TimelineGrid {...defaultProps} date={today} />);
        // left = 120 + 1080 - 800 * 0.25 = 1000
        expect(scrollTo).toHaveBeenCalledWith({ left: 1000, behavior: expect.any(String) });
      } finally {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
        Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
      }
    });

    it("starts each name cell's content on a whole pixel, so the sticky column cannot round apart from its row (#14376)", () => {
      const css = readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "TimelineGrid.module.css"),
        "utf8"
      );
      const cell = css.match(/\.tableNameCell\s*\{[^}]*\}/)?.[0] ?? "";
      expect(cell).toMatch(/align-items:\s*flex-start;/);
      expect(cell).toMatch(/padding-block-start:\s*calc\(var\(--rialto-space-xs\) - 1px\);/);
    });

    it("paints the now-line and its dot with the accent token, never the error token (xcut G)", () => {
      const css = readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "TimelineGrid.module.css"),
        "utf8"
      );
      const block = (name: string) => {
        const match = css.match(new RegExp(`\\.${name}\\s*\\{[^}]*\\}`));
        expect(match, `.${name} block`).not.toBeNull();
        return match?.[0] ?? "";
      };
      for (const name of ["currentTimeIndicator", "currentTimeDot"]) {
        expect(block(name)).toContain("var(--rialto-accent)");
        expect(block(name)).not.toContain("--rialto-error");
      }
    });
  });

  describe("table status menu stacking (browser-found, item 16)", () => {
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "TimelineGrid.module.css"),
      "utf8"
    );

    it("raises the open row's sticky cell above the rows after it", () => {
      expect(css).toMatch(
        /\.tableNameCell:has\(\[aria-expanded="true"\]\)\s*\{[^}]*z-index:\s*calc\(var\(--rialto-z-sticky\) \+ 1\)/
      );
    });

    it("gives the scroller room for the last row's open menu", () => {
      expect(css).toMatch(/\.gridWrapper:has\(\[role="menu"\]\)\s*\{[^}]*padding-block-end/);
    });

    it("opens the last row's status menu upward on a multi-row grid so vertical scrolling never clips it (#15503)", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByTestId("table-status-table-1")).toHaveAttribute("data-side", "bottom");
      expect(screen.getByTestId("table-status-table-2")).toHaveAttribute("data-side", "top");
    });

    it("opens downward on a single-row grid so the menu does not cover the header (#15503)", () => {
      render(<TimelineGrid {...defaultProps} tables={[defaultTables[0]!]} reservations={[]} />);
      expect(screen.getByTestId("table-status-table-1")).toHaveAttribute("data-side", "bottom");
    });
  });

  describe("sticky header and now chip vertical scrolling (#15503)", () => {
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "TimelineGrid.module.css"),
      "utf8"
    );
    const ruleBody = (selector: string) => {
      const match = css.match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`));
      expect(match, `.${selector} rule`).not.toBeNull();
      return match?.[1] ?? "";
    };

    it("bounds .gridFrame and lets .gridWrapper shrink so the wrapper scrolls vertically", () => {
      const frame = ruleBody("gridFrame");
      expect(frame).toMatch(/display:\s*flex;/);
      expect(frame).toMatch(/flex-direction:\s*column;/);
      expect(frame).toMatch(/max-block-size:\s*100%;/);

      const wrapper = ruleBody("gridWrapper");
      expect(wrapper).toMatch(/min-block-size:\s*0;/);
      expect(wrapper).toMatch(/max-block-size:\s*max\(16rem,\s*calc\(100dvh - 14rem\)\);/);
      expect(wrapper).toMatch(/overflow:\s*auto;/);
    });

    it("anchors the full-height now-line to the inner grid canvas, not the scrollport", () => {
      const canvas = ruleBody("gridCanvas");
      expect(canvas).toMatch(/position:\s*relative;/);
      render(<TimelineGrid {...defaultProps} />);
      const grid = screen.getByRole("grid");
      expect(grid.querySelector(".gridCanvas")).not.toBeNull();
    });

    it("keeps the now chip sticky vertically inside the header strip without sticking horizontally", () => {
      const label = ruleBody("currentTimeLabel");
      expect(label).toMatch(/position:\s*sticky;/);
      expect(label).not.toMatch(/inset-inline-start:/);
    });
  });

  describe("guest signal badges", () => {
    it("hands each block its badge from guestSignalBadges by reservation id", () => {
      const badge = { minutes: 15, eta: "2026-05-14T18:15:00.000Z", held: true };
      render(<TimelineGrid {...defaultProps} guestSignalBadges={new Map([["res-1", badge]])} />);
      expect(screen.getByTestId("reservation-res-1")).toHaveAttribute("data-late-minutes", "15");
      expect(screen.getByTestId("reservation-res-2")).not.toHaveAttribute("data-late-minutes");
    });

    it("hands no block a badge when guestSignalBadges is absent", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByTestId("reservation-res-1")).not.toHaveAttribute("data-late-minutes");
    });
  });

  describe("seated blocks", () => {
    it("marks a block seated when its id is in seatedIds", () => {
      render(<TimelineGrid {...defaultProps} seatedIds={new Set(["res-1"])} />);
      expect(screen.getByTestId("reservation-res-1")).toHaveAttribute("data-seated", "true");
      expect(screen.getByTestId("reservation-res-2")).toHaveAttribute("data-seated", "false");
      expect(screen.getByTestId("reservation-res-3")).toHaveAttribute("data-seated", "false");
    });

    it("marks nothing seated when seatedIds is absent", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByTestId("reservation-res-1")).toHaveAttribute("data-seated", "false");
    });
  });

  describe("empty night", () => {
    const emptyNight = (variant: "today" | "otherDate") => ({
      variant,
      dateLabel: "Thursday, May 14",
      onWalkIn: vi.fn(),
      onToday: vi.fn(),
    });

    it("overlays the quiet-night card while keeping every table row rendered (P02)", () => {
      render(<TimelineGrid {...defaultProps} reservations={[]} emptyNight={emptyNight("today")} />);
      const overlay = screen.getByTestId("timeline-empty-night");
      expect(overlay).toHaveTextContent("Quiet so far.");
      expect(screen.getByTestId("table-row-table-1")).toBeInTheDocument();
      expect(screen.getByTestId("table-row-table-2")).toBeInTheDocument();
      // Beside the grid, not inside it: role="grid" admits only rows, and the scroller
      // would carry the card away with the now-line scroll.
      const grid = screen.getByRole("grid");
      expect(grid).not.toContainElement(overlay);
      expect(overlay.closest(".gridFrame")).toBe(grid.parentElement);
    });

    it("offers Walk-in tonight and Back to today on another date", () => {
      const tonight = emptyNight("today");
      const { unmount } = render(
        <TimelineGrid {...defaultProps} reservations={[]} emptyNight={tonight} />
      );
      fireEvent.click(
        within(screen.getByTestId("timeline-empty-night")).getByRole("button", {
          name: "Walk-in",
        })
      );
      expect(tonight.onWalkIn).toHaveBeenCalledTimes(1);
      unmount();

      const other = emptyNight("otherDate");
      render(
        <TimelineGrid {...defaultProps} reservations={[]} date="2026-05-20" emptyNight={other} />
      );
      fireEvent.click(
        within(screen.getByTestId("timeline-empty-night")).getByRole("button", {
          name: "Back to today",
        })
      );
      expect(other.onToday).toHaveBeenCalledTimes(1);
    });

    it("renders no overlay when emptyNight is null even with zero reservations", () => {
      render(<TimelineGrid {...defaultProps} reservations={[]} emptyNight={null} />);
      expect(screen.queryByTestId("timeline-empty-night")).toBeNull();
    });
  });

  describe("bottom inset", () => {
    it("reserves the sheet's height as scroll padding so a scrolled-to block clears it", () => {
      render(<TimelineGrid {...defaultProps} bottomInset="240px" />);
      expect(screen.getByRole("grid").style.scrollPaddingBlockEnd).toBe("240px");
    });

    it("reserves nothing when no sheet is open", () => {
      render(<TimelineGrid {...defaultProps} />);
      expect(screen.getByRole("grid").style.scrollPaddingBlockEnd).toBe("");
    });
  });

  describe("row sorting (reserved tables to top)", () => {
    const fourTables = [
      makeTable({ id: "table-1", name: "Table 1", tableNumber: "T1", status: "DIRTY" }),
      makeTable({ id: "table-2", name: "Table 2", tableNumber: "T2", status: "AVAILABLE" }),
      makeTable({ id: "table-3", name: "Table 3", tableNumber: "T3", status: "OCCUPIED" }),
      makeTable({ id: "table-4", name: "Table 4", tableNumber: "T4", status: "READY" }),
    ];

    const rowOrder = () =>
      screen
        .getAllByTestId(/^table-row-/)
        .map((el) => el.getAttribute("data-testid")?.replace("table-row-", ""));

    it("sorts tables with reservations above empty tables while preserving relative order in each group", () => {
      const reservations = [
        makeReservation({ id: "res-4", tableId: "table-4", guestName: "Fourth" }),
        makeReservation({ id: "res-2", tableId: "table-2", guestName: "Second" }),
      ];

      render(<TimelineGrid tables={fourTables} reservations={reservations} date="2026-05-14" />);

      expect(rowOrder()).toEqual(["table-2", "table-4", "table-1", "table-3"]);
    });

    it("preserves original table order on an empty night", () => {
      render(<TimelineGrid tables={fourTables} reservations={[]} date="2026-05-14" />);
      expect(rowOrder()).toEqual(["table-1", "table-2", "table-3", "table-4"]);
    });

    it("keeps tables with rendered CANCELLED or NO_SHOW reservations at the top", () => {
      const reservations = [
        makeReservation({ id: "res-c", tableId: "table-3", status: "CANCELLED" }),
        makeReservation({ id: "res-n", tableId: "table-4", status: "NO_SHOW" }),
      ];

      render(<TimelineGrid tables={fourTables} reservations={reservations} date="2026-05-14" />);

      expect(rowOrder()).toEqual(["table-3", "table-4", "table-1", "table-2"]);
    });

    it("sorts all constituent tables of a combined reservation to the top", () => {
      const reservations = [
        makeReservation({
          id: "res-combo",
          tableId: "table-2",
          combinationId: "combo-1",
          combinedTableIds: ["table-2", "table-4"],
        }),
      ];

      render(<TimelineGrid tables={fourTables} reservations={reservations} date="2026-05-14" />);

      expect(rowOrder()).toEqual(["table-2", "table-4", "table-1", "table-3"]);
    });

    it("keeps TableStatusMenu, openings, and keyboard navigation aligned with reordered rows", () => {
      const onTableStatusChange = vi.fn();
      const reservations = [
        makeReservation({ id: "res-2", tableId: "table-2", guestName: "Second" }),
        makeReservation({ id: "res-4", tableId: "table-4", guestName: "Fourth" }),
      ];

      render(
        <TimelineGrid
          tables={fourTables}
          reservations={reservations}
          date="2026-05-14"
          onTableStatusChange={onTableStatusChange}
          openings={[
            {
              tableId: "table-1",
              table: "Table 1",
              partySize: 2,
              time: "2026-05-14T17:00:00Z",
              end: "2026-05-14T18:00:00Z",
              buffer: 0,
              experience: {
                id: "exp-1",
                name: "Early seating",
                from: "17:00",
                until: "18:00",
                minPartySize: 1,
                maxPartySize: 2,
                spend: 50,
                durationMinutes: 60,
              },
            },
          ]}
        />
      );

      // Reordered rows: table-2 (row 0), table-4 (row 1), table-1 (row 2), table-3 (row 3)
      expect(rowOrder()).toEqual(["table-2", "table-4", "table-1", "table-3"]);

      // Opening stays attached to empty table-1, which was NOT hoisted to top.
      expect(screen.getByTestId("table-row-table-1")).toContainElement(
        screen.getByText("Early seating")
      );

      // Status menu inside row 0 acts on table-2.
      fireEvent.click(screen.getByTestId("table-status-item-table-2"));
      expect(onTableStatusChange).toHaveBeenCalledWith("table-2", "DIRTY");

      // Keyboard navigation follows reordered rows: ArrowRight -> table-2's res-2, ArrowDown -> table-4's res-4.
      const grid = screen.getByRole("grid");
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(screen.getByTestId("reservation-res-2").dataset.focused).toBe("true");
      fireEvent.keyDown(grid, { key: "ArrowDown" });
      expect(screen.getByTestId("reservation-res-4").dataset.focused).toBe("true");
      // Active grid cell focus ring moved to row 1, col 1 (aligned with reordered table-4).
      expect(screen.getByTestId("grid-cell-1-1").className).toContain("hourGridLineActive");
    });

    it("reorders dynamically when a reservation is added to or moved to a previously empty table", () => {
      const initialReservations = [makeReservation({ id: "res-4", tableId: "table-4" })];
      const { rerender } = render(
        <TimelineGrid tables={fourTables} reservations={initialReservations} date="2026-05-14" />
      );
      expect(rowOrder()).toEqual(["table-4", "table-1", "table-2", "table-3"]);

      rerender(
        <TimelineGrid
          tables={fourTables}
          reservations={[
            ...initialReservations,
            makeReservation({ id: "res-3", tableId: "table-3" }),
          ]}
          date="2026-05-14"
        />
      );
      expect(rowOrder()).toEqual(["table-3", "table-4", "table-1", "table-2"]);
    });
  });

  describe("reservation positioning", () => {
    it("starts early enough to show a morning booking (#14529)", () => {
      const brunch = makeReservation({
        id: "res-brunch",
        tableId: "table-1",
        startTime: "2026-05-14T09:30:00",
        endTime: "2026-05-14T11:00:00",
      });
      render(<TimelineGrid {...defaultProps} reservations={[brunch]} />);

      expect(screen.getByText("9 AM")).toBeInTheDocument();
      expect(screen.queryByText("8 AM")).not.toBeInTheDocument();
      // Half an hour into the first 120 px column.
      expect(parseFloat(screen.getByTestId("reservation-res-brunch").style.left)).toBe(60);
    });

    it("positions reservation blocks with numeric left and width", () => {
      // Use local-time ISO strings so getHours() works regardless of TZ
      const localRes = makeReservation({
        id: "res-pos",
        tableId: "table-1",
        startTime: "2026-05-14T18:00:00",
        endTime: "2026-05-14T20:00:00",
      });
      render(<TimelineGrid {...defaultProps} reservations={[localRes]} startHour={11} />);
      const block = screen.getByTestId("reservation-res-pos");
      // left = ((18*60 - 11*60) / 60) * 120 = 840
      const leftVal = parseFloat(block.style.left);
      expect(leftVal).toBe(840);
      // width = ((120 min / 60) * 120) - 4 = 236
      const widthVal = parseFloat(block.style.width);
      expect(widthVal).toBe(236);
    });
  });

  describe("a party on joined tables (#14299)", () => {
    const joined = makeReservation({
      id: "res-joined",
      tableId: "table-1",
      combinedTableIds: ["table-1", "table-2"],
    });
    const blocks = () => screen.getAllByTestId("reservation-res-joined");

    it("shows the booking on every table it takes", () => {
      render(<TimelineGrid {...defaultProps} tables={defaultTables} reservations={[joined]} />);
      expect(blocks()).toHaveLength(2);
    });

    it.each([
      ["its own table", defaultTables, ["false", "true"]],
      [
        "the first table shown when its own is not",
        [defaultTables[1]!, makeTable({ id: "table-3" })],
        ["false", "true"],
      ],
    ])("marks every block but the one on %s as a repeat", (_, tables, repeats) => {
      const party = { ...joined, combinedTableIds: ["table-1", "table-2", "table-3"] };
      render(<TimelineGrid {...defaultProps} tables={tables} reservations={[party]} />);
      expect(blocks().map((block) => block.dataset.repeat)).toEqual(repeats);
    });

    it("says once that the party is late", () => {
      const badges = new Map([
        [joined.id, { minutes: 15, eta: "2026-05-14T18:15:00.000Z", held: true }],
      ]);
      render(
        <TimelineGrid
          {...defaultProps}
          tables={defaultTables}
          reservations={[joined]}
          guestSignalBadges={badges}
        />
      );
      expect(blocks().map((block) => block.dataset.lateMinutes)).toEqual(["15", undefined]);
    });

    it("is one stop for the arrow keys", () => {
      const next = makeReservation({ id: "res-next", tableId: "table-2" });
      render(
        <TimelineGrid {...defaultProps} tables={defaultTables} reservations={[joined, next]} />
      );
      const grid = screen.getByRole("grid");
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(blocks().map((block) => block.dataset.focused)).toEqual(["true", "true"]);
      fireEvent.keyDown(grid, { key: "ArrowRight" });
      expect(screen.getByTestId("reservation-res-next").dataset.focused).toBe("true");
    });
  });
});
