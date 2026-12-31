import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import userEvent from "@testing-library/user-event";
import { GuestsPage } from "./GuestsPage.js";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";
import { useVenue } from "../contexts/VenueContext.js";
import type { VenueContextValue } from "../contexts/VenueContext.js";
import type { Venue, Guest, GuestSegment } from "@mbe/types";
import { useReservations } from "../hooks/useReservations.js";
import type { UseReservationsResult } from "../hooks/useReservations.js";
import { useRecoveryCases } from "../hooks/useRecoveryCases.js";
import type { UseGuestDirectoryResult } from "../hooks/useGuestDirectory.js";
import React from "react";
import enUS from "../i18n/catalogs/en-US.json";

/* ── Module mocks ─────────────────────────── */

vi.mock("../hooks/useRecoveryCases.js", () => ({
  useRecoveryCases: vi.fn(() => ({ data: undefined })),
}));
vi.mock("../contexts/VenueContext.js", () => ({ useVenue: vi.fn() }));
vi.mock("../hooks/useReservations.js", () => ({
  RESERVATIONS_QUERY_KEY: "reservations",
  useReservations: vi.fn(),
}));
// The guest drawer's Fill with chat toggle is for signed-in staff; these suites render signed out
// (the chat has its own suite, GuestDrawer.chat.test.tsx).
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));

vi.mock("../components/PageHeader", () => ({
  PageHeader: ({
    title,
    description,
    aside,
  }: {
    title: string;
    description?: string;
    aside?: React.ReactNode;
  }) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      <span>{description}</span>
      {aside}
    </div>
  ),
}));

vi.mock("../components/ErrorRetryBanner", () => ({
  ErrorRetryBanner: ({ title, error }: { title?: string; error: string }) => (
    <div data-testid="error-banner">
      <strong>{title}</strong>
      <span>{error}</span>
    </div>
  ),
}));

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

vi.mock("../components/crm/GuestExportButton.js", () => ({
  GuestExportButton: ({ venueId }: { venueId: string }) => (
    <button data-testid="guest-export" data-venue={venueId}>
      Export CSV
    </button>
  ),
}));

vi.mock("../components/crm/RegularsClubPanel.js", () => ({
  RegularsClubPanel: () => (
    <div data-testid="regulars-club">
      <input aria-label="Invite name" />
    </div>
  ),
}));

vi.mock("../components/recovery/RecoveryInbox.js", () => ({
  RecoveryInbox: () => <div data-testid="recovery-inbox" />,
}));

vi.mock("../components/recovery/GuestNotes.js", () => ({
  GuestNotes: () => <div data-testid="guest-notes" />,
}));

vi.mock("../components/crm/GuestCard.js", () => ({
  GuestCard: ({ guestId }: { guestId: string | null | undefined }) => (
    <div data-testid="guest-card" data-guest-id={guestId} />
  ),
}));

const mockToast = vi.fn();

interface MockInputProps {
  label?: string;
  type?: React.InputHTMLAttributes<HTMLInputElement>["type"];
  value?: string;
  onChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  placeholder?: string;
  error?: boolean;
  hint?: string;
}

interface MockSelectProps {
  label?: string;
  value?: string;
  onChange?: (value: string) => void;
  options?: Array<{ value: string; label: string }>;
}

interface MockTextAreaProps {
  value?: string;
  onChange?: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
}

