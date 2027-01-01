import type * as CancellationQuoteModule from "../hooks/useCancellationQuote.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import { Link, MemoryRouter, useLocation } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { TimelinePage } from "./TimelinePage.js";
import { DINNER_CONFIG } from "../utils/dinner-config.fixture.js";
import { SHEET_BLOCK_SIZE } from "../components/timeline/sheet-size.js";
import { useVenue } from "../contexts/VenueContext.js";
import type { VenueContextValue } from "../contexts/VenueContext.js";
import { useGuestSignals, useSSEStatus } from "../hooks/useSSESync.js";
import { useDepositByReservation } from "../hooks/useDeposits.js";
import { useCancellationQuote, type CancellationQuote } from "../hooks/useCancellationQuote.js";
import { useTimelineData } from "../hooks/useTimelineData.js";
import { useStaffTonight } from "../hooks/useStaffTonight.js";
import { useTables } from "../hooks/useTables.js";
import type { UseTimelineDataResult } from "../hooks/useTimelineData.js";
import type { Reservation, Table } from "@mbe/types";
import React from "react";

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: vi.fn() }));
const role = vi.hoisted(() => ({ isManager: true }));
vi.mock("../hooks/useIsManager.js", () => ({ useIsHost: () => !role.isManager }));
vi.mock("../hooks/useSSESync.js", () => ({
  useSSEStatus: vi.fn(),
  useSSESync: vi.fn(() => ({ reconnect: vi.fn() })),
  useSSEEventFeed: vi.fn(() => []),
  useGuestSignals: vi.fn(() => new Map()),
}));
vi.mock("../hooks/useTimelineData.js", () => ({ useTimelineData: vi.fn() }));
vi.mock("../hooks/useLiveAvailability.js", () => ({ useLiveAvailability: vi.fn() }));
vi.mock("../hooks/useStaffTonight.js", () => ({ useStaffTonight: vi.fn() }));
vi.mock("../hooks/useCancellationQuote.js", async (importOriginal) => ({
  ...(await importOriginal<typeof CancellationQuoteModule>()),
  useCancellationQuote: vi
    .fn()
    .mockReturnValue({ quote: null, isLoading: false, isUnknown: false }),
}));
// Block transitive resolution of packages unavailable in this worktree environment
vi.mock("../hooks/useApiClient.js", () => ({ useApiClient: vi.fn() }));
// StaffDepositSection reads the admin gate; this page renders without an AuthProvider.
vi.mock("../hooks/useIsAdmin.js", () => ({ useIsAdmin: () => true }));
vi.mock("../hooks/useReservations.js", () => ({
  useReservations: vi.fn(),
  RESERVATIONS_QUERY_KEY: "reservations",
}));
vi.mock("../hooks/useGuests.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useGuest: (id: string | null | undefined) => ({
    data: id === "gst_notes" ? { id, notes: "Severe shellfish allergy" } : undefined,
  }),
}));
vi.mock("../hooks/useTables.js", () => ({ useTables: vi.fn(), TABLES_QUERY_KEY: "tables" }));
// ReservationDetails/ReservationSheet are stubbed via the "../components/timeline" barrel mock
// below for most consumers, but TimelinePage imports the real ReservationDetails directly
// (bypassing that barrel) — so its real useDepositByReservation call runs for real here too.
// Without this mock the deposit lookup would call the mocked (undefined) useApiClient and throw,
// surfacing as an unrelated page-level "Can't reach the reservations service" alert (#5725 LOW-4
// made the deposit lookup's own errors visible for the first time — this test suite isn't testing
// deposits, so it stays out of the lookup's error path with a benign default).
vi.mock("../hooks/useDeposits.js", () => ({
  useDepositByReservation: vi.fn().mockReturnValue({ data: null, isLoading: false, error: null }),
  useCreateDeposit: vi.fn().mockReturnValue({ isPending: false, mutateAsync: vi.fn() }),
  useRetryDepositRefund: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useSettleDepositRefund: () => ({ isPending: false, mutateAsync: vi.fn() }),
  DEPOSITS_QUERY_KEY: "deposits",
}));

vi.mock("../components/availability/TimelineTonight", () => ({
  TimelineTonight: ({ selectedDate }: { selectedDate?: string }) => (
    <button type="button" data-testid="timeline-tonight" data-selected-date={selectedDate}>
      Close or pause
    </button>
  ),
}));

vi.mock("../components/PageHeader", () => ({
  // tabIndex={-1} like the real one: useFocusAfter's pageHeading target lands here after Retry.
  PageHeader: ({ title, aside }: { title: string; aside?: React.ReactNode }) => (
    <div data-testid="page-header">
      <h1 tabIndex={-1}>{title}</h1>
      {aside}
    </div>
  ),
}));

vi.mock("../components/timeline", () => ({
  TimelineGrid: ({
    tables,
    reservations,
    onReservationClick,
    onTableStatusChange,
    selectedReservationId,
    seatedIds,
    bottomInset,
    emptyNight,
    pendingTableId,
    guestSignalBadges,
  }: {
    guestSignalBadges?: ReadonlyMap<string, { minutes: number }>;
    tables?: Table[];
    reservations?: Reservation[];
    onReservationClick?: (r: Reservation) => void;
    onTableStatusChange?: (id: string, status: string) => void;
    selectedReservationId?: string | null;
    seatedIds?: ReadonlySet<string>;
    bottomInset?: string;
    emptyNight?: {
      variant: "today" | "otherDate";
      dateLabel: string;
      onWalkIn: () => void;
      onToday: () => void;
    } | null;
    pendingTableId?: string | null;
  }) => (
    <div data-testid="timeline-grid">
      <span data-testid="table-count">{tables?.length ?? 0}</span>
      <span data-testid="res-count">{reservations?.length ?? 0}</span>
      {/* Item 16's grid props, echoed so the page's derivations can be asserted. */}
      <span data-testid="seated-ids">{[...(seatedIds ?? [])].join(",")}</span>
      <span data-testid="bottom-inset">{bottomInset ?? ""}</span>
      <span data-testid="late-badges">
        {[...(guestSignalBadges ?? [])].map(([id, badge]) => `${id}:${badge.minutes}`).join(",")}
      </span>
      <span data-testid="pending-table-id">{pendingTableId ?? ""}</span>
      {emptyNight && (
        <div data-testid="timeline-empty-night" data-variant={emptyNight.variant}>
          {emptyNight.dateLabel}
          <button onClick={emptyNight.onWalkIn}>Walk-in (quiet night)</button>
          <button onClick={emptyNight.onToday}>Back to today</button>
        </div>
      )}
      {reservations?.map((r) => (
        <React.Fragment key={r.id}>
          <button data-testid={`res-${r.id}`} onClick={() => onReservationClick?.(r)}>
            {r.guestName}
          </button>
          {/* The real block's test id and pressed state: the page's focus and selection targets. */}
          <button
            data-testid={`reservation-block-${r.id}`}
            aria-pressed={selectedReservationId === r.id}
          >
            block {r.id}
          </button>
        </React.Fragment>
      ))}
      {tables?.map((t) => (
        <button
          key={t.id}
          data-testid={`table-status-${t.id}`}
          onClick={() => onTableStatusChange?.(t.id, "OCCUPIED")}
        >
          Change {t.name}
        </button>
      ))}
    </div>
  ),
  TimelineMobileView: ({
    reservations,
    onReservationClick,
  }: {
    reservations?: Reservation[];
    onReservationClick?: (r: Reservation) => void;
  }) => (
    <div data-testid="timeline-mobile-view">
      {reservations?.map((r) => (
        <React.Fragment key={r.id}>
          <button data-testid={`res-${r.id}`} onClick={() => onReservationClick?.(r)}>
            {r.guestName}
          </button>
          {/* The real card's test id (B3.2, #5271): useFocusAfter's phone-viewport target. */}
          <button data-testid={`reservation-block-${r.id}`}>block {r.id}</button>
        </React.Fragment>
      ))}
    </div>
  ),
  ReservationDetails: ({ reservation }: { reservation: Reservation }) => (
    <div data-testid="reservation-details">{reservation.guestName}</div>
  ),
  ReservationSheet: ({
    reservation,
    open,
    expanded,
    onToggleExpanded,
    onClose,
  }: {
    reservation: Reservation;
    open: boolean;
    expanded?: boolean;
    onToggleExpanded?: () => void;
    onClose?: () => void;
  }) =>
    open ? (
      <div data-testid="reservation-sheet" data-expanded={String(expanded)}>
        {reservation.guestName}
        {/* More's state lives in the page; the stub exposes it and wires the toggle. */}
        <button onClick={onToggleExpanded}>Sheet More</button>
        <button onClick={onClose}>Close sheet</button>
      </div>
    ) : null,
  TimelineSkeleton: () => <div data-testid="timeline-skeleton" />,
}));

// The dialog stand-ins honour the rethrow contract (architecture § Dialog contracts): like the
// real dialogs they consume the promise the page hands back, reporting its outcome so the page's
// rethrow can be asserted — and so a rejection never escapes as an unhandled error.
vi.mock("../components/timeline/TimeUpgradeStatusBar.js", () => ({
  TimeUpgradeStatusBar: () => null,
}));

vi.mock("../components/timeline/CancelReservationDialog", async () => {
  const { useState } = await vi.importActual<typeof React>("react");
  return {
    CancelReservationDialog: ({
      onConfirm,
      onClose,
      eventDepositLabel,
      isFeeUnknown,
      isFeeLoading,
    }: {
      eventDepositLabel?: string | null;
      isFeeUnknown?: boolean;
      isFeeLoading?: boolean;
      onConfirm: (reason: string, note: string) => Promise<void>;
      onClose: () => void;
    }) => {
      const [outcome, setOutcome] = useState("");
      return (
        <div data-testid="cancel-dialog">
          <span data-testid="cancel-event-deposit">{eventDepositLabel}</span>
          <span data-testid="cancel-fee-state">
            {isFeeLoading ? "loading" : isFeeUnknown ? "unknown" : "known"}
          </span>
          <button
            data-testid="cancel-confirm"
            onClick={() =>
              onConfirm("no_show", "test note").then(
                () => setOutcome("resolved"),
                () => setOutcome("rejected")
              )
            }
          >
            Confirm Cancel
          </button>
          <span data-testid="cancel-outcome">{outcome}</span>
          <button data-testid="cancel-close" onClick={onClose}>
            Close Cancel
          </button>
        </div>
      );
    },
  };
});

// Same rethrow-contract shape as the CancelReservationDialog stand-in above.
vi.mock("../components/timeline/MarkNoShowDialog", async () => {
  const { useState } = await vi.importActual<typeof React>("react");
  return {
    MarkNoShowDialog: ({
      onConfirm,
      onClose,
    }: {
      onConfirm: (despiteSeating: boolean) => Promise<void>;
      onClose: () => void;
    }) => {
      const [outcome, setOutcome] = useState("");
      return (
        <div data-testid="no-show-dialog">
          <button
            data-testid="no-show-confirm"
            onClick={() =>
              onConfirm(false).then(
                () => setOutcome("resolved"),
                () => setOutcome("rejected")
              )
            }
          >
            Confirm No-Show
          </button>
          <span data-testid="no-show-outcome">{outcome}</span>
          <button data-testid="no-show-close" onClick={onClose}>
            Close No-Show
          </button>
        </div>
      );
    },
  };
});

vi.mock("../components/timeline/EditReservationDrawer", async () => {
  const { useState } = await vi.importActual<typeof React>("react");
  return {
    EditReservationDrawer: ({
      reservation,
      onSave,
      onClose,
    }: {
      reservation: Reservation;
      onSave: (id: string, data: Partial<Reservation>) => Promise<void>;
      onClose: () => void;
    }) => {
      const [outcome, setOutcome] = useState("");
      return (
        <div data-testid="edit-drawer">
          <span data-testid="edit-guest">{reservation.guestName}</span>
          <button
            data-testid="edit-save"
            onClick={() =>
              onSave(reservation.id, { partySize: 6 }).then(
                () => setOutcome("resolved"),
                () => setOutcome("rejected")
              )
            }
          >
            Save
          </button>
          <span data-testid="edit-outcome">{outcome}</span>
          <button data-testid="edit-close" onClick={onClose}>
            Close Edit
          </button>
        </div>
      );
    },
  };
});

// Set by a test to have the dialog mock seat the walk-in on a join.
const joined = vi.hoisted(() => ({ id: "" }));
vi.mock("../hooks/useTableCombinations.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTableCombinations: () => ({ data: [{ id: "join-1", name: "Patio pair" }] }),
}));

