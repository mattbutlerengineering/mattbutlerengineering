import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { AutopilotMove, Reservation, Table } from "@mbe/types";
import { TimelineGrid } from "./TimelineGrid.js";

vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })),
});

const tables = [
  { id: "t1", name: "Table 1", capacity: 4, minCovers: 1, status: "AVAILABLE" },
  { id: "t2", name: "Table 2", capacity: 2, minCovers: 1, status: "AVAILABLE" },
] as unknown as Table[];

const booking = {
  id: "res-1",
  date: "2026-05-14",
  startTime: "2026-05-15T01:00:00.000Z",
  endTime: "2026-05-15T03:00:00.000Z",
  partySize: 2,
  status: "CONFIRMED",
  guestName: "Real Booking",
  tableId: "t1",
  venueId: "venue-1",
} as unknown as Reservation;

const ghost: AutopilotMove = {
  id: "reseat:res-1>t2",
  kind: "reseat",
  partyLabel: "Ana",
  reservationId: "res-1",
  waitlistEntryId: null,
  partySize: 2,
  fromTableId: "t1",
  fromTableName: "Table 1",
  toTableId: "t2",
  toTableName: "Table 2",
  startTime: "2026-05-15T01:00:00.000Z",
  endTime: "2026-05-15T03:00:00.000Z",
  reason: "r",
};

describe("TimelineGrid ghost blocks", () => {
  it("draws a suggested move in the target table's row, hidden from assistive tech", () => {
    render(
      <TimelineGrid tables={tables} reservations={[booking]} date="2026-05-14" ghosts={[ghost]} />
    );

    const row = screen.getByTestId("table-row-t2");
    const block = within(row).getByTestId("autopilot-ghost");
    expect(block.getAttribute("aria-hidden")).toBe("true");
    expect(block.textContent).toContain("Ana");
    expect(within(screen.getByTestId("table-row-t1")).queryByTestId("autopilot-ghost")).toBeNull();
  });

  it("is never focusable or clickable like a booking", () => {
    render(
      <TimelineGrid tables={tables} reservations={[booking]} date="2026-05-14" ghosts={[ghost]} />
    );
    const block = screen.getByTestId("autopilot-ghost");
    expect(block.tagName).not.toBe("BUTTON");
    expect(block.hasAttribute("tabindex")).toBe(false);
    expect(screen.getAllByRole("button", { name: /Real Booking/ })).toHaveLength(1);
  });

  it("labels an unnamed party by its size, never by an id", () => {
    render(
      <TimelineGrid
        tables={tables}
        reservations={[booking]}
        date="2026-05-14"
        ghosts={[{ ...ghost, partyLabel: null }]}
      />
    );
    expect(screen.getByTestId("autopilot-ghost").textContent).toContain("Party of 2");
  });

  it("keeps the ghost block on its target table when that empty table sorts below reserved tables", () => {
    const t2Booking = { ...booking, id: "res-2", tableId: "t2" } as Reservation;
    const ghostToEmptyT1: AutopilotMove = {
      ...ghost,
      id: "reseat:res-2>t1",
      reservationId: "res-2",
      fromTableId: "t2",
      fromTableName: "Table 2",
      toTableId: "t1",
      toTableName: "Table 1",
    };

    render(
      <TimelineGrid
        tables={tables}
        reservations={[t2Booking]}
        date="2026-05-14"
        ghosts={[ghostToEmptyT1]}
      />
    );

    const rowIds = screen.getAllByTestId(/^table-row-/).map((el) => el.getAttribute("data-testid"));
    expect(rowIds).toEqual(["table-row-t2", "table-row-t1"]);
    expect(within(screen.getByTestId("table-row-t1")).getByTestId("autopilot-ghost")).toBeVisible();
    expect(within(screen.getByTestId("table-row-t2")).queryByTestId("autopilot-ghost")).toBeNull();
  });

  it("draws nothing without ghosts", () => {
    render(<TimelineGrid tables={tables} reservations={[booking]} date="2026-05-14" />);
    expect(screen.queryByTestId("autopilot-ghost")).toBeNull();
  });
});
