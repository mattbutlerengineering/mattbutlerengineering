import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ElementType, HTMLAttributes, ReactNode } from "react";
import {
  ReservationTimelineExamplePage,
  ROOM_COUNT,
  RESERVATION_DENSITY,
  reservationTimelineStatusLabel,
} from "./ReservationTimelineExamplePage.js";
import { defaultDateRange, makeReservations, makeRooms } from "../../data/tapechart-fixtures.js";

// ---------------------------------------------------------------------------
// Behavioral mock of @mattbutlerengineering/rialto.
//
// The real package resolves to an unbuilt dist in worktrees, so — like every
// other app page test — we stub it. Card/Button/Text/Divider are the pieces
// ExamplePageLayout renders through; the TapeChart stub reports what this
// page handed it (room/reservation counts, current selection) and renders
// one button per reservation so selection can be driven the way a user
// drives it. Rendering itself is proved by Playwright.
// ---------------------------------------------------------------------------

vi.mock("@mattbutlerengineering/rialto", () => {
  const Text = ({ as, children }: { as?: ElementType; children?: ReactNode }) => {
    const Tag = as ?? "p";
    return <Tag>{children}</Tag>;
  };
  const Stack = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  const Divider = () => <hr />;
  const Card = ({
    children,
    variant,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & { variant?: string }) => (
    <div data-variant={variant} {...rest}>
      {children}
    </div>
  );
  const Button = ({ children, ...rest }: HTMLAttributes<HTMLButtonElement>) => (
    <button type="button" {...rest}>
      {children}
    </button>
  );
  const TapeChart = ({
    rooms,
    reservations,
    onReservationClick,
    selectedReservationId,
    viewMode,
  }: {
    rooms: { id: string }[];
    reservations: { id: string; guestName?: string }[];
    onReservationClick?: (r: { id: string; guestName?: string }) => void;
    selectedReservationId?: string | null;
    viewMode?: string;
  }) => (
    <div
      data-testid="tapechart-stub"
      data-rooms={rooms.length}
      data-reservations={reservations.length}
      data-selected={selectedReservationId ?? ""}
      data-view-mode={viewMode ?? ""}
    >
      {reservations.map((r) => (
        <button key={r.id} type="button" onClick={() => onReservationClick?.(r)}>
          {r.guestName ?? r.id}
        </button>
      ))}
    </div>
  );
  const enUS = {
    tapeChart: {
      statusLabels: {
        tentative: "Tentative",
        confirmed: "Confirmed",
        checkedIn: "Checked in",
        checkedOut: "Checked out",
        cancelled: "Cancelled",
        noShow: "No Show",
      },
    },
  };
  return { Text, Stack, Divider, Card, Button, TapeChart, enUS };
});

describe("ReservationTimelineExamplePage", () => {
  it("renders inside ExamplePageLayout with the Reservation Timeline heading", () => {
    render(<ReservationTimelineExamplePage />);
    expect(screen.getByRole("heading", { name: "Reservation Timeline" })).toBeInTheDocument();
  });

  it("hands TapeChart the fixture rooms and reservations for the current date range", () => {
    render(<ReservationTimelineExamplePage />);
    const rooms = makeRooms(ROOM_COUNT);
    const { startDate, endDate } = defaultDateRange();
    const reservations = makeReservations(rooms, startDate, endDate, RESERVATION_DENSITY);

    const chart = screen.getByTestId("tapechart-stub");
    expect(chart).toHaveAttribute("data-rooms", String(ROOM_COUNT));
    expect(chart).toHaveAttribute("data-reservations", String(reservations.length));
    expect(reservations.length).toBeGreaterThan(0);
  });

  it("keeps a space before the inline click-handler code in the composition note", () => {
    render(<ReservationTimelineExamplePage />);
    const note = screen.getByRole("note", { name: "Composition note" });
    expect(note.textContent).toContain("through onReservationClick");
  });

  it("shows no selection details until a reservation bar is clicked", () => {
    render(<ReservationTimelineExamplePage />);
    expect(screen.queryByTestId("reservation-timeline-selection")).not.toBeInTheDocument();
  });

  it("clicking a reservation bar reveals its details and marks it selected", async () => {
    const user = userEvent.setup();
    render(<ReservationTimelineExamplePage />);

    const chart = screen.getByTestId("tapechart-stub");
    const firstBar = within(chart).getAllByRole("button")[0]!;
    const guestName = firstBar.textContent ?? "";
    await user.click(firstBar);

    const card = screen.getByTestId("reservation-timeline-selection");
    expect(card).toHaveTextContent(guestName);
    expect(chart).not.toHaveAttribute("data-selected", "");
  });

  it("prints the clicked reservation's own dates, the same ones the bar was given", async () => {
    const user = userEvent.setup();
    render(<ReservationTimelineExamplePage />);
    const rooms = makeRooms(ROOM_COUNT);
    const { startDate, endDate } = defaultDateRange();
    const reservations = makeReservations(rooms, startDate, endDate, RESERVATION_DENSITY);
    const target = reservations.find((r) => r.guestName);
    expect(target).toBeDefined();

    await user.click(screen.getByRole("button", { name: target!.guestName }));

    const card = screen.getByTestId("reservation-timeline-selection");
    expect(card).toHaveTextContent(`${target!.start} → ${target!.end}`);
  });

  it.each([
    ["checkedIn", "Checked in"],
    ["confirmed", "Confirmed"],
    ["tentative", "Tentative"],
  ] as const)(
    "shows a %s reservation's status as the human-readable label %s",
    async (status, label) => {
      const user = userEvent.setup();
      render(<ReservationTimelineExamplePage />);
      const rooms = makeRooms(ROOM_COUNT);
      const { startDate, endDate } = defaultDateRange();
      const reservations = makeReservations(rooms, startDate, endDate, RESERVATION_DENSITY);
      const targetIndex = reservations.findIndex((r) => r.status === status && r.guestName);
      expect(targetIndex, `fixture is missing a ${status} reservation`).toBeGreaterThanOrEqual(0);

      const chart = screen.getByTestId("tapechart-stub");
      await user.click(within(chart).getAllByRole("button")[targetIndex]!);

      const card = screen.getByTestId("reservation-timeline-selection");
      expect(card).toHaveTextContent(label);
      expect(card).not.toHaveTextContent(status);
    }
  );

  it("does not lock TapeChart to grid, so the Grid/List toggle can change the view", () => {
    render(<ReservationTimelineExamplePage />);
    expect(screen.getByTestId("tapechart-stub")).toHaveAttribute("data-view-mode", "");
  });
});

describe("reservationTimelineStatusLabel", () => {
  it.each([
    ["tentative", "Tentative"],
    ["confirmed", "Confirmed"],
    ["checkedIn", "Checked in"],
    ["checkedOut", "Checked out"],
    ["cancelled", "Cancelled"],
    ["noShow", "No Show"],
  ] as const)("maps %s to %s", (status, label) => {
    expect(reservationTimelineStatusLabel(status)).toBe(label);
    expect(reservationTimelineStatusLabel(status)).not.toBe(status);
  });
});