vi.mock("../components/timeline/WalkInDialog", async () => {
  const { useState } = await vi.importActual<typeof React>("react");
  return {
    WalkInDialog: ({
      tables,
      pausedTableIds,
      venueId,
      onConfirm,
      onClose,
    }: {
      tables?: Table[];
      pausedTableIds?: ReadonlySet<string>;
      venueId?: string;
      onConfirm: (data: {
        partySize: number;
        tableId: string;
        venueId?: string;
        guestName: string;
        guestId?: string;
        combinationId?: string;
      }) => Promise<void>;
      onClose: () => void;
    }) => {
      const [outcome, setOutcome] = useState("");
      return (
        <div data-testid="walkin-dialog" data-paused={[...(pausedTableIds ?? [])].join(",")}>
          <button
            data-testid="walkin-confirm"
            onClick={() =>
              onConfirm({
                partySize: 2,
                tableId: tables?.[0]?.id ?? "t1",
                venueId,
                guestName: "Walk-in Guest",
                guestId: "gst_1",
                ...(joined.id ? { combinationId: joined.id } : {}),
              }).then(
                () => setOutcome("resolved"),
                () => setOutcome("rejected")
              )
            }
          >
            Confirm Walk-in
          </button>
          <span data-testid="walkin-outcome">{outcome}</span>
          <button data-testid="walkin-close" onClick={onClose}>
            Close Walk-in
          </button>
        </div>
      );
    },
  };
});

const mockToast = vi.hoisted(() => vi.fn());
const offerStatusUndo = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useTableStatusUndo.js", () => ({
  useTableStatusUndo: () => offerStatusUndo,
}));
vi.mock("@mattbutlerengineering/rialto", async () => {
  const { useLayoutEffect, useRef } = await vi.importActual<typeof React>("react");
  return {
    useToast: () => ({ toast: mockToast }),
    Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
    Drawer: ({
      children,
      open,
      onClose,
    }: {
      children: React.ReactNode;
      open: boolean;
      onClose?: () => void;
    }) => {
      // Mirrors the real Drawer: it captures whatever held focus when it opened and restores focus
      // there a frame after it closes, scheduled from a layout effect — so it races any passive-phase
      // restore (`useFocusAfter`) the same way the real component does (#11038).
      const triggerRef = useRef<HTMLElement | null>(null);
      const prevOpenRef = useRef(open);
      useLayoutEffect(() => {
        if (open && !prevOpenRef.current) {
          triggerRef.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }
        if (!open && prevOpenRef.current) {
          const trigger = triggerRef.current;
          requestAnimationFrame(() => {
            if (trigger?.isConnected) trigger.focus();
          });
        }
        prevOpenRef.current = open;
      });
      return open ? (
        <div data-testid="drawer">
          {children}
          <button data-focus-trap-skip-initial onClick={onClose}>
            Close drawer
          </button>
        </div>
      ) : null;
    },
    Button: ({
      children,
      onClick,
      disabled,
      ref,
      variant,
      size,
      ...rest
    }: {
      children: React.ReactNode;
      onClick?: () => void;
      disabled?: boolean;
      ref?: React.Ref<HTMLButtonElement>;
      variant?: string;
      size?: string;
      "aria-label"?: string;
      "aria-describedby"?: string;
      "data-testid"?: string;
    }) => (
      <button
        ref={ref}
        onClick={onClick}
        disabled={disabled}
        data-testid={rest["data-testid"]}
        aria-label={rest["aria-label"]}
        aria-describedby={rest["aria-describedby"]}
        data-variant={variant}
        data-size={size}
      >
        {children}
      </button>
    ),
    IconButton: ({
      icon,
      onClick,
      variant,
      size,
      ...rest
    }: {
      icon: React.ReactNode;
      onClick?: () => void;
      variant?: string;
      size?: string;
      "aria-label": string;
    }) => (
      <button
        onClick={onClick}
        aria-label={rest["aria-label"]}
        data-variant={variant}
        data-size={size}
      >
        {icon}
      </button>
    ),
    EmptyState: ({
      heading,
      description,
      action,
    }: {
      heading?: string;
      description?: string;
      action?: React.ReactNode;
    }) => (
      <div data-testid="empty-state">
        <h2>{heading}</h2>
        {description && <p>{description}</p>}
        {action}
      </div>
    ),
    Alert: ({
      title,
      children,
      actions,
      dismissible,
      onDismiss,
    }: {
      title?: string;
      children: React.ReactNode;
      actions?: React.ReactNode;
      dismissible?: boolean;
      onDismiss?: () => void;
    }) => (
      <div role="alert">
        {title && <p>{title}</p>}
        {children}
        {actions}
        {dismissible && <button onClick={onDismiss}>Dismiss</button>}
      </div>
    ),
    Collapsible: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    AnimatedNumber: ({ value, format }: { value: number; format?: (value: number) => string }) => (
      <span>{format ? format(value) : String(value)}</span>
    ),
    Stat: ({
      label,
      value,
      ...rest
    }: {
      label: string;
      value: React.ReactNode;
      "aria-label"?: string;
    }) => (
      <div role="group" aria-label={rest["aria-label"] ?? label}>
        <span>{label}</span>
        <span>{value}</span>
      </div>
    ),
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Heading: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    Text: ({ children, className }: { children: React.ReactNode; className?: string }) => (
      <span className={className}>{children}</span>
    ),
    Card: ({
      children,
      title,
      variant,
    }: {
      children: React.ReactNode;
      title?: React.ReactNode;
      variant?: string;
    }) => (
      <div data-variant={variant}>
        {title}
        {children}
      </div>
    ),
    Divider: () => <hr />,
  };
});