vi.mock("@mattbutlerengineering/rialto", () => ({
  // ResourceChip resolves its glyph through getIcon; no glyph is fine for these assertions.
  getIcon: () => undefined,
  Tabs: ({
    tabs,
    value,
    onTabChange,
  }: {
    tabs: { id: string; label: string; content: React.ReactNode }[];
    value: string;
    onTabChange: (id: string) => void;
  }) => (
    <>
      <div role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            aria-selected={tab.id === value}
            onClick={() => onTabChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{tabs.find((tab) => tab.id === value)?.content}</div>
    </>
  ),
  Alert: ({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) => (
    <div data-testid="alert">
      {children}
      {actions}
    </div>
  ),
  Badge: ({ children }: { children: React.ReactNode }) => (
    <span data-testid="badge">{children}</span>
  ),
  Button: ({
    children,
    onClick,
    disabled,
    type,
    "aria-label": ariaLabel,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    type?: "button" | "submit" | "reset";
    "aria-label"?: string;
  }) => (
    <button type={type} onClick={onClick} disabled={disabled} aria-label={ariaLabel}>
      {children}
    </button>
  ),
  Card: ({ children, title }: { children?: React.ReactNode; title?: React.ReactNode }) => (
    <div data-testid="card">
      {title}
      {children}
    </div>
  ),
  Checkbox: ({
    label,
    checked,
    onCheckedChange,
  }: {
    label?: string;
    checked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
  }) => (
    <label>
      <input
        type="checkbox"
        aria-label={label}
        checked={checked ?? false}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
      />
      {label}
    </label>
  ),
  Dialog: ({
    children,
    open,
    title,
    footer,
  }: {
    children?: React.ReactNode;
    open?: boolean;
    title?: React.ReactNode;
    footer?: React.ReactNode;
  }) =>
    open ? (
      <div data-testid="dialog">
        <h1>{title}</h1>
        {children}
        {footer}
      </div>
    ) : null,
  Divider: () => <hr />,
  Drawer: ({
    children,
    open,
    footer,
  }: {
    children?: React.ReactNode;
    open?: boolean;
    footer?: React.ReactNode;
  }) =>
    open ? (
      <div data-testid="drawer">
        {children}
        {footer}
      </div>
    ) : null,
  EmptyState: ({
    heading,
    description,
  }: {
    heading?: React.ReactNode;
    description?: React.ReactNode;
  }) => (
    <div data-testid="empty-state">
      <span>{heading}</span>
      <span>{description}</span>
    </div>
  ),
  Input: (props: MockInputProps) => {
    const id = props.label?.replace(/\s+/g, "-").toLowerCase() || "input";
    return (
      <div>
        {props.label && <label htmlFor={id}>{props.label}</label>}
        <input
          id={id}
          type={props.type}
          value={props.value ?? ""}
          onChange={props.onChange}
          onKeyDown={props.onKeyDown}
          placeholder={props.placeholder}
        />
        {props.error && props.hint && <span data-testid={`input-error-${id}`}>{props.hint}</span>}
      </div>
    );
  },
  Select: (props: MockSelectProps) => (
    <select
      data-testid={`select-${props.label}`}
      value={props.value}
      onChange={(e) => props.onChange?.(e.target.value)}
    >
      {props.options?.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="skeleton-group">{children}</div>
  ),
  Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AnimatedNumber: ({ value }: { value: number }) => <>{value}</>,
  Stat: ({ label, value }: { label: React.ReactNode; value: React.ReactNode }) => (
    <div data-testid="stat">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  ),
  Tag: ({ children }: { children: React.ReactNode }) => <span data-testid="tag">{children}</span>,
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  TextArea: (props: MockTextAreaProps) => (
    <textarea data-testid="textarea" value={props.value} onChange={(e) => props.onChange?.(e)} />
  ),
  useToast: () => ({ toast: mockToast }),
}));

/* ── Factory helpers ─────────────────────── */

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "venue-1",
    venueGroupId: null,
    name: "Test Venue",
    slug: "test-venue",
    ianaTimezone: "America/New_York",
    currencyCode: "USD",
    operatingHours: null,
    settings: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeVenueContext(overrides: Partial<VenueContextValue> = {}): VenueContextValue {
  return {
    selectedVenueId: "venue-1",
    venues: [makeVenue()],
    selectedVenue: makeVenue(),
    setVenueId: vi.fn(),
    isLoading: false,
    venuesError: null,
    isMultiVenue: false,
    refetchVenues: vi.fn(),
    ...overrides,
  };
}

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

function makeSegment(overrides: Partial<GuestSegment> = {}): GuestSegment {
  return { name: "VIP", description: "Most frequent guests", count: 5, ...overrides };
}

function makeDirectoryResult(
  overrides: Partial<UseGuestDirectoryResult> = {}
): UseGuestDirectoryResult {
  return {
    guests: [],
    segments: [],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    totalCount: 0,
    page: 1,
    totalPages: 1,
    setPage: vi.fn(),
    searchQuery: "",
    setSearchQuery: vi.fn(),
    isSearchActive: false,
    selectedGuestId: null,
    selectedGuest: null,
    selectGuest: vi.fn(),
    clearSelection: vi.fn(),
    addGuest: vi.fn(async ({ name }: { name: string }) => makeGuest({ id: "new", name })),
    updateGuest: vi.fn().mockResolvedValue(undefined),
    isAddingGuest: false,
    isUpdatingGuest: false,
    ...overrides,
  };
}

function makeReservationsResult(
  overrides: Partial<UseReservationsResult> = {}
): UseReservationsResult {
  return {
    data: [],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    isFromCache: false,
    lastSyncedAt: undefined,
    ...overrides,
  };
}

/* ── Render helper ────────────────────────── */

function render(ui: React.ReactElement, path = "/guests") {
  return rtlRender(ui, {
    wrapper: ({ children }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>,
  });
}

function renderPage(
  directoryOverrides: Partial<UseGuestDirectoryResult> = {},
  venueOverrides: Partial<VenueContextValue> = {},
  path?: string
) {
  const directory = makeDirectoryResult(directoryOverrides);
  vi.mocked(useVenue).mockReturnValue(makeVenueContext(venueOverrides));
  vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

  return render(<GuestsPage _useGuestDirectory={() => directory} />, path);
}

/* ── Test suites ──────────────────────────── */

describe("GuestsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the page header", () => {
    renderPage({ guests: [makeGuest()] });
    expect(screen.getByRole("heading", { name: "Guests" })).toBeDefined();
  });

  it("shows loading skeleton state", () => {
    renderPage({ isLoading: true, guests: [] });
    expect(screen.getAllByTestId("skeleton").length).toBeGreaterThan(0);
  });

  it("renders guest list", () => {
    renderPage({
      guests: [makeGuest(), makeGuest({ id: "g2", name: "Jane Smith" })],
    });
    expect(screen.getAllByText("John Doe").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Jane Smith").length).toBeGreaterThan(0);
  });

  it("keeps the Recovery Desk on its own tab, with the number of cases waiting", () => {
    vi.mocked(useRecoveryCases).mockReturnValue({
      data: ["OPEN", "DRAFTED", "RESOLVED", "DISMISSED"].map((status) => ({ status })),
    } as unknown as ReturnType<typeof useRecoveryCases>);
    renderPage({ guests: [makeGuest()] });

    expect(screen.queryByTestId("recovery-inbox")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Recovery Desk (2)" }));

    const panel = within(screen.getByRole("tabpanel"));
    expect(panel.getByTestId("recovery-inbox")).toBeInTheDocument();
    expect(panel.queryByText("John Doe")).toBeNull();
  });

  it("keeps a half-typed Regulars Club invite while the Recovery Desk is open (#15369)", () => {
    renderPage({ guests: [makeGuest()] });
    fireEvent.change(screen.getByLabelText("Invite name"), { target: { value: "Ana" } });

    fireEvent.click(screen.getByRole("tab", { name: /Recovery Desk/ }));
    expect(screen.getByTestId("regulars-club")).not.toBeVisible();

    fireEvent.click(screen.getByRole("tab", { name: "Guests" }));
    expect(screen.getByLabelText("Invite name")).toBeVisible();
    expect(screen.getByLabelText("Invite name")).toHaveValue("Ana");
  });

  it("starts the Regulars Club afresh for another venue, so a late error stays with its own (#15369)", () => {
    const { rerender } = renderPage({ guests: [makeGuest()] });
    fireEvent.change(screen.getByLabelText("Invite name"), { target: { value: "Ana" } });

    vi.mocked(useVenue).mockReturnValue(makeVenueContext({ selectedVenueId: "v2" }));
    rerender(<GuestsPage _useGuestDirectory={() => makeDirectoryResult()} />);

    expect(screen.getByLabelText("Invite name")).toHaveValue("");
  });

  it("holds the Regulars Club back until the directory has loaded", () => {
    renderPage({ isLoading: true, guests: [] });
    expect(screen.getByTestId("regulars-club")).not.toBeVisible();
  });

  it("opens the Recovery Desk from a link without waiting for the directory", () => {
    renderPage({ isLoading: true, guests: [] }, {}, "/guests?tab=recovery");
    expect(screen.getByTestId("recovery-inbox")).toBeInTheDocument();
  });

  it("keeps the tabs in place while the directory loads, so the one just pressed stays focused", () => {
    renderPage({ isLoading: true, guests: [] }, {}, "/guests?tab=recovery");
    const guestsTab = screen.getByRole("tab", { name: "Guests" });

    fireEvent.click(guestsTab);

    expect(guestsTab).toBeInTheDocument();
    expect(screen.getAllByTestId("skeleton").length).toBeGreaterThan(0);
  });

  it("opens a linked guest without leaving the Recovery Desk", () => {
    const selectGuest = vi.fn();
    renderPage({ selectGuest }, {}, "/guests?tab=recovery&guest=g1");

    expect(selectGuest).toHaveBeenCalledWith("g1");
    expect(screen.getByTestId("recovery-inbox")).toBeInTheDocument();
  });

  it("shows happy guests' notes under the Recovery Desk (#15045)", () => {
    renderPage({}, {}, "/guests?tab=recovery");

    expect(
      screen
        .getByTestId("recovery-inbox")
        .compareDocumentPosition(screen.getByTestId("guest-notes"))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("renders segment stats", () => {
    renderPage({
      guests: [makeGuest()],
      segments: [makeSegment({ name: "VIP", count: 5 })],
    });
    expect(screen.getByText("VIP")).toBeDefined();
  });

  it("shows error banner when error is present", () => {
    renderPage({ error: serverError("GET", "/api/v1/guests?venueId=venue-1"), guests: [] });
    expect(screen.getByTestId("error-banner")).toBeDefined();
    expect(screen.getByText("Couldn't load guests.")).toBeDefined();
    expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    expect(screen.queryByText(/failed: 500/)).toBeNull();
  });

  it("counts no guests while it does not know them (#14699)", () => {
    renderPage({ error: serverError("GET", "/api/v1/guests/search"), guests: [] });
    expect(screen.queryByText(/Showing 0/)).not.toBeInTheDocument();
    expect(screen.queryByText("0 guests shown")).not.toBeInTheDocument();
  });

  it("leads back from a page that could not be loaded (#14699)", async () => {
    const setPage = vi.fn();
    renderPage({ error: serverError("GET", "/api/v1/guests"), guests: [], page: 3, setPage });
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /previous/i }));
    expect(setPage).toHaveBeenCalledWith(2);
  });

  it("keeps the guests on screen when a refresh fails (#14664)", () => {
    const error = serverError("GET", "/api/v1/guests?venueId=venue-1");
    renderPage({ error, guests: [makeGuest({ name: "Maya Chen" })] });
    expect(screen.getByTestId("error-banner")).toBeDefined();
    expect(screen.getAllByText("Maya Chen").length).toBeGreaterThan(0);
  });

  it("shows Add Guest button", () => {
    renderPage({ guests: [makeGuest()] });
    expect(screen.getByText("Add Guest")).toBeDefined();
  });

  it("opens add guest dialog when button is clicked", async () => {
    renderPage({ guests: [makeGuest()] });
    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => {
      expect(screen.getByTestId("dialog")).toBeDefined();
    });
  });

  it("takes the add-guest phone placeholder from the locale catalog, not a hardcoded US example", async () => {
    renderPage({ guests: [makeGuest()] });
    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => {
      expect(screen.getByTestId("dialog")).toBeDefined();
    });
    expect(screen.getByLabelText("Phone").getAttribute("placeholder")).toBe(
      enUS.guests.addDialog.phonePlaceholder
    );
  });
});

describe("GuestsPage - search", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls setSearchQuery when typing in search input", async () => {
    const setSearchQuery = vi.fn();
    const user = userEvent.setup();

    const directory = makeDirectoryResult({
      guests: [makeGuest()],
      setSearchQuery,
    });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    const searchInput = screen.getByPlaceholderText("Search guests...");
    await user.type(searchInput, "J");

    expect(setSearchQuery).toHaveBeenCalled();
  });

  it("offers the guest CSV export for the selected venue", () => {
    renderPage({ guests: [makeGuest()] });
    expect(screen.getByTestId("guest-export").getAttribute("data-venue")).toBe("venue-1");
  });

  it("shows search-specific empty state when isSearchActive", () => {
    renderPage({ guests: [], isSearchActive: true, searchQuery: "zzz" });
    expect(screen.getByText("No guests found")).toBeDefined();
    expect(screen.getByText("Try adjusting your search query.")).toBeDefined();
  });

  it("shows default empty state when no search active", () => {
    renderPage({ guests: [], isSearchActive: false, searchQuery: "" });
    expect(screen.getByText("No guests yet")).toBeDefined();
  });
});

