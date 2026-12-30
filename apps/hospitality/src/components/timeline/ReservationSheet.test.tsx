import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { ReservationSheet, type ReservationSheetProps } from "./ReservationSheet.js";
import { RESERVATION_EDIT_TEST_ID } from "./seat-guest.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";
import enUS from "../../i18n/catalogs/en-US.json";
import type { Guest, Reservation, Table } from "@mbe/types";

/* ── Mocks ──────────────────────────────────────────── */

const mockUseGuest = vi.fn();
const mockUseDepositByReservation = vi.fn();

vi.mock("../../hooks/useGuests.js", () => ({
  useGuest: (id: string | null | undefined) => mockUseGuest(id),
}));

vi.mock("../../hooks/useDeposits.js", () => ({
  useDepositByReservation: (id: string | null | undefined) => mockUseDepositByReservation(id),
}));

vi.mock("./TimeUpgradeHistorySection.js", () => ({
  TimeUpgradeHistorySection: () => null,
}));

vi.mock("../crm/GuestCard.js", () => ({
  GuestCard: ({ guestId }: { guestId: string }) => <div data-testid="guest-card">{guestId}</div>,
}));

vi.mock("./StaffDepositSection.js", () => ({
  StaffDepositSection: ({
    reservationId,
    existingDeposit,
  }: {
    reservationId: string;
    existingDeposit: { status: string } | null;
  }) => (
    <div data-testid="staff-deposit-section">
      {reservationId}:{existingDeposit ? existingDeposit.status : "none"}
    </div>
  ),
}));

// Mock scrollIntoView for JSDOM (the Drawer's focus trap scrolls its first target).
window.HTMLElement.prototype.scrollIntoView = vi.fn();

/** A 500 the way `@mbe/api-client` raises it: `raw` is "<METHOD> <path> failed: 500 …". */
function serverError(method: string, path: string): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    method,
    path
  );
}

/* ── Fixtures ───────────────────────────────────────── */

const START = new Date(2026, 8, 9, 17, 30).toISOString();
const END = new Date(2026, 8, 9, 19, 30).toISOString();
const OCCUPIED_CAPTION = "Table 4 is still occupied — turn it or move the party.";

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "r1",
    date: "2026-09-09",
    startTime: START,
    endTime: END,
    partySize: 4,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Priya Shah",
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "t4",
    venueId: "venue-1",
    createdAt: START,
    updatedAt: START,
    ...overrides,
  };
}

function makeTable(overrides: Partial<Table> = {}): Table {
  return {
    id: "t4",
    name: "Table 4",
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

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "g1",
    venueId: "venue-1",
    name: "Priya Shah",
    email: "priya@example.com",
    phone: null,
    notes: null,
    visitCount: 1,
    noShowCount: 0,
    riskScore: "trusted",
    lifetimeSpend: null,
    lastVisit: null,
    tags: null,
    dietaryRestrictions: null,
    communicationPreference: "email",
    createdAt: START,
    updatedAt: START,
    ...overrides,
  } as Guest;
}

type HarnessProps = Omit<ReservationSheetProps, "expanded" | "onToggleExpanded">;

/** The page owns More's state; this harness plays that role so More still drives the sheet. */
function SheetHarness(props: HarnessProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <ReservationSheet
      {...props}
      expanded={expanded}
      onToggleExpanded={() => setExpanded((open) => !open)}
    />
  );
}

function baseProps(overrides: Partial<HarnessProps> = {}): HarnessProps {
  return {
    reservation: makeReservation(),
    tables: [makeTable()],
    seated: false,
    now: new Date(START),
    open: true,
    onClose: vi.fn(),
    onSeat: vi.fn().mockResolvedValue(undefined),
    onEdit: vi.fn(),
    onCancel: vi.fn(),
    onMarkNoShow: vi.fn(),
    ...overrides,
  };
}

function renderSheet(overrides: Partial<HarnessProps> = {}) {
  const props = baseProps(overrides);
  return { ...render(<SheetHarness {...props} />), props };
}

/**
 * rialto ships hashed CSS-module classes (`_compact_wnyls_88`), so a module-local name is
 * matched by its stem, not by string equality.
 */
function hasModuleClass(element: Element, name: string): boolean {
  const scoped = new RegExp(`^_${name}_[a-z0-9]+_\\d+$`);
  return element.className.split(/\s+/).some((cls) => cls === name || scoped.test(cls));
}

/**
 * The Drawer adds a size class for every size but the default (`variantClass` returns "" for
 * `size="default"`), so "default" is the absence of `compact` / `wide` / `full`.
 */
