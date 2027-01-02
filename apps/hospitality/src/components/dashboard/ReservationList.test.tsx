import { describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { ReservationList } from "./ReservationList.js";
import type { Reservation } from "@mbe/types";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Card: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div data-testid="card" data-title={title}>
      {children}
    </div>
  ),
  Text: ({
    children,
    variant,
    color,
  }: {
    children?: React.ReactNode;
    variant?: string;
    color?: string;
  }) => (
    <span data-testid="text" data-variant={variant} data-color={color}>
      {children}
    </span>
  ),
  Badge: ({
    children,
    variant,
    size,
  }: {
    children?: React.ReactNode;
    variant?: string;
    size?: string;
  }) => (
    <span data-testid="badge" data-variant={variant} data-size={size}>
      {children}
    </span>
  ),
  EmptyState: ({ heading, description }: { heading?: string; description?: string }) => (
    <div>
      {heading ? <h2>{heading}</h2> : null}
      {description ? <p>{description}</p> : null}
    </div>
  ),
  SkeletonGroup: ({ children }: { children: React.ReactNode }) => (
    <div role="status" data-testid="skeleton-group">
      {children}
    </div>
  ),
  Skeleton: ({ variant, height, width }: { variant?: string; height?: string; width?: string }) => (
    <div data-testid="skeleton" data-variant={variant} data-height={height} data-width={width} />
  ),
}));

const mockReservation = (overrides: Partial<Reservation> = {}): Reservation => ({
  id: "res-1",
  venueId: "venue-1",
  guestName: "John Doe",
  startTime: "18:00",
  partySize: 4,
  status: "CONFIRMED",
  date: "2025-01-01",
  endTime: "19:30",
  notes: null,
  cancellationReason: null,
  cancellationNote: null,
  guestEmail: null,
  guestPhone: null,
  guestId: null,
  userId: null,
  occasion: null,
  seatingPreference: null,
  tableId: "table-1",
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
  ...overrides,
});

describe("ReservationList", () => {
  it("shows nothing for a load under 200 ms (ADR-057)", () => {
    vi.useFakeTimers();
    try {
      render(<ReservationList reservations={[]} isLoading={true} />);
      expect(screen.queryByTestId("skeleton-group")).toBeNull();
      expect(screen.queryByText("No reservations today")).toBeNull();
      act(() => {
        vi.advanceTimersByTime(199);
      });
      expect(screen.queryByTestId("skeleton-group")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("announces a load past 200 ms through a SkeletonGroup", () => {
    vi.useFakeTimers();
    try {
      render(<ReservationList reservations={[]} isLoading={true} />);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByTestId("skeleton-group")).toContainElement(screen.getByTestId("skeleton"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("should show 'No reservations today' when empty", () => {
    render(<ReservationList reservations={[]} isLoading={false} />);
    expect(screen.getByText("No reservations today")).toBeDefined();
  });

  it("should render reservations sorted by time", () => {
    const reservations = [
      mockReservation({ id: "res-1", startTime: "19:00", status: "CONFIRMED" }),
      mockReservation({ id: "res-2", startTime: "17:00", status: "CONFIRMED" }),
      mockReservation({ id: "res-3", startTime: "18:30", status: "CONFIRMED" }),
    ];
    render(<ReservationList reservations={reservations} isLoading={false} />);

    const items = screen.getAllByRole("listitem");
    expect(items.length).toBe(3);
    // Check first item is 5:00 PM (17:00)
    expect(items[0]!.textContent).toMatch(/5:00\sPM/);
    // Check last item is 7:00 PM (19:00)
    expect(items[2]!.textContent).toMatch(/7:00\sPM/);
  });

  it("should display guest name or 'Walk-in'", () => {
    const reservations = [
      mockReservation({ id: "res-1", guestName: "Jane Smith" }),
      mockReservation({ id: "res-2", guestName: null }),
    ];
    render(<ReservationList reservations={reservations} isLoading={false} />);

    expect(screen.getByText("Jane Smith")).toBeDefined();
    expect(screen.getByText("Walk-in")).toBeDefined();
  });

  it("should display party size", () => {
    const reservations = [
      mockReservation({ id: "res-1", partySize: 2 }),
      mockReservation({ id: "res-2", partySize: 6 }),
    ];
    render(<ReservationList reservations={reservations} isLoading={false} />);

    expect(screen.getByText("Party of 2")).toBeDefined();
    expect(screen.getByText("Party of 6")).toBeDefined();
  });

  it("should display status badge", () => {
    const reservations = [
      mockReservation({ id: "res-1", status: "PENDING" }),
      mockReservation({ id: "res-2", status: "CONFIRMED" }),
      mockReservation({ id: "res-3", status: "CANCELLED" }),
    ];
    render(<ReservationList reservations={reservations} isLoading={false} />);

    // Human labels from STATUS_LABEL, never the raw enum (ux.md Screen 8).
    expect(screen.getByText("Pending")).toBeDefined();
    expect(screen.getByText("Confirmed")).toBeDefined();
    expect(screen.queryByText("PENDING")).toBeNull();
    expect(screen.queryByText("CONFIRMED")).toBeNull();
  });

  it("should filter out CANCELLED reservations", () => {
    const reservations = [
      mockReservation({ id: "1", status: "CONFIRMED" }),
      mockReservation({ id: "2", status: "CANCELLED" }),
    ];
    render(<ReservationList reservations={reservations} isLoading={false} />);

    expect(screen.queryByText("Cancelled")).toBeNull();
    expect(screen.queryByText("CANCELLED")).toBeNull();
  });

  it("should filter out NO_SHOW reservations", () => {
    const reservations = [
      mockReservation({ id: "1", status: "CONFIRMED" }),
      mockReservation({ id: "2", status: "NO_SHOW" }),
    ];
    render(<ReservationList reservations={reservations} isLoading={false} />);

    expect(screen.queryByText("No Show")).toBeNull();
    expect(screen.queryByText("NO_SHOW")).toBeNull();
  });

  it("should include PENDING and COMPLETED reservations", () => {
    const reservations = [
      mockReservation({ id: "res-1", status: "PENDING" }),
      mockReservation({ id: "res-2", status: "COMPLETED" }),
    ];
    render(<ReservationList reservations={reservations} isLoading={false} />);

    expect(screen.getByText("Pending")).toBeDefined();
    expect(screen.getByText("Completed")).toBeDefined();
  });
});