describe("GuestsPage - segment stats", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders a stat card for each segment", () => {
    renderPage({
      guests: [makeGuest()],
      segments: [
        makeSegment({ name: "VIP", count: 5 }),
        makeSegment({ name: "Regular", count: 10 }),
        makeSegment({ name: "New", count: 3 }),
      ],
    });
    const stats = screen.getAllByTestId("stat");
    expect(stats.length).toBe(3);
  });

  it("shows the API total, not the sum of overlapping segment counts", () => {
    // Real segments overlap: "All Guests" already is the total, VIP/Recent/New are subsets.
    renderPage({
      guests: [makeGuest()],
      totalCount: 100,
      segments: [
        makeSegment({ name: "All Guests", count: 100 }),
        makeSegment({ name: "VIP", count: 20 }),
        makeSegment({ name: "Recent", count: 30 }),
      ],
    });
    expect(screen.getByText("Showing 1 of 100 guests")).toBeDefined();
  });

  it("pages through the directory with Previous/Next", () => {
    const setPage = vi.fn();
    renderPage({ guests: [makeGuest()], totalCount: 120, page: 1, totalPages: 3, setPage });
    expect(screen.getByText("Page 1 of 3")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(setPage).toHaveBeenCalledWith(2);
    expect(
      screen.getByRole("button", { name: "Previous page" }).getAttribute("disabled")
    ).not.toBeNull();
  });

  it("marks the table busy while the previous page's rows are still showing", () => {
    renderPage({ guests: [makeGuest()], totalPages: 3, isPlaceholderData: true });
    expect(screen.getByRole("table").getAttribute("aria-busy")).toBe("true");
  });

  it("does not mark the table busy once the page has landed", () => {
    renderPage({ guests: [makeGuest()], totalPages: 3 });
    expect(screen.getByRole("table").getAttribute("aria-busy")).toBeNull();
  });

  it("hides page controls when everything fits on one page", () => {
    renderPage({ guests: [makeGuest()], totalCount: 1, totalPages: 1 });
    expect(screen.queryByText(/Page 1 of/)).toBeNull();
  });
});