function drawerSize(element: Element): "compact" | "wide" | "full" | "default" {
  for (const name of ["compact", "wide", "full"] as const) {
    if (hasModuleClass(element, name)) return name;
  }
  return "default";
}

const seatButton = () => screen.queryByRole("button", { name: "Seat Guest" });
const moreButton = () => screen.getByRole("button", { name: /^More/ });

beforeEach(() => {
  mockUseGuest.mockReset();
  mockUseGuest.mockReturnValue({
    data: undefined,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
  mockUseDepositByReservation.mockReset();
  mockUseDepositByReservation.mockReturnValue({
    data: undefined,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
});

/* ── Tests ──────────────────────────────────────────── */

describe("ReservationSheet", () => {
  describe("summary row (ux Screen 4)", () => {
    it("is a bottom drawer named for the guest, with the party, time, table and status", () => {
      renderSheet();
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAccessibleName("Priya Shah");
      expect(within(dialog).getByText("party of 4")).toBeInTheDocument();
      expect(within(dialog).getByText("5:30 PM")).toBeInTheDocument();
      expect(within(dialog).getByText("Table 4")).toBeInTheDocument();
      expect(within(dialog).getByText("Confirmed")).toBeInTheDocument();
    });

    it("names every table of a joined party, its own first (#14467)", () => {
      renderSheet({
        reservation: makeReservation({ combinedTableIds: ["t4", "t5"] }),
        tables: [makeTable({ id: "t5", name: "Table 5" }), makeTable()],
      });
      expect(screen.getByText("Table 4 + Table 5")).toBeInTheDocument();
    });

    it("reads 'table unknown' when the table is absent from the list", () => {
      renderSheet({ tables: [] });
      expect(screen.getByText("table unknown")).toBeInTheDocument();
    });
  });

  describe("More ▾ (A5.3 sheet half, P13)", () => {
    it("has the compact class until More is pressed, default after, compact again on the second press", () => {
      renderSheet();
      const dialog = screen.getByRole("dialog");
      expect(drawerSize(dialog)).toBe("compact");
      expect(moreButton()).toHaveAttribute("aria-expanded", "false");

      fireEvent.click(moreButton());
      expect(drawerSize(dialog)).toBe("default");
      expect(moreButton()).toHaveAttribute("aria-expanded", "true");

      fireEvent.click(moreButton());
      expect(drawerSize(dialog)).toBe("compact");
      expect(moreButton()).toHaveAttribute("aria-expanded", "false");
    });

    it("is controlled: renders the expanded prop and reports More to its owner", () => {
      const onToggleExpanded = vi.fn();
      render(<ReservationSheet {...baseProps()} expanded onToggleExpanded={onToggleExpanded} />);
      const dialog = screen.getByRole("dialog");
      expect(drawerSize(dialog)).toBe("default");
      expect(moreButton()).toHaveAttribute("aria-expanded", "true");
      expect(moreButton()).toHaveAttribute("aria-controls");

      fireEvent.click(moreButton());
      expect(onToggleExpanded).toHaveBeenCalledTimes(1);
      expect(moreButton()).toHaveAttribute("aria-expanded", "true");
    });

    // Inverted on purpose (remembered-on-arrival M4.3): this test used to pin the notes behind
    // More. Special Requests now shows before More; the GuestCard, email and phone half stands.
    it("shows Special Requests before More, and reveals the GuestCard, email and phone only once expanded", () => {
      renderSheet({
        reservation: makeReservation({
          guestId: "g1",
          guestEmail: "priya@example.com",
          guestPhone: "+1 555 0100",
          notes: "Window seat",
        }),
      });
      const label = enUS.bookingWidget.specialRequests.label;
      expect(screen.getByRole("group", { name: label })).toBeInTheDocument();
      expect(screen.getByText("Window seat")).toBeInTheDocument();
      expect(screen.queryByTestId("guest-card")).toBeNull();
      expect(screen.queryByText("priya@example.com")).toBeNull();

      fireEvent.click(moreButton());
      expect(screen.getByTestId("guest-card")).toHaveTextContent("g1");
      expect(screen.getByText("priya@example.com")).toBeInTheDocument();
      expect(screen.getByText("+1 555 0100")).toBeInTheDocument();
      expect(screen.getByRole("group", { name: label })).toBeInTheDocument();
      expect(screen.getByText("Window seat")).toBeInTheDocument();
    });
  });

  it("shows the occasion and the seating request before More (#15013)", () => {
    renderSheet({
      reservation: makeReservation({ occasion: "date_night", seatingPreference: "booth" }),
    });
    expect(screen.getByText("Date Night")).toBeDefined();
    expect(screen.getByText("Prefers: Booth")).toBeDefined();
  });

  describe("Special Requests above the actions (remembered-on-arrival M4.3)", () => {
    const label = enUS.bookingWidget.specialRequests.label;

    it("opens at the default height with notes; More changes only aria-expanded and the revealed rows", () => {
      renderSheet({
        reservation: makeReservation({
          guestId: "g1",
          guestEmail: "priya@example.com",
          guestPhone: "+1 555 0100",
          notes: "Birthday celebration",
        }),
      });
      const dialog = screen.getByRole("dialog");
      expect(drawerSize(dialog)).toBe("default");
      expect(moreButton()).toHaveAttribute("aria-expanded", "false");

      fireEvent.click(moreButton());
      expect(moreButton()).toHaveAttribute("aria-expanded", "true");
      expect(drawerSize(dialog)).toBe("default");
      expect(screen.getByTestId("guest-card")).toBeInTheDocument();
      expect(screen.getByText("priya@example.com")).toBeInTheDocument();
      expect(screen.getByText("+1 555 0100")).toBeInTheDocument();
      expect(screen.getByRole("group", { name: label })).toBeInTheDocument();
    });

    it("stays compact with no group for whitespace-only notes", () => {
      renderSheet({ reservation: makeReservation({ notes: "   " }) });
      expect(drawerSize(screen.getByRole("dialog"))).toBe("compact");
      expect(screen.queryByRole("group", { name: label })).toBeNull();
    });

    it("puts the group before Seat Guest", () => {
      renderSheet({ reservation: makeReservation({ notes: "Birthday celebration" }) });
      const group = screen.getByRole("group", { name: label });
      const seat = screen.getByRole("button", { name: "Seat Guest" });
      expect(group.compareDocumentPosition(seat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });

  describe("deposit visibility (#5725 item 1)", () => {
    // A new element drops the section's state: a refund error must not follow staff to the next guest.
    it("starts the deposit section afresh for another reservation (#15129)", () => {
      const props = { ...baseProps(), expanded: true, onToggleExpanded: vi.fn() };
      const { rerender } = render(
        <ReservationSheet {...props} reservation={makeReservation({ id: "r1" })} />
      );
      const first = screen.getByTestId("staff-deposit-section");

      rerender(<ReservationSheet {...props} reservation={makeReservation({ id: "r2" })} />);

      expect(screen.getByTestId("staff-deposit-section")).not.toBe(first);
    });

    it("reveals StaffDepositSection with the fetched deposit only once expanded", () => {
      mockUseDepositByReservation.mockReturnValue({
        data: { status: "forfeited" },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderSheet({ reservation: makeReservation({ id: "r9" }) });

      expect(mockUseDepositByReservation).toHaveBeenCalledWith("r9");
      expect(screen.queryByTestId("staff-deposit-section")).toBeNull();

      fireEvent.click(moreButton());
      expect(screen.getByTestId("staff-deposit-section")).toHaveTextContent("r9:forfeited");
    });

    it("stays inspectable for a NO_SHOW reservation — the deposit outcome is exactly what staff need to see", () => {
      mockUseDepositByReservation.mockReturnValue({
        data: { status: "uncollectable" },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderSheet({ reservation: makeReservation({ status: "NO_SHOW" }) });

      fireEvent.click(moreButton());
      expect(screen.getByTestId("staff-deposit-section")).toHaveTextContent("r1:uncollectable");
    });
  });

  describe("tag row (guest-signals)", () => {
    it("says so when the guest profile, and any allergy in it, did not load (#14528)", () => {
      const refetch = vi.fn();
      mockUseGuest.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error("offline"),
        refetch,
      });
      renderSheet({ reservation: makeReservation({ guestId: "g1" }) });

      expect(screen.getByText(enUS.crm.card.loadFailedTitle)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
      expect(refetch).toHaveBeenCalledTimes(1);

      // Opened up, the guest card says it instead.
      fireEvent.click(moreButton());
      expect(screen.queryByText(enUS.crm.card.loadFailedTitle)).not.toBeInTheDocument();
    });

    it("shows profile notes until More opens the guest card that has them (#15025)", () => {
      mockUseGuest.mockReturnValue({
        data: { id: "g1", visitCount: 1, tags: [], notes: "Severe shellfish allergy" },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderSheet({ reservation: makeReservation({ guestId: "g1" }) });
      expect(screen.getByText("Severe shellfish allergy")).toBeInTheDocument();
      fireEvent.click(moreButton());
      expect(screen.queryByText("Severe shellfish allergy")).not.toBeInTheDocument();
    });

    it("shows the newest staff note until More opens the guest card that has them all (#15063)", () => {
      const staffNotes = [
        { text: "Hates drafts", createdBy: "u1", createdAt: "2026-11-03T18:00:00.000Z" },
      ];
      mockUseGuest.mockReturnValue({
        data: { id: "g1", visitCount: 1, tags: [], notes: null, staffNotes },
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderSheet({ reservation: makeReservation({ guestId: "g1" }) });
      expect(screen.getByText("Hates drafts")).toBeInTheDocument();
      fireEvent.click(moreButton());
      expect(screen.queryByText("Hates drafts")).not.toBeInTheDocument();
    });

    it("says why staff booked past a limit (#15072)", () => {
      renderSheet({ reservation: makeReservation({ overrideReason: "Regular" }) });
      expect(screen.getByRole("group", { name: "Booked past a limit" })).toHaveTextContent(
        "Regular"
      );
    });

    it("says why a cancelled booking was cancelled (#15028)", () => {
      renderSheet({
        reservation: makeReservation({
          status: "CANCELLED",
          cancellationReason: "guest_cancelled",
          cancellationNote: "Flight delayed",
        }),
      });
      expect(screen.getByText("Flight delayed")).toBeInTheDocument();
    });

    it("says it is checking until the guest profile is there (#15020)", () => {
      mockUseGuest.mockReturnValue({ data: undefined, isLoading: true, error: null });
      renderSheet({ reservation: makeReservation({ guestId: "g1" }) });
      expect(screen.getByText(enUS.crm.card.checkingAllergies)).toBeInTheDocument();
    });

    it("keeps showing a profile it already has when a refresh fails (#14528)", () => {
      mockUseGuest.mockReturnValue({
        data: { id: "g1", visitCount: 1, tags: [], dietaryRestrictions: ["Nut allergy"] },
        isLoading: false,
        error: new Error("offline"),
        refetch: vi.fn(),
      });
      renderSheet({ reservation: makeReservation({ guestId: "g1" }) });

      expect(screen.getByText("Allergy: Nut allergy")).toBeInTheDocument();
      expect(screen.queryByText(enUS.crm.card.loadFailedTitle)).not.toBeInTheDocument();
    });

    it("shows the segment badge and the allergy tags from the guest profile", () => {
      mockUseGuest.mockReturnValue({
        data: makeGuest({
          visitCount: 12,
          tags: ["vip"],
          dietaryRestrictions: ["Nut allergy", "vegetarian"],
        }),
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderSheet({ reservation: makeReservation({ guestId: "g1" }) });
      expect(mockUseGuest).toHaveBeenCalledWith("g1");
      expect(screen.getByText("VIP")).toBeInTheDocument();
      expect(screen.getByText("Allergy: Nut allergy")).toBeInTheDocument();
      expect(screen.queryByText("vegetarian")).toBeNull();
    });

    it("shows no tag row for a party without a profile", () => {
      renderSheet();
      expect(mockUseGuest).toHaveBeenCalledWith(null);
      expect(screen.queryByText("New")).toBeNull();
    });
  });

  describe("Seat Guest (ux Screen 5)", () => {
    it("offers Seat Guest for a PENDING party on a free table", () => {
      renderSheet({ reservation: makeReservation({ status: "PENDING" }) });
      expect(screen.getByText("Pending")).toBeInTheDocument();
      expect(seatButton()).toBeInTheDocument();
    });

    it("hides Seat Guest and explains when the table is OCCUPIED by another party", () => {
      renderSheet({
        tables: [makeTable({ status: "OCCUPIED" })],
        // 30 minutes before this reservation's own start — a lingering earlier party, not us.
        now: new Date(new Date(START).getTime() - 30 * 60_000),
      });
      expect(seatButton()).toBeNull();
      expect(screen.getByText(OCCUPIED_CAPTION)).toBeInTheDocument();
    });

    it("stays quiet once the party is running over — occupied by itself, not turned (#5270)", () => {
      renderSheet({
        tables: [makeTable({ status: "OCCUPIED" })],
        now: new Date(new Date(END).getTime() + 60_000),
      });
      expect(seatButton()).toBeNull();
      expect(screen.queryByText(OCCUPIED_CAPTION)).toBeNull();
    });

    it("reads 'Seated' once the party is seated", () => {
      renderSheet({ tables: [makeTable({ status: "OCCUPIED" })], seated: true });
      expect(screen.getByText("Seated")).toBeInTheDocument();
      expect(seatButton()).toBeNull();
      expect(screen.queryByText(OCCUPIED_CAPTION)).toBeNull();
    });

    it("renders 'Guest not seated.' and keeps focus on the button when onSeat rejects", async () => {
      const onSeat = vi.fn().mockRejectedValue(serverError("POST", "/api/v1/reservations/r1/seat"));
      renderSheet({ onSeat });

      const button = seatButton()!;
      button.focus();
      fireEvent.click(button);

      const alert = await screen.findByRole("alert");
      expect(
        alert.textContent?.startsWith(`Guest not seated.${ERROR_COPY.serverError.detail}`)
      ).toBe(true);
      await waitFor(() => {
        expect(seatButton()).toHaveFocus();
      });
      expect(seatButton()).not.toBeDisabled();
    });

    // #8031: the page keeps one sheet mounted across a selection change.
    it("does not carry a failure to the next reservation", async () => {
      const onSeat = vi.fn().mockRejectedValue(serverError("POST", "/api/v1/reservations/r1/seat"));
      const { rerender, props } = renderSheet({ onSeat });
      fireEvent.click(seatButton()!);
      await screen.findByRole("alert");

      rerender(<SheetHarness {...props} reservation={makeReservation({ id: "r2" })} />);

      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("does not carry a seat in flight to the next reservation", () => {
      const onSeat = vi.fn(() => new Promise<void>(() => undefined));
      const { rerender, props } = renderSheet({ onSeat });
      fireEvent.click(seatButton()!);
      expect(screen.getByTestId(RESERVATION_EDIT_TEST_ID)).toBeDisabled();

      rerender(<SheetHarness {...props} reservation={makeReservation({ id: "r2" })} />);

      expect(screen.getByTestId(RESERVATION_EDIT_TEST_ID)).not.toBeDisabled();
    });
  });

  describe("action row (NF INCLUSIVE)", () => {
    it("routes Edit, Cancel and Close to the page", () => {
      const { props } = renderSheet();
      const edit = screen.getByRole("button", { name: "Edit reservation" });
      fireEvent.click(edit);
      fireEvent.click(screen.getByRole("button", { name: "Cancel reservation" }));
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(props.onEdit).toHaveBeenCalledTimes(1);
      expect(props.onEdit).toHaveBeenCalledWith(edit);
      expect(props.onCancel).toHaveBeenCalledTimes(1);
      expect(props.onClose).toHaveBeenCalledTimes(1);
    });

    it("gives every action a 44 px minimum under the coarse-pointer / tablet query", () => {
      const css = readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "ReservationSheet.module.css"),
        "utf-8"
      );
      const coarseBlock = css.match(
        /@media \(pointer: coarse\), \(max-width: 1024px\) \{([\s\S]*?)\n\}/
      );
      expect(coarseBlock).not.toBeNull();
      expect(coarseBlock?.[1]).toMatch(/\.actions > button\s*\{[^}]*min-block-size:\s*44px/);
    });
  });

  describe("Mark No-Show (#5616 — only the CONFIRMED → NO_SHOW transition is valid)", () => {
    it("shows Mark No-Show for a CONFIRMED reservation and calls onMarkNoShow", () => {
      const { props } = renderSheet({ reservation: makeReservation({ status: "CONFIRMED" }) });
      fireEvent.click(screen.getByRole("button", { name: "Mark No-Show" }));
      expect(props.onMarkNoShow).toHaveBeenCalledTimes(1);
    });

    it.each(["PENDING", "COMPLETED", "CANCELLED", "NO_SHOW"] as const)(
      "hides Mark No-Show for a %s reservation",
      (status) => {
        renderSheet({ reservation: makeReservation({ status }) });
        expect(screen.queryByRole("button", { name: "Mark No-Show" })).toBeNull();
      }
    );
  });

  describe("accessibility contract (xcut H)", () => {
    it("omits aria-controls on the More button while collapsed, since the detail region isn't rendered", () => {
      renderSheet();
      expect(moreButton()).not.toHaveAttribute("aria-controls");
    });

    it("is a named modal dialog whose controls all have names and whose More button announces what it controls", () => {
      renderSheet({ reservation: makeReservation({ guestEmail: "priya@example.com" }) });
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(dialog).toHaveAccessibleName("Priya Shah");
      for (const control of within(dialog).getAllByRole("button")) {
        expect(control).toHaveAccessibleName();
      }

      const more = moreButton();
      fireEvent.click(more);
      const controlsId = more.getAttribute("aria-controls");
      expect(controlsId).toBeTruthy();
      const detail = document.getElementById(controlsId!);
      expect(detail).not.toBeNull();
      expect(detail).toHaveTextContent("priya@example.com");
    });
  });
});