// Mock matchMedia for useViewport (desktop by default: no query matches)
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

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
  const todayStr = new Date().toLocaleDateString("en-CA");
  return {
    id: "r1",
    date: todayStr,
    startTime: "2026-05-10T18:00:00",
    endTime: "2026-05-10T20:00:00",
    partySize: 4,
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
    venueId: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeTable(overrides: Partial<Table> = {}): Table {
  return {
    id: "t1",
    name: "Table 1",
    tableNumber: "T1",
    capacity: 4,
    minCovers: 1,
    maxCovers: null,
    location: null,
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: null,
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

/** What `createWalkIn` resolves to by default: the record the page selects, speaks about and focuses. */
const WALK_IN_RESERVATION = makeReservation({
  id: "r-walkin",
  guestName: "Walk-in Guest",
  partySize: 2,
  tableId: "t1",
});

function makeTimelineData(overrides: Partial<UseTimelineDataResult> = {}): UseTimelineDataResult {
  const todayStr = new Date().toLocaleDateString("en-CA");
  const defaultReservation = makeReservation({ date: todayStr });
  const defaultTable = makeTable();
  return {
    reservations: [defaultReservation],
    tables: [defaultTable],
    isLoading: false,
    fetchError: null,
    stats: { confirmed: 1, pending: 0, totalCovers: 4, total: 1 },
    isFromCache: false,
    lastSyncedAt: undefined,
    refetch: vi.fn().mockResolvedValue(undefined),
    seatGuest: vi.fn().mockResolvedValue(defaultReservation),
    cancelReservation: vi.fn().mockResolvedValue(undefined),
    updateReservation: vi.fn().mockResolvedValue({ reservation: defaultReservation }),
    markNoShow: vi.fn().mockResolvedValue({ reservation: defaultReservation }),
    createWalkIn: vi.fn().mockResolvedValue(WALK_IN_RESERVATION),
    updateTableStatus: vi.fn().mockResolvedValue({ table: defaultTable }),
    ...overrides,
  };
}

describe("TimelinePage", () => {
  const todayStr = new Date().toLocaleDateString("en-CA");
  const defaultReservation = makeReservation({ guestName: "Alice", date: todayStr });

  const testQueryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  // Renders the router's current search string so a stripped intent can be asserted.
  function LocationProbe() {
    const { search } = useLocation();
    return (
      <>
        <span data-testid="location-search">{search}</span>
        {/* What the command palette does: navigate to the walk-in intent. */}
        <Link to="/timeline?walkin=true">Open walk-in by URL</Link>
      </>
    );
  }

  const pageTree = (initialEntries: string[] = ["/timeline"]) => (
    <QueryClientProvider client={testQueryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <TimelinePage />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );

  const renderPage = (initialEntries: string[] = ["/timeline"]) => render(pageTree(initialEntries));

  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(useVenue).mockReturnValue(
      makeVenueContext({
        venues: [
          {
            id: "venue-1",
            name: "Test Venue",
            venueGroupId: null,
            slug: "test-venue",
            ianaTimezone: "America/New_York",
            currencyCode: "USD",
            operatingHours: null,
            settings: null,
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
        selectedVenue: {
          id: "venue-1",
          name: "Test Venue",
          venueGroupId: null,
          slug: "test-venue",
          ianaTimezone: "America/New_York",
          currencyCode: "USD",
          operatingHours: null,
          settings: null,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      })
    );

    vi.mocked(useSSEStatus).mockReturnValue({ isConnected: true, error: null });
    vi.mocked(useGuestSignals).mockReturnValue(new Map());
    vi.mocked(useTimelineData).mockReturnValue(makeTimelineData());
    vi.mocked(useStaffTonight).mockReturnValue({
      serviceDate: null,
      config: null,
      blocks: [],
      waitlistClosed: false,
      summary: null,
      readStatus: "ready",
      refetch: () => undefined,
    });
  });

  it("opens on the current service date, not the calendar date, with no ?date", async () => {
    vi.mocked(useStaffTonight).mockReturnValue({
      serviceDate: "2020-01-01",
      config: null,
      blocks: [],
      waitlistClosed: false,
      summary: null,
      readStatus: "ready",
      refetch: () => undefined,
    });
    renderPage();
    expect(vi.mocked(useTimelineData)).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-1", date: "2020-01-01" })
    );
  });

  it("keeps an explicit ?date over the service date", async () => {
    vi.mocked(useStaffTonight).mockReturnValue({
      serviceDate: "2020-01-01",
      config: null,
      blocks: [],
      waitlistClosed: false,
      summary: null,
      readStatus: "ready",
      refetch: () => undefined,
    });
    renderPage(["/timeline?date=2020-02-02"]);
    expect(vi.mocked(useTimelineData)).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2020-02-02" })
    );
  });

  it("keeps availability live while the page stays open (#14959)", () => {
    vi.mocked(useLiveAvailability).mockClear();
    renderPage();
    expect(useLiveAvailability).toHaveBeenCalled();
  });

  it("renders the timeline page header", async () => {
    renderPage();
    expect(screen.getByTestId("page-header")).toBeDefined();
    expect(screen.getByText("Timeline")).toBeDefined();
  });

  it("renders the timeline grid after loading", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
    });
  });

  it("shows walk-in button", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Walk-in")).toBeDefined();
    });
  });

  it("tells the walk-in dialog which tables staff paused (#14413)", async () => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    vi.mocked(useStaffTonight).mockReturnValue({
      serviceDate: today,
      config: {
        ...DINNER_CONFIG,
        availabilityBlocks: [
          {
            id: "r1",
            targetKind: "table",
            tableIds: ["patio-1"],
            startsOn: today,
            endsOn: today,
            repeatWeekdays: [],
            excludedDates: [],
            source: "tonight",
          },
        ],
      },
      blocks: [],
      waitlistClosed: false,
      summary: null,
      readStatus: "ready",
      refetch: () => undefined,
    } as never);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /walk-in/i }));
    expect(screen.getByTestId("walkin-dialog").dataset.paused).toBe("patio-1");
  });

  it("opens walk-in dialog when walk-in button is clicked", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Walk-in")).toBeDefined();
    });
    fireEvent.click(screen.getByText("Walk-in"));
    expect(screen.getByTestId("walkin-dialog")).toBeDefined();
  });

  it("passes venue and date params to useTimelineData", async () => {
    renderPage();
    expect(vi.mocked(useTimelineData)).toHaveBeenCalledWith(
      expect.objectContaining({ venueId: "venue-1", date: todayStr })
    );
  });

  it("shows date navigation buttons after loading", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByLabelText("Previous day")).toBeDefined();
    });
    expect(screen.getByLabelText("Next day")).toBeDefined();
  });

  it("shows the four KpiStats with their values once data is loaded (item 15 rewrite of the stats row)", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByRole("group", { name: "Reservations" })).toHaveTextContent("1");
    });
    expect(screen.getByRole("group", { name: "Covers" })).toHaveTextContent("4");
    expect(screen.getByRole("group", { name: "Confirmed" })).toHaveTextContent("1");
    expect(screen.getByRole("group", { name: "Pending" })).toHaveTextContent("0");
  });

  it("shows live connection indicator", async () => {
    renderPage();
    await waitFor(() => {
      expect(screen.getByText("Live")).toBeDefined();
    });
  });

  describe("rehearsal mode (#7372)", () => {
    it("shows the rehearsal banner and never mounts the live data hook", () => {
      vi.mocked(useTables).mockReturnValue({
        data: [makeTable()],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      const data = makeTimelineData();
      vi.mocked(useTimelineData).mockReturnValue(data);
      renderPage(["/timeline?rehearsal=true"]);
      expect(screen.getByTestId("rehearsal-banner")).toBeInTheDocument();
      expect(useTimelineData).not.toHaveBeenCalled();
      for (const write of [
        data.seatGuest,
        data.cancelReservation,
        data.updateReservation,
        data.markNoShow,
        data.createWalkIn,
        data.updateTableStatus,
      ]) {
        expect(write).not.toHaveBeenCalled();
      }
    });

    it("has no banner outside rehearsal mode", () => {
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData());
      renderPage(["/timeline"]);
      expect(screen.queryByTestId("rehearsal-banner")).toBeNull();
    });
  });

  describe("date navigation", () => {
    const renderWithDate = (date: string) =>
      render(
        <QueryClientProvider client={testQueryClient}>
          <MemoryRouter initialEntries={[`/timeline?date=${date}`]}>
            <TimelinePage />
          </MemoryRouter>
        </QueryClientProvider>
      );

    it("navigates to the previous day when clicking previous button", async () => {
      renderWithDate("2026-05-10");
      await waitFor(() => {
        expect(screen.getByLabelText("Previous day")).toBeDefined();
      });
      fireEvent.click(screen.getByLabelText("Previous day"));
      await waitFor(() => {
        expect(vi.mocked(useTimelineData)).toHaveBeenCalledWith(
          expect.objectContaining({ date: "2026-05-09" })
        );
      });
    });

    it("navigates to the next day when clicking next button", async () => {
      renderWithDate("2026-05-10");
      await waitFor(() => {
        expect(screen.getByLabelText("Next day")).toBeDefined();
      });
      fireEvent.click(screen.getByLabelText("Next day"));
      await waitFor(() => {
        expect(vi.mocked(useTimelineData)).toHaveBeenCalledWith(
          expect.objectContaining({ date: "2026-05-11" })
        );
      });
    });

    it("shows Today button when viewing a non-today date", async () => {
      renderWithDate("2026-01-01");
      await waitFor(() => {
        expect(screen.getByText("Today")).toBeDefined();
      });
    });

    it("does not show Today button when viewing today", async () => {
      const today = new Date().toLocaleDateString("en-CA");
      renderWithDate(today);
      await waitFor(() => {
        expect(screen.getByTestId("timeline-grid")).toBeDefined();
      });
      expect(screen.queryByText("Today")).toBeNull();
    });

    it("navigates back to today when clicking Today button", async () => {
      renderWithDate("2026-01-01");
      await waitFor(() => {
        expect(screen.getByText("Today")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Today"));
      const today = new Date().toLocaleDateString("en-CA");
      await waitFor(() => {
        expect(vi.mocked(useTimelineData)).toHaveBeenCalledWith(
          expect.objectContaining({ date: today })
        );
      });
    });
  });

  describe("On My Way badges", () => {
    it("hands the grid a badge for a reservation with a live late signal", () => {
      const startTime = new Date(Date.now() + 10 * 60_000).toISOString();
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [makeReservation({ id: "r1", startTime, status: "CONFIRMED" })],
        })
      );
      vi.mocked(useGuestSignals).mockReturnValue(
        new Map([
          [
            "r1",
            {
              reservationId: "r1",
              kind: "running-late",
              minutes: 15,
              eta: new Date(new Date(startTime).getTime() + 15 * 60_000).toISOString(),
            },
          ],
        ])
      );
      renderPage();
      expect(screen.getByTestId("late-badges").textContent).toBe("r1:15");
    });

    it("hands the grid no badge without a signal", () => {
      renderPage();
      expect(screen.getByTestId("late-badges").textContent).toBe("");
    });
  });

  describe("reservation selection and details sidebar", () => {
    it("shows reservation details when clicking a reservation", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Reservation Details")).toBeDefined();
      });
      expect(screen.getAllByText("Alice").length).toBeGreaterThanOrEqual(2);
    });

    it("displays guest email when present", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [{ ...defaultReservation, guestEmail: "alice@example.com" }],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("alice@example.com")).toBeDefined();
      });
    });

    it("displays guest phone when present", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [{ ...defaultReservation, guestPhone: "555-1234" }],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("555-1234")).toBeDefined();
      });
    });

    it("displays notes when present", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [{ ...defaultReservation, notes: "Window seat preferred" }],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Window seat preferred")).toBeDefined();
      });
    });

    it("shows party size with correct pluralization", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [{ ...defaultReservation, guestName: "Solo", partySize: 1 }],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("1 guest")).toBeDefined();
      });
    });

    it("closes sidebar when close button is clicked", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Reservation Details")).toBeDefined();
      });
      fireEvent.click(screen.getByLabelText("Close reservation details"));
      await waitFor(() => {
        expect(screen.queryByText("Reservation Details")).toBeNull();
      });
    });

    it("shows Seat Guest for a PENDING reservation on a free table (item 13 rule)", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [{ ...defaultReservation, status: "PENDING" as const }],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Seat Guest")).toBeDefined();
      });
    });

    it("does not show Seat Guest button for a reservation that is neither PENDING nor CONFIRMED", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [{ ...defaultReservation, status: "COMPLETED" as const }],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Edit Reservation")).toBeDefined();
      });
      expect(screen.queryByText("Seat Guest")).toBeNull();
    });

    it("does not show Cancel Reservation button for CANCELLED reservations", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [{ ...defaultReservation, status: "CANCELLED" as const }],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Edit Reservation")).toBeDefined();
      });
      expect(screen.queryByText("Cancel Reservation")).toBeNull();
    });
  });

  describe("seat guest flow", () => {
    it("calls seatGuest from useTimelineData", async () => {
      const seatGuest = vi.fn().mockResolvedValue(defaultReservation);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ seatGuest }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Seat Guest")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Seat Guest"));
      await waitFor(() => {
        expect(seatGuest).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
      });
    });

    it("lets the panel own a failed seat — 'Guest not seated.' inside it, the grid still mounted (item 15 rewrite: no page error state)", async () => {
      const seatGuest = vi.fn().mockRejectedValue(new Error("Seat failed"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ seatGuest }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Seat Guest")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Seat Guest"));
      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent("Guest not seated.");
      });
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
      expect(screen.getByText("Reservation Details")).toBeDefined();
    });
  });

  describe("cancel reservation flow", () => {
    it("opens cancel dialog and calls cancelReservation on confirm", async () => {
      const cancelReservation = vi.fn().mockResolvedValue(undefined);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ cancelReservation }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Cancel Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Cancel Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("cancel-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("cancel-confirm"));
      await waitFor(() => {
        expect(cancelReservation).toHaveBeenCalledWith("r1", {
          reason: "no_show",
          note: "test note",
          quote: null,
        });
      });
    });

    it("tells the quote whose booking it is, so staff are charged for their own (#15000)", async () => {
      const data = makeTimelineData();
      vi.mocked(useTimelineData).mockReturnValue({
        ...data,
        reservations: data.reservations.map((r) => ({ ...r, guestEmail: "ana@example.com" })),
      });
      renderPage();
      fireEvent.click(await screen.findByTestId("res-r1"));
      expect(useCancellationQuote).toHaveBeenLastCalledWith(
        expect.objectContaining({ guestEmail: "ana@example.com" })
      );
    });

    it("quotes the deposit held for this booking, not the venue policy's (#15003)", async () => {
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: { status: "held", amountCents: 7_500, currency: "usd" },
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
      renderPage();
      fireEvent.click(await screen.findByTestId("res-r1"));
      expect(useCancellationQuote).toHaveBeenLastCalledWith(
        expect.objectContaining({ depositAmountCents: 7_500 })
      );
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: null,
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
    });

    it.each([
      ["partly", 4_000, 5_000],
      ["fully", 5_000, undefined],
    ])(
      "quotes only what is left of a %s refunded deposit (#15376)",
      async (_name, postCaptureRefundCents, depositAmountCents) => {
        vi.mocked(useDepositByReservation).mockReturnValue({
          data: {
            status: "applied",
            amountCents: 5_000,
            currency: "usd",
            postCaptureRefundCents,
          },
          isLoading: false,
          error: null,
        } as ReturnType<typeof useDepositByReservation>);
        renderPage();
        fireEvent.click(await screen.findByTestId("res-r1"));
        expect(useCancellationQuote).toHaveBeenLastCalledWith(
          expect.objectContaining({
            depositAmountCents,
            alreadyRefundedCents: postCaptureRefundCents,
          })
        );
        vi.mocked(useDepositByReservation).mockReturnValue({
          data: null,
          isLoading: false,
          error: null,
        } as ReturnType<typeof useDepositByReservation>);
      }
    );

    it("quotes the refund still being retried, as the assistant does (#15387)", async () => {
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: {
          status: "partial_refunded",
          amountCents: 5_000,
          currency: "usd",
          refundAmountCents: 2_000,
        },
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
      const cancelReservation = vi.fn().mockResolvedValue(undefined);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ cancelReservation }));
      renderPage();
      fireEvent.click(await screen.findByTestId("res-r1"));
      fireEvent.click(await screen.findByText("Cancel Reservation"));
      fireEvent.click(await screen.findByTestId("cancel-confirm"));
      await waitFor(() => {
        expect(cancelReservation).toHaveBeenCalledWith(
          "r1",
          expect.objectContaining({
            quote: expect.objectContaining({
              label: "Late cancellation fee: $30.00 — refund $20.00",
            }),
          })
        );
      });
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: null,
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
    });

    it("names the deposit already kept in the staff cancel dialog (#15399)", async () => {
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: { status: "forfeited", amountCents: 5_000, currency: "usd" },
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
      const cancelReservation = vi.fn().mockResolvedValue(undefined);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ cancelReservation }));
      renderPage();
      fireEvent.click(await screen.findByTestId("res-r1"));
      fireEvent.click(await screen.findByText("Cancel Reservation"));
      fireEvent.click(await screen.findByTestId("cancel-confirm"));
      await waitFor(() => {
        expect(cancelReservation).toHaveBeenCalledWith(
          "r1",
          expect.objectContaining({
            quote: expect.objectContaining({
              label: "The $50.00 deposit was already kept and won't be returned",
            }),
          })
        );
      });
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: null,
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
    });

    it("says nothing about money when the booking holds no deposit (#15003)", async () => {
      const cancelReservation = vi.fn().mockResolvedValue(undefined);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ cancelReservation }));
      const quote = { label: "full refund of $50.00", currency: "usd" } as CancellationQuote;
      vi.mocked(useCancellationQuote).mockReturnValue({
        quote,
        isLoading: false,
        isUnknown: false,
      });
      renderPage();
      fireEvent.click(await screen.findByTestId("res-r1"));
      fireEvent.click(await screen.findByText("Cancel Reservation"));
      await screen.findByTestId("cancel-dialog");
      fireEvent.click(screen.getByTestId("cancel-confirm"));
      await waitFor(() => {
        expect(cancelReservation).toHaveBeenCalledWith(
          "r1",
          expect.objectContaining({ quote: null })
        );
      });
      vi.mocked(useCancellationQuote).mockReturnValue({
        quote: null,
        isLoading: false,
        isUnknown: false,
      });
    });

    it.each([
      ["unknown", { data: undefined, isLoading: false, error: new Error("503") }],
      ["loading", { data: undefined, isLoading: true, error: null }],
      ["known", { data: null, isLoading: false, error: null }],
    ])("tells the cancel dialog the deposit is %s (#15170)", async (state, lookup) => {
      vi.mocked(useDepositByReservation).mockReturnValue(
        lookup as unknown as ReturnType<typeof useDepositByReservation>
      );
      renderPage();
      fireEvent.click(await screen.findByTestId("res-r1"));
      fireEvent.click(await screen.findByText("Cancel Reservation"));
      expect(await screen.findByTestId("cancel-fee-state")).toHaveTextContent(state);
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: null,
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
    });

    it.each([
      ["unknown", { quote: null, isLoading: false, isUnknown: true }],
      ["loading", { quote: null, isLoading: true, isUnknown: true }],
      ["known", { quote: null, isLoading: false, isUnknown: false }],
    ])("a deposit is held and the venue's policy is %s (#15183)", async (state, policy) => {
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: { status: "held", amountCents: 7_500, currency: "usd" },
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
      vi.mocked(useCancellationQuote).mockReturnValue(policy);
      renderPage();
      fireEvent.click(await screen.findByTestId("res-r1"));
      fireEvent.click(await screen.findByText("Cancel Reservation"));
      expect(await screen.findByTestId("cancel-fee-state")).toHaveTextContent(state);
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: null,
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
      vi.mocked(useCancellationQuote).mockReturnValue({
        quote: null,
        isLoading: false,
        isUnknown: false,
      });
    });

    it("quotes no policy refund for one table of an event (#14702)", async () => {
      const cancelReservation = vi.fn().mockResolvedValue(undefined);
      const data = makeTimelineData({ cancelReservation });
      vi.mocked(useTimelineData).mockReturnValue({
        ...data,
        reservations: data.reservations.map((r) => ({ ...r, source: "event_proposal" as const })),
      });
      vi.mocked(useDepositByReservation).mockImplementation(
        (id) =>
          ({
            data: id === "r1" ? { status: "applied", amountCents: 50_000, currency: "usd" } : null,
          }) as ReturnType<typeof useDepositByReservation>
      );
      const quote = { label: "full refund", currency: "usd" } as CancellationQuote;
      vi.mocked(useCancellationQuote).mockReturnValue({
        quote,
        isLoading: false,
        isUnknown: false,
      });

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Cancel Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Cancel Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("cancel-dialog")).toBeDefined();
      });
      expect(screen.getByTestId("cancel-event-deposit")).toHaveTextContent("$500.00");
      fireEvent.click(screen.getByTestId("cancel-confirm"));
      await waitFor(() => {
        expect(cancelReservation).toHaveBeenCalledWith("r1", {
          reason: "no_show",
          note: "test note",
          quote: null,
        });
      });
      vi.mocked(useCancellationQuote).mockReturnValue({
        quote: null,
        isLoading: false,
        isUnknown: false,
      });
      vi.mocked(useDepositByReservation).mockReturnValue({
        data: null,
        isLoading: false,
        error: null,
      } as ReturnType<typeof useDepositByReservation>);
    });

    it("closes cancel dialog without cancelling", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Cancel Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Cancel Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("cancel-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("cancel-close"));
      await waitFor(() => {
        expect(screen.queryByTestId("cancel-dialog")).toBeNull();
      });
      // WCAG 2.4.3: dismissing without confirming returns focus to the button that opened the dialog.
      await waitFor(() => {
        expect(screen.getByText("Cancel Reservation")).toHaveFocus();
      });
    });

    it("rethrows a failed cancel so the dialog owns the failure (item 12 bridge)", async () => {
      const cancelReservation = vi.fn().mockRejectedValue(new Error("Cancel failed"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ cancelReservation }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Cancel Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Cancel Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("cancel-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("cancel-confirm"));

      await waitFor(() => {
        expect(screen.getByTestId("cancel-outcome")).toHaveTextContent("rejected");
      });
      // The dialog stays mounted for its own banner; the page has not closed it.
      expect(screen.getByTestId("cancel-dialog")).toBeDefined();
    });

    it("leaves the grid mounted and shows no page-level alert when cancel fails (item 15 rewrite: no page error state)", async () => {
      const cancelReservation = vi.fn().mockRejectedValue(new Error("Cancel failed"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ cancelReservation }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Cancel Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Cancel Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("cancel-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("cancel-confirm"));
      await waitFor(() => {
        expect(screen.getByTestId("cancel-outcome")).toHaveTextContent("rejected");
      });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
      expect(screen.getByRole("status")).toHaveTextContent("");
    });
  });

  describe("mark no-show flow (#5616)", () => {
    it("opens the no-show dialog and calls markNoShow on confirm", async () => {
      const markNoShow = vi.fn().mockResolvedValue({ reservation: defaultReservation });
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ markNoShow }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Mark No-Show")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Mark No-Show"));
      await waitFor(() => {
        expect(screen.getByTestId("no-show-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("no-show-confirm"));
      await waitFor(() => {
        expect(markNoShow).toHaveBeenCalledWith("r1", false);
      });
    });

    it("appends the server's depositWarning to the announced status message (#5719 M2)", async () => {
      const markNoShow = vi.fn().mockResolvedValue({
        reservation: defaultReservation,
        warning: "Deposit authorization is still pending — no charge was made.",
      });
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ markNoShow }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Mark No-Show")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Mark No-Show"));
      await waitFor(() => {
        expect(screen.getByTestId("no-show-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("no-show-confirm"));

      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent(/pending/i);
      });
    });

    it("closes the no-show dialog without marking", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Mark No-Show")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Mark No-Show"));
      await waitFor(() => {
        expect(screen.getByTestId("no-show-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("no-show-close"));
      await waitFor(() => {
        expect(screen.queryByTestId("no-show-dialog")).toBeNull();
      });
      // WCAG 2.4.3: dismissing without confirming returns focus to the button that opened the dialog.
      await waitFor(() => {
        expect(screen.getByText("Mark No-Show")).toHaveFocus();
      });
    });

    it("rethrows a failed capture so the dialog owns the failure — no silent success (hard rule)", async () => {
      const markNoShow = vi.fn().mockRejectedValue(new Error("Capture failed"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ markNoShow }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Mark No-Show")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Mark No-Show"));
      await waitFor(() => {
        expect(screen.getByTestId("no-show-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("no-show-confirm"));

      await waitFor(() => {
        expect(screen.getByTestId("no-show-outcome")).toHaveTextContent("rejected");
      });
      // The dialog stays mounted for its own banner; the page has not closed it.
      expect(screen.getByTestId("no-show-dialog")).toBeDefined();
    });

    it("does not show Mark No-Show for a reservation that is not CONFIRMED", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [{ ...defaultReservation, status: "COMPLETED" as const }],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Edit Reservation")).toBeDefined();
      });
      expect(screen.queryByText("Mark No-Show")).toBeNull();
    });
  });

  describe("edit reservation flow", () => {
    it("opens edit drawer and calls updateReservation on save", async () => {
      const updated = { ...defaultReservation, partySize: 6 };
      const updateReservation = vi.fn().mockResolvedValue({ reservation: updated });
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateReservation }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Edit Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Edit Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("edit-drawer")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("edit-save"));
      await waitFor(() => {
        expect(updateReservation).toHaveBeenCalledWith("r1", { partySize: 6 });
      });
    });

    it.each([
      [
        "warns when the deposit's card hold may run out before the new date",
        "DEPOSIT_WOULD_EXPIRE",
        1,
      ],
      ["shows no deposit warning on any other save", undefined, 0],
    ])("%s (#14695)", async (_case, warningCode, warnings) => {
      mockToast.mockClear();
      const updateReservation = vi
        .fn()
        .mockResolvedValue({ reservation: defaultReservation, warningCode });
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateReservation }));

      renderPage();
      fireEvent.click(await screen.findByTestId("res-r1"));
      fireEvent.click(await screen.findByText("Edit Reservation"));
      fireEvent.click(await screen.findByTestId("edit-save"));

      await waitFor(() => expect(screen.queryByTestId("edit-drawer")).toBeNull());
      expect(mockToast).toHaveBeenCalledTimes(warnings);
      if (warnings) {
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({
            title: expect.stringMatching(/deposit may not last to \w+ \d+/),
            description: expect.stringMatching(/guest has to book the new date online/),
            duration: 0,
          })
        );
      }
    });

    it("closes edit drawer after a successful save", async () => {
      const updated = { ...defaultReservation, partySize: 6 };
      const updateReservation = vi.fn().mockResolvedValue({ reservation: updated });
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateReservation }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Edit Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Edit Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("edit-drawer")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("edit-save"));
      await waitFor(() => {
        expect(screen.queryByTestId("edit-drawer")).toBeNull();
      });
    });

    it("closes edit drawer without saving", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Edit Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Edit Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("edit-drawer")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("edit-close"));
      await waitFor(() => {
        expect(screen.queryByTestId("edit-drawer")).toBeNull();
      });
    });

    it("rethrows a failed edit so the drawer owns the failure (item 12 bridge)", async () => {
      const updateReservation = vi.fn().mockRejectedValue(new Error("Update failed"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateReservation }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Edit Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Edit Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("edit-drawer")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("edit-save"));

      await waitFor(() => {
        expect(screen.getByTestId("edit-outcome")).toHaveTextContent("rejected");
      });
      expect(screen.getByTestId("edit-drawer")).toBeDefined();
    });

    it("leaves the grid mounted and shows no page-level alert when edit fails (item 15 rewrite: no page error state)", async () => {
      const updateReservation = vi.fn().mockRejectedValue(new Error("Update failed"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateReservation }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByText("Edit Reservation")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Edit Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("edit-drawer")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("edit-save"));
      await waitFor(() => {
        expect(screen.getByTestId("edit-outcome")).toHaveTextContent("rejected");
      });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
      expect(screen.getByRole("status")).toHaveTextContent("");
    });
  });

  describe("walk-in flow", () => {
    it("names the join a walk-in was seated on (#15279)", async () => {
      joined.id = "join-1";
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData());
      renderPage();
      fireEvent.click(await screen.findByText("Walk-in"));
      fireEvent.click(await screen.findByTestId("walkin-confirm"));
      expect((await screen.findAllByText(/Patio pair/)).length).toBeGreaterThan(0);
      joined.id = "";
    });

    it("calls createWalkIn from useTimelineData", async () => {
      const createWalkIn = vi.fn().mockResolvedValue(WALK_IN_RESERVATION);
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [], createWalkIn })
      );

      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Walk-in")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Walk-in"));
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("walkin-confirm"));
      await waitFor(() => {
        expect(createWalkIn).toHaveBeenCalledWith(
          expect.objectContaining({
            partySize: 2,
            tableId: "t1",
            venueId: "venue-1",
            guestId: "gst_1",
          })
        );
      });
    });

    it("closes walk-in dialog after a successful create", async () => {
      const createWalkIn = vi.fn().mockResolvedValue(WALK_IN_RESERVATION);
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [], createWalkIn })
      );

      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Walk-in")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Walk-in"));
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("walkin-confirm"));
      await waitFor(() => {
        expect(screen.queryByTestId("walkin-dialog")).toBeNull();
      });
    });

    it("rethrows a failed walk-in so the dialog owns the failure (item 12 bridge)", async () => {
      const createWalkIn = vi.fn().mockRejectedValue(new Error("Walk-in failed"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ createWalkIn }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Walk-in")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Walk-in"));
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("walkin-confirm"));

      await waitFor(() => {
        expect(screen.getByTestId("walkin-outcome")).toHaveTextContent("rejected");
      });
      expect(screen.getByTestId("walkin-dialog")).toBeDefined();
    });

    it("leaves timeline-grid mounted and shows no page-level alert when the walk-in is rejected (item 15 rewrite: no page error state)", async () => {
      const createWalkIn = vi.fn().mockRejectedValue(new Error("Walk-in failed"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ createWalkIn }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Walk-in")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Walk-in"));
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("walkin-confirm"));
      await waitFor(() => {
        expect(screen.getByTestId("walkin-outcome")).toHaveTextContent("rejected");
      });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
      expect(screen.getByTestId("res-count")).toHaveTextContent("1");
      expect(screen.getByRole("status")).toHaveTextContent("");
    });

    it("closes walk-in dialog without creating", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Walk-in")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Walk-in"));
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("walkin-close"));
      await waitFor(() => {
        expect(screen.queryByTestId("walkin-dialog")).toBeNull();
      });
    });
  });

  describe("table status changes", () => {
    it("calls updateTableStatus from useTimelineData", async () => {
      const updateTableStatus = vi.fn().mockResolvedValue({ table: makeTable() });
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateTableStatus }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("table-status-t1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("table-status-t1"));
      await waitFor(() => {
        expect(updateTableStatus).toHaveBeenCalledWith("t1", "OCCUPIED");
      });
    });

    it("offers to take the change back (#14683, ADR-099)", async () => {
      const change = { table: makeTable(), stepBack: { status: "AVAILABLE", forMs: 300_000 } };
      const updateTableStatus = vi.fn().mockResolvedValue(change);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateTableStatus }));

      renderPage();
      fireEvent.click(await screen.findByTestId("table-status-t1"));

      await waitFor(() =>
        expect(offerStatusUndo).toHaveBeenCalledExactlyOnceWith(
          { id: "t1", name: expect.any(String) },
          expect.any(String),
          change
        )
      );
    });

    it("shows error message when updateTableStatus fails (e.g. 409 conflict)", async () => {
      const updateTableStatus = vi
        .fn()
        .mockRejectedValue(
          new Error(
            "Invalid table transition: cannot transition from 'DIRTY' to 'AVAILABLE'. Valid transitions from 'DIRTY': [READY]"
          )
        );
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateTableStatus }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("table-status-t1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("table-status-t1"));
      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent("Table status not changed.");
      });
      // The 409's own sentence is never the surface text — it sits in the details block.
      expect(screen.getByRole("alert")).toHaveTextContent(/Invalid table transition/);
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
    });

    it("marks the table pending while the change is in flight, then clears it (item 16)", async () => {
      let settle: () => void = () => {};
      const updateTableStatus = vi.fn(
        () =>
          new Promise<{ table: Table }>((resolve) => {
            settle = () => resolve({ table: makeTable() });
          })
      );
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateTableStatus }));

      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("table-status-t1")));
      await waitFor(() => {
        expect(screen.getByTestId("pending-table-id")).toHaveTextContent("t1");
      });

      await act(async () => settle());
      await waitFor(() => {
        expect(screen.getByTestId("pending-table-id")).toHaveTextContent("");
      });
    });

    it("announces 'Table 1 is now marked seated.' and focuses the trigger on success (item 16)", async () => {
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData());

      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("table-status-t1")));
      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent("Table 1 is now marked seated.");
      });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("table-status-t1"));
      });
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("on failure: clears pending, focuses the trigger, and Retry re-sends the same transition (item 16)", async () => {
      const updateTableStatus = vi
        .fn()
        .mockRejectedValueOnce(new Error("Invalid table transition"))
        .mockResolvedValueOnce({ table: makeTable() });
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateTableStatus }));

      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("table-status-t1")));
      const alert = await waitFor(() => screen.getByRole("alert"));
      expect(alert).toHaveTextContent("Table status not changed.");
      expect(screen.getByTestId("pending-table-id")).toHaveTextContent("");
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("table-status-t1"));
      });

      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
      await waitFor(() => {
        expect(updateTableStatus).toHaveBeenCalledTimes(2);
      });
      expect(updateTableStatus).toHaveBeenNthCalledWith(1, "t1", "OCCUPIED");
      expect(updateTableStatus).toHaveBeenNthCalledWith(2, "t1", "OCCUPIED");
      await waitFor(() => {
        expect(screen.queryByRole("alert")).toBeNull();
      });
      expect(screen.getByRole("status")).toHaveTextContent("Table 1 is now marked seated.");
    });

    it("the failure banner clears on retry, not by dismissal (item 16)", async () => {
      const updateTableStatus = vi.fn().mockRejectedValue(new Error("nope"));
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateTableStatus }));

      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("table-status-t1")));
      const alert = await waitFor(() => screen.getByRole("alert"));
      expect(within(alert).queryByRole("button", { name: "Dismiss" })).toBeNull();
      updateTableStatus.mockResolvedValue(undefined);
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
    });
  });

  describe("grid props (item 16)", () => {
    it("passes the derived seated set to the grid", async () => {
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [
            makeReservation({
              status: "CONFIRMED",
              startTime: iso(now - 30 * 60_000),
              endTime: iso(now + 90 * 60_000),
            }),
          ],
          tables: [makeTable({ status: "OCCUPIED" })],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("seated-ids")).toHaveTextContent("r1");
      });
    });

    it("tonight with tables and zero reservations: the quiet night, and its Walk-in opens the dialog", async () => {
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ reservations: [] }));
      renderPage();
      const quiet = await waitFor(() => screen.getByTestId("timeline-empty-night"));
      expect(quiet).toHaveAttribute("data-variant", "today");
      expect(quiet).toHaveTextContent(
        new Date(`${todayStr}T00:00:00`).toLocaleDateString("en-US", {
          weekday: "long",
          month: "short",
          day: "numeric",
        })
      );
      expect(screen.getByTestId("timeline-grid")).toBeDefined();

      fireEvent.click(within(quiet).getByRole("button", { name: "Walk-in (quiet night)" }));
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
    });

    it("another date with zero reservations: the other-date variant, and Back to today returns to today", async () => {
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ reservations: [] }));
      renderPage(["/timeline?date=2026-05-20"]);
      const quiet = await waitFor(() => screen.getByTestId("timeline-empty-night"));
      expect(quiet).toHaveAttribute("data-variant", "otherDate");
      expect(quiet).toHaveTextContent("Wednesday, May 20");

      fireEvent.click(within(quiet).getByRole("button", { name: "Back to today" }));
      await waitFor(() => {
        expect(screen.getByTestId("location-search")).toHaveTextContent(`date=${todayStr}`);
      });
    });

    it("no quiet night when the reservations fetch failed — an empty grid is not an empty book", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [], fetchError: new Error("500") })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("timeline-grid")).toBeDefined();
      });
      expect(screen.queryByTestId("timeline-empty-night")).toBeNull();
    });

    it("no quiet night while reservations exist", async () => {
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData());
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("timeline-grid")).toBeDefined();
      });
      expect(screen.queryByTestId("timeline-empty-night")).toBeNull();
    });

    it("reserves the sheet's height as the grid's bottom inset on tablet with a selection, nothing on desktop", async () => {
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData());
      const { unmount } = renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      await waitFor(() => {
        expect(screen.getByText("Reservation Details")).toBeDefined();
      });
      expect(screen.getByTestId("bottom-inset")).toHaveTextContent("");
      unmount();

      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: query === "(max-width: 1024px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      try {
        renderPage();
        expect(screen.getByTestId("bottom-inset")).toHaveTextContent("");
        fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
        await waitFor(() => {
          expect(screen.getByTestId("reservation-sheet")).toBeDefined();
        });
        expect(screen.getByTestId("bottom-inset")).toHaveTextContent(SHEET_BLOCK_SIZE.compact);
      } finally {
        vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }));
      }
    });
  });

  describe("SSE connection indicator", () => {
    it("shows Offline when disconnected", async () => {
      vi.mocked(useSSEStatus).mockReturnValue({ isConnected: false, error: null });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Offline")).toBeDefined();
      });
    });
  });

  describe("offline banner", () => {
    it("is absent when data is fresh and connected", async () => {
      vi.mocked(useSSEStatus).mockReturnValue({ isConnected: true, error: null });
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ isFromCache: false, lastSyncedAt: undefined })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("timeline-grid")).toBeDefined();
      });
      expect(screen.queryByTestId("offline-banner")).toBeNull();
    });

    it("renders when reservations were served from the offline cache", async () => {
      vi.mocked(useSSEStatus).mockReturnValue({ isConnected: true, error: null });
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ isFromCache: true, lastSyncedAt: 1_700_000_000_000 })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("offline-banner")).toBeDefined();
      });
      expect(screen.getByTestId("offline-banner").getAttribute("role")).toBe("status");
    });

    it("renders when the SSE connection is down, even with fresh (non-cached) data", async () => {
      vi.mocked(useSSEStatus).mockReturnValue({ isConnected: false, error: null });
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ isFromCache: false, lastSyncedAt: 1_700_000_000_000 })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("offline-banner")).toBeDefined();
      });
    });
  });

  describe("error and empty states", () => {
    it("shows the load banner beside a grid that stays mounted when the fetch fails with tables present (item 15 rewrite: load axis)", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          fetchError: new Error("Network error"),
          reservations: [],
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Couldn't load tonight's reservations."
        );
      });
      // The raw request line is demoted to the details block, never the sentence.
      expect(screen.getByText("Network error")).toBeDefined();
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Walk-in" })).toBeEnabled();
    });

    it("shows the 'Couldn't load tonight.' empty state with Retry, Walk-in disabled with its caption and stats '—' when nothing loaded", async () => {
      const refetch = vi.fn().mockResolvedValue(undefined);
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          fetchError: new Error("Network error"),
          reservations: [],
          tables: [],
          refetch,
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("heading", { name: "Couldn't load tonight." })).toBeDefined();
      });
      expect(screen.queryByTestId("timeline-grid")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      const walkIn = screen.getByRole("button", { name: "Walk-in" });
      expect(walkIn).toBeDisabled();
      expect(screen.getByText("Walk-ins need the tables loaded. Retry first.")).toBeDefined();
      expect(screen.getAllByText("—")).toHaveLength(4);
      expect(screen.getByRole("group", { name: "Reservations, unavailable" })).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => {
        expect(refetch).toHaveBeenCalledTimes(1);
      });
    });

    it("speaks and focuses the page heading after a Retry that resolves", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          fetchError: new Error("Network error"),
          reservations: [],
          tables: [],
        })
      );
      renderPage();
      const retry = await waitFor(() => screen.getByRole("button", { name: "Retry" }));
      fireEvent.click(retry);
      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent("Tonight's grid loaded.");
      });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
      });
    });

    it("stays silent after a Retry that rejects — the load surface is the failure's voice", async () => {
      const refetch = vi.fn().mockRejectedValue(new Error("Still down"));
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          fetchError: new Error("Network error"),
          reservations: [],
          tables: [],
          refetch,
        })
      );
      renderPage();
      const retry = await waitFor(() => screen.getByRole("button", { name: "Retry" }));
      fireEvent.click(retry);
      await waitFor(() => {
        expect(refetch).toHaveBeenCalledTimes(1);
      });
      expect(screen.getByRole("status")).toHaveTextContent("");
      expect(screen.getByRole("heading", { name: "Couldn't load tonight." })).toBeDefined();
    });

    it("shows the skeleton and four '—' stats while loading, never a grid or a zero", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          isLoading: true,
          reservations: [],
          tables: [],
          stats: { confirmed: 0, pending: 0, totalCovers: 0, total: 0 },
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("timeline-skeleton")).toBeDefined();
      });
      expect(screen.queryByTestId("timeline-grid")).toBeNull();
      expect(screen.queryByRole("heading", { name: "No tables yet." })).toBeNull();
      expect(screen.getAllByText("—")).toHaveLength(4);
      expect(screen.queryByText("0")).toBeNull();
    });

    it("shows 'No tables yet.' when no tables exist (item 15 rewrite: ux.md Screen 7 copy)", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [], tables: [] })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("heading", { name: "No tables yet." })).toBeDefined();
      });
      expect(screen.getByText("Set up a floor plan and the grid fills in.")).toBeDefined();
      expect(screen.queryByTestId("timeline-grid")).toBeNull();
    });

    it("tells a host to ask a manager instead of linking to the managers' page (#14937)", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [], tables: [] })
      );
      role.isManager = false;
      try {
        renderPage();
        expect(
          await screen.findByText("Ask a manager to set up a floor plan with tables.")
        ).toBeDefined();
      } finally {
        role.isManager = true;
      }
      expect(screen.queryByRole("link", { name: "Floor plans" })).toBeNull();
    });

    it("links the empty-state hint to the Floor Plan page instead of leaving it as inert text", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [], tables: [] })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("link", { name: "Floor plans" })).toHaveAttribute(
          "href",
          "/availability/floor-plans"
        );
      });
    });

    it("passes disabled params to useTimelineData when no venue is selected", async () => {
      vi.mocked(useVenue).mockReturnValue(makeVenueContext({ selectedVenueId: null, venues: [] }));
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("page-header")).toBeDefined();
      });
      expect(vi.mocked(useTimelineData)).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: undefined })
      );
    });
  });

  describe("stats display", () => {
    it("shows the pending count in its KpiStat (item 15 rewrite: four KpiStats, always)", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          stats: { confirmed: 1, pending: 1, totalCovers: 6, total: 2 },
        })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("group", { name: "Pending" })).toHaveTextContent("1");
      });
      expect(screen.getByRole("group", { name: "Reservations" })).toHaveTextContent("2");
    });

    it("keeps the Pending KpiStat at 0 when nothing is pending — the row's layout never changes (item 15 rewrite)", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("group", { name: "Confirmed" })).toHaveTextContent("1");
      });
      expect(screen.getByRole("group", { name: "Pending" })).toHaveTextContent("0");
      expect(screen.getAllByRole("group")).toHaveLength(4);
    });
  });

  describe("mobile view", () => {
    const setMobile = () => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    };

    const resetDesktop = () => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    };

    afterEach(() => {
      resetDesktop();
    });

    it("sums the night up on one line, so bookings start higher", async () => {
      setMobile();
      renderPage();
      const stats = screen.getByTestId("timeline-stats");
      await waitFor(() => {
        expect(stats).toHaveTextContent("Reservations 1 · Covers 4 · Confirmed 1 · Pending 0");
      });
      expect(within(stats).queryByRole("group")).toBeNull();
    });

    it("says the totals are unavailable when the night could not load", () => {
      setMobile();
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ fetchError: new Error("Network error"), reservations: [], tables: [] })
      );
      renderPage();
      const stats = screen.getByTestId("timeline-stats");
      expect(within(stats).getByText(/Covers, unavailable/)).toHaveClass("srOnly");
      expect(within(stats).getByText(/^Reservations — · Covers —/).parentElement).toHaveAttribute(
        "aria-hidden",
        "true"
      );
    });

    it("renders mobile drawer when matchMedia matches", async () => {
      setMobile();
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      await waitFor(() => {
        expect(screen.getByTestId("drawer")).toBeDefined();
      });
    });

    it("opens edit drawer from mobile reservation details", async () => {
      setMobile();
      const updateReservation = vi.fn().mockResolvedValue({ reservation: defaultReservation });
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ updateReservation }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      const drawer = await waitFor(() => screen.getByTestId("drawer"));
      fireEvent.click(within(drawer).getByText("Edit Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("edit-drawer")).toBeDefined();
      });
    });

    it("opens cancel dialog from mobile reservation details", async () => {
      setMobile();
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      const drawer = await waitFor(() => screen.getByTestId("drawer"));
      fireEvent.click(within(drawer).getByText("Cancel Reservation"));
      await waitFor(() => {
        expect(screen.getByTestId("cancel-dialog")).toBeDefined();
      });
    });

    it("seats guest from mobile reservation details", async () => {
      setMobile();
      const seatGuest = vi.fn().mockResolvedValue(defaultReservation);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ seatGuest }));

      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("res-r1")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("res-r1"));
      const drawer = await waitFor(() => screen.getByTestId("drawer"));
      fireEvent.click(within(drawer).getByText("Seat Guest"));
      await waitFor(() => {
        expect(seatGuest).toHaveBeenCalledWith(expect.objectContaining({ id: "r1" }));
      });
    });

    // ── Issue #5271 (B3.2): phone-viewport focus after seat / cancel / walk-in ──
    // Deferred from the review of #5269 — B3.2 carries no viewport qualifier, but
    // `TimelineMobileView` had no `reservation-block-<id>` node for `focusAfter` to resolve,
    // so focus dropped to `<body>` on all three success paths.

    // The drawer stays open after seating, so the block is behind it (#8025 review).
    it("keeps focus inside the drawer after a successful seat (B3.2)", async () => {
      setMobile();
      const seatGuest = vi.fn().mockResolvedValue(defaultReservation);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ seatGuest }));

      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      const drawer = await waitFor(() => screen.getByTestId("drawer"));
      fireEvent.click(within(drawer).getByText("Seat Guest"));
      await waitFor(() => {
        expect(seatGuest).toHaveBeenCalled();
      });
      // Edit, not the first control: on the tablet sheet that is Seat Guest, which the refetch removes.
      await waitFor(() => {
        expect(document.activeElement).toBe(within(drawer).getByText("Edit Reservation"));
      });
    });

    it("focuses the mobile reservation block after a successful cancel (B3.2)", async () => {
      setMobile();
      const cancelReservation = vi.fn().mockResolvedValue(undefined);
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ cancelReservation }));

      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      const drawer = await waitFor(() => screen.getByTestId("drawer"));
      fireEvent.click(within(drawer).getByText("Cancel Reservation"));
      fireEvent.click(await waitFor(() => screen.getByTestId("cancel-confirm")));
      await waitFor(() => {
        expect(screen.queryByTestId("cancel-dialog")).toBeNull();
      });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("reservation-block-r1"));
      });
      expect(document.activeElement).not.toBe(document.body);
    });

    it("focuses the new reservation's drawer after a successful walk-in (B3.2, #8021)", async () => {
      setMobile();
      const createWalkIn = vi.fn().mockResolvedValue(WALK_IN_RESERVATION);
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [defaultReservation, WALK_IN_RESERVATION], createWalkIn })
      );

      renderPage();
      fireEvent.click(await waitFor(() => screen.getByText("Walk-in")));
      fireEvent.click(await waitFor(() => screen.getByTestId("walkin-confirm")));
      await waitFor(() => {
        expect(screen.queryByTestId("walkin-dialog")).toBeNull();
      });
      // The new reservation opens in the drawer, which covers the block (#8021).
      await waitFor(() => {
        expect(screen.getByTestId("drawer").contains(document.activeElement)).toBe(true);
      });
      expect(document.activeElement).not.toBe(screen.getByTestId("reservation-block-r-walkin"));
    });

    // ── #8025 review: a surface with no live opener captured nothing for Rialto to restore ──

    it("closing the drawer Seat now opened focuses the new reservation's block", async () => {
      setMobile();
      const createWalkIn = vi.fn().mockResolvedValue(WALK_IN_RESERVATION);
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [defaultReservation, WALK_IN_RESERVATION], createWalkIn })
      );
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByText("Walk-in")));
      fireEvent.click(await waitFor(() => screen.getByTestId("walkin-confirm")));
      fireEvent.click(await waitFor(() => screen.getByText("Close drawer")));
      await waitFor(() => expect(screen.queryByTestId("drawer")).toBeNull());
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("reservation-block-r-walkin"));
      });
    });

    it("closing a drawer opened from ?selected= focuses that block", async () => {
      setMobile();
      renderPage(["/timeline?selected=r1"]);
      fireEvent.click(await waitFor(() => screen.getByText("Close drawer")));
      await waitFor(() => expect(screen.queryByTestId("drawer")).toBeNull());
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("reservation-block-r1"));
      });
    });

    // ── #8021: while the modal details surface is open, focus never lands on the block or the
    // toolbar behind it ──

    describe("focus stays inside the open details surface (#8021)", () => {
      const openDrawer = async () => {
        setMobile();
        renderPage();
        fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
        return waitFor(() => screen.getByTestId("drawer"));
      };

      it("Keep returns focus to the button that was focused and clicked", async () => {
        const drawer = await openDrawer();
        const cancel = within(drawer).getByText("Cancel Reservation");
        cancel.focus();
        fireEvent.click(cancel);
        fireEvent.click(await waitFor(() => screen.getByTestId("cancel-close")));
        await waitFor(() => expect(screen.queryByTestId("cancel-dialog")).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(cancel));
      });

      it("takes the opener from the click when the browser did not focus the button", async () => {
        const drawer = await openDrawer();
        // Focus rests on the block, as in a browser whose click does not focus its button.
        screen.getByTestId("reservation-block-r1").focus();
        const cancel = within(drawer).getByText("Cancel Reservation");
        fireEvent.click(cancel);
        fireEvent.click(await waitFor(() => screen.getByTestId("cancel-close")));
        await waitFor(() => expect(screen.queryByTestId("cancel-dialog")).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(cancel));
        expect(document.activeElement).not.toBe(screen.getByTestId("reservation-block-r1"));
      });

      it("closing a URL-opened Walk-in lands inside the surface, not on the toolbar button", async () => {
        const drawer = await openDrawer();
        fireEvent.click(screen.getByText("Open walk-in by URL"));
        await waitFor(() => expect(screen.getByTestId("walkin-dialog")).toBeDefined());
        fireEvent.click(screen.getByTestId("walkin-close"));
        await waitFor(() => expect(screen.queryByTestId("walkin-dialog")).toBeNull());
        await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
        expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Walk-in" }));
      });

      it("an Edit save returns to the clicked button when the click did not focus it", async () => {
        const drawer = await openDrawer();
        // Focus rests on the block, as in a browser whose click does not focus its button.
        screen.getByTestId("reservation-block-r1").focus();
        const edit = within(drawer).getByText("Edit Reservation");
        fireEvent.click(edit);
        fireEvent.click(await waitFor(() => screen.getByTestId("edit-save")));
        await waitFor(() => expect(screen.queryByTestId("edit-drawer")).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(edit));
      });

      it("opening Edit moves focus to the clicked button, the element the Drawer will restore", async () => {
        const drawer = await openDrawer();
        screen.getByTestId("reservation-block-r1").focus();
        const edit = within(drawer).getByText("Edit Reservation");
        fireEvent.click(edit);
        await waitFor(() => expect(screen.getByTestId("edit-drawer")).toBeDefined());
        expect(document.activeElement).toBe(edit);
      });

      it("Seat now lands inside the surface, not on the block behind it", async () => {
        setMobile();
        const createWalkIn = vi.fn().mockResolvedValue(WALK_IN_RESERVATION);
        vi.mocked(useTimelineData).mockReturnValue(
          makeTimelineData({
            reservations: [defaultReservation, WALK_IN_RESERVATION],
            createWalkIn,
          })
        );
        renderPage();
        fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
        await waitFor(() => screen.getByTestId("drawer"));
        fireEvent.click(screen.getByText("Open walk-in by URL"));
        fireEvent.click(await waitFor(() => screen.getByTestId("walkin-confirm")));
        await waitFor(() => expect(screen.queryByTestId("walkin-dialog")).toBeNull());
        const drawer = screen.getByTestId("drawer");
        await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
      });
    });
  });

  // ── Item 15 (#5034): the orchestrator's contract ─────────────────────────────

  describe("URL intent (item 15)", () => {
    it("waits with the walk-in dialog until the tables have loaded", () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ tables: [], reservations: [], fetchError: new Error("Network error") })
      );
      renderPage(["/timeline?walkin=true"]);

      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
      expect(screen.queryByTestId("walkin-dialog")).not.toBeInTheDocument();
      expect(screen.getByTestId("location-search")).toHaveTextContent("?walkin=true");
    });

    it("opens the walk-in dialog from /timeline?walkin=true and strips the param on close", async () => {
      renderPage(["/timeline?walkin=true"]);
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      expect(screen.getByTestId("location-search")).toHaveTextContent("?walkin=true");

      fireEvent.click(screen.getByTestId("walkin-close"));
      await waitFor(() => {
        expect(screen.queryByTestId("walkin-dialog")).toBeNull();
      });
      expect(screen.getByTestId("location-search")).not.toHaveTextContent("walkin");
    });

    it("keeps date while stripping the intent after a walk-in created from the URL", async () => {
      renderPage(["/timeline?date=2026-05-10&walkin=true"]);
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("walkin-confirm"));
      await waitFor(() => {
        expect(screen.queryByTestId("walkin-dialog")).toBeNull();
      });
      expect(screen.getByTestId("location-search")).toHaveTextContent("?date=2026-05-10");
      expect(screen.getByTestId("location-search")).not.toHaveTextContent("walkin");
    });

    it("holds the URL-opened dialog back while the grid is still loading", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ isLoading: true, reservations: [], tables: [] })
      );
      renderPage(["/timeline?walkin=true"]);
      await waitFor(() => {
        expect(screen.getByTestId("timeline-skeleton")).toBeDefined();
      });
      expect(screen.queryByTestId("walkin-dialog")).toBeNull();
    });

    it("returns focus to the Walk-in button when a URL-opened dialog closes (Escape has no opener to restore)", async () => {
      renderPage(["/timeline?walkin=true"]);
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      expect(document.activeElement).toBe(document.body);

      fireEvent.click(screen.getByTestId("walkin-close"));
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Walk-in" }));
      });
    });

    it("selects the reservation named by selected=<id> and strips the param when the details close", async () => {
      renderPage(["/timeline?selected=r1"]);
      await waitFor(() => {
        expect(screen.getByText("Reservation Details")).toBeDefined();
      });
      expect(screen.getByTestId("reservation-block-r1")).toHaveAttribute("aria-pressed", "true");

      fireEvent.click(screen.getByLabelText("Close reservation details"));
      await waitFor(() => {
        expect(screen.queryByText("Reservation Details")).toBeNull();
      });
      expect(screen.getByTestId("reservation-block-r1")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByTestId("location-search")).not.toHaveTextContent("selected");
    });

    it("ignores a selected=<id> that names no reservation on this date", async () => {
      renderPage(["/timeline?selected=nope"]);
      await waitFor(() => {
        expect(screen.getByTestId("timeline-grid")).toBeDefined();
      });
      expect(screen.queryByText("Reservation Details")).toBeNull();
    });
  });

  // ── Deferred audit finding (#5272): the opener, not just the URL path, owns focus return ──

  describe("dismissal returns focus to whichever opener launched the dialog (#5272)", () => {
    it("returns focus to the toolbar Walk-in button after it opens the dialog and it is dismissed", async () => {
      renderPage();
      const walkIn = await waitFor(() => screen.getByRole("button", { name: "Walk-in" }));
      walkIn.focus();
      fireEvent.click(walkIn);
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      // The real dialog moves focus onto its own first control; the test double doesn't, so blur
      // explicitly to reproduce the pre-dismissal state Verify measured: focus owned by the dialog,
      // not the opener, right before Escape/Cancel/overlay-click fires `onClose`.
      (document.activeElement as HTMLElement | null)?.blur();
      expect(document.activeElement).toBe(document.body);

      fireEvent.click(screen.getByTestId("walkin-close"));
      await waitFor(() => {
        expect(document.activeElement).toBe(walkIn);
      });
    });

    it("returns focus to the quiet-night Walk-in CTA (not the toolbar button) after it opens the dialog", async () => {
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ reservations: [] }));
      renderPage();
      const quiet = await waitFor(() => screen.getByTestId("timeline-empty-night"));
      const cta = within(quiet).getByRole("button", { name: "Walk-in (quiet night)" });
      cta.focus();
      fireEvent.click(cta);
      await waitFor(() => {
        expect(screen.getByTestId("walkin-dialog")).toBeDefined();
      });
      (document.activeElement as HTMLElement | null)?.blur();
      expect(document.activeElement).toBe(document.body);

      fireEvent.click(screen.getByTestId("walkin-close"));
      await waitFor(() => {
        expect(document.activeElement).toBe(cta);
      });
      expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Walk-in" }));
    });
  });

  // ── The walk-in is dated today, so on another day its block never renders: focus goes back to
  // where the dialog was opened from. The dialog itself restores nothing (`returnFocus={false}`). ──

  describe("Seat now while viewing another day returns focus to the opener", () => {
    const OTHER_DAY = "2026-05-10";
    // The data hook only returns the viewed day's reservations, so the walk-in is never in them.
    const showOtherDay = (reservations: Reservation[]) =>
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ reservations }));
    const seatNow = async () => {
      fireEvent.click(await waitFor(() => screen.getByTestId("walkin-confirm")));
      await waitFor(() => expect(screen.queryByTestId("walkin-dialog")).toBeNull());
    };

    it("focuses the toolbar Walk-in button that opened the dialog", async () => {
      showOtherDay([makeReservation({ date: OTHER_DAY })]);
      renderPage([`/timeline?date=${OTHER_DAY}`]);
      const walkIn = await waitFor(() => screen.getByRole("button", { name: "Walk-in" }));
      fireEvent.click(walkIn);
      await seatNow();
      await waitFor(() => expect(document.activeElement).toBe(walkIn));
    });

    it("focuses the quiet-night CTA that opened the dialog", async () => {
      showOtherDay([]);
      renderPage([`/timeline?date=${OTHER_DAY}`]);
      const quiet = await waitFor(() => screen.getByTestId("timeline-empty-night"));
      const cta = within(quiet).getByRole("button", { name: "Walk-in (quiet night)" });
      cta.focus(); // the CTA passes no opener, so the page captures whatever holds focus
      fireEvent.click(cta);
      await seatNow();
      await waitFor(() => expect(document.activeElement).toBe(cta));
    });

    it("focuses the toolbar Walk-in button after a URL-opened dialog", async () => {
      showOtherDay([]);
      renderPage([`/timeline?date=${OTHER_DAY}&walkin=true`]);
      await seatNow();
      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Walk-in" }))
      );
    });

    const desktopMatchMedia = vi.mocked(window.matchMedia).getMockImplementation();
    afterEach(() => {
      vi.useRealTimers();
      if (desktopMatchMedia) vi.mocked(window.matchMedia).mockImplementation(desktopMatchMedia);
    });

    it("focuses the button on a phone, where no drawer opens for the walk-in", async () => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: query === "(max-width: 767px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      showOtherDay([makeReservation({ date: OTHER_DAY })]);
      renderPage([`/timeline?date=${OTHER_DAY}`]);
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      await waitFor(() => screen.getByTestId("drawer"));
      const walkIn = screen.getByRole("button", { name: "Walk-in" });
      fireEvent.click(walkIn);
      await seatNow();
      await waitFor(() => expect(document.activeElement).toBe(walkIn));
      expect(screen.queryByTestId("drawer")).toBeNull();
    });

    // #11038: the phone Drawer that was open underneath restores focus to whatever held it when it
    // opened, a frame after it closes — same mechanism as `useFocusAfter.test.tsx`'s "past a
    // Dialog's return-focus restore" suite. Without `SETTLE_AFTER_RESTORE` that frame runs after
    // this page's own restore and wins the race, stealing focus back to the reservation block.
    it("keeps focus on the Walk-in button after the phone Drawer's own close restore races it", async () => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: query === "(max-width: 767px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      showOtherDay([makeReservation({ date: OTHER_DAY })]);
      renderPage([`/timeline?date=${OTHER_DAY}`]);
      const resBlock = await waitFor(() => screen.getByTestId("res-r1"));
      // Hold every frame from here: #11360 and #11715 each faked rAF only after the Walk-in
      // click, and the race still landed for real within that narrower window on main (rerun to
      // green twice in the 30 days to 2026-12-12) — a real frame can fire during any `await`
      // between opening the Drawer and the page's re-assertion, not only the one right before it.
      // Faking from before the Drawer even opens leaves no such gap.
      vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
      // The real app doesn't call .focus() either — a mouse click focuses a button in a real
      // browser. jsdom's fireEvent.click does not, so this pins what opened the Drawer (#11038).
      resBlock.focus();
      fireEvent.click(resBlock);
      await waitFor(() => screen.getByTestId("drawer"));
      const walkIn = screen.getByRole("button", { name: "Walk-in" });
      fireEvent.click(walkIn);
      const drawerRestore = vi.spyOn(resBlock, "focus");
      await seatNow();
      expect(screen.queryByTestId("drawer")).toBeNull();
      // The page's own restore has landed, and the Drawer's is still waiting for its frame.
      await waitFor(() => expect(document.activeElement).toBe(walkIn));
      expect(drawerRestore).not.toHaveBeenCalled();
      act(() => {
        vi.runAllTimers();
      });
      expect(drawerRestore).toHaveBeenCalled();
      expect(document.activeElement).toBe(walkIn);
    });
  });

  // ── #11038: a loading refetch, a venue switch or browser Back can flip `walkInDialogOpen`
  // false without running `onClose` or `onConfirm` — the dialog's own `returnFocus={false}`
  // means nothing restores focus then unless the page falls back on its own. ──

  describe("a walk-in dialog that unmounts without Seat now or onClose (#11038)", () => {
    it("falls back to the Walk-in button when a refetch's isLoading unmounts the dialog", async () => {
      const { rerender } = renderPage();
      const walkIn = await waitFor(() => screen.getByRole("button", { name: "Walk-in" }));
      fireEvent.click(walkIn);
      await waitFor(() => screen.getByTestId("walkin-dialog"));

      // Browser Back / a day change mid-dialog starts a refetch; neither path the dialog itself
      // offers (Seat now, Cancel/Escape) ran.
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ isLoading: true }));
      rerender(pageTree());

      expect(screen.queryByTestId("walkin-dialog")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(walkIn));
    });

    it("falls back to the Walk-in button when the venue changes under the dialog", async () => {
      const { rerender } = renderPage();
      const walkIn = await waitFor(() => screen.getByRole("button", { name: "Walk-in" }));
      fireEvent.click(walkIn);
      await waitFor(() => screen.getByTestId("walkin-dialog"));

      vi.mocked(useVenue).mockReturnValue(makeVenueContext({ selectedVenueId: null }));
      rerender(pageTree());

      expect(screen.queryByTestId("walkin-dialog")).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(walkIn));
    });
  });

  // ── #11038: the other-day check must judge the day showing when the response lands, not the
  // day showing when the request was sent — browser Back mid-save can change it. ──

  describe("the other-day check is judged against the current day, not the day at submit (#11038)", () => {
    it("focuses the new block once Back lands on today before the response arrives", async () => {
      const OTHER_DAY = "2026-05-10";
      let finish: (value: typeof WALK_IN_RESERVATION) => void = () => undefined;
      const held = new Promise<typeof WALK_IN_RESERVATION>((resolve) => {
        finish = resolve;
      });
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [WALK_IN_RESERVATION],
          createWalkIn: vi.fn(() => held),
        })
      );
      renderPage([`/timeline?date=${OTHER_DAY}`]);

      const walkIn = await waitFor(() => screen.getByRole("button", { name: "Walk-in" }));
      fireEvent.click(walkIn);
      fireEvent.click(await waitFor(() => screen.getByTestId("walkin-confirm")));

      // Browser Back, mid-save, lands on today — the walk-in's own day.
      fireEvent.click(screen.getByRole("button", { name: "Today" }));

      await act(async () => finish(WALK_IN_RESERVATION));
      await waitFor(() => expect(screen.queryByTestId("walkin-dialog")).toBeNull());

      await waitFor(() =>
        expect(document.activeElement).toBe(screen.getByTestId(`reservation-block-r-walkin`))
      );
    });
  });

  // ── #8029: a response decides what to do from the page as it is when the response arrives ──

  describe("a late response never touches another party's surface (#8029)", () => {
    const carol = makeReservation({ id: "r2", guestName: "Carol" });

    function holdMutations() {
      let finish: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        finish = resolve;
      });
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [defaultReservation, carol],
          cancelReservation: vi.fn(() => held),
          markNoShow: vi.fn(() => held.then(() => ({ reservation: defaultReservation }))),
        })
      );
      return () => act(async () => finish());
    }

    const flows = [
      ["cancel", "Cancel Reservation", "cancel-confirm", "cancel-close"],
      ["no-show", "Mark No-Show", "no-show-confirm", "no-show-close"],
    ] as const;

    for (const [label, opener, confirm, close] of flows) {
      it(`a ${label} landing after Carol is selected leaves Carol's panel open`, async () => {
        const release = holdMutations();
        renderPage();
        fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
        fireEvent.click(await waitFor(() => screen.getByText(opener)));
        fireEvent.click(await waitFor(() => screen.getByTestId(confirm)));
        fireEvent.click(screen.getByTestId(close));
        fireEvent.click(screen.getByTestId("res-r2"));
        const carolBlock = await waitFor(() => screen.getByTestId("reservation-block-r2"));
        await waitFor(() => expect(carolBlock).toHaveAttribute("aria-pressed", "true"));
        carolBlock.focus();

        await release();

        expect(carolBlock).toHaveAttribute("aria-pressed", "true");
        expect(document.activeElement).toBe(carolBlock);
        // The outcome is still spoken: it happened.
        expect(screen.getByRole("status")).not.toHaveTextContent("");
      });
    }

    it("an edit landing after Carol is selected leaves Carol's panel open and focus intact", async () => {
      let finish: (r: { reservation: Reservation }) => void = () => undefined;
      const held = new Promise<{ reservation: Reservation }>((resolve) => {
        finish = resolve;
      });
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [defaultReservation, carol],
          updateReservation: vi.fn(() => held),
        })
      );
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      fireEvent.click(await waitFor(() => screen.getByText("Edit Reservation")));
      fireEvent.click(await waitFor(() => screen.getByTestId("edit-save")));
      fireEvent.click(screen.getByTestId("res-r2"));
      const carolBlock = await waitFor(() => screen.getByTestId("reservation-block-r2"));
      await waitFor(() => expect(carolBlock).toHaveAttribute("aria-pressed", "true"));
      carolBlock.focus();

      await act(async () => {
        finish({ reservation: defaultReservation });
        await held;
      });

      expect(carolBlock).toHaveAttribute("aria-pressed", "true");
      expect(document.activeElement).toBe(carolBlock);
      expect(screen.getByRole("status")).not.toHaveTextContent("");
    });
  });

  describe("a dialog belongs to the party it was opened for (#8031)", () => {
    const carol = makeReservation({ id: "r2", guestName: "Carol" });
    const listed = (reservations: Reservation[]) =>
      vi.mocked(useTimelineData).mockReturnValue(makeTimelineData({ reservations }));

    const flows = [
      ["Cancel Reservation", "cancel-dialog"],
      ["Mark No-Show", "no-show-dialog"],
      ["Edit Reservation", "edit-drawer"],
    ] as const;

    for (const [opener, dialog] of flows) {
      it(`${opener} does not reopen for Carol after the party leaves the list`, async () => {
        listed([defaultReservation, carol]);
        const { rerender } = renderPage();
        fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
        fireEvent.click(await waitFor(() => screen.getByText(opener)));
        await waitFor(() => screen.getByTestId(dialog));

        // A venue switch or another terminal's change: the party is gone, with its dialog.
        listed([carol]);
        rerender(pageTree());
        await waitFor(() => expect(screen.queryByTestId(dialog)).toBeNull());
        fireEvent.click(screen.getByTestId("res-r2"));
        await waitFor(() =>
          expect(screen.getByTestId("reservation-block-r2")).toHaveAttribute("aria-pressed", "true")
        );

        expect(screen.queryByTestId(dialog)).toBeNull();
      });
    }

    it("a Cancel landing after the party left the list opens nothing for Carol", async () => {
      let finish: () => void = () => undefined;
      const cancelReservation = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          })
      );
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [defaultReservation, carol], cancelReservation })
      );
      const { rerender } = renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      fireEvent.click(await waitFor(() => screen.getByText("Cancel Reservation")));
      fireEvent.click(await waitFor(() => screen.getByTestId("cancel-confirm")));

      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [carol], cancelReservation })
      );
      rerender(pageTree());
      await act(async () => finish());
      fireEvent.click(screen.getByTestId("res-r2"));
      await waitFor(() =>
        expect(screen.getByTestId("reservation-block-r2")).toHaveAttribute("aria-pressed", "true")
      );

      expect(screen.queryByTestId("cancel-dialog")).toBeNull();
    });
  });

  describe("a dialog open across a resize (#8029)", () => {
    const setWidth = (width: "desktop" | "tablet") => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: width === "tablet" && query === "(max-width: 1024px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: (_type: string, listener: unknown) => {
          changeListeners.push(listener as () => void);
        },
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    };
    let changeListeners: (() => void)[] = [];
    const resizeTo = (width: "desktop" | "tablet") => {
      setWidth(width);
      act(() => changeListeners.forEach((listener) => listener()));
    };

    beforeEach(() => {
      changeListeners = [];
      setWidth("desktop");
    });

    afterEach(() => setWidth("desktop"));

    it("keeps the sidebar under the dialog, then the sheet replaces it when the dialog closes", async () => {
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      fireEvent.click(await waitFor(() => screen.getByText("Cancel Reservation")));
      await waitFor(() => screen.getByTestId("cancel-dialog"));

      resizeTo("tablet");
      // Past the frame the surface would wait before it changes form.
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });

      expect(screen.queryByTestId("reservation-sheet")).toBeNull();
      expect(screen.getByTestId("cancel-dialog")).toBeDefined();

      fireEvent.click(screen.getByTestId("cancel-close"));

      await waitFor(() => expect(screen.queryByTestId("cancel-dialog")).toBeNull());
      await waitFor(() => expect(screen.getByTestId("reservation-sheet")).toBeDefined());
    });

    it("with no dialog open, the surface follows the viewport at once", async () => {
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      await waitFor(() => screen.getByText("Cancel Reservation"));

      resizeTo("tablet");

      await waitFor(() => expect(screen.getByTestId("reservation-sheet")).toBeDefined());
    });
  });

  describe("mutation outcomes: one sentence, one focus target (item 15)", () => {
    it("mounts the page's single live region empty from the first render", async () => {
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("timeline-grid")).toBeDefined();
      });
      expect(screen.getAllByRole("status")).toHaveLength(1);
      expect(screen.getByRole("status")).toHaveTextContent("");
    });

    it("walk-in success: selects the new block, names the table in one sentence and focuses the block", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [defaultReservation, WALK_IN_RESERVATION] })
      );
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Walk-in")).toBeDefined();
      });
      fireEvent.click(screen.getByText("Walk-in"));
      fireEvent.click(await waitFor(() => screen.getByTestId("walkin-confirm")));

      await waitFor(() => {
        expect(screen.queryByTestId("walkin-dialog")).toBeNull();
      });
      expect(screen.getByRole("status")).toHaveTextContent(
        "Seated Walk-in Guest, party of 2, at Table 1."
      );
      expect(screen.getAllByRole("status")).toHaveLength(1);
      const block = screen.getByTestId("reservation-block-r-walkin");
      expect(block).toHaveAttribute("aria-pressed", "true");
      await waitFor(() => {
        expect(document.activeElement).toBe(block);
      });
      // The sidebar follows the id: the panel now describes the walk-in.
      expect(screen.getByText("Reservation Details")).toBeDefined();
      expect(screen.getAllByText("Walk-in Guest").length).toBeGreaterThanOrEqual(1);
    });

    it("walk-in success without a guest name speaks 'Seated a walk-in, …'", async () => {
      const anonymous = { ...WALK_IN_RESERVATION, guestName: "" };
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ createWalkIn: vi.fn().mockResolvedValue(anonymous) })
      );
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByText("Walk-in")));
      fireEvent.click(await waitFor(() => screen.getByTestId("walkin-confirm")));
      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent(
          "Seated a walk-in, party of 2, at Table 1."
        );
      });
    });

    it("seat success: one sentence naming guest and table, focus on the block, selection kept", async () => {
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      fireEvent.click(await waitFor(() => screen.getByText("Seat Guest")));
      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent("Seated Alice at Table 1.");
      });
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("reservation-block-r1"));
      });
      expect(screen.getByText("Reservation Details")).toBeDefined();
      expect(screen.getAllByRole("status")).toHaveLength(1);
    });

    it("closing the sidebar focuses the block instead of dropping focus to the body", async () => {
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      const close = await waitFor(() =>
        screen.getByRole("button", { name: "Close reservation details" })
      );
      close.focus();
      fireEvent.click(close);
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("reservation-block-r1"));
      });
    });

    it("cancel success: clears the selection, speaks once and focuses the block", async () => {
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      fireEvent.click(await waitFor(() => screen.getByText("Cancel Reservation")));
      fireEvent.click(await waitFor(() => screen.getByTestId("cancel-confirm")));
      await waitFor(() => {
        expect(screen.queryByTestId("cancel-dialog")).toBeNull();
      });
      expect(screen.queryByText("Reservation Details")).toBeNull();
      expect(screen.getByTestId("reservation-block-r1")).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("status")).toHaveTextContent("Cancelled Alice's reservation.");
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("reservation-block-r1"));
      });
    });

    it("edit success: speaks once and returns focus to the Edit button that opened the drawer", async () => {
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      const edit = await waitFor(() => screen.getByText("Edit Reservation"));
      edit.focus();
      fireEvent.click(edit);
      fireEvent.click(await waitFor(() => screen.getByTestId("edit-save")));
      await waitFor(() => {
        expect(screen.queryByTestId("edit-drawer")).toBeNull();
      });
      expect(screen.getByRole("status")).toHaveTextContent("Saved changes to Alice's reservation.");
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByText("Edit Reservation"));
      });
      expect(screen.getByText("Reservation Details")).toBeDefined();
    });
  });

  describe("seated is a fact about the floor (item 15)", () => {
    it("hides Seat Guest and reads 'Seated' for a CONFIRMED party on an OCCUPIED table inside its slot", async () => {
      const now = Date.now();
      const iso = (ms: number) => new Date(ms).toISOString();
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [
            makeReservation({
              status: "CONFIRMED",
              startTime: iso(now - 30 * 60_000),
              endTime: iso(now + 90 * 60_000),
            }),
          ],
          tables: [makeTable({ status: "OCCUPIED" })],
        })
      );
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      await waitFor(() => {
        expect(screen.getByText("Seated")).toBeDefined();
      });
      expect(screen.queryByText("Seat Guest")).toBeNull();
    });
  });

  describe("viewport composition (item 15)", () => {
    afterEach(() => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    });

    it("tablet: grid plus the bottom sheet, no sidebar", async () => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        matches: query === "(max-width: 1024px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      await waitFor(() => {
        expect(screen.getByTestId("reservation-sheet")).toBeDefined();
      });
      expect(screen.getByTestId("timeline-grid")).toBeDefined();
      expect(screen.queryByText("Reservation Details")).toBeNull();
      expect(screen.queryByTestId("drawer")).toBeNull();
    });

    it("desktop: grid plus the Card sidebar, no sheet", async () => {
      renderPage();
      fireEvent.click(await waitFor(() => screen.getByTestId("res-r1")));
      await waitFor(() => {
        expect(screen.getByText("Reservation Details")).toBeDefined();
      });
      expect(screen.queryByTestId("reservation-sheet")).toBeNull();
      expect(screen.queryByTestId("drawer")).toBeNull();
    });
  });

  describe("tablet sheet More state (remembered-on-arrival M4.1)", () => {
    const tabletMatchMedia = (query: string) => ({
      matches: query === "(max-width: 1024px)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    });

    beforeEach(() => {
      vi.mocked(window.matchMedia).mockImplementation(tabletMatchMedia);
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({
          reservations: [
            makeReservation({ id: "r1", guestName: "Alice", date: todayStr }),
            makeReservation({ id: "r2", guestName: "Bob", date: todayStr }),
            makeReservation({
              id: "r3",
              guestName: "Cara",
              date: todayStr,
              notes: "Birthday celebration",
            }),
          ],
        })
      );
    });

    afterEach(() => {
      vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
        ...tabletMatchMedia(query),
        matches: false,
      }));
    });

    const sheet = () => screen.getByTestId("reservation-sheet");

    async function selectReservation(id: string) {
      fireEvent.click(await waitFor(() => screen.getByTestId(`res-${id}`)));
      await waitFor(() => expect(sheet()).toBeDefined());
    }

    it("pressing More makes the sheet expanded", async () => {
      renderPage();
      await selectReservation("r1");
      expect(sheet()).toHaveAttribute("data-expanded", "false");
      fireEvent.click(screen.getByRole("button", { name: "Sheet More" }));
      expect(sheet()).toHaveAttribute("data-expanded", "true");
    });

    it("closing and reselecting the same reservation opens it collapsed", async () => {
      renderPage();
      await selectReservation("r1");
      fireEvent.click(screen.getByRole("button", { name: "Sheet More" }));
      fireEvent.click(screen.getByRole("button", { name: "Close sheet" }));
      expect(screen.queryByTestId("reservation-sheet")).toBeNull();
      await selectReservation("r1");
      expect(sheet()).toHaveAttribute("data-expanded", "false");
    });

    const inset = () => screen.getByTestId("bottom-inset");

    it("insets the grid by the compact sheet for a party without notes", async () => {
      renderPage();
      await selectReservation("r1");
      expect(inset()).toHaveTextContent(SHEET_BLOCK_SIZE.compact);
    });

    it("insets the grid by the default sheet for a party with notes", async () => {
      renderPage();
      await selectReservation("r3");
      expect(inset()).toHaveTextContent(SHEET_BLOCK_SIZE.default);
    });

    it("insets the grid by the default sheet for a guest whose profile has notes (#15025)", async () => {
      vi.mocked(useTimelineData).mockReturnValue(
        makeTimelineData({ reservations: [makeReservation({ id: "r1", guestId: "gst_notes" })] })
      );
      renderPage();
      await selectReservation("r1");
      expect(inset()).toHaveTextContent(SHEET_BLOCK_SIZE.default);
    });

    it("insets the grid by the default sheet once More is pressed", async () => {
      renderPage();
      await selectReservation("r1");
      fireEvent.click(screen.getByRole("button", { name: "Sheet More" }));
      expect(inset()).toHaveTextContent(SHEET_BLOCK_SIZE.default);
    });

    it("returns to the compact inset after More, close and reselect", async () => {
      renderPage();
      await selectReservation("r1");
      fireEvent.click(screen.getByRole("button", { name: "Sheet More" }));
      fireEvent.click(screen.getByRole("button", { name: "Close sheet" }));
      expect(inset().textContent).toBe("");
      await selectReservation("r1");
      expect(inset()).toHaveTextContent(SHEET_BLOCK_SIZE.compact);
    });

    it("selecting another reservation after More opens it collapsed (keyed by id)", async () => {
      renderPage();
      await selectReservation("r1");
      fireEvent.click(screen.getByRole("button", { name: "Sheet More" }));
      expect(sheet()).toHaveAttribute("data-expanded", "true");
      fireEvent.click(screen.getByTestId("res-r2"));
      await waitFor(() => expect(sheet()).toHaveTextContent("Bob"));
      expect(sheet()).toHaveAttribute("data-expanded", "false");
    });
  });

  describe("header controls (item 15)", () => {
    it("day arrows are md IconButtons, Today is secondary, Walk-in is primary — all size md", async () => {
      renderPage(["/timeline?date=2026-01-01"]);
      const previous = await waitFor(() => screen.getByLabelText("Previous day"));
      expect(previous).toHaveAttribute("data-size", "md");
      expect(screen.getByLabelText("Next day")).toHaveAttribute("data-size", "md");
      const today = screen.getByRole("button", { name: "Today" });
      expect(today).toHaveAttribute("data-variant", "secondary");
      expect(today).toHaveAttribute("data-size", "md");
      const walkIn = screen.getByRole("button", { name: "Walk-in" });
      expect(walkIn).toHaveAttribute("data-variant", "primary");
      expect(walkIn).toHaveAttribute("data-size", "md");
    });

    it("places the Close or pause control in the page header, outside the date row (#15549)", async () => {
      renderPage(["/timeline?date=2026-01-01"]);
      await waitFor(() => screen.getByTestId("date-navigation"));
      const headerControl = within(screen.getByTestId("page-header")).getByTestId(
        "timeline-tonight"
      );
      expect(headerControl).toHaveAttribute("data-selected-date", "2026-01-01");
      expect(
        within(screen.getByTestId("date-navigation")).queryByTestId("timeline-tonight")
      ).toBeNull();
    });
  });
  describe("module CSS (item 15)", () => {
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "TimelinePage.module.css"),
      "utf-8"
    );

    it("gives the day arrows, Today and Walk-in a 44 px minimum under the coarse-pointer / tablet query", () => {
      const coarseBlock = css.match(
        /@media \(pointer: coarse\), \(max-width: 1024px\) \{([\s\S]*?)\n\}/
      );
      expect(coarseBlock).not.toBeNull();
      expect(coarseBlock?.[1]).toMatch(
        /\.navButton,\s*\.todayButton,\s*\.walkInButton\s*\{[^}]*min-block-size:\s*44px/
      );
      expect(coarseBlock?.[1]).toMatch(
        /\.navButton,\s*\.todayButton,\s*\.walkInButton\s*\{[^}]*min-inline-size:\s*44px/
      );
    });

    it("hides the sidebar below 1025 px — the tablet band gets the sheet, not a squeezed column", () => {
      const tabletBlock = css.match(/@media \(max-width: 1024px\) \{([\s\S]*?)\n\}/);
      expect(tabletBlock).not.toBeNull();
      expect(tabletBlock?.[1]).toMatch(/\.sidebar\s*\{[^}]*display:\s*none/);
      // The phone block keeps its compact header rules; the sidebar rule no longer lives there.
      const phoneBlock = css.match(/@media \(max-width: 767px\) \{([\s\S]*?)\n\}/);
      expect(phoneBlock).not.toBeNull();
      expect(phoneBlock?.[1]).not.toMatch(/\.sidebar/);
    });

    it("wraps the date row and the stats row across the tablet band, so 768 px never scrolls sideways (#11238)", () => {
      const tabletBlock = css.match(/@media \(max-width: 1024px\) \{([\s\S]*?)\n\}/);
      expect(tabletBlock?.[1]).toMatch(/\.dateNav,\s*\.statsRow\s*\{[^}]*flex-wrap:\s*wrap/);
    });
  });
});