describe("GuestsPage - guest detail drawer", () => {
  beforeEach(() => vi.clearAllMocks());

  it("opens drawer when clicking a guest row", () => {
    const selectGuest = vi.fn();
    const directory = makeDirectoryResult({
      guests: [makeGuest()],
      selectGuest,
    });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    const row = screen.getByRole("button", {
      name: "View details for John Doe",
    });
    fireEvent.click(row);

    expect(selectGuest).toHaveBeenCalledWith("g1");
  });

  it("renders drawer when selectedGuest is set", () => {
    const guest = makeGuest({
      notes: "Prefers window seat",
      tags: ["vip", "regular"],
    });
    renderPage({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
    });
    expect(screen.getByTestId("drawer")).toBeDefined();
  });

  it("never opens an empty drawer when the selected guest is not loaded", () => {
    // A search dropped g9 from the visible rows and its by-id fetch has not landed.
    renderPage({ guests: [makeGuest()], selectedGuestId: "g9", selectedGuest: null });
    expect(screen.queryByTestId("drawer")).toBeNull();
  });

  it("displays guest notes in the table row", () => {
    const guest = makeGuest({ notes: "Prefers window seat" });
    renderPage({ guests: [guest] });
    expect(screen.getAllByText("Prefers window seat").length).toBeGreaterThan(0);
  });

  it("fetches reservation history when selectedGuestId is set", () => {
    renderPage({
      guests: [makeGuest()],
      selectedGuestId: "g1",
      selectedGuest: makeGuest(),
    });
    expect(vi.mocked(useReservations)).toHaveBeenCalledWith(
      expect.objectContaining({ guestId: "g1", enabled: true })
    );
  });

  // #8256: the history request names the selected venue so the API authorises
  // and scopes it against that venue, not a venue resolved from the guest.
  it("sends the selected venueId with the guest history request", () => {
    renderPage({
      guests: [makeGuest()],
      selectedGuestId: "g1",
      selectedGuest: makeGuest(),
    });
    expect(vi.mocked(useReservations)).toHaveBeenCalledWith(
      expect.objectContaining({ guestId: "g1", venueId: "venue-1" })
    );
  });

  it("calls clearSelection when drawer closes", async () => {
    const clearSelection = vi.fn();
    const guest = makeGuest();
    const directory = makeDirectoryResult({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
      clearSelection,
    });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    expect(screen.getByTestId("drawer")).toBeDefined();
    fireEvent.click(screen.getByText("Close"));

    expect(clearSelection).toHaveBeenCalled();
  });

  it("calls updateGuest when saving edited guest", async () => {
    const updateGuest = vi.fn().mockResolvedValue(undefined);
    const guest = makeGuest();
    const directory = makeDirectoryResult({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
      updateGuest,
    });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Jon Doe" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(updateGuest).toHaveBeenCalledWith("g1", expect.objectContaining({ name: "Jon Doe" }));
    });
  });

  it("opens drawer via keyboard Enter on guest row", () => {
    const selectGuest = vi.fn();
    const directory = makeDirectoryResult({
      guests: [makeGuest()],
      selectGuest,
    });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    const row = screen.getByRole("button", {
      name: "View details for John Doe",
    });
    fireEvent.keyDown(row, { key: "Enter" });

    expect(selectGuest).toHaveBeenCalledWith("g1");
  });
});

