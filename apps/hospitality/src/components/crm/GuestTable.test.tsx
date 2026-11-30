import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { GuestTable } from "./GuestTable.js";
import type { Guest } from "@mbe/types";
import type {
  BadgeProps,
  ButtonProps,
  CardProps,
  TagProps,
  TextProps,
} from "@mattbutlerengineering/rialto";

const textRenders = vi.hoisted(() => ({ calls: [] as unknown[] }));

vi.mock("@mattbutlerengineering/rialto", () => ({
  // ResourceChip resolves its glyph through getIcon; no glyph is fine for these assertions.
  getIcon: () => undefined,
  Badge: ({ children }: BadgeProps) => <span data-testid="badge">{children}</span>,
  Button: ({ children, onClick, className }: ButtonProps) => (
    <button className={className} onClick={onClick}>
      {children}
    </button>
  ),
  Card: ({ children }: CardProps) => <div data-testid="card">{children}</div>,
  Tag: ({ children }: TagProps) => <span data-testid="tag">{children}</span>,
  Text: ({ children }: TextProps) => {
    textRenders.calls.push(children);
    return <span>{children}</span>;
  },
}));

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "g1",
    name: "John Doe",
    email: "john@example.com",
    phone: "+15551234",
    visitCount: 5,
    notes: null,
    tags: [],
    dietaryRestrictions: [],
    lastVisit: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    venueId: "venue-1",
    lifetimeSpend: null,
    noShowCount: 0,
    riskScore: "standard",
    communicationPreference: "both",
    staffNotes: [],
    ...overrides,
  };
}

describe("GuestTable", () => {
  it("renders table headers", () => {
    render(<GuestTable guests={[makeGuest()]} selectedGuestId={null} onRowClick={vi.fn()} />);
    expect(screen.getByText("Guest")).toBeDefined();
    expect(screen.getByText("Contact")).toBeDefined();
    expect(screen.getAllByText("Visits").length).toBeGreaterThan(0);
    expect(screen.getByText("Last Visit")).toBeDefined();
    expect(screen.getByText("Tags")).toBeDefined();
  });

  it("renders guest name in each row", () => {
    render(
      <GuestTable
        guests={[makeGuest(), makeGuest({ id: "g2", name: "Jane Smith" })]}
        selectedGuestId={null}
        onRowClick={vi.fn()}
      />
    );
    expect(screen.getAllByText("John Doe").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Jane Smith").length).toBeGreaterThan(0);
  });

  it("renders guest email and phone", () => {
    render(
      <GuestTable
        guests={[makeGuest({ email: "john@example.com", phone: "+15551234" })]}
        selectedGuestId={null}
        onRowClick={vi.fn()}
      />
    );
    expect(screen.getAllByText("john@example.com").length).toBeGreaterThan(0);
    expect(screen.getAllByText("+15551234").length).toBeGreaterThan(0);
  });

  it("renders guest visit count", () => {
    render(
      <GuestTable
        guests={[makeGuest({ visitCount: 7 })]}
        selectedGuestId={null}
        onRowClick={vi.fn()}
      />
    );
    expect(screen.getAllByText("7").length).toBeGreaterThan(0);
  });

  it("renders guest tags", () => {
    render(
      <GuestTable
        guests={[makeGuest({ tags: ["vip"] })]}
        selectedGuestId={null}
        onRowClick={vi.fn()}
      />
    );
    expect(screen.getAllByTestId("tag").length).toBeGreaterThan(0);
  });

  it("renders guest notes", () => {
    render(
      <GuestTable
        guests={[makeGuest({ notes: "Window seat" })]}
        selectedGuestId={null}
        onRowClick={vi.fn()}
      />
    );
    expect(screen.getByText("Window seat")).toBeDefined();
  });

  it("calls onRowClick when clicking a row", () => {
    const onRowClick = vi.fn();
    render(<GuestTable guests={[makeGuest()]} selectedGuestId={null} onRowClick={onRowClick} />);
    const row = screen.getByRole("button", { name: "View details for John Doe" });
    fireEvent.click(row);
    expect(onRowClick).toHaveBeenCalledWith("g1");
  });

  it("calls onRowClick on keyboard Enter", () => {
    const onRowClick = vi.fn();
    render(<GuestTable guests={[makeGuest()]} selectedGuestId={null} onRowClick={onRowClick} />);
    const row = screen.getByRole("button", { name: "View details for John Doe" });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onRowClick).toHaveBeenCalledWith("g1");
  });

  it("preserves native row role on table rows (one per guest)", () => {
    render(
      <GuestTable
        guests={[makeGuest(), makeGuest({ id: "g2", name: "Jane Smith" })]}
        selectedGuestId={null}
        onRowClick={vi.fn()}
      />
    );
    // If a <tr> carries role="button" it stops being exposed as a "row" —
    // this only resolves to 3 (1 header + 2 guests) once the rows are
    // plain <tr> elements again.
    expect(screen.getAllByRole("row")).toHaveLength(3);
  });

  it("exposes the activation control as a button distinct from the row itself", () => {
    render(<GuestTable guests={[makeGuest()]} selectedGuestId={null} onRowClick={vi.fn()} />);
    const activationButton = screen.getByRole("button", { name: "View details for John Doe" });
    expect(activationButton.tagName).toBe("BUTTON");
    expect(activationButton.closest("tr")).not.toBeNull();
  });

  it("renders mobile cards for each guest", () => {
    render(
      <GuestTable
        guests={[makeGuest(), makeGuest({ id: "g2", name: "Jane Smith" })]}
        selectedGuestId={null}
        onRowClick={vi.fn()}
      />
    );
    // Mobile cards show the same names
    const names = screen.getAllByText("John Doe");
    expect(names.length).toBeGreaterThan(0);
  });

  it("re-renders only the previously and newly selected rows on selection change", () => {
    const guests = [
      makeGuest({ id: "g1", name: "Alice", email: null, phone: null }),
      makeGuest({ id: "g2", name: "Bob", email: null, phone: null }),
      makeGuest({ id: "g3", name: "Cara", email: null, phone: null }),
    ];
    const onRowClick = vi.fn();
    const { rerender } = render(
      <GuestTable guests={guests} selectedGuestId="g1" onRowClick={onRowClick} />
    );
    textRenders.calls.length = 0;
    rerender(<GuestTable guests={guests} selectedGuestId="g2" onRowClick={onRowClick} />);
    const count = (name: string) => textRenders.calls.filter((c) => c === name).length;
    expect(count("Alice")).toBeGreaterThan(0);
    expect(count("Bob")).toBeGreaterThan(0);
    expect(count("Cara")).toBe(0);
  });
});
