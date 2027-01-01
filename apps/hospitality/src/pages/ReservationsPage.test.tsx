import { describe, it, expect, vi, beforeEach } from "vitest";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { identityOf } from "../resource-identity/registry.js";
import { render, screen, waitFor, fireEvent, within, act } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import { ReservationsPage } from "./ReservationsPage.js";

vi.mock("react-router", async () => ({
  ...(await vi.importActual("react-router")),
  useNavigate: vi.fn(),
}));
import { useVenue } from "../contexts/VenueContext.js";
import type { VenueContextValue } from "../contexts/VenueContext.js";
import { useReservationDisplay } from "../hooks/useReservationDisplay.js";
import type { UseReservationDisplayResult } from "../hooks/useReservationDisplay.js";
import { useTables } from "../hooks/useTables.js";
import { useCreateReservation } from "../hooks/useReservations.js";
import type { Reservation, CreateReservationRequest } from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";
import { formatServiceDate } from "../utils/format.js";
import React from "react";

/** The running service day of the mocked `useStaffTonight`. */
const today = "2026-05-14";

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: vi.fn() }));
vi.mock("../hooks/useReservationDisplay.js", () => ({ useReservationDisplay: vi.fn() }));
vi.mock("../hooks/useTables.js", () => ({ useTables: vi.fn() }));
vi.mock("../hooks/useLiveAvailability.js", () => ({ useLiveAvailability: vi.fn() }));
vi.mock("../hooks/useStaffTonight.js", () => ({
  useStaffTonight: () => ({
    serviceDate: "2026-05-14",
    config: null,
    rules: [],
    waitlistClosed: false,
  }),
}));
vi.mock("../hooks/useReservations.js", () => ({
  useCreateReservation: vi.fn(),
  useReservations: () => ({ data: [] }),
}));
const viewport = vi.hoisted(() => ({ value: "desktop" as "phone" | "tablet" | "desktop" }));
vi.mock("../hooks/useViewport.js", () => ({ useViewport: () => viewport.value }));

vi.mock("../components/PageHeader", () => ({
  // The real PageHeader's h1 carries tabIndex={-1} so `focusAfter({ kind: "pageHeading" })` lands.
  PageHeader: ({ title, aside }: { title: string; aside?: React.ReactNode }) => (
    <div data-testid="page-header">
      <h1 tabIndex={-1}>{title}</h1>
      {aside}
    </div>
  ),
}));

vi.mock("../components/ErrorRetryBanner", () => ({
  ErrorRetryBanner: ({
    title,
    error,
    details,
    onRetry,
  }: {
    title?: string;
    error: string;
    details?: string;
    onRetry?: () => void;
  }) => (
    <div role="alert" data-testid="error-banner">
      {title && <p data-testid="banner-title">{title}</p>}
      <p data-testid="banner-detail">{error}</p>
      {details && <div data-testid="banner-details">{details}</div>}
      {onRetry && <button onClick={onRetry}>Retry</button>}
    </div>
  ),
}));

const NEW_RESERVATION_PAYLOAD: CreateReservationRequest = {
  date: "2026-01-15",
  startTime: "2026-01-15T18:00:00",
  endTime: "2026-01-15T19:30:00",
  partySize: 2,
  tableId: "table-1",
  venueId: "venue-1",
  guestName: "New Guest",
  guestEmail: "new-guest@example.com",
};

