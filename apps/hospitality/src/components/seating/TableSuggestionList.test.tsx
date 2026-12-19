import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Table } from "@mbe/types";
import type { TableSuggestion } from "@mbe/availability";
import { TableSuggestionList } from "./TableSuggestionList.js";

function makeTable(overrides: Partial<Table> & { id: string }): Table {
  return {
    name: overrides.id,
    tableNumber: overrides.id,
    capacity: 4,
    minCovers: 1,
    maxCovers: 4,
    location: null,
    isActive: true,
    priority: 0,
    status: "AVAILABLE",
    venueId: "v1",
    floorPlanId: "fp1",
    shapeMetadata: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeSuggestion(
  overrides: Partial<TableSuggestion> & { tableId: string; rank: number }
): TableSuggestion {
  return {
    score: 100,
    wastedSeats: 0,
    nextBookingBufferMinutes: null,
    freeUntilNextMinutes: null,
    tightTurn: false,
    reason: {
      code: "exact_fit_clear",
      wastedSeats: 0,
      freeMinutes: null,
      bufferMinutes: null,
    },
    breakdown: { waste: 100, nextBooking: 30, sectionBalance: 0, preference: 0 },
    ...overrides,
  };
}

describe("TableSuggestionList", () => {
  it("renders nothing when there are no suggestions", () => {
    const { container } = render(
      <TableSuggestionList suggestions={[]} tables={[]} onSelect={vi.fn()} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders top pick and runner-up with localized one-line reasons and calls onSelect", () => {
    const onSelect = vi.fn();
    const tables = [
      makeTable({ id: "t1", name: "T4", tableNumber: "T4", capacity: 4 }),
      makeTable({ id: "t2", name: "T6", tableNumber: "T6", capacity: 6 }),
    ];
    const suggestions: TableSuggestion[] = [
      makeSuggestion({
        tableId: "t1",
        rank: 1,
        reason: {
          code: "exact_fit_quiet_section",
          wastedSeats: 0,
          freeMinutes: null,
          bufferMinutes: null,
          sectionActiveParties: 0,
        },
      }),
      makeSuggestion({
        tableId: "t2",
        rank: 2,
        wastedSeats: 2,
        reason: {
          code: "best_fit_before_next",
          wastedSeats: 2,
          freeMinutes: 120,
          bufferMinutes: 30,
        },
      }),
    ];

    render(
      <TableSuggestionList
        suggestions={suggestions}
        tables={tables}
        selectedTableId="t1"
        onSelect={onSelect}
      />
    );

    const topBtn = screen.getByRole("button", { name: /Top pick: T4/i });
    const runnerUpBtn = screen.getByRole("button", { name: /Runner-up: T6/i });
    expect(topBtn).toHaveAttribute("aria-pressed", "true");
    expect(topBtn).toHaveTextContent("Exact fit · quieter section");
    expect(runnerUpBtn).toHaveAttribute("aria-pressed", "false");
    expect(runnerUpBtn).toHaveTextContent("Smallest fit (+2 seats) · 120 min before next booking");

    fireEvent.click(runnerUpBtn);
    expect(onSelect).toHaveBeenCalledWith(tables[1]);
  });
});