describe("GuestsPage - add guest dialog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("calls addGuest when form is submitted", async () => {
    const addGuest = vi.fn(async ({ name }: { name: string }) => makeGuest({ id: "new", name }));
    const user = userEvent.setup();
    const directory = makeDirectoryResult({ guests: [], addGuest });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());

    const nameInput = screen.getByLabelText("Name");
    await user.type(nameInput, "New Guest");
    await user.type(screen.getByLabelText("Email"), "guest@example.com");

    const buttons = screen.getAllByText("Add Guest");
    fireEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() => {
      expect(addGuest).toHaveBeenCalledWith(
        expect.objectContaining({ name: "New Guest", venueId: "venue-1" })
      );
    });
  });

  it("rejects a name-only guest client-side — the API requires email or phone", async () => {
    const addGuest = vi.fn(async ({ name }: { name: string }) => makeGuest({ id: "new", name }));
    const user = userEvent.setup();
    renderPage({ guests: [], addGuest });

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());
    await user.type(screen.getByLabelText("Name"), "Ana");
    const buttons = screen.getAllByText("Add Guest");
    fireEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() => expect(screen.getByText(/email or phone is required/i)).toBeDefined());
    expect(addGuest).not.toHaveBeenCalled();
  });

  it("sends the Notes field to the API", async () => {
    const addGuest = vi.fn(async ({ name }: { name: string }) => makeGuest({ id: "new", name }));
    const user = userEvent.setup();
    renderPage({ guests: [], addGuest });

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());
    await user.type(screen.getByLabelText("Name"), "Ana");
    await user.type(screen.getByLabelText("Email"), "ana@example.com");
    await user.type(screen.getByLabelText("Notes"), "nut allergy");
    const buttons = screen.getAllByText("Add Guest");
    fireEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() =>
      expect(addGuest).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Ana", email: "ana@example.com", notes: "nut allergy" })
      )
    );
  });

  it("keeps the form open and says whose contact it is when it is another guest's (#14821)", async () => {
    const addGuest = vi
      .fn()
      .mockResolvedValueOnce(makeGuest({ id: "g2", name: "Bob Smith" }))
      .mockResolvedValueOnce(makeGuest({ id: "g3", name: "ana" }));
    const selectGuest = vi.fn();
    const user = userEvent.setup();
    renderPage({ guests: [], addGuest, selectGuest });
    const submit = () => fireEvent.click(screen.getAllByText("Add Guest").at(-1)!);

    fireEvent.click(screen.getByText("Add Guest"));
    await user.type(await screen.findByLabelText("Name"), "Ana");
    await user.type(screen.getByLabelText("Phone"), "+12125550100");
    submit();

    expect((await screen.findByTestId("alert")).textContent).toContain("Bob Smith");
    expect(screen.getByLabelText("Name")).toHaveValue("Ana");
    expect(selectGuest).not.toHaveBeenCalled();

    // Another number is Ana's own: she is added and the form closes.
    await user.type(screen.getByLabelText("Phone"), "9");
    submit();
    await waitFor(() => expect(screen.queryByTestId("dialog")).toBeNull());
    expect(selectGuest).not.toHaveBeenCalled();
  });

  it("opens the profile that has the contact when asked (#14821)", async () => {
    const addGuest = vi.fn().mockResolvedValue(makeGuest({ id: "g2", name: "Bob Smith" }));
    const selectGuest = vi.fn();
    const user = userEvent.setup();
    renderPage({ guests: [], addGuest, selectGuest });

    fireEvent.click(screen.getByText("Add Guest"));
    await user.type(await screen.findByLabelText("Name"), "Ana");
    await user.type(screen.getByLabelText("Phone"), "+12125550100");
    fireEvent.click(screen.getAllByText("Add Guest").at(-1)!);
    fireEvent.click(await screen.findByText("Open profile"));

    expect(selectGuest).toHaveBeenCalledWith("g2");
    expect(screen.queryByTestId("dialog")).toBeNull();
  });

  it("disables submit button when name is empty", async () => {
    renderPage({ guests: [] });

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());

    const buttons = screen.getAllByText("Add Guest");
    const submitButton = buttons[buttons.length - 1]!;
    expect(submitButton.getAttribute("disabled")).not.toBeNull();
  });

  it("closes dialog on successful add", async () => {
    const addGuest = vi.fn(async ({ name }: { name: string }) => makeGuest({ id: "new", name }));
    const user = userEvent.setup();
    const directory = makeDirectoryResult({ guests: [], addGuest });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());

    const nameInput = screen.getByLabelText("Name");
    await user.type(nameInput, "New Guest");
    await user.type(screen.getByLabelText("Email"), "guest@example.com");

    const buttons = screen.getAllByText("Add Guest");
    fireEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() => {
      expect(screen.queryByTestId("dialog")).toBeNull();
    });
  });

  it("clears entered fields when reopened after Cancel", async () => {
    const user = userEvent.setup();
    renderPage({ guests: [] });

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());
    await user.type(screen.getByLabelText("Name"), "Half Typed");
    await user.type(screen.getByLabelText("Email"), "half@example.com");

    fireEvent.click(screen.getByText("Cancel"));
    await waitFor(() => expect(screen.queryByTestId("dialog")).toBeNull());

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(screen.getByLabelText("Email")).toHaveValue("");
  });

  it("shows the server's own 409 detail when add guest conflicts — never the request line", async () => {
    // A duplicate is a 409 from the API; `conflict` keeps the server's detail verbatim.
    const addGuest = vi.fn().mockRejectedValue(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "A guest with this email already exists.",
        },
        "POST",
        "/api/v1/guests"
      )
    );
    const user = userEvent.setup();
    const directory = makeDirectoryResult({ guests: [], addGuest });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());

    const nameInput = screen.getByLabelText("Name");
    await user.type(nameInput, "Dupe Guest");
    await user.type(screen.getByLabelText("Email"), "guest@example.com");

    const buttons = screen.getAllByText("Add Guest");
    fireEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() => {
      expect(screen.getByText("A guest with this email already exists.")).toBeDefined();
    });
    expect(screen.queryByText(/failed: 409/)).toBeNull();
  });

  it("marks the Email input invalid when the address is malformed", async () => {
    const user = userEvent.setup();
    renderPage({ guests: [] });

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());
    await user.type(screen.getByLabelText("Name"), "Ana");
    await user.type(screen.getByLabelText("Email"), "not-an-email");
    const buttons = screen.getAllByText("Add Guest");
    fireEvent.click(buttons[buttons.length - 1]!);

    await waitFor(() => {
      expect(screen.getByTestId("input-error-email")).toHaveTextContent(
        "Please enter a valid email address"
      );
    });
    expect(screen.queryByTestId("input-error-name")).toBeNull();
  });

  it("closes dialog when Cancel is clicked", async () => {
    renderPage({ guests: [] });

    fireEvent.click(screen.getByText("Add Guest"));
    await waitFor(() => expect(screen.getByTestId("dialog")).toBeDefined());

    fireEvent.click(screen.getByText("Cancel"));

    await waitFor(() => {
      expect(screen.queryByTestId("dialog")).toBeNull();
    });
  });
});