vi.mock("../components/reservations/NewReservationDialog.js", () => ({
  NewReservationDialog: ({
    defaultDate,
    onConfirm,
    onClose,
  }: {
    defaultDate: string;
    onConfirm: (data: CreateReservationRequest) => Promise<void>;
    onClose: () => void;
  }) => (
    <div data-testid="new-reservation-dialog" data-default-date={defaultDate}>
      {/* Mirrors the real dialog's onFormSubmit: catch so a rejected
          onConfirm doesn't surface as an unhandled rejection in this stub —
          the real error-banner display is covered by
          NewReservationDialog.test.tsx. */}
      <button
        onClick={() => {
          onConfirm(NEW_RESERVATION_PAYLOAD).catch(() => {});
        }}
      >
        Confirm New Reservation
      </button>
      <button onClick={onClose}>Close New Reservation</button>
    </div>
  ),
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  // ResourceChip resolves its glyph through getIcon; no glyph is fine for these assertions.
  getIcon: () => undefined,
  Badge: ({ children }: { children: React.ReactNode }) => (
    <span data-testid="badge">{children}</span>
  ),
  // Takes `ref` like rialto's (forwardRef) Button does — React 19 passes it as a plain prop — so
  // the page can hand the toolbar button to useFocusAfter.
  Button: ({
    children,
    onClick,
    disabled,
    ref,
    ...props
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    ref?: React.Ref<HTMLButtonElement>;
    "aria-label"?: string;
  }) => (
    <button ref={ref} onClick={onClick} disabled={disabled} aria-label={props["aria-label"]}>
      {children}
    </button>
  ),
  Card: ({ children }: { children: React.ReactNode }) => <div data-testid="card">{children}</div>,
  Heading: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  EmptyState: ({
    heading,
    description,
    action,
  }: {
    heading: React.ReactNode;
    description?: React.ReactNode;
    action?: React.ReactNode;
  }) => (
    <div data-testid="empty-state">
      <span>{heading}</span>
      <span>{description}</span>
      {action}
    </div>
  ),
  Input: (props: {
    type?: string;
    placeholder?: string;
    value?: string;
    onChange?: React.ChangeEventHandler<HTMLInputElement>;
    "aria-label"?: string;
  }) => (
    <input
      data-testid={props.type === "date" ? "date-input" : "search-input"}
      type={props.type}
      placeholder={props.placeholder}
      value={props.value}
      onChange={props.onChange}
      aria-label={props["aria-label"]}
    />
  ),
  Select: ({
    options,
    value,
    onChange,
    ...props
  }: {
    options: Array<{ value: string; label: string }>;
    value?: string;
    onChange?: (value: string) => void;
    "aria-label"?: string;
  }) => (
    <select
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
      aria-label={props["aria-label"]}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  AnimatedNumber: ({ value, format }: { value: number; format?: (value: number) => string }) => (
    <span>{format ? format(value) : String(value)}</span>
  ),
  // Mirrors the real Stat: role="group" named by `label`, but an explicit aria-label prop wins.
  Stat: ({
    label,
    value,
    ...props
  }: {
    label: string;
    value: React.ReactNode;
    "aria-label"?: string;
  }) => (
    <div data-testid="stat" role="group" aria-label={props["aria-label"] ?? label}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  ),
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

const statusFilter = () => screen.getByRole("combobox", { name: "Filter by status" });

// ── Typed mock factories ─────────────────────────────────────────────────────

function makeVenueContext(overrides: Partial<VenueContextValue> = {}): VenueContextValue {
  return {
    selectedVenueId: "venue-1",
    venues: [],
    selectedVenue: null,
    setVenueId: vi.fn(),
    isLoading: false,
    venuesError: null,
    isMultiVenue: false,
    refetchVenues: vi.fn(),
    ...overrides,
  };
}

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "r1",
    date: today,
    startTime: "2026-01-15T18:00:00Z",
    endTime: "2026-01-15T20:00:00Z",
    partySize: 2,
    status: "CONFIRMED",
    notes: null,
    cancellationReason: null,
    cancellationNote: null,
    guestName: null,
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "t1",
    venueId: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeDisplayResult(
  overrides: Partial<UseReservationDisplayResult> = {}
): UseReservationDisplayResult {
  return {
    data: undefined,
    reservations: [],
    stats: { total: 0, confirmed: 0, pending: 0, cancelled: 0 },
    filteredData: [],
    isLoading: false,
    error: null,
    refetch: vi.fn().mockResolvedValue({ error: null }),
    isFromCache: false,
    lastSyncedAt: undefined,
    ...overrides,
  };
}

const ZERO_STATS = { total: 0, confirmed: 0, pending: 0, cancelled: 0 };

/** A 500 the way `@mbe/api-client` raises it. */
function serverError(): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    "GET",
    "/api/v1/reservations"
  );
}

const KPI_LABELS = ["Covers", "Active", "Confirmed", "Pending", "Cancelled"] as const;

const defaultReservations: Reservation[] = [
  makeReservation({
    id: "r1",
    guestName: "Alice",
    partySize: 2,
    status: "CONFIRMED",
    tableId: "t1",
  }),
  makeReservation({
    id: "r2",
    guestName: "Bob",
    startTime: "2026-01-15T19:00:00Z",
    endTime: "2026-01-15T21:00:00Z",
    partySize: 4,
    status: "PENDING",
    tableId: "t2",
  }),
  makeReservation({
    id: "r3",
    guestName: "Carol",
    startTime: "2026-01-15T20:00:00Z",
    endTime: "2026-01-15T22:00:00Z",
    partySize: 6,
    status: "CANCELLED",
    tableId: "t3",
  }),
];

const defaultStats = { total: 2, confirmed: 1, pending: 1, cancelled: 1 };

function mockDisplayHook(overrides: Partial<UseReservationDisplayResult> = {}) {
  const result = {
    data: defaultReservations,
    stats: defaultStats,
    filteredData: defaultReservations,
    lastSyncedAt: Date.now(),
    ...overrides,
  };
  // As the hook does: the booked list is `data` minus the released Big Table holds, which the
  // fixtures carry none of unless a test adds them.
  vi.mocked(useReservationDisplay).mockReturnValue(
    makeDisplayResult({ reservations: result.data ?? [], ...result })
  );
}

const createReservationMutateAsync = vi.fn().mockResolvedValue(undefined);

const mockNavigate = vi.fn();

describe("ReservationsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    viewport.value = "desktop";
    vi.mocked(useNavigate).mockReturnValue(mockNavigate);
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    mockDisplayHook();
    vi.mocked(useTables).mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    createReservationMutateAsync.mockResolvedValue(undefined);
    vi.mocked(useCreateReservation).mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: createReservationMutateAsync,
      isPending: false,
      isSuccess: false,
      isError: false,
      error: null,
    });
  });

  // The list updates live, so an earlier party can come or go while a host is on a row.
  it.each(["cancels", "is booked"])(
    "keeps focus on a party's View button when an earlier party that hour %s (#15189)",
    (change) => {
      const ann = makeReservation({ id: "a", guestName: "Ann", startTime: "2026-01-15T18:00:00Z" });
      const ben = makeReservation({ id: "b", guestName: "Ben", startTime: "2026-01-15T18:30:00Z" });
      const [before, after] =
        change === "cancels"
          ? [
              [ann, ben],
              [{ ...ann, status: "CANCELLED" as const }, ben],
            ]
          : [[ben], [ann, ben]];
      const page = () => (
        <MemoryRouter>
          <ReservationsPage />
        </MemoryRouter>
      );
      mockDisplayHook({ data: before, filteredData: before });
      const { rerender } = render(page());
      screen.getByRole("button", { name: /Ben/ }).focus();

      mockDisplayHook({ data: after, filteredData: after });
      rerender(page());
      expect(screen.getByRole("button", { name: /Ben/ })).toHaveFocus();
    }
  );

  const renderPage = () =>
    render(
      <MemoryRouter>
        <ReservationsPage />
      </MemoryRouter>
    );

  it("keeps availability live while the page stays open (#14966)", () => {
    vi.mocked(useLiveAvailability).mockClear();
    renderPage();
    expect(useLiveAvailability).toHaveBeenCalled();
  });

  it("lists the running service day after midnight, not the calendar date (#14278)", () => {
    renderPage();
    expect(vi.mocked(useReservationDisplay).mock.lastCall![0].date).toBe(today);
  });

  /** Prints the live `location.search` so tests can see what the page left in the URL. */
  function LocationProbe() {
    const location = useLocation();
    return <span data-testid="location-search">{location.search}</span>;
  }

  const renderAt = (initialEntry: string) =>
    render(
      <MemoryRouter initialEntries={[initialEntry]}>
        <ReservationsPage />
        <LocationProbe />
      </MemoryRouter>
    );

  it("renders the page header", () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Reservations" })).toBeDefined();
  });

  it("offers every status in the filter", () => {
    renderPage();
    const options = within(statusFilter()).getAllByRole("option");
    // Each status carries tonight's count, so a phone that drops the status cards still sees it.
    expect(options.map((o) => o.textContent)).toEqual([
      "All statuses · 3",
      "Confirmed · 1",
      "Pending · 1",
      "Cancelled · 1",
      "No-show · 0",
      "Completed · 0",
    ]);
  });

  it("counts the booked reservations in the status menu, not the released Big Table holds", () => {
    // A phone drops the three status cards, so this menu is the only cancelled count it shows.
    const released = Array.from({ length: 4 }, (_, i) =>
      makeReservation({
        id: `hold-${i}`,
        status: "CANCELLED",
        cancellationReason: "event_hold_expired",
      })
    );
    mockDisplayHook({
      data: [...defaultReservations, ...released],
      reservations: defaultReservations,
      stats: defaultStats,
      filteredData: defaultReservations,
    });
    renderPage();
    const options = within(statusFilter()).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "All statuses · 3",
      "Confirmed · 1",
      "Pending · 1",
      "Cancelled · 1",
      "No-show · 0",
      "Completed · 0",
    ]);
  });

  it("leaves the counts off the status menu until the day has loaded", () => {
    mockDisplayHook({ data: undefined, stats: ZERO_STATS, filteredData: [], isLoading: true });
    renderPage();
    const options = within(statusFilter()).getAllByRole("option");
    expect(options[0]!.textContent).toBe("All statuses");
  });

  it("renders reservation stats", () => {
    renderPage();
    const stats = screen.getAllByTestId("stat");
    expect(stats.length).toBeGreaterThan(0);
  });

  it("renders search inputs", () => {
    renderPage();
    const inputs = screen.getAllByTestId("search-input");
    expect(inputs.length).toBeGreaterThan(0);
  });

  it("exposes accessible names for the search and date filter inputs", () => {
    renderPage();
    expect(screen.getByLabelText("Search by name, email or phone")).toBeDefined();
    expect(screen.getByLabelText("Filter by date")).toBeDefined();
  });

  it("leads each reservation row's name cell with the Guest chip, the row keeping the Reservation scope", () => {
    renderPage();
    const cell = screen.getAllByText("Alice")[0]!.closest("td")!;
    expect(cell.querySelector('[data-resource="guest"]')).not.toBeNull();
    expect(cell.querySelector('[data-resource="reservation"]')).toBeNull();
    expect(cell.closest("tr")!.getAttribute("data-identity")).toBe(identityOf("reservation").slot);
  });

  it("leads each reservation row's table cell with the Table chip beside the table name", () => {
    renderPage();
    const row = screen.getAllByText("Alice")[0]!.closest("tr")!;
    const cell = [...row.querySelectorAll("td")].find((td) =>
      td.querySelector('[data-resource="table"]')
    );
    expect(cell, "a cell with the Table chip").toBeDefined();
    expect(cell!.querySelector('[data-resource="table"]')!.getAttribute("data-identity")).toBe(
      identityOf("table").slot
    );
    // The name stays beside the chip as text.
    expect((cell!.textContent ?? "").trim().length).toBeGreaterThan(0);
  });

  it("displays guest names in the reservation list", () => {
    renderPage();
    expect(screen.getByText("Alice")).toBeDefined();
  });

  describe("stats display", () => {
    it("shows correct stat totals", () => {
      renderPage();
      const stats = screen.getAllByTestId("stat");
      expect(stats).toHaveLength(5);
      // Covers lead: Alice's 2 and Bob's 4; Carol's cancelled 6 never count.
      expect(stats[0]!.textContent).toContain("Covers");
      expect(stats[0]!.textContent).toContain("6");
      expect(stats[1]!.textContent).toContain("Active");
      expect(stats[1]!.textContent).toContain("2");
      expect(stats[2]!.textContent).toContain("Confirmed");
      expect(stats[2]!.textContent).toContain("1");
      expect(stats[3]!.textContent).toContain("Pending");
      expect(stats[3]!.textContent).toContain("1");
      expect(stats[4]!.textContent).toContain("Cancelled");
      expect(stats[4]!.textContent).toContain("1");
    });

    it("shows zero totals when no reservations", () => {
      mockDisplayHook({
        data: [],
        stats: { total: 0, confirmed: 0, pending: 0, cancelled: 0 },
        filteredData: [],
      });

      renderPage();

      const stats = screen.getAllByTestId("stat");
      expect(stats).toHaveLength(5);
      const zeroValues = stats.filter((s) => s.textContent?.includes("0"));
      expect(zeroValues).toHaveLength(5);
    });
  });

  describe("status filter", () => {
    it("choosing Confirmed filters to confirmed only", async () => {
      renderPage();

      // Initially all shown (mock returns all)
      expect(screen.getByText("Alice")).toBeDefined();
      expect(screen.getByText("Bob")).toBeDefined();
      expect(screen.getByText("Carol")).toBeDefined();

      // Simulate hook returning only confirmed after URL param change
      mockDisplayHook({
        data: defaultReservations,
        stats: defaultStats,
        filteredData: [defaultReservations[0]!], // only Alice
      });

      fireEvent.change(statusFilter(), { target: { value: "CONFIRMED" } });

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeDefined();
        expect(screen.queryByText("Bob")).toBeNull();
        expect(screen.queryByText("Carol")).toBeNull();
      });
    });

    it.each([
      ["NO_SHOW", "No-show · 0", /No no-shows for/],
      ["COMPLETED", "Completed · 0", /No completed reservations found for/],
    ])("offers %s, and says so when there are none (#14794)", async (id, label, empty) => {
      renderPage();
      mockDisplayHook({ data: defaultReservations, stats: defaultStats, filteredData: [] });
      expect(within(statusFilter()).getByRole("option", { name: label })).toBeDefined();
      fireEvent.change(statusFilter(), { target: { value: id } });
      expect(await screen.findByText(empty)).toBeDefined();
    });

    it("choosing Pending filters to pending only", async () => {
      renderPage();

      mockDisplayHook({
        data: defaultReservations,
        stats: defaultStats,
        filteredData: [defaultReservations[1]!], // only Bob
      });

      fireEvent.change(statusFilter(), { target: { value: "PENDING" } });

      await waitFor(() => {
        expect(screen.queryByText("Alice")).toBeNull();
        expect(screen.getByText("Bob")).toBeDefined();
        expect(screen.queryByText("Carol")).toBeNull();
      });
    });

    it("choosing All shows all reservations again", async () => {
      // Start with confirmed filter
      mockDisplayHook({
        data: defaultReservations,
        stats: defaultStats,
        filteredData: [defaultReservations[0]!],
      });
      renderPage();

      fireEvent.change(statusFilter(), { target: { value: "CONFIRMED" } });
      await waitFor(() => {
        expect(screen.queryByText("Bob")).toBeNull();
      });

      // Switch back to all
      mockDisplayHook({
        data: defaultReservations,
        stats: defaultStats,
        filteredData: defaultReservations,
      });

      fireEvent.change(statusFilter(), { target: { value: "all" } });

      await waitFor(() => {
        expect(screen.getByText("Alice")).toBeDefined();
        expect(screen.getByText("Bob")).toBeDefined();
        expect(screen.getByText("Carol")).toBeDefined();
      });
    });
  });

  describe("search filtering", () => {
    it("filters by guest name", async () => {
      renderPage();

      mockDisplayHook({
        data: defaultReservations,
        stats: defaultStats,
        filteredData: [defaultReservations[1]!], // only Bob
      });

      const searchInput = screen.getAllByTestId("search-input")[0];
      fireEvent.change(searchInput!, { target: { value: "Bob" } });

      await waitFor(() => {
        expect(screen.queryByText("Alice")).toBeNull();
        expect(screen.getByText("Bob")).toBeDefined();
        expect(screen.queryByText("Carol")).toBeNull();
      });
    });

    it("shows empty state when search has no matches", async () => {
      renderPage();

      mockDisplayHook({
        data: defaultReservations,
        stats: defaultStats,
        filteredData: [],
      });

      const searchInput = screen.getAllByTestId("search-input")[0];
      fireEvent.change(searchInput!, { target: { value: "Zzznotfound" } });

      await waitFor(() => {
        expect(screen.getByTestId("empty-state")).toBeDefined();
      });
    });
  });

  describe("reservation row details", () => {
    it("displays party size for each reservation", () => {
      renderPage();
      const table = screen.getByRole("table");
      expect(within(table).getByText("2")).toBeDefined();
      expect(within(table).getByText("4")).toBeDefined();
      expect(within(table).getByText("6")).toBeDefined();
    });

    it("displays status badges", () => {
      renderPage();
      const badges = screen.getAllByTestId("badge");
      expect(badges.length).toBe(3);
    });

    it("shows a returning guest which visit this will be (#14515)", () => {
      const dave = makeReservation({
        id: "r1",
        guestName: "Dave",
        guest: { visitCount: 3, communicationPreference: null },
      });
      mockDisplayHook({
        data: [dave],
        stats: { total: 1, confirmed: 1, pending: 0, cancelled: 0 },
        filteredData: [dave],
      });

      renderPage();

      const badges = screen.getAllByTestId("badge");
      const badgeTexts = badges.map((b) => b.textContent);
      expect(badgeTexts.some((t) => t === "4th visit")).toBe(true);
    });

    it("does not show returning-guest badge when guest is null", () => {
      const eve = makeReservation({ id: "r1", guestName: "Eve", guest: null });
      mockDisplayHook({
        data: [eve],
        stats: { total: 1, confirmed: 1, pending: 0, cancelled: 0 },
        filteredData: [eve],
      });

      renderPage();

      const badges = screen.getAllByTestId("badge");
      const badgeTexts = badges.map((b) => b.textContent);
      expect(badgeTexts.some((t) => (t ?? "").includes("visit"))).toBe(false);
    });

    it("does not show returning-guest badge on a first visit", () => {
      const frank = makeReservation({
        id: "r1",
        guestName: "Frank",
        guest: { visitCount: 0, communicationPreference: null },
      });
      mockDisplayHook({
        data: [frank],
        stats: { total: 1, confirmed: 1, pending: 0, cancelled: 0 },
        filteredData: [frank],
      });

      renderPage();

      const badges = screen.getAllByTestId("badge");
      const badgeTexts = badges.map((b) => b.textContent);
      expect(badgeTexts.some((t) => (t ?? "").includes("visit"))).toBe(false);
    });

    it("displays notes or dash when no notes", () => {
      const withNote = { ...defaultReservations[0]!, notes: "Window seat please" };
      const noNote = { ...defaultReservations[1]!, notes: null };
      mockDisplayHook({
        data: [withNote, noNote],
        stats: { total: 2, confirmed: 1, pending: 1, cancelled: 0 },
        filteredData: [withNote, noNote],
      });

      renderPage();

      expect(screen.getByText("Window seat please")).toBeDefined();
      expect(screen.getByText("-")).toBeDefined();
    });

    it("displays a dash once notes are cleared to empty", () => {
      const cleared = { ...defaultReservations[0]!, notes: "" };
      mockDisplayHook({
        data: [cleared],
        stats: { total: 1, confirmed: 1, pending: 0, cancelled: 0 },
        filteredData: [cleared],
      });

      renderPage();

      expect(screen.getByText("-")).toBeDefined();
    });

    it("shows guest email when present", () => {
      const withEmail = { ...defaultReservations[0]!, guestEmail: "alice@example.com" };
      mockDisplayHook({
        data: [withEmail],
        stats: { total: 1, confirmed: 1, pending: 0, cancelled: 0 },
        filteredData: [withEmail],
      });

      renderPage();

      expect(screen.getByText("alice@example.com")).toBeDefined();
    });
  });

  describe("empty state", () => {
    it("says the day is empty in service words, with New reservation as the action (ux.md Screen 8)", () => {
      mockDisplayHook({ data: [], stats: ZERO_STATS, filteredData: [] });

      renderPage();

      expect(screen.getByTestId("empty-state")).toBeDefined();
      expect(
        screen.getByText(`Nothing on the book for ${formatServiceDate(today)}.`)
      ).toBeDefined();
      expect(screen.getByText("New bookings show here as they land.")).toBeDefined();
      expect(screen.queryByText("No reservations")).toBeNull();

      // The action is a second "New reservation" button; it opens the same dialog.
      const actions = screen.getAllByRole("button", { name: "New reservation" });
      expect(actions).toHaveLength(2);
      fireEvent.click(actions[1]!);
      expect(screen.getByTestId("new-reservation-dialog")).toBeDefined();
    });

    it("reads as empty when a released Big Table hold is all the day holds", () => {
      mockDisplayHook({
        data: Array.from({ length: 4 }, (_, i) =>
          makeReservation({
            id: `hold-${i}`,
            status: "CANCELLED",
            cancellationReason: "event_hold_expired",
          })
        ),
        reservations: [],
        stats: ZERO_STATS,
        filteredData: [],
      });

      renderPage();

      expect(
        screen.getByText(`Nothing on the book for ${formatServiceDate(today)}.`)
      ).toBeDefined();
    });

    it("reads real zeros in the KPIs when the day is loaded and empty (never dashes)", () => {
      mockDisplayHook({ data: [], stats: ZERO_STATS, filteredData: [] });

      renderPage();

      for (const label of KPI_LABELS) {
        expect(screen.getByRole("group", { name: label })).toHaveTextContent("0");
      }
      expect(screen.queryByRole("group", { name: /unavailable/ })).toBeNull();
    });

    it("keeps the filter empty state when the day has bookings but none match", () => {
      mockDisplayHook({ filteredData: [] });

      renderPage();

      expect(screen.getByText("No reservations")).toBeDefined();
      expect(screen.queryByText(/^Nothing on the book for /)).toBeNull();
    });

    it("formats the filter empty-state date with the service-date formatter, not as raw ISO", () => {
      mockDisplayHook({ filteredData: [] });

      renderAt("/reservations?status=CONFIRMED");

      const empty = screen.getByTestId("empty-state");
      expect(empty).toHaveTextContent(
        `No confirmed reservations found for ${formatServiceDate(today)}.`
      );
      expect(empty).not.toHaveTextContent(today);
    });

    it("offers an action inside the empty state that opens the New reservation dialog", () => {
      mockDisplayHook({
        data: [],
        stats: { total: 0, confirmed: 0, pending: 0, cancelled: 0 },
        filteredData: [],
      });

      renderPage();

      const empty = screen.getByTestId("empty-state");
      const actionButton = within(empty).getByRole("button");
      fireEvent.click(actionButton);

      expect(screen.getByTestId("new-reservation-dialog")).toBeDefined();
    });
  });

  describe("loading state", () => {
    it("shows five skeleton rows inside one busy status region that says what is loading", () => {
      mockDisplayHook({ data: undefined, stats: ZERO_STATS, filteredData: [], isLoading: true });

      renderPage();

      const region = screen.getByText("Loading reservations…").closest("[role='status']");
      expect(region).not.toBeNull();
      expect(region).toHaveAttribute("aria-busy", "true");
      expect(screen.getAllByTestId("skeleton")).toHaveLength(5);
      // The page shell (heading, toolbar) stays up while rows load.
      expect(screen.getByRole("heading", { level: 1, name: "Reservations" })).toBeDefined();
      expect(screen.getByLabelText("Filter by date")).toBeDefined();
    });

    it("renders the KPIs as dashes spoken as unavailable while loading — never 0", () => {
      mockDisplayHook({ data: undefined, stats: ZERO_STATS, filteredData: [], isLoading: true });

      renderPage();

      for (const label of KPI_LABELS) {
        const group = screen.getByRole("group", { name: `${label}, unavailable` });
        expect(group).toHaveTextContent("—");
        expect(group).not.toHaveTextContent("0");
      }
    });
  });

  describe("error handling (500 → banner + Retry, S13/S14)", () => {
    const failed = () =>
      mockDisplayHook({
        data: undefined,
        stats: ZERO_STATS,
        filteredData: [],
        error: serverError(),
      });

    it("shows one titled banner with the house sentence and the raw line demoted to details", () => {
      failed();

      renderPage();

      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getByTestId("banner-title")).toHaveTextContent("Couldn't load reservations.");
      expect(screen.getByTestId("banner-detail")).toHaveTextContent(ERROR_COPY.serverError.detail);
      expect(screen.getByTestId("banner-details")).toHaveTextContent(
        "GET /api/v1/reservations failed: 500 Internal Server Error"
      );
      expect(screen.getByTestId("banner-detail")).not.toHaveTextContent("failed: 500");
    });

    it("keeps the KPIs as dashes spoken as unavailable, renders no rows and no empty state", () => {
      failed();

      renderPage();

      for (const label of KPI_LABELS) {
        expect(screen.getByRole("group", { name: `${label}, unavailable` })).toHaveTextContent("—");
      }
      expect(screen.queryAllByRole("row")).toHaveLength(0);
      expect(screen.queryByTestId("empty-state")).toBeNull();
      expect(screen.queryByTestId("skeleton")).toBeNull();
    });

    it("leaves New reservation enabled beside the banner", () => {
      failed();

      renderPage();

      expect(screen.getByRole("button", { name: "New reservation" })).toBeEnabled();
    });

    it("Retry refetches; on success the rows and KPIs fill, the page speaks, and focus moves to the heading", async () => {
      const refetch = vi.fn().mockResolvedValue({ error: null });
      mockDisplayHook({
        data: undefined,
        stats: ZERO_STATS,
        filteredData: [],
        error: serverError(),
        refetch,
      });

      renderPage();
      expect(screen.getByRole("alert")).toBeDefined();

      // The next render (after Retry resolves) sees the recovered query.
      mockDisplayHook({ refetch });
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));

      await waitFor(() => {
        expect(refetch).toHaveBeenCalledOnce();
        expect(screen.queryByRole("alert")).toBeNull();
      });
      // 1 header, 3 reservations, and a band for each of 6 PM, 7 PM and the cancelled party.
      expect(screen.getAllByRole("row")).toHaveLength(7);
      expect(screen.getByRole("group", { name: "Active" })).toHaveTextContent("2");
      expect(screen.queryByRole("group", { name: /unavailable/ })).toBeNull();
      expect(screen.getByRole("status")).toHaveTextContent(
        `Reservations for ${formatServiceDate(today)} loaded.`
      );
      await waitFor(() => {
        expect(screen.getByRole("heading", { level: 1, name: "Reservations" })).toHaveFocus();
      });
    });

    it("a Retry that fails again stays silent and leaves focus alone", async () => {
      const refetch = vi.fn().mockResolvedValue({ error: new Error("still down") });
      mockDisplayHook({
        data: undefined,
        stats: ZERO_STATS,
        filteredData: [],
        error: serverError(),
        refetch,
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));

      await waitFor(() => expect(refetch).toHaveBeenCalledOnce());
      expect(screen.getByRole("alert")).toBeDefined();
      expect(screen.getByRole("status")).toHaveTextContent("");
      expect(screen.getByRole("heading", { level: 1, name: "Reservations" })).not.toHaveFocus();
    });
  });

  describe("new reservation flow", () => {
    it("shows a New reservation action", () => {
      renderPage();
      expect(screen.getByText("New reservation")).toBeDefined();
    });

    it("opens the new reservation dialog on click", () => {
      renderPage();

      expect(screen.queryByTestId("new-reservation-dialog")).toBeNull();
      fireEvent.click(screen.getByText("New reservation"));

      expect(screen.getByTestId("new-reservation-dialog")).toBeDefined();
    });

    it("creates a reservation end-to-end and closes the dialog on confirm", async () => {
      renderPage();

      fireEvent.click(screen.getByText("New reservation"));
      fireEvent.click(screen.getByText("Confirm New Reservation"));

      await waitFor(() => {
        expect(createReservationMutateAsync).toHaveBeenCalledWith(NEW_RESERVATION_PAYLOAD);
      });

      await waitFor(() => {
        expect(screen.queryByTestId("new-reservation-dialog")).toBeNull();
      });
    });

    it("closes the dialog without creating when closed", () => {
      renderPage();

      fireEvent.click(screen.getByText("New reservation"));
      expect(screen.getByTestId("new-reservation-dialog")).toBeDefined();

      fireEvent.click(screen.getByText("Close New Reservation"));

      expect(screen.queryByTestId("new-reservation-dialog")).toBeNull();
      expect(createReservationMutateAsync).not.toHaveBeenCalled();
    });

    it("leaves the dialog open when the create mutation rejects", async () => {
      createReservationMutateAsync.mockRejectedValueOnce(new Error("Table is not available"));
      renderPage();

      fireEvent.click(screen.getByText("New reservation"));
      fireEvent.click(screen.getByText("Confirm New Reservation"));

      await waitFor(() => {
        expect(createReservationMutateAsync).toHaveBeenCalledOnce();
      });

      // Dialog stays open — its own internal error banner (tested in
      // NewReservationDialog.test.tsx) surfaces the ADR-002/008 envelope
      // message; the page only closes on success.
      expect(screen.getByTestId("new-reservation-dialog")).toBeDefined();
    });

    it("disables the New reservation button when no venue is selected", () => {
      vi.mocked(useVenue).mockReturnValue(makeVenueContext({ selectedVenueId: null }));
      renderPage();

      expect(screen.getByText("New reservation").closest("button")).toBeDisabled();
    });
  });

  describe("New reservation default date", () => {
    it("defaults to the current service day, not the calendar date, when the URL has no date", async () => {
      renderAt("/reservations?new=true");
      const dialog = await screen.findByTestId("new-reservation-dialog");
      expect(dialog).toHaveAttribute("data-default-date", "2026-05-14");
    });

    it("keeps the date the URL names", async () => {
      renderAt("/reservations?new=true&date=2026-06-01");
      const dialog = await screen.findByTestId("new-reservation-dialog");
      expect(dialog).toHaveAttribute("data-default-date", "2026-06-01");
    });
  });

  describe("⌘K intent — /reservations?new=true opens the dialog (architecture § Amendment 2026-09-04)", () => {
    it("renders the New Reservation dialog from the URL once tables have loaded", () => {
      renderAt("/reservations?new=true");
      expect(screen.getByTestId("new-reservation-dialog")).toBeDefined();
    });

    it("waits for the tables query — no dialog while useTables is loading (the dialog seeds its table once, at mount)", () => {
      vi.mocked(useTables).mockReturnValue({
        data: undefined,
        isLoading: true,
        error: null,
        refetch: vi.fn(),
      });
      renderAt("/reservations?new=true");
      expect(screen.queryByTestId("new-reservation-dialog")).toBeNull();
    });

    it("says the tables did not load instead of opening a dialog with none (#14665)", () => {
      const refetch = vi.fn();
      vi.mocked(useTables).mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error("boom"),
        refetch,
      });
      renderAt("/reservations");
      expect(screen.getByText("Couldn't load tables")).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: "New reservation" }));
      expect(screen.queryByTestId("new-reservation-dialog")).toBeNull();
      expect(refetch).toHaveBeenCalledTimes(1);
    });

    it("closing without creating strips `new` from the URL (other params intact) and lands focus on the New reservation button", async () => {
      renderAt("/reservations?new=true&status=CONFIRMED");
      expect(screen.getByTestId("new-reservation-dialog")).toBeDefined();

      fireEvent.click(screen.getByText("Close New Reservation"));

      expect(screen.queryByTestId("new-reservation-dialog")).toBeNull();
      expect(screen.getByTestId("location-search").textContent).toBe("?status=CONFIRMED");
      await waitFor(() => {
        expect(document.activeElement).toBe(
          screen.getByRole("button", { name: "New reservation" })
        );
      });
      expect(createReservationMutateAsync).not.toHaveBeenCalled();
    });

    it("a confirmed create strips `new` and lands focus on the page heading", async () => {
      renderAt("/reservations?new=true");
      fireEvent.click(screen.getByText("Confirm New Reservation"));

      await waitFor(() => {
        expect(createReservationMutateAsync).toHaveBeenCalledWith(NEW_RESERVATION_PAYLOAD);
      });
      await waitFor(() => {
        expect(screen.queryByTestId("new-reservation-dialog")).toBeNull();
      });
      expect(screen.getByTestId("location-search").textContent).toBe("");
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
      });
    });

    it("no venue: no dialog, and the intent stays in the URL for when a venue is selected", () => {
      vi.mocked(useVenue).mockReturnValue(makeVenueContext({ selectedVenueId: null }));
      renderAt("/reservations?new=true");
      expect(screen.queryByTestId("new-reservation-dialog")).toBeNull();
      expect(screen.getByTestId("location-search").textContent).toBe("?new=true");
    });
  });

  describe("row semantics and navigation", () => {
    it("preserves native row role on table rows (header + one per reservation)", () => {
      renderPage();

      // If a <tr> carries role="button" it stops being exposed as a "row" —
      // this only resolves to 7 (1 header + 3 group bands + 3 reservations) once
      // the rows are plain <tr> elements again.
      expect(screen.getAllByRole("row")).toHaveLength(7);
    });

    it("exposes a visible, labeled per-row action distinct from the row itself (#4986)", () => {
      renderPage();

      const activationButton = screen.getByRole("button", {
        name: "View Alice reservation on timeline",
      });
      expect(activationButton.tagName).toBe("BUTTON");
      // The bug: the old overlay button had empty text content and relied on
      // an invisible full-cell click target. A discoverable action must render
      // visible text.
      expect(activationButton.textContent).toBe("View");
      expect(activationButton.closest("tr")).not.toBeNull();
    });

    it("navigates to the timeline, deep-linking the reservation via the existing `selected` intent contract, on clicking the row's action", () => {
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "View Alice reservation on timeline" }));

      expect(mockNavigate).toHaveBeenCalledWith(
        `/timeline?date=${defaultReservations[0]!.date}&selected=${defaultReservations[0]!.id}`
      );
    });

    it("navigates to the timeline on click from the row's action for a different row", () => {
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "View Bob reservation on timeline" }));

      expect(mockNavigate).toHaveBeenCalledWith(
        `/timeline?date=${defaultReservations[1]!.date}&selected=${defaultReservations[1]!.id}`
      );
    });
  });

  describe("phone layout (#10060 — cards, no sideways scroll)", () => {
    beforeEach(() => {
      viewport.value = "phone";
    });

    it("renders a list of cards instead of the table", () => {
      renderPage();

      expect(screen.queryByRole("table")).toBeNull();
      const list = screen.getByRole("list", { name: "Reservations" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    });

    it("shows party, table and the status word on each card, with the page's table resolver", () => {
      vi.mocked(useTables).mockReturnValue({
        data: [
          {
            id: "t1",
            name: "Window 4",
            tableNumber: null,
            capacity: 2,
            minCovers: 1,
            maxCovers: null,
            location: null,
            isActive: true,
            priority: 0,
            status: "AVAILABLE",
            venueId: null,
            floorPlanId: null,
            shapeMetadata: null,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      const [alice, bob] = screen.getAllByRole("listitem");
      expect(alice).toHaveTextContent("Party of 2");
      expect(alice).toHaveTextContent("Window 4");
      expect(alice).toHaveTextContent("Confirmed");
      expect(bob).toHaveTextContent("Table unavailable");
      expect(bob).toHaveTextContent("Pending");
    });

    it("keeps the active filter: only the filtered reservations become cards", () => {
      mockDisplayHook({ filteredData: [defaultReservations[1]!] });
      renderPage();

      const items = screen.getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(items[0]).toHaveTextContent("Bob");
    });

    it("View on a card deep-links the reservation on the timeline", () => {
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "View Bob reservation on timeline" }));

      expect(mockNavigate).toHaveBeenCalledWith(
        `/timeline?date=${defaultReservations[1]!.date}&selected=${defaultReservations[1]!.id}`
      );
    });

    it("loading shows the skeleton region and no cards", () => {
      mockDisplayHook({ data: undefined, filteredData: [], isLoading: true });
      renderPage();

      expect(screen.getAllByTestId("skeleton")).toHaveLength(5);
      expect(screen.queryByRole("list", { name: "Reservations" })).toBeNull();
    });

    it("an empty day shows the empty state and no cards", () => {
      mockDisplayHook({ data: [], filteredData: [], stats: ZERO_STATS });
      renderPage();

      expect(screen.getByTestId("empty-state")).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Reservations" })).toBeNull();
    });

    it("an error shows the banner and no cards", () => {
      mockDisplayHook({ data: undefined, filteredData: [], error: serverError() });
      renderPage();

      expect(screen.getByRole("alert")).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Reservations" })).toBeNull();
    });

    it("tablet keeps the table", () => {
      viewport.value = "tablet";
      renderPage();

      expect(screen.getByRole("table")).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Reservations" })).toBeNull();
    });
  });

  describe("table name resolution (#4986 — never render a raw tbl_ id)", () => {
    it("resolves the table name from the reservation's embedded table relation", () => {
      const withTable = makeReservation({
        id: "r1",
        guestName: "Alice",
        tableId: "tbl_e2e_003",
        table: { id: "tbl_e2e_003", name: "Patio 3" } as Reservation["table"],
      });
      mockDisplayHook({
        data: [withTable],
        stats: { total: 1, confirmed: 1, pending: 0, cancelled: 0 },
        filteredData: [withTable],
      });

      renderPage();

      expect(screen.getByText("Patio 3")).toBeDefined();
      expect(screen.queryByText("tbl_e2e_003")).toBeNull();
    });

    it("names every table of a party on joined tables (#14328)", () => {
      vi.mocked(useTables).mockReturnValue({
        ...vi.mocked(useTables)({}),
        data: [
          { id: "t1", name: "Table 1" },
          { id: "t2", name: "Table 2" },
        ],
      } as ReturnType<typeof useTables>);
      const joined = makeReservation({ id: "r1", tableId: "t1", combinedTableIds: ["t2", "t1"] });
      mockDisplayHook({ data: [joined], filteredData: [joined] });

      renderPage();

      expect(screen.getByText("Table 1 + Table 2")).toBeInTheDocument();
    });

    it("falls back to the tables query by id when the reservation has no embedded table", () => {
      const withoutTable = makeReservation({
        id: "r1",
        guestName: "Alice",
        tableId: "tbl_e2e_003",
        table: undefined,
      });
      mockDisplayHook({
        data: [withoutTable],
        stats: { total: 1, confirmed: 1, pending: 0, cancelled: 0 },
        filteredData: [withoutTable],
      });
      vi.mocked(useTables).mockReturnValue({
        data: [
          {
            id: "tbl_e2e_003",
            name: "Patio 3",
            tableNumber: null,
            capacity: 4,
            minCovers: 1,
            maxCovers: null,
            location: null,
            isActive: true,
            priority: 0,
            status: "AVAILABLE",
            venueId: null,
            floorPlanId: null,
            shapeMetadata: null,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();

      expect(screen.getByText("Patio 3")).toBeDefined();
      expect(screen.queryByText("tbl_e2e_003")).toBeNull();
    });

    it("never renders the raw tbl_ id when neither source has resolved yet", () => {
      const unresolved = makeReservation({
        id: "r1",
        guestName: "Alice",
        tableId: "tbl_e2e_003",
        table: undefined,
      });
      mockDisplayHook({
        data: [unresolved],
        stats: { total: 1, confirmed: 1, pending: 0, cancelled: 0 },
        filteredData: [unresolved],
      });

      renderPage();

      expect(screen.queryByText("tbl_e2e_003")).toBeNull();
      expect(screen.queryByText(/^tbl_/)).toBeNull();
    });
  });

  it("keeps the Updated-ago ticker from re-rendering the page, while its text still advances", () => {
    vi.useFakeTimers();
    try {
      renderPage();
      expect(screen.getByText(/^Updated just now$/i)).toBeInTheDocument();
      const rendersBefore = vi.mocked(useTables).mock.calls.length;

      act(() => {
        vi.advanceTimersByTime(20_000);
      });

      expect(screen.getByText(/^Updated 20s ago$/i)).toBeInTheDocument();
      expect(vi.mocked(useTables).mock.calls.length).toBe(rendersBefore);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("service sheet (mbe-ui-studio)", () => {
    const book = [
      makeReservation({
        id: "late",
        guestName: "Late Party",
        startTime: "2026-01-15T20:15:00Z",
        partySize: 3,
      }),
      makeReservation({
        id: "gone",
        guestName: "Gone Party",
        startTime: "2026-01-15T18:00:00Z",
        partySize: 8,
        status: "CANCELLED",
      }),
      makeReservation({
        id: "early",
        guestName: "Early Party",
        startTime: "2026-01-15T18:00:00Z",
        partySize: 4,
      }),
      makeReservation({
        id: "soon",
        guestName: "Soon Party",
        startTime: "2026-01-15T18:30:00Z",
        partySize: 2,
        status: "PENDING",
      }),
    ];

    beforeEach(() => {
      mockDisplayHook({
        data: book,
        filteredData: book,
        stats: { total: 4, confirmed: 2, pending: 1, cancelled: 1 },
      });
    });

    const guestOrder = (root: HTMLElement) =>
      within(root)
        .getAllByText(/ Party$/)
        .map((el) => el.textContent);

    it("lists arrivals in time order, with cancelled and no-show parties last", () => {
      renderPage();
      expect(guestOrder(screen.getByRole("table"))).toEqual([
        "Early Party",
        "Soon Party",
        "Late Party",
        "Gone Party",
      ]);
    });

    it("heads each hour with its parties and covers, and sets the parties that won't sit apart", () => {
      renderPage();
      const groups = screen.getAllByRole("rowheader").map((th) => th.textContent);
      expect(groups).toEqual([
        expect.stringContaining("2 reservations · 6 covers"),
        expect.stringContaining("1 reservation · 3 covers"),
        "Cancelled and no-shows · 1",
      ]);
    });

    it("leads the summary with tonight's covers, counting no cancelled party", () => {
      renderPage();
      expect(screen.getByRole("group", { name: "Covers" })).toHaveTextContent("9");
    });

    it("keeps the phone cards in the same order as the table", () => {
      viewport.value = "phone";
      renderPage();
      expect(guestOrder(screen.getByRole("list"))).toEqual([
        "Early Party",
        "Soon Party",
        "Late Party",
        "Gone Party",
      ]);
    });

    it("puts New reservation in the page header, as the page's one primary action", () => {
      renderPage();
      expect(
        within(screen.getByTestId("page-header")).getByRole("button", { name: "New reservation" })
      ).toBeDefined();
    });
  });

  it("renders OfflineBanner when data is served from the offline cache", () => {
    mockDisplayHook({ isFromCache: true, lastSyncedAt: Date.now() });

    renderPage();

    expect(screen.getByText(/Showing cached data from last sync/i)).toBeInTheDocument();
  });
});
