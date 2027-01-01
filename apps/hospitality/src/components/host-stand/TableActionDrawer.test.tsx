import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Reservation, Table } from "@mbe/types";
vi.mock("../crm/GuestAllergies.js", () => ({
  GuestAllergies: ({ guestId }: { guestId: string }) => <p>allergies of {guestId}</p>,
}));

import { TableActionDrawer } from "./TableActionDrawer.js";

const baseTable = {
  id: "t1",
  name: "Table 12",
  tableNumber: "T12",
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
  location: null,
  isActive: true,
  priority: 0,
  status: "OCCUPIED",
  venueId: "v1",
  floorPlanId: "fp1",
  shapeMetadata: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
} as Table;

const seatedReservation = {
  id: "r1",
  date: "2026-06-15",
  startTime: "2026-06-15T19:00:00.000Z",
  endTime: "2026-06-15T21:00:00.000Z",
  partySize: 4,
  status: "CONFIRMED",
  notes: "Severe peanut allergy; celebrating birthday",
  cancellationReason: null,
  cancellationNote: null,
  guestName: "Elena Rostova",
  guestEmail: "elena@example.com",
  guestPhone: null,
  guestId: null,
  userId: null,
  occasion: "birthday",
  seatingPreference: "booth",
  tableId: "t1",
  venueId: "v1",
  createdAt: "2026-06-01T00:00:00Z",
  updatedAt: "2026-06-01T00:00:00Z",
} as Reservation;

describe("TableActionDrawer", () => {
  it("shows table label, capacity, section, seated guest, notes/allergies, and 1-tap Mark needs bussing for OCCUPIED", () => {
    const onStatusChange = vi.fn().mockResolvedValue(undefined);
    render(
      <TableActionDrawer
        table={baseTable}
        sectionName="Patio"
        reservation={seatedReservation}
        updatingTo={null}
        formatTime={(iso) => iso.slice(11, 16)}
        onStatusChange={onStatusChange}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText(/T12/)).toBeInTheDocument();
    expect(screen.getByText("Seats 4 guests")).toBeInTheDocument();
    expect(screen.getByText("4 in party")).toBeInTheDocument();
    expect(screen.getByText("Patio")).toBeInTheDocument();
    expect(screen.getByText("Elena Rostova")).toBeInTheDocument();
    expect(screen.getByText(/Severe peanut allergy/)).toBeInTheDocument();
    // The occasion and seating request, which a Host picks a table by (#15013).
    expect(screen.getByText("Birthday")).toBeInTheDocument();
    expect(screen.getByText("Prefers: Booth")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /mark needs bussing/i }));
    expect(onStatusChange).toHaveBeenCalledWith(baseTable, "DIRTY");
  });

  it("shows the allergies saved on the guest's profile, and asks for none without one (#15015)", () => {
    const props = {
      table: baseTable,
      updatingTo: null,
      formatTime: (iso: string) => iso.slice(11, 16),
      onStatusChange: vi.fn().mockResolvedValue(undefined),
      onClose: vi.fn(),
    };
    const { rerender } = render(
      <TableActionDrawer {...props} reservation={{ ...seatedReservation, guestId: "g7" }} />
    );
    expect(screen.getByText("allergies of g7")).toBeInTheDocument();
    rerender(<TableActionDrawer {...props} reservation={seatedReservation} />);
    expect(screen.queryByText(/allergies of/)).toBeNull();
  });

  it("offers Mark available and Mark ready for a DIRTY table", () => {
    const dirtyTable = { ...baseTable, status: "DIRTY" as const };
    const onStatusChange = vi.fn().mockResolvedValue(undefined);
    render(
      <TableActionDrawer
        table={dirtyTable}
        reservation={null}
        updatingTo={null}
        formatTime={(iso) => iso.slice(11, 16)}
        onStatusChange={onStatusChange}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /mark available/i }));
    expect(onStatusChange).toHaveBeenCalledWith(dirtyTable, "AVAILABLE");

    fireEvent.click(screen.getByRole("button", { name: /mark ready/i }));
    expect(onStatusChange).toHaveBeenCalledWith(dirtyTable, "READY");
  });

  it("shows only the pressed action as busy, and holds the other", () => {
    const dirtyTable = { ...baseTable, status: "DIRTY" as const };
    const onStatusChange = vi.fn().mockResolvedValue(undefined);
    render(
      <TableActionDrawer
        table={dirtyTable}
        reservation={null}
        updatingTo="READY"
        formatTime={(iso) => iso.slice(11, 16)}
        onStatusChange={onStatusChange}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: /mark ready/i })).toHaveAttribute(
      "aria-busy",
      "true"
    );
    const other = screen.getByRole("button", { name: /mark available/i });
    expect(other).not.toHaveAttribute("aria-busy");
    expect(other).toBeDisabled();
  });

  it("offers Seat walk-in for an AVAILABLE table", () => {
    const availableTable = { ...baseTable, status: "AVAILABLE" as const };
    const onStatusChange = vi.fn().mockResolvedValue(undefined);
    render(
      <TableActionDrawer
        table={availableTable}
        reservation={null}
        updatingTo={null}
        formatTime={(iso) => iso.slice(11, 16)}
        onStatusChange={onStatusChange}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText(/no active reservation/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /seat walk-in/i }));
    expect(onStatusChange).toHaveBeenCalledWith(availableTable, "OCCUPIED");
  });

  it("offers Mark available for a READY table", () => {
    const readyTable = { ...baseTable, status: "READY" as const };
    const onStatusChange = vi.fn().mockResolvedValue(undefined);
    render(
      <TableActionDrawer
        table={readyTable}
        reservation={null}
        updatingTo={null}
        formatTime={(iso) => iso.slice(11, 16)}
        onStatusChange={onStatusChange}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /mark available/i }));
    expect(onStatusChange).toHaveBeenCalledWith(readyTable, "AVAILABLE");
  });
});