describe("GuestsPage - empty state", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows empty state when no guests exist", () => {
    renderPage({ guests: [], isSearchActive: false });
    expect(screen.getByTestId("empty-state")).toBeDefined();
    expect(screen.getByText("No guests yet")).toBeDefined();
  });
});

describe("GuestsPage - error retry", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders the `unknown` row for a plain Error, never its debug message", () => {
    renderPage({ error: new Error("Network timeout"), guests: [] });
    expect(screen.getByTestId("error-banner")).toBeDefined();
    expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeDefined();
    expect(screen.queryByText("Network timeout")).toBeNull();
  });
});

describe("GuestsPage - no venue selected", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows venue selection warning when no venue is selected", () => {
    vi.mocked(useVenue).mockReturnValue(
      makeVenueContext({
        selectedVenueId: null,
        venues: [],
        selectedVenue: null,
      })
    );
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    const directory = makeDirectoryResult({ guests: [], isLoading: false });
    render(<GuestsPage _useGuestDirectory={() => directory} />);

    expect(screen.getByText("Please select a venue to view guests.")).toBeDefined();
  });
});

describe("GuestsPage - guest table content", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders guest email and phone in the table", () => {
    renderPage({
      guests: [makeGuest({ email: "john@example.com", phone: "+15551234" })],
      segments: [makeSegment({ name: "VIP", count: 5 })],
    });
    expect(screen.getAllByText("john@example.com").length).toBeGreaterThan(0);
    expect(screen.getAllByText("+15551234").length).toBeGreaterThan(0);
  });

  it("renders guest tags in the table", () => {
    renderPage({ guests: [makeGuest({ tags: ["vip"] })] });
    expect(screen.getAllByTestId("tag").length).toBeGreaterThan(0);
  });

  it("renders visit count in the table", () => {
    renderPage({ guests: [makeGuest({ visitCount: 5 })] });
    expect(screen.getAllByText("5").length).toBeGreaterThan(0);
  });

  it("renders guest notes as caption text in the table row", () => {
    renderPage({ guests: [makeGuest({ notes: "Window seat" })] });
    expect(screen.getByText("Window seat")).toBeDefined();
  });

  it("renders table headers", () => {
    renderPage({ guests: [makeGuest()] });
    expect(screen.getByText("Guest")).toBeDefined();
    expect(screen.getByText("Contact")).toBeDefined();
    expect(screen.getAllByText("Visits").length).toBeGreaterThan(0);
    expect(screen.getByText("Last Visit")).toBeDefined();
    expect(screen.getByText("Tags")).toBeDefined();
  });

  it("shows accessible guest count status text", () => {
    renderPage({
      guests: [makeGuest(), makeGuest({ id: "g2", name: "Jane" })],
    });
    expect(screen.getByText("2 guests shown")).toBeDefined();
  });
});

