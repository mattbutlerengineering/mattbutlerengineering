import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { TimelineMobileView, type TimelineMobileViewProps } from "./TimelineMobileView.js";
import type { Reservation, Table } from "@mbe/types";

/* ── Fixtures ───────────────────────────────────────── */

const START = new Date(2026, 8, 9, 18, 0).toISOString();
const END = new Date(2026, 8, 9, 20, 0).toISOString();

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "r1",
    date: "2026-09-09",
    startTime: START,
    endTime: END,
    partySize: 2,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Alice",
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "t1",
    venueId: "venue-1",
    createdAt: START,
    updatedAt: START,
    ...overrides,
  };
}

function makeTable(overrides: Partial<Table> = {}): Table {
  return {
    id: "t1",
    name: "Table 1",
    tableNumber: null,
    capacity: 4,
    minCovers: 1,
    maxCovers: null,
    location: null,
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: START,
    updatedAt: START,
    ...overrides,
  };
}

const alice = makeReservation({ id: "r1", guestName: "Alice", status: "CONFIRMED" });
const bob = makeReservation({ id: "r2", guestName: "Bob", status: "COMPLETED" });
const cara = makeReservation({ id: "r3", guestName: "Cara", status: "PENDING" });
const dan = makeReservation({ id: "r4", guestName: "Dan", status: "CANCELLED" });

function renderView(overrides: Partial<TimelineMobileViewProps> = {}) {
  return render(
    <TimelineMobileView
      reservations={[alice, bob, cara, dan]}
      tables={[makeTable()]}
      onReservationClick={vi.fn()}
      {...overrides}
    />
  );
}

/** A reservation card is a button whose name starts with the guest's name. */
const card = (guestName: string) =>
  screen.queryByRole("button", { name: new RegExp(`^${guestName} \\d`) });

/* ── Tests ──────────────────────────────────────────── */

describe("TimelineMobileView", () => {
  describe("status chips (A4.2 phone half, P12)", () => {
    it("labels the CONFIRMED chip 'Confirmed' — never 'Seated', which is a fact about the floor", () => {
      renderView();
      expect(screen.getByRole("button", { name: "Confirmed" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Seated" })).toBeNull();
    });

    it("still filters CONFIRMED ∪ COMPLETED under the Confirmed chip", () => {
      renderView();
      fireEvent.click(screen.getByRole("button", { name: "Confirmed" }));
      expect(card("Alice")).toBeInTheDocument();
      expect(card("Bob")).toBeInTheDocument();
      expect(card("Cara")).toBeNull();
      expect(card("Dan")).toBeNull();
    });
  });

  it("lists every party still expected under Upcoming, confirmed or not", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-10T18:00:00Z"));
    try {
      const at = (guestName: string, from: string, to: string, status = "CONFIRMED") =>
        makeReservation({
          id: guestName,
          guestName,
          status: status as Reservation["status"],
          startTime: `2026-09-10T${from}:00Z`,
          endTime: `2026-09-10T${to}:00Z`,
        });
      renderView({
        reservations: [
          at("Later", "20:00", "22:00"),
          at("Unconfirmed", "20:00", "22:00", "PENDING"),
          at("Late", "17:45", "19:30"),
          at("Seated", "17:30", "19:00"),
          at("Over", "12:00", "14:00"),
          at("Gone", "20:00", "22:00", "CANCELLED"),
        ],
        seatedIds: new Set(["Seated"]),
      });
      fireEvent.click(screen.getByRole("button", { name: "Upcoming" }));
      for (const name of ["Later", "Unconfirmed", "Late"]) expect(card(name)).toBeInTheDocument();
      for (const name of ["Seated", "Over", "Gone"]) expect(card(name)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // The name regexes are the guard: axe's label-content-name-mismatch cannot run in jsdom
  // (no canvas getContext), so it lands in `incomplete` and never reports a violation.
  it("lists a party after midnight at the end of the night, not the start (#14462)", () => {
    const late = makeReservation({
      id: "r5",
      guestName: "Lena",
      startTime: new Date(2026, 8, 10, 0, 30).toISOString(),
      endTime: new Date(2026, 8, 10, 1, 30).toISOString(),
    });
    renderView({ reservations: [late, alice] });
    const cards = screen.getAllByRole("button", { name: /^(Alice|Lena) \d/ });
    expect(cards.map((c) => c.getAttribute("data-testid"))).toEqual([
      "reservation-block-r1",
      "reservation-block-r5",
    ]);
  });

  describe("label in name (WCAG 2.5.3)", () => {
    it("labels table numbers on the card and starts the accessible name with visible words", () => {
      render(
        <main>
          <TimelineMobileView
            reservations={[
              makeReservation({ guestName: "Jane Doe", partySize: 4, tableId: "t12" }),
            ]}
            tables={[makeTable({ id: "t12", tableNumber: "T12" })]}
            onReservationClick={vi.fn()}
          />
        </main>
      );
      expect(card("Jane Doe")).toHaveAccessibleName(
        /^Jane Doe \d{1,2}:\d{2} [AP]M – \d{1,2}:\d{2} [AP]M · 4 guests · Table T12 Confirmed$/
      );
    });

    it("names every table of a joined party, its own first (#14467)", () => {
      renderView({
        reservations: [makeReservation({ combinedTableIds: ["t2", "t1"] })],
        tables: [makeTable({ id: "t2", tableNumber: "5" }), makeTable({ tableNumber: "4" })],
      });
      expect(card("Alice")).toHaveAccessibleName(/ Table 4 \+ Table 5 Confirmed$/);
    });

    it("shows Unassigned without a table prefix when no table is assigned", () => {
      render(
        <TimelineMobileView
          reservations={[makeReservation({ guestName: "Jane Doe", tableId: "gone" })]}
          tables={[]}
          onReservationClick={vi.fn()}
        />
      );
      const name = card("Jane Doe");
      expect(name).toHaveAccessibleName(/ · Unassigned Confirmed$/);
      expect(name).not.toHaveAccessibleName(/Table/i);
    });

    it("uses the table name directly when tableNumber is absent, with ', seated' after status", () => {
      render(
        <TimelineMobileView
          reservations={[makeReservation({ guestName: "Jane Doe", partySize: 4 })]}
          tables={[makeTable()]}
          onReservationClick={vi.fn()}
          seatedIds={new Set(["r1"])}
        />
      );
      expect(card("Jane Doe")).toHaveAccessibleName(/ · Table 1 Confirmed, seated$/);
    });
  });

  describe("the Seated mark (ux Decision a)", () => {
    it("marks only the cards whose id is in seatedIds, and says so in the card's name", () => {
      renderView({ seatedIds: new Set(["r1"]) });
      const aliceCard = card("Alice")!;
      expect(within(aliceCard).getByRole("img", { name: "Seated" })).toBeInTheDocument();
      expect(aliceCard).toHaveAccessibleName(/, seated$/);
      for (const name of ["Bob", "Cara", "Dan"]) {
        const other = card(name)!;
        expect(within(other).queryByRole("img", { name: "Seated" })).toBeNull();
        expect(other).not.toHaveAccessibleName(/seated/);
      }
    });

    it("shows no mark when seatedIds is absent", () => {
      renderView();
      expect(screen.queryByRole("img", { name: "Seated" })).toBeNull();
    });
  });
});
