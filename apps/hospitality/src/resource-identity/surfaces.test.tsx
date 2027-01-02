import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import type { Guest, Reservation } from "@mbe/types";
import { HubRow } from "../components/availability/hub/HubRow.js";
import { ReservationCardList } from "../components/reservations/ReservationCardList.js";
import { GuestTable } from "../components/crm/GuestTable.js";
import { MemoryRouter } from "react-router";
import { identityOf, type ResourceId } from "./registry.js";

/**
 * Every surface that lists a resource draws that resource's chip and scope from the registry.
 * One table-driven test over the surfaces that render on their own; the page-level surfaces
 * (floor plans, sections, services, waitlist, reservations table) carry the same assertion in
 * their page tests.
 */

const hubText = (row: 1 | 2 | 3 | 4 | 5) => ({
  row,
  title: `Row ${row}`,
  lines: [{ text: "A line" }],
  detail: null,
});

const reservation = {
  id: "r1",
  date: "2026-01-15",
  startTime: "2026-01-15T18:00:00Z",
  endTime: "2026-01-15T20:00:00Z",
  partySize: 2,
  status: "CONFIRMED",
  notes: null,
  guestName: "Alice",
  guestEmail: null,
  tableId: "t1",
} as unknown as Reservation;

const guest = {
  id: "g1",
  name: "John Doe",
  email: "john@example.com",
  phone: null,
  visitCount: 2,
  notes: null,
  tags: [],
  dietaryRestrictions: [],
  lastVisit: null,
  staffNotes: [],
} as unknown as Guest;

interface Surface {
  readonly name: string;
  readonly resource: ResourceId;
  readonly element: () => ReactElement;
}

const hubSurface = (row: 1 | 2 | 3 | 4 | 5, resource: ResourceId): Surface => ({
  name: `hub row ${row}`,
  resource,
  element: () => (
    <MemoryRouter>
      <ul>
        <HubRow text={hubText(row)} action={null} serviceTo={null} marker={null} />
      </ul>
    </MemoryRouter>
  ),
});

const SURFACES: readonly Surface[] = [
  hubSurface(1, "regularHours"),
  hubSurface(2, "seasonalHours"),
  hubSurface(3, "dateException"),
  hubSurface(4, "closure"),
  hubSurface(5, "bookingRules"),
  {
    name: "guest table",
    resource: "guest",
    element: () => <GuestTable guests={[guest]} selectedGuestId={null} onRowClick={vi.fn()} />,
  },
];

describe("reservation cards name their table", () => {
  it("lead the table name with the Table chip, the name staying text beside it", () => {
    const { container } = render(
      <ReservationCardList
        reservations={[reservation]}
        tableNameFor={() => "Table 1"}
        onView={vi.fn()}
      />
    );
    const chip = container.querySelector('[data-resource="table"]');
    expect(chip, "table chip").not.toBeNull();
    expect(chip!.getAttribute("data-identity")).toBe(identityOf("table").slot);
    expect(chip!.closest("span")!.parentElement!.textContent).toContain("Table 1");
  });
});

describe("reservation cards name their guest", () => {
  it("lead the guest name with the Guest chip, the card keeping the Reservation scope", () => {
    const { container } = render(
      <ReservationCardList
        reservations={[reservation]}
        tableNameFor={() => "Table 1"}
        onView={vi.fn()}
      />
    );
    const heading = container.querySelector("h2")!;
    const chip = heading.querySelector('[data-resource="guest"]');
    expect(chip, "guest chip in the heading").not.toBeNull();
    expect(chip!.getAttribute("data-identity")).toBe(identityOf("guest").slot);
    expect(heading.querySelector('[data-resource="reservation"]')).toBeNull();
    expect(
      container.querySelector('[data-identity="' + identityOf("reservation").slot + '"]')
    ).not.toBeNull();
  });
});

describe("surfaces that list a resource", () => {
  it.each(SURFACES)("$name draws the $resource chip and scope from the registry", (surface) => {
    const { container } = render(surface.element());
    const slot = identityOf(surface.resource).slot;
    const chip = container.querySelector(`[data-resource="${surface.resource}"]`);
    expect(chip, "chip").not.toBeNull();
    expect(chip!.getAttribute("data-identity")).toBe(slot);
    // A scope (a card, list item or fieldset) carries the same slot, so its edge takes the hue.
    const scopes = [...container.querySelectorAll(`[data-identity="${slot}"]`)].filter(
      (el) => !el.hasAttribute("data-resource")
    );
    expect(scopes.length, "scope").toBeGreaterThan(0);
    // The scope encloses the chip: the card, row or list item carries the edge, not only the chip.
    expect(
      chip!.parentElement!.closest(`[data-identity="${slot}"]`),
      "enclosing scope"
    ).not.toBeNull();
  });
});