describe("GuestsPage - multi-venue", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not show a venue selector (venue switching is sidebar-only)", () => {
    renderPage(
      { guests: [makeGuest()] },
      {
        selectedVenueId: "venue-1",
        venues: [makeVenue(), makeVenue({ id: "venue-2", name: "Uptown" })],
        isMultiVenue: true,
      }
    );
    expect(screen.queryByTestId("select-Venue")).toBeNull();
  });
});

describe("GuestsPage - tags editing in drawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockToast.mockClear();
  });

  it("shows tags input in edit mode", async () => {
    const guest = makeGuest({ tags: ["vip", "regular"] });
    renderPage({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
    });

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());

    expect(screen.getByPlaceholderText(/add tag/i)).toBeDefined();
  });

  it("includes tags in the update API call", async () => {
    const updateGuest = vi.fn().mockResolvedValue(undefined);
    const guest = makeGuest({ tags: ["vip"] });
    const directory = makeDirectoryResult({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
      updateGuest,
    });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());

    fireEvent.change(screen.getByPlaceholderText(/add tag/i), { target: { value: "regular" } });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(updateGuest).toHaveBeenCalledWith(
        "g1",
        expect.objectContaining({ tags: ["vip", "regular"] })
      );
    });
  });
});

describe("GuestsPage - dietary restrictions editing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockToast.mockClear();
  });

  it("shows dietary restrictions checkboxes in edit mode", async () => {
    const guest = makeGuest({ dietaryRestrictions: ["vegetarian"] });
    renderPage({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
    });

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());

    expect(screen.getByLabelText(/vegetarian/i)).toBeDefined();
    expect(screen.getByLabelText(/vegan/i)).toBeDefined();
  });

  it("pre-checks dietary restrictions from guest data", async () => {
    const guest = makeGuest({ dietaryRestrictions: ["vegetarian"] });
    renderPage({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
    });

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());

    const checkbox = screen.getByLabelText(/vegetarian/i) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
  });
});

describe("GuestsPage - success toast on save", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockToast.mockClear();
  });

  it("shows success toast after successful save", async () => {
    const updateGuest = vi.fn().mockResolvedValue(undefined);
    const guest = makeGuest();
    const directory = makeDirectoryResult({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
      updateGuest,
    });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());

    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
    });
  });

  it("does not show success toast when save fails — the drawer shows the house sentence", async () => {
    const updateGuest = vi.fn().mockRejectedValue(serverError("PATCH", "/api/v1/guests/g1"));
    const guest = makeGuest();
    const directory = makeDirectoryResult({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
      updateGuest,
    });
    vi.mocked(useVenue).mockReturnValue(makeVenueContext());
    vi.mocked(useReservations).mockReturnValue(makeReservationsResult());

    render(<GuestsPage _useGuestDirectory={() => directory} />);

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());

    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => {
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    });
    expect(screen.queryByText(/failed: 500/)).toBeNull();

    expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
  });
});

describe("GuestsPage - form validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockToast.mockClear();
  });

  it("disables Save when name is cleared", async () => {
    const user = userEvent.setup();
    const guest = makeGuest({ email: "john@example.com", phone: "+15551234" });
    renderPage({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
    });

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());

    const nameInput = screen.getByLabelText("Name");
    await user.clear(nameInput);

    expect(screen.getByText("Save")).toBeDisabled();
  });

  it("disables Save when invalid email is entered", async () => {
    const user = userEvent.setup();
    const guest = makeGuest({ email: "john@example.com", phone: "+15551234" });
    renderPage({
      guests: [guest],
      selectedGuestId: "g1",
      selectedGuest: guest,
    });

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());

    const emailInput = screen.getByLabelText("Email");
    await user.clear(emailInput);
    await user.type(emailInput, "not-an-email");

    expect(screen.getByText("Save")).toBeDisabled();
  });
});
