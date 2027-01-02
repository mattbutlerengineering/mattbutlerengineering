import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { identityOf } from "../resource-identity/registry.js";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router";
import { useLiveAvailability } from "../hooks/useLiveAvailability.js";
import { WaitlistPage } from "./WaitlistPage.js";
import { ApiClientError } from "@mbe/api-client";
import { ERROR_COPY } from "../lib/describe-api-error.js";
import { useVenue } from "../contexts/VenueContext.js";
import type { VenueContextValue } from "../contexts/VenueContext.js";
import {
  useWaitlist,
  useCreateWaitlistEntry,
  useNotifyWaitlistEntry,
  useCancelWaitlistEntry,
  useRefreshWaitlist,
} from "../hooks/useWaitlist.js";
import { useTables } from "../hooks/useTables.js";
import { useTableCombinations } from "../hooks/useTableCombinations.js";
import { useApiClient } from "../hooks/useApiClient.js";
import { useStaffTonight, type StaffTonight } from "../hooks/useStaffTonight.js";
import { useViewport } from "../hooks/useViewport.js";
import { useVenueTeam } from "../hooks/useVenueTeam.js";
import {
  apiWrapper,
  fakeApi,
  resetFakeApi,
} from "../components/availability/closure-api-test-helpers.js";
import type { AvailabilityBlock, Guest, Table, TableCombination, WaitlistEntry } from "@mbe/types";
import type { UseGuestLookupParams, UseGuestLookupResult } from "../hooks/useGuestLookup.js";
import { pickAnnouncement } from "../components/crm/guest-lookup-rows.js";
import React from "react";
import type * as RialtoModule from "@mattbutlerengineering/rialto";
import enUS from "../i18n/catalogs/en-US.json";
import { DINNER_CONFIG } from "../utils/dinner-config.fixture.js";

const mockUseGuestLookup = vi.fn<(params: UseGuestLookupParams) => UseGuestLookupResult>();

vi.mock("../hooks/useGuestLookup.js", () => ({
  useGuestLookup: (params: UseGuestLookupParams) => mockUseGuestLookup(params),
}));

const idleLookup: UseGuestLookupResult = {
  rows: [],
  hasMore: false,
  isLoading: false,
  failed: false,
  query: "",
  stale: false,
};

vi.mock("react-router", async () => ({
  ...(await vi.importActual("react-router")),
  useNavigate: vi.fn(),
}));
vi.mock("../contexts/VenueContext.js", () => ({ useVenue: vi.fn() }));
vi.mock("../hooks/useWaitlist.js", () => ({
  useWaitlist: vi.fn(),
  useCreateWaitlistEntry: vi.fn(),
  useNotifyWaitlistEntry: vi.fn(),
  useCancelWaitlistEntry: vi.fn(),
  useRefreshWaitlist: vi.fn(),
}));
vi.mock("../hooks/useTables.js", () => ({ useTables: vi.fn() }));
vi.mock("../hooks/useTableCombinations.js", () => ({ useTableCombinations: vi.fn() }));
vi.mock("../hooks/useApiClient.js", () => ({ useApiClient: vi.fn() }));
vi.mock("../hooks/useLiveAvailability.js", () => ({ useLiveAvailability: vi.fn() }));
vi.mock("../hooks/useViewport.js", () => ({ useViewport: vi.fn(() => "desktop") }));
vi.mock("../hooks/useStaffTonight.js", () => ({ useStaffTonight: vi.fn() }));
vi.mock("../hooks/useVenueTeam.js", () => ({ useVenueTeam: vi.fn() }));
const mockRefreshList = vi.fn();
const mockRefresh = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useRefreshAvailability.js", () => ({
  useRefreshAvailability: () => mockRefresh,
}));

vi.mock("../components/PageHeader", () => ({
  // tabIndex={-1} like the real one: useFocusAfter's pageHeading target lands here.
  PageHeader: ({ title, aside }: { title: string; aside?: React.ReactNode }) => (
    <div>
      <h1 tabIndex={-1} data-testid="page-header">
        {title}
      </h1>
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
    <div role="alert" data-testid="error-banner" data-details={details}>
      {title && <strong>{title}</strong>}
      <span>{error}</span>
      {onRetry && <button onClick={onRetry}>Retry</button>}
    </div>
  ),
}));

const mockToast = vi.fn();
const mockNavigate = vi.fn();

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

vi.mock("@mattbutlerengineering/rialto", async () => {
  const { forwardRef } = await vi.importActual<typeof React>("react");
  const ActualRialto = await vi.importActual<typeof RialtoModule>("@mattbutlerengineering/rialto");

  return {
    // ResourceChip resolves its glyph through getIcon; no glyph is fine here.
    getIcon: () => undefined,
    // The real dialog: what it asks, and which button removes, is the behaviour under test.
    ConfirmDialog: ActualRialto.ConfirmDialog,
    Dialog: ActualRialto.Dialog,
    Alert: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="alert">{children}</div>
    ),
    Badge: ({ children }: { children: React.ReactNode }) => (
      <span data-testid="badge">{children}</span>
    ),
    Button: ({
      children,
      isLoading,
      loadingText,
      ...props
    }: {
      children: React.ReactNode;
      isLoading?: boolean;
      loadingText?: string;
    } & React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      // type="button" by default like the real Button: a Clear inside the form must not submit it.
      <button type="button" {...props}>
        {isLoading ? (loadingText ?? children) : children}
      </button>
    ),
    // The real Card (so `identity` is rialto's, and the test fails if rialto drops it), tagged
    // data-card for getRowCards. Forwards tabIndex / data-testid: entry cards are useFocusAfter targets.
    Card: (props: React.ComponentProps<typeof ActualRialto.Card>) => (
      <ActualRialto.Card data-card="" {...props} />
    ),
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
    // `hint` sits outside the <label> so exact label queries ("Guest Name") keep matching.
    Input: forwardRef<
      HTMLInputElement,
      { label?: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>
    >(({ label, hint, ...props }, ref) => (
      <div>
        <label>
          {label}
          <input ref={ref} {...props} />
        </label>
        {hint && <span>{hint}</span>}
      </div>
    )),
    Select: ({
      label,
      value,
      onChange,
      options,
      disabled,
    }: {
      label?: string;
      value?: string;
      onChange?: (value: string) => void;
      options: { value: string; label: string }[];
      disabled?: boolean;
    }) => (
      <label>
        {label}
        <select value={value} disabled={disabled} onChange={(e) => onChange?.(e.target.value)}>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
    ),
    Skeleton: () => <div data-testid="skeleton" />,
    SkeletonGroup: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="skeleton-group">{children}</div>
    ),
    Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Tag: ({ children }: { children: React.ReactNode }) => <span data-testid="tag">{children}</span>,
    // Forwards `id`: GuestHistoryStrip names its group via aria-labelledby on its title.
    Text: ({
      children,
      className,
      id,
    }: {
      children: React.ReactNode;
      className?: string;
      id?: string;
    }) => (
      <span id={id} className={className}>
        {children}
      </span>
    ),
    useToast: () => ({ toast: mockToast, dismiss: vi.fn() }),
  };
});

const mockVenue: VenueContextValue = {
  selectedVenueId: "venue-abc",
  selectedVenue: null,
  setVenueId: vi.fn(),
  venues: [],
  isLoading: false,
  venuesError: null,
  isMultiVenue: false,
  refetchVenues: vi.fn(),
};

const makeEntry = (overrides: Partial<WaitlistEntry> = {}): WaitlistEntry => ({
  id: "wl-1",
  venueId: "venue-abc",
  partySize: 4,
  guestName: "Jane Doe",
  guestPhone: "+15551234567",
  position: 1,
  estimatedWaitMinutes: 15,
  status: "waiting",
  notifiedAt: null,
  expiresAt: null,
  createdAt: "2026-01-15T00:00:00.000Z",
  updatedAt: "2026-01-15T00:00:00.000Z",
  ...overrides,
});

function mockQueue(data: WaitlistEntry[]) {
  vi.mocked(useWaitlist).mockReturnValue({
    data,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <WaitlistPage />
    </MemoryRouter>,
    { wrapper: apiWrapper() }
  );
}

/** ADR-107: the add form lives in a dialog opened from the header. */
function openAddDialog() {
  if (screen.queryByRole("dialog", { name: "Add to waitlist" })) return;
  const trigger = screen.queryAllByRole("button", { name: "Add to waitlist" })[0];
  if (trigger) fireEvent.click(trigger);
}

/**
 * The page's own polite region(s). The guest lookup owns a second `role="status"` inside the
 * form (results / loading / no-match sentences), so page announcements are asserted on the
 * region outside the form only.
 */
function pageStatusRegions() {
  return screen.getAllByRole("status").filter((el) => !el.closest("form"));
}

function pageStatus() {
  const [region] = pageStatusRegions();
  if (!region) throw new Error("WaitlistPage rendered no page-level status region");
  return region;
}

/** The E2E fixture guest (`guests-list.json` gst_e2e_001): Alice, 12 visits, known phone. */
const makeAlice = (overrides: Partial<Guest> = {}): Guest => ({
  id: "gst_e2e_001",
  venueId: "venue-abc",
  name: "Alice Johnson",
  email: "alice@example.com",
  phone: "+15551234567",
  notes: "Prefers window seating",
  visitCount: 12,
  noShowCount: 0,
  riskScore: "trusted",
  lifetimeSpend: "1450.00",
  lastVisit: "2026-05-10T18:00:00.000Z",
  tags: ["VIP", "regular"],
  dietaryRestrictions: ["vegetarian"],
  communicationPreference: "both",
  staffNotes: [],
  createdAt: "2025-06-01T00:00:00.000Z",
  updatedAt: "2026-05-10T18:00:00.000Z",
  ...overrides,
});

/** Presses a row's Remove button, then confirms in the dialog that names the party. */
function removeParty(index = 0) {
  fireEvent.click(screen.getAllByRole("button", { name: "Remove" })[index]!);
  fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }));
}

/** Scopes card queries to waitlist entry rows, excluding the add-to-waitlist form's own Card. */
function getRowCards(container: HTMLElement) {
  const cardsList = container.querySelector(".cards");
  if (!cardsList) return [];
  return Array.from(cardsList.querySelectorAll<HTMLElement>("[data-card]"));
}

/** Table fields the waitlist page never reads, at the values a freshly created table carries. */
const TABLE_DEFAULTS = {
  tableNumber: null,
  minCovers: 1,
  maxCovers: null,
  location: null,
  priority: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} satisfies Partial<Table>;

const makeTable = (overrides: Partial<Table> = {}): Table => ({
  id: "table-1",
  name: "Table 1",
  capacity: 4,
  isActive: true,
  status: "AVAILABLE",
  ...TABLE_DEFAULTS,
  shapeMetadata: { x: 0, y: 0, width: 100, height: 100, shape: "rectangle", rotation: 0 },
  venueId: "venue-abc",
  floorPlanId: "fp-1",
  ...overrides,
});

const makeJoin = (overrides: Partial<TableCombination> = {}): TableCombination => ({
  id: "join-1",
  venueId: "venue-abc",
  name: "Window pair",
  tableIds: [],
  minSeats: 5,
  maxSeats: 8,
  isActive: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const OPEN_TONIGHT: StaffTonight = {
  serviceDate: "2026-10-23",
  waitlistClosed: false,
  summary: null,
  readStatus: "ready",
  refetch: () => undefined,
  config: null,
  blocks: [],
};

function teamResult(viewerRole: "manager" | "host"): ReturnType<typeof useVenueTeam> {
  return {
    data: { viewerRole } as ReturnType<typeof useVenueTeam>["data"],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  };
}

function mockMutationHooks(
  overrides: {
    create?: Partial<ReturnType<typeof useCreateWaitlistEntry>>;
    notify?: Partial<ReturnType<typeof useNotifyWaitlistEntry>>;
    cancel?: Partial<ReturnType<typeof useCancelWaitlistEntry>>;
  } = {}
) {
  vi.mocked(useCreateWaitlistEntry).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue(makeEntry()),
    isPending: false,
    isSuccess: false,
    isError: false,
    error: null,
    ...overrides.create,
  });
  vi.mocked(useNotifyWaitlistEntry).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue(makeEntry()),
    isPending: false,
    isSuccess: false,
    isError: false,
    error: null,
    ...overrides.notify,
  });
  vi.mocked(useCancelWaitlistEntry).mockReturnValue({
    mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue(makeEntry()),
    isPending: false,
    isSuccess: false,
    isError: false,
    error: null,
    ...overrides.cancel,
  });
}

describe("WaitlistPage", () => {
  beforeEach(() => {
    resetFakeApi();
    mockToast.mockClear();
    mockRefresh.mockClear();
    mockRefreshList.mockClear();
    vi.mocked(useRefreshWaitlist).mockReturnValue(mockRefreshList);
    mockNavigate.mockClear();
    mockUseGuestLookup.mockReset();
    mockUseGuestLookup.mockReturnValue(idleLookup);
    vi.mocked(useNavigate).mockReturnValue(mockNavigate);
    vi.mocked(useVenue).mockReturnValue(mockVenue);
    vi.mocked(useTables).mockReturnValue({
      data: [makeTable()],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    vi.mocked(useTableCombinations).mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    vi.mocked(useApiClient).mockReturnValue({
      ...fakeApi,
      reservations: { walkIn: vi.fn().mockResolvedValue({ id: "res-1" }) },
    } as unknown as ReturnType<typeof useApiClient>);
    mockMutationHooks();
    vi.mocked(useStaffTonight).mockReturnValue(OPEN_TONIGHT);
    vi.mocked(useVenueTeam).mockReturnValue(teamResult("manager"));
  });

  it("does not carry a half-typed party over to another venue", () => {
    mockQueue([]);
    const { rerender } = renderPage();
    openAddDialog();
    fireEvent.change(screen.getByLabelText(/guest name/i), { target: { value: "Rivera" } });

    // A venue whose queue is already cached renders without a loading state in between.
    vi.mocked(useVenue).mockReturnValue({ ...mockVenue, selectedVenueId: "venue-other" });
    rerender(
      <MemoryRouter>
        <WaitlistPage />
      </MemoryRouter>
    );

    openAddDialog();
    expect(screen.getByLabelText(/guest name/i)).toHaveValue("");
  });

  describe("waitlist closed tonight (ux.md F8)", () => {
    const tonightWith = (over: Record<string, unknown>): StaffTonight => ({
      serviceDate: "2026-10-23",
      waitlistClosed: true,
      summary: null,
      readStatus: "ready",
      refetch: () => undefined,
      config: null,
      blocks: [
        {
          id: "rule-wl",
          targetKind: "channel",
          channels: ["waitlist"],
          startsOn: "2026-10-23",
          endsOn: "2026-10-23",
          repeatWeekdays: [],
          excludedDates: [],
          source: "manual",
          staffNote: "kitchen backed up",
          ...over,
        } as AvailabilityBlock,
      ],
    });
    const closedTonight = tonightWith({});

    it("sends a Manager to Date exceptions instead of Reopen when the closure is wider than tonight", () => {
      vi.mocked(useStaffTonight).mockReturnValue(tonightWith({ channels: ["waitlist", "online"] }));
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      expect(screen.queryByRole("button", { name: "Reopen waitlist" })).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Date exceptions/ })).toHaveAttribute(
        "href",
        "/availability"
      );
    });

    it("does the same for an open-ended closure", () => {
      vi.mocked(useStaffTonight).mockReturnValue(tonightWith({ endsOn: null }));
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      expect(screen.queryByRole("button", { name: "Reopen waitlist" })).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Date exceptions/ })).toBeInTheDocument();
    });

    it("replaces Add with the closed message and the staff note", () => {
      vi.mocked(useStaffTonight).mockReturnValue(closedTonight);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      expect(screen.getByTestId("waitlist-closed")).toHaveTextContent(
        "Waitlist closed tonight: kitchen backed up"
      );
      expect(screen.queryByRole("button", { name: "Add to Waitlist" })).not.toBeInTheDocument();
      expect(screen.queryByLabelText("Guest Name")).not.toBeInTheDocument();
    });

    it("offers Reopen waitlist to a Manager, who reopens the closing rule", async () => {
      vi.mocked(useStaffTonight).mockReturnValue(closedTonight);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "Reopen waitlist" }));

      await waitFor(() => {
        expect(fakeApi.availability.reopenClosureV2).toHaveBeenCalledWith(
          "venue-abc",
          "rule-wl",
          false,
          undefined,
          { kind: "block", block: closedTonight.blocks[0] },
          undefined
        );
      });
    });

    it("sends the block as it read it, so a teammate's change is caught", async () => {
      vi.mocked(useStaffTonight).mockReturnValue(closedTonight);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "Reopen waitlist" }));

      await waitFor(() => {
        const seen = fakeApi.availability.reopenClosureV2.mock.lastCall?.[4];
        expect(seen).toEqual({ kind: "block", block: closedTonight.blocks[0] });
      });
    });

    it("refreshes and says a teammate changed the closure when the reopen is refused as a conflict", async () => {
      const conflict = Object.assign(new Error("conflict"), {
        problemDetails: {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          code: "version-conflict",
          detail: "changed",
        },
      });
      fakeApi.availability.reopenClosureV2.mockRejectedValueOnce(conflict);
      vi.mocked(useStaffTonight).mockReturnValue(closedTonight);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "Reopen waitlist" }));

      await waitFor(() => {
        expect(mockRefresh).toHaveBeenCalledTimes(1);
      });
      // ADR-057: the failure stays in the notice, where it can be re-read; no error toast.
      expect(await screen.findByRole("alert")).toHaveTextContent("A teammate changed this closure");
      expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "error" }));
    });

    it("keeps a failed reopen in the notice, not in a toast (ADR-057)", async () => {
      fakeApi.availability.reopenClosureV2.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      vi.mocked(useStaffTonight).mockReturnValue(closedTonight);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      fireEvent.click(screen.getByRole("button", { name: "Reopen waitlist" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't reopen the waitlist.");
      expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "error" }));
    });

    it("does not offer Reopen waitlist to a Host", () => {
      vi.mocked(useStaffTonight).mockReturnValue(closedTonight);
      vi.mocked(useVenueTeam).mockReturnValue(teamResult("host"));
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      expect(screen.getByTestId("waitlist-closed")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Reopen waitlist" })).not.toBeInTheDocument();
    });

    it("keeps the Add form when the waitlist is open", () => {
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      expect(screen.queryByTestId("waitlist-closed")).not.toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Add to waitlist" }).length).toBeGreaterThan(0);
    });

    it("takes the add-to-waitlist phone placeholder from the locale catalog, not a hardcoded US example", () => {
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();
      openAddDialog();

      expect(screen.getByLabelText(/guest phone/i).getAttribute("placeholder")).toBe(
        enUS.waitlist.form.phonePlaceholder
      );
    });
  });

  describe("venue scoping of the tables query", () => {
    // GET /api/v1/tables is venue-scoped (#4873): requireVenueAccess resolves
    // the venue to check membership against from ?venueId, so firing the query
    // with the empty placeholder before the venue list resolves is a
    // guaranteed 403 for any non-admin operator, not an empty result.
    it("does not request tables until a venue is selected", () => {
      vi.mocked(useVenue).mockReturnValue({ ...mockVenue, selectedVenueId: null });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();

      expect(useTables).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: undefined, enabled: false })
      );
    });

    it("requests tables for the selected venue once one is available", () => {
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();

      expect(useTables).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-abc", enabled: true })
      );
    });
  });

  it("shows loading state", () => {
    vi.mocked(useWaitlist).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();
    expect(screen.getByTestId("skeleton-group")).toBeInTheDocument();
  });

  it("keeps availability live while the page stays open (#14959)", () => {
    vi.mocked(useLiveAvailability).mockClear();
    renderPage();
    expect(useLiveAvailability).toHaveBeenCalled();
  });

  it("renders page title in header", () => {
    vi.mocked(useWaitlist).mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();
    expect(screen.getByTestId("page-header")).toHaveTextContent("Waitlist");
  });

  it("shows empty state when no one is waiting", () => {
    vi.mocked(useWaitlist).mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();
    expect(screen.getByTestId("empty-state")).toHaveTextContent("No one waiting");
  });

  it("doesn't repeat the add form's button in the empty message", () => {
    mockQueue([]);
    renderPage();
    expect(
      within(screen.getByTestId("empty-state")).getByRole("button", { name: "Add to waitlist" })
    ).toBeInTheDocument();
  });

  describe("on a phone", () => {
    beforeEach(() => {
      vi.mocked(useViewport).mockReturnValue("phone");
    });
    afterEach(() => {
      vi.mocked(useViewport).mockReturnValue("desktop");
    });

    it("keeps the add form closed until the header action opens the dialog", () => {
      mockQueue([makeEntry({ id: "w1" })]);
      renderPage();

      expect(screen.queryByRole("dialog", { name: "Add to waitlist" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Add to waitlist" }));
      expect(screen.getByRole("dialog", { name: "Add to waitlist" })).toBeInTheDocument();
      expect(screen.getByLabelText(/guest name/i)).toBeVisible();
    });

    it("asks before discarding a half-typed party", () => {
      mockQueue([]);
      renderPage();
      openAddDialog();
      fireEvent.change(screen.getByLabelText(/guest name/i), { target: { value: "Rivera" } });
      fireEvent.keyDown(screen.getByRole("dialog", { name: "Add to waitlist" }), { key: "Escape" });
      expect(screen.getByRole("alertdialog")).toBeInTheDocument();
      expect(screen.getByLabelText(/guest name/i)).toHaveValue("Rivera");
    });

    it("offers no add button while the waitlist is closed, and says it is closed", () => {
      vi.mocked(useStaffTonight).mockReturnValue({ ...OPEN_TONIGHT, waitlistClosed: true });
      mockQueue([]);
      renderPage();
      expect(screen.queryByRole("button", { name: "Add to waitlist" })).toBeNull();
      expect(screen.getByTestId("waitlist-closed")).toBeVisible();
    });
  });

  it('a load failure shows "Couldn\'t load the waitlist." with the house sentence and a Retry — never the request line', () => {
    const refetch = vi.fn();
    vi.mocked(useWaitlist).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: serverError("GET", "/api/v1/waitlist?venueId=venue-abc"),
      refetch,
    });

    renderPage();
    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent("Couldn't load the waitlist.");
    expect(banner).toHaveTextContent(ERROR_COPY.serverError.detail);
    expect(screen.queryByText(/failed: 500/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps the waiting parties on screen when a refresh fails (#14664)", () => {
    vi.mocked(useWaitlist).mockReturnValue({
      data: [makeEntry({ guestName: "Maya" })],
      isLoading: false,
      error: serverError("GET", "/api/v1/waitlist?venueId=venue-abc"),
      refetch: vi.fn(),
    });

    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the waitlist.");
    expect(screen.getByText("Maya")).toBeInTheDocument();
  });

  it("says the tables did not load, not that none fits (#14665)", () => {
    const refetch = vi.fn();
    vi.mocked(useWaitlist).mockReturnValue({
      data: [makeEntry()],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    vi.mocked(useTables).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: serverError("GET", "/api/v1/tables"),
      refetch,
    });

    renderPage();
    expect(screen.queryByText("No tables available")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load tables");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("mounts one empty polite status region from the first render (S12)", () => {
    vi.mocked(useWaitlist).mockReturnValue({
      data: [makeEntry()],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();
    expect(pageStatusRegions()).toHaveLength(1);
    expect(pageStatus()).toHaveTextContent("");
  });

  it("scopes each waitlist entry card to the Waitlist identity and shows its chip", () => {
    vi.mocked(useWaitlist).mockReturnValue({
      data: [makeEntry({ id: "wl-1", position: 1, guestName: "Alice" })],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    const { container } = renderPage();
    const [card] = getRowCards(container);
    expect(card!.getAttribute("data-identity")).toBe(identityOf("waitlist").slot);
    expect(card!.querySelector('[data-resource="waitlist"]')).not.toBeNull();
  });

  it("shows no wait quote for a party already called to its table", () => {
    vi.mocked(useWaitlist).mockReturnValue({
      data: [
        makeEntry({
          status: "notified",
          notifiedAt: "2026-01-15T00:05:00.000Z",
          estimatedWaitMinutes: 135,
        }),
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const { container } = renderPage();

    expect(getRowCards(container)[0]?.textContent).not.toMatch(/135|2 h/);
  });

  it("renders entries ordered by position with guest name, party size and wait", () => {
    const first = makeEntry({ id: "wl-1", position: 1, guestName: "Alice", partySize: 2 });
    const second = makeEntry({
      id: "wl-2",
      position: 2,
      guestName: "Bob",
      partySize: 5,
      estimatedWaitMinutes: 30,
    });
    // Return out of order — page must sort by position, not array order.
    vi.mocked(useWaitlist).mockReturnValue({
      data: [second, first],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const { container } = renderPage();

    const names = getRowCards(container).map((card) => card.textContent);
    expect(names[0]).toContain("Alice");
    expect(names[1]).toContain("Bob");
    expect(screen.getByText("Party of 2")).toBeInTheDocument();
    expect(screen.getByText("Party of 5")).toBeInTheDocument();
    expect(screen.getByText(/30/)).toBeInTheDocument();
  });

  it("shows 'Estimate unavailable' for an entry with no estimate, never '~0 min'", () => {
    vi.mocked(useWaitlist).mockReturnValue({
      data: [makeEntry({ estimatedWaitMinutes: null })],
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(screen.getByText(/estimate unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/~0 min/)).not.toBeInTheDocument();
  });

  describe("add to waitlist form", () => {
    beforeEach(() => {
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
    });

    function fillForm({ name = "Smith", phone = "555-123-4567" } = {}) {
      openAddDialog();
      fireEvent.change(screen.getByLabelText(/guest name/i), { target: { value: name } });
      fireEvent.change(screen.getByLabelText(/guest phone/i), { target: { value: phone } });
    }

    it("calls api.waitlist.create with trimmed guest details and current party size on submit", async () => {
      const mutateAsync = vi.fn().mockResolvedValue(makeEntry());
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();

      fillForm({ name: "  Smith  ", phone: " 555-123-4567 " });
      fireEvent.click(screen.getByRole("button", { name: "6" }));
      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith({
          venueId: "venue-abc",
          partySize: 6,
          guestName: "Smith",
          guestPhone: "555-123-4567",
        });
      });
    });

    it("ignores duplicate submissions while adding to waitlist is in flight and allows retry after failure", async () => {
      let rejectFirst!: (reason?: unknown) => void;
      const firstAttempt = new Promise<WaitlistEntry>((_, reject) => {
        rejectFirst = reject;
      });
      const mutateAsync = vi
        .fn()
        .mockImplementationOnce(() => firstAttempt)
        .mockResolvedValueOnce(makeEntry());
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();

      fillForm();
      const button = screen.getByRole("button", { name: "Add to Waitlist" });
      fireEvent.click(button);
      fireEvent.click(button);

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledTimes(1);
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(mutateAsync).toHaveBeenCalledTimes(1);

      rejectFirst(new Error("Network error"));
      await screen.findByRole("alert");

      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));
      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledTimes(2);
      });
    });

    it("adds a party larger than the 8 presets via the other-party-size input", async () => {
      const mutateAsync = vi.fn().mockResolvedValue(makeEntry());
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();

      fillForm();
      fireEvent.change(screen.getByLabelText("Other party size"), { target: { value: "12" } });
      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith({
          venueId: "venue-abc",
          partySize: 12,
          guestName: "Smith",
          guestPhone: "555-123-4567",
        });
      });
    });

    it("falls back to the default size when the other-size field is cleared", async () => {
      const mutateAsync = vi.fn().mockResolvedValue(makeEntry());
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();

      fillForm();
      const other = screen.getByLabelText("Other party size");
      fireEvent.change(other, { target: { value: "12" } });
      fireEvent.change(other, { target: { value: "" } });
      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ partySize: 2 }));
      });
    });

    it("disables Add to Waitlist while the other-size field holds an invalid size", () => {
      renderPage();
      openAddDialog();

      fireEvent.change(screen.getByLabelText("Other party size"), { target: { value: "0" } });

      expect(screen.getByRole("button", { name: "Add to Waitlist" })).toBeDisabled();
    });

    it("rejects an invalid phone number client-side without calling create", async () => {
      const mutateAsync = vi.fn().mockResolvedValue(makeEntry());
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();

      fillForm({ phone: "123" });
      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      await waitFor(() => {
        expect(screen.getByText(/valid phone number/i)).toBeInTheDocument();
      });
      expect(mutateAsync).not.toHaveBeenCalled();
    });

    it("requires a guest name", async () => {
      const mutateAsync = vi.fn().mockResolvedValue(makeEntry());
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();
      openAddDialog();

      fireEvent.change(screen.getByLabelText(/guest phone/i), {
        target: { value: "555-123-4567" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      await waitFor(() => {
        expect(screen.getByText(/guest name is required/i)).toBeInTheDocument();
      });
      expect(mutateAsync).not.toHaveBeenCalled();
    });

    it('a 500 on add shows "Not added." with the house sentence, never the request line (B1.1)', async () => {
      const mutateAsync = vi.fn().mockRejectedValue(serverError("POST", "/api/v1/waitlist"));
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();

      fillForm();
      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      const banner = await screen.findByRole("alert");
      expect(banner).toHaveTextContent("Not added.");
      expect(banner).toHaveTextContent(ERROR_COPY.serverError.detail);
      expect(screen.queryByText(/failed: 500/)).toBeNull();
      expect(pageStatus()).toHaveTextContent("");
    });

    it("announces the add once and returns focus to the Guest Name field (B3.1, B3.2 — the deliberate exception)", async () => {
      const mutateAsync = vi
        .fn()
        .mockResolvedValue(makeEntry({ id: "wl-9", guestName: "Jordan Lee", partySize: 3 }));
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();

      fillForm();
      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Added Jordan Lee, party of 3, to the waitlist\.$/);
      });
      expect(pageStatusRegions()).toHaveLength(1);
      // useFocusAfter focuses in an effect after the commit in which the target
      // resolves — a later commit than the one that renders the status sentence
      // above. Synchronize on focus itself, not on a different signal.
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByLabelText("Guest Name"));
      });
    });
  });

  describe("returning guest lookup (M4.1, #4990)", () => {
    const alice = makeAlice();
    const aliceRows: UseGuestLookupResult = { ...idleLookup, rows: [alice], query: "555123" };
    const RESERVATION_CAPTION =
      "Edits to email or phone below change this booking only — the profile isn't edited.";

    beforeEach(() => {
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
    });

    function guestNameField() {
      return screen.getByTestId("waitlist-guest-name");
    }

    /** Type the known phone, tap the Alice row, then let the lookup go quiet again. */
    function pickAlice() {
      openAddDialog();
      mockUseGuestLookup.mockReturnValue(aliceRows);
      fireEvent.change(guestNameField(), { target: { value: "555123" } });
      fireEvent.mouseDown(screen.getByRole("option", { name: /Alice Johnson/ }));
      mockUseGuestLookup.mockReturnValue(idleLookup);
    }

    it("swaps the field for the lookup, keeping the test id and the label", () => {
      renderPage();
      openAddDialog();
      expect(guestNameField()).toHaveAttribute("role", "combobox");
      expect(screen.getByLabelText("Guest Name")).toBe(guestNameField());
      expect(
        screen.getByText("Name or phone — returning guests appear as you type.")
      ).toBeInTheDocument();
      expect(mockUseGuestLookup).toHaveBeenLastCalledWith({ venueId: "venue-abc", text: "" });
    });

    it("typing a known phone lists Alice; picking fills the phone, shows 'Recognised' and speaks through the page's region", () => {
      renderPage();
      openAddDialog();
      mockUseGuestLookup.mockReturnValue(aliceRows);
      fireEvent.change(guestNameField(), { target: { value: "555123" } });

      const option = screen.getByRole("option", { name: /Alice Johnson/ });
      expect(option).toHaveTextContent("Alice Johnson");
      fireEvent.mouseDown(option);
      mockUseGuestLookup.mockReturnValue(idleLookup);

      expect(guestNameField()).toHaveValue("Alice Johnson");
      expect(screen.getByLabelText(/guest phone/i)).toHaveValue("+15551234567");
      const strip = screen.getByRole("group", { name: "Recognised Alice Johnson" });
      expect(strip).toHaveTextContent("12 visits");
      expect(strip).not.toHaveTextContent(RESERVATION_CAPTION);
      expect(pageStatusRegions()).toHaveLength(1);
      expect(pageStatus().textContent).toBe(pickAnnouncement("recognised", alice));
    });

    it("Clear with the phone unedited empties it, drops the strip, says 'Guest cleared.' and reselects the name", async () => {
      renderPage();
      pickAlice();

      fireEvent.click(screen.getByRole("button", { name: "Clear Alice Johnson" }));

      expect(screen.getByLabelText(/guest phone/i)).toHaveValue("");
      expect(screen.queryByRole("group", { name: /Recognised/ })).toBeNull();
      expect(pageStatus().textContent).toBe("Guest cleared.");
      // react-hook-form's setFocus defers to a macrotask; the name stays and is selected.
      await waitFor(() => {
        expect(document.activeElement).toBe(guestNameField());
      });
      const field = guestNameField() as HTMLInputElement;
      expect(field).toHaveValue("Alice Johnson");
      expect(field.selectionStart).toBe(0);
      expect(field.selectionEnd).toBe("Alice Johnson".length);
    });

    it("Clear keeps a phone the Host edited after the pick", () => {
      renderPage();
      pickAlice();
      fireEvent.change(screen.getByLabelText(/guest phone/i), {
        target: { value: "555-999-0000" },
      });

      fireEvent.click(screen.getByRole("button", { name: "Clear Alice Johnson" }));

      expect(screen.getByLabelText(/guest phone/i)).toHaveValue("555-999-0000");
    });

    it("submits exactly { venueId, partySize, guestName, guestPhone, guestEmail } after a pick — no guestId (SC9) — and success resets the strip", async () => {
      const mutateAsync = vi
        .fn()
        .mockResolvedValue(makeEntry({ guestName: "Alice Johnson", partySize: 2 }));
      mockMutationHooks({ create: { mutateAsync } });
      renderPage();
      pickAlice();

      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledOnce();
      });
      const payload = mutateAsync.mock.calls[0]![0];
      expect(payload).toStrictEqual({
        venueId: "venue-abc",
        partySize: 2,
        guestName: "Alice Johnson",
        guestPhone: "+15551234567",
        guestEmail: "alice@example.com",
      });
      expect(payload).not.toHaveProperty("guestId");
      expect(Object.keys(payload).sort()).toEqual([
        "guestEmail",
        "guestName",
        "guestPhone",
        "partySize",
        "venueId",
      ]);
      await waitFor(() => {
        expect(screen.queryByRole("group", { name: /Recognised/ })).toBeNull();
      });
      expect(guestNameField()).toHaveValue("");
    });

    it("a failed lookup never blocks adding (SC6)", async () => {
      const mutateAsync = vi.fn().mockResolvedValue(makeEntry());
      mockMutationHooks({ create: { mutateAsync } });
      mockUseGuestLookup.mockReturnValue({ ...idleLookup, failed: true, query: "smi" });
      renderPage();
      openAddDialog();
      expect(
        screen.getAllByText("Can't look up guests right now — type the details as usual.").length
      ).toBeGreaterThan(0);

      fireEvent.change(guestNameField(), { target: { value: "Smith" } });
      fireEvent.change(screen.getByLabelText(/guest phone/i), {
        target: { value: "555-123-4567" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Add to Waitlist" }));

      await waitFor(() => {
        expect(mutateAsync).toHaveBeenCalledWith({
          venueId: "venue-abc",
          partySize: 2,
          guestName: "Smith",
          guestPhone: "555-123-4567",
        });
      });
    });
  });

  describe("row actions", () => {
    it("calls api.waitlist.notify with the entry id when Notify is clicked", async () => {
      const notifyMutateAsync = vi.fn().mockResolvedValue(makeEntry());
      mockMutationHooks({ notify: { mutateAsync: notifyMutateAsync } });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Notify" }));

      await waitFor(() => {
        expect(notifyMutateAsync).toHaveBeenCalledWith("wl-1");
      });
    });

    it("shows a Notified badge and hides the Notify button once notifiedAt is set", () => {
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", notifiedAt: "2026-01-15T00:05:00.000Z" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      const { container } = renderPage();

      const [card] = getRowCards(container);
      expect(within(card!).getByText("Notified")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Notify" })).not.toBeInTheDocument();
    });

    it("Remove asks first, naming the party, and only confirming removes the entry", async () => {
      const cancelMutateAsync = vi.fn().mockResolvedValue(makeEntry());
      mockMutationHooks({ cancel: { mutateAsync: cancelMutateAsync } });
      mockQueue([makeEntry({ id: "wl-1", guestName: "Jordan Lee", partySize: 4 })]);

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));

      const dialog = screen.getByRole("alertdialog");
      expect(dialog).toHaveTextContent("Remove Jordan Lee from the waitlist?");
      expect(dialog).toHaveTextContent("Party of 4");
      expect(cancelMutateAsync).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole("button", { name: "Keep on waitlist" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(cancelMutateAsync).not.toHaveBeenCalled();

      removeParty();
      await waitFor(() => expect(cancelMutateAsync).toHaveBeenCalledWith("wl-1"));
    });

    it('a 500 on notify shows "Not notified." in the row with the house sentence, never the request line', async () => {
      const notifyMutateAsync = vi
        .fn()
        .mockRejectedValue(serverError("PUT", "/api/v1/waitlist/wl-1/notify"));
      mockMutationHooks({ notify: { mutateAsync: notifyMutateAsync } });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      const { container } = renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Notify" }));

      const banner = await screen.findByRole("alert");
      expect(getRowCards(container)[0]).toContainElement(banner);
      expect(banner).toHaveTextContent("Not notified.");
      expect(banner).toHaveTextContent(ERROR_COPY.serverError.detail);
      expect(screen.queryByText(/failed: 500/)).toBeNull();
    });

    it("a 503 sms-not-configured on notify shows the honest SMS unconfigured message and never announces notified (#12989)", async () => {
      const notifyMutateAsync = vi.fn().mockRejectedValue(
        new ApiClientError(
          {
            type: "about:blank",
            title: "Service Unavailable",
            status: 503,
            detail:
              "SMS notifications are not configured for this environment; the guest was not texted.",
            code: "sms-not-configured",
          },
          "PUT",
          "/api/v1/waitlist/wl-1/notify"
        )
      );
      mockMutationHooks({ notify: { mutateAsync: notifyMutateAsync } });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", guestName: "Jordan Lee" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Notify" }));

      const banner = await screen.findByRole("alert");
      expect(banner).toHaveTextContent("Not notified.");
      expect(banner).toHaveTextContent(
        "Not delivered — call the guest. Messaging is not set up right now."
      );
      expect(pageStatus()).not.toHaveTextContent(/Notified Jordan Lee/);
    });

    it("a 502 sms-delivery-failed on notify shows the honest SMS delivery failed message and never announces notified (#12989)", async () => {
      const notifyMutateAsync = vi.fn().mockRejectedValue(
        new ApiClientError(
          {
            type: "about:blank",
            title: "Bad Gateway",
            status: 502,
            detail: "Could not deliver the table-ready SMS; the guest was not texted.",
            code: "sms-delivery-failed",
          },
          "PUT",
          "/api/v1/waitlist/wl-1/notify"
        )
      );
      mockMutationHooks({ notify: { mutateAsync: notifyMutateAsync } });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", guestName: "Jordan Lee" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Notify" }));

      const banner = await screen.findByRole("alert");
      expect(banner).toHaveTextContent("Not notified.");
      expect(banner).toHaveTextContent(
        "Not delivered — call the guest. The message could not be sent."
      );
      expect(pageStatus()).not.toHaveTextContent(/Notified Jordan Lee/);
    });

    it("announces emailed copy when notify reports channel 'email' (#13793)", async () => {
      const notifyMutateAsync = vi
        .fn()
        .mockResolvedValue(
          makeEntry({ id: "wl-1", guestName: "Jordan Lee", notifiedChannel: "email" })
        );
      mockMutationHooks({ notify: { mutateAsync: notifyMutateAsync } });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", guestName: "Jordan Lee" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Notify" }));

      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(
          "Emailed Jordan Lee that a table is ready. Email may take a moment."
        );
      });
    });

    it("renders Emailed badge instead of Notified when notifiedChannel is 'email' (#13793)", () => {
      vi.mocked(useWaitlist).mockReturnValue({
        data: [
          makeEntry({
            id: "wl-email",
            guestName: "Jordan Lee",
            notifiedAt: "2026-12-26T01:00:00.000Z",
            notifiedChannel: "email",
          }),
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      expect(screen.getByText("Emailed")).toBeInTheDocument();
    });

    it("a 409 on notify (another host's tap already sent it) is treated as success, not a failure (#12443)", async () => {
      const notifyMutateAsync = vi.fn().mockRejectedValue(
        new ApiClientError(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            detail: "Entry is no longer waiting; nothing was sent",
            code: "already-notified",
          },
          "PUT",
          "/api/v1/waitlist/wl-1/notify"
        )
      );
      mockMutationHooks({ notify: { mutateAsync: notifyMutateAsync } });
      const refetch = vi.fn();
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", guestName: "Jordan Lee" })],
        isLoading: false,
        error: null,
        refetch,
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Notify" }));

      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Notified Jordan Lee\.$/);
      });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(refetch).toHaveBeenCalled();
    });

    it("a 409 not-waiting on notify says the party is gone, never that they were notified", async () => {
      const notifyMutateAsync = vi.fn().mockRejectedValue(
        new ApiClientError(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            detail: "Entry is no longer waiting; nothing was sent",
            code: "not-waiting",
          },
          "PUT",
          "/api/v1/waitlist/wl-1/notify"
        )
      );
      const refetch = vi.fn();
      mockMutationHooks({ notify: { mutateAsync: notifyMutateAsync } });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", guestName: "Jordan Lee" })],
        isLoading: false,
        error: null,
        refetch,
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Notify" }));

      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Jordan Lee is no longer waiting\.$/);
      });
      expect(mockToast).toHaveBeenCalledWith({
        variant: "default",
        title: "Jordan Lee is no longer waiting.",
      });
      expect(refetch).toHaveBeenCalled();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it('a 500 on cancel shows "Not removed." with the house sentence', async () => {
      const cancelMutateAsync = vi
        .fn()
        .mockRejectedValue(serverError("PUT", "/api/v1/waitlist/wl-1/cancel"));
      mockMutationHooks({ cancel: { mutateAsync: cancelMutateAsync } });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      removeParty();

      const banner = await screen.findByRole("alert");
      expect(banner).toHaveTextContent("Not removed.");
      expect(banner).toHaveTextContent(ERROR_COPY.serverError.detail);
      expect(screen.queryByText(/failed: 500/)).toBeNull();
    });

    it('notify success speaks "Notified <name>." once and focuses the row, which stays without a queue number', async () => {
      mockMutationHooks();
      const listed = (notified: boolean) =>
        vi.mocked(useWaitlist).mockReturnValue({
          data: [
            makeEntry({
              id: "wl-1",
              position: 1,
              guestName: "Jordan Lee",
              ...(notified && { status: "notified", notifiedAt: "2026-01-15T00:05:00.000Z" }),
            }),
            makeEntry({ id: "wl-2", position: notified ? 1 : 2, guestName: "Sam Okafor" }),
          ],
          isLoading: false,
          error: null,
          refetch: vi.fn(),
        });
      listed(false);

      const view = renderPage();
      const jordan = () => screen.getByTestId("waitlist-entry-wl-1");
      expect(within(jordan()).getByText("#1")).toBeInTheDocument();
      fireEvent.click(within(jordan()).getByRole("button", { name: "Notify" }));

      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Notified Jordan Lee\.$/);
      });
      expect(pageStatusRegions()).toHaveLength(1);
      await waitFor(() => expect(jordan()).toHaveFocus());

      // The refetch lands: the service lists called parties too, and renumbers those still waiting.
      listed(true);
      view.rerender(
        <MemoryRouter>
          <WaitlistPage />
        </MemoryRouter>
      );
      expect(within(jordan()).queryByText(/^#/)).toBeNull();
      expect(within(jordan()).getByText("Notified")).toBeInTheDocument();
      expect(within(screen.getByTestId("waitlist-entry-wl-2")).getByText("#1")).toBeInTheDocument();
      expect(jordan()).toHaveFocus();
    });

    it('cancel success speaks "Removed <name> from the waitlist." and focuses the next entry\'s card', async () => {
      mockMutationHooks();
      vi.mocked(useWaitlist).mockReturnValue({
        data: [
          makeEntry({ id: "wl-1", position: 1, guestName: "Alice" }),
          makeEntry({ id: "wl-2", position: 2, guestName: "Bob" }),
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      removeParty(0);

      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Removed Alice from the waitlist\.$/);
      });
      // useFocusAfter focuses in an effect after the commit in which the target
      // resolves — a later commit than the one that renders the status sentence
      // above. Synchronize on focus itself, not on a different signal.
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("waitlist-entry-wl-2"));
      });
    });

    it('cancelling the last entry focuses the "No one waiting" block once it renders', async () => {
      mockMutationHooks();
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", guestName: "Alice" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      const view = renderPage();
      removeParty();
      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Removed Alice/);
      });

      // The refetch lands: the list is empty now.
      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      view.rerender(
        <MemoryRouter>
          <WaitlistPage />
        </MemoryRouter>
      );

      const empty = screen.getByTestId("waitlist-empty");
      expect(empty).toHaveTextContent("No one waiting");
      expect(document.activeElement).toBe(empty);
    });

    it("cancelling the final entry of several (no next card) focuses the page heading — rule (d)'s last fallback", async () => {
      mockMutationHooks();
      vi.mocked(useWaitlist).mockReturnValue({
        data: [
          makeEntry({ id: "wl-1", position: 1, guestName: "Alice" }),
          makeEntry({ id: "wl-2", position: 2, guestName: "Bob" }),
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      removeParty(1);

      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Removed Bob/);
      });
      // useFocusAfter focuses in an effect after the commit in which the target
      // resolves — a later commit than the one that renders the status sentence
      // above. Synchronize on focus itself, not on a different signal.
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("page-header"));
      });
    });
  });

  describe("seat action", () => {
    it("seats with one walk-in call carrying the waitlist entry id, then refreshes the lists", async () => {
      const walkIn = vi.fn().mockResolvedValue({ id: "res-1" });
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 4, guestName: "Jane Doe" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Seat" }));

      await waitFor(() => {
        expect(walkIn).toHaveBeenCalledWith({
          partySize: 4,
          guestName: "Jane Doe",
          venueId: "venue-abc",
          tableId: "table-1",
          waitlistEntryId: "wl-1",
        });
      });
      await waitFor(() => expect(mockRefreshList).toHaveBeenCalled());
    });

    it("seats a party no single table fits on tables that join (#15075)", async () => {
      const walkIn = vi.fn().mockResolvedValue({ id: "res-1" });
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      vi.mocked(useTables).mockReturnValue({
        data: [makeTable({ id: "t1" }), makeTable({ id: "t2" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      vi.mocked(useTableCombinations).mockReturnValue({
        data: [makeJoin({ tableIds: ["t1", "t2"] })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 8, guestName: "Jane Doe" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      expect(screen.getByRole("option", { name: "Window pair (seats 8)" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Seat" }));

      await waitFor(() => {
        expect(walkIn).toHaveBeenCalledWith({
          partySize: 8,
          guestName: "Jane Doe",
          venueId: "venue-abc",
          tableId: "t1",
          combinationId: "join-1",
          waitlistEntryId: "wl-1",
        });
      });
      await waitFor(() =>
        expect(pageStatus()).toHaveTextContent(/^Seated Jane Doe at Window pair/)
      );
    });

    it('seat success speaks the sentence once, toasts a "View on Timeline" handoff to the booking\'s day on the Timeline with the party selected, and focuses the next card', async () => {
      const walkIn = vi.fn().mockResolvedValue({ id: "res-77", date: "2026-05-14" });
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      mockMutationHooks();
      vi.mocked(useWaitlist).mockReturnValue({
        data: [
          makeEntry({ id: "wl-1", position: 1, guestName: "Jordan Lee", partySize: 3 }),
          makeEntry({ id: "wl-2", position: 2, guestName: "Bob", partySize: 2 }),
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getAllByRole("button", { name: "Seat" })[0]!);

      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Seated Jordan Lee at Table 1\.$/);
      });
      expect(pageStatusRegions()).toHaveLength(1);
      // useFocusAfter focuses in an effect after the commit in which the target
      // resolves — a later commit than the one that renders the status sentence
      // above. Synchronize on focus itself, not on a different signal.
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByTestId("waitlist-entry-wl-2"));
      });

      expect(mockToast).toHaveBeenCalledTimes(1);
      const toastInput = mockToast.mock.calls[0]![0] as {
        variant: string;
        title: string;
        action: { label: string; onClick: () => void };
      };
      expect(toastInput.variant).toBe("success");
      expect(toastInput.title).toBe("Seated Jordan Lee at Table 1.");
      expect(toastInput.action.label).toBe("View on Timeline");
      toastInput.action.onClick();
      expect(mockNavigate).toHaveBeenCalledWith("/timeline?date=2026-05-14&selected=res-77");
    });

    it('seating the only entry focuses the "No one waiting" block once it renders', async () => {
      mockMutationHooks();
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", guestName: "Jordan Lee" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      const view = renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Seat" }));
      await waitFor(() => {
        expect(pageStatus()).toHaveTextContent(/^Seated Jordan Lee/);
      });

      vi.mocked(useWaitlist).mockReturnValue({
        data: [],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      view.rerender(
        <MemoryRouter>
          <WaitlistPage />
        </MemoryRouter>
      );
      expect(document.activeElement).toBe(screen.getByTestId("waitlist-empty"));
    });

    it('on a 409 table-unavailable failure, shows "Not seated." with the server\'s own detail, leaves the entry waiting, and reads the tables again (#14731)', async () => {
      const walkIn = vi.fn().mockRejectedValue(
        new ApiClientError(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            detail: "Table is not available",
          },
          "POST",
          "/api/v1/reservations/walk-in"
        )
      );
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 4, guestName: "Jane Doe" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Seat" }));

      const banner = await screen.findByRole("alert");
      expect(banner).toHaveTextContent("Not seated.");
      expect(banner).toHaveTextContent("Table is not available");
      expect(screen.queryByText(/failed: 409/)).toBeNull();
      expect(mockRefreshList).toHaveBeenCalledTimes(1);
      expect(mockToast).not.toHaveBeenCalled();
      expect(pageStatus()).toHaveTextContent("");
      expect(screen.getByRole("button", { name: "Seat" })).toBeInTheDocument();
    });

    it('a 500 on the walk-in shows "Not seated." with the house sentence, never the request line', async () => {
      const walkIn = vi.fn().mockRejectedValue(serverError("POST", "/api/v1/reservations/walk-in"));
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      mockMutationHooks();
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Seat" }));

      const banner = await screen.findByRole("alert");
      expect(banner).toHaveTextContent("Not seated.");
      expect(banner).toHaveTextContent(ERROR_COPY.serverError.detail);
      expect(screen.queryByText(/failed: 500/)).toBeNull();
    });

    it("on the already-seated 409 says so, refreshes the list, and seats nothing", async () => {
      const walkIn = vi.fn().mockRejectedValue(
        new ApiClientError(
          {
            type: "urn:mbe:problem:waitlist-entry-not-waiting",
            title: "Conflict",
            status: 409,
            detail: "Waitlist party is no longer waiting",
          },
          "POST",
          "/api/v1/reservations/walk-in"
        )
      );
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 4, guestName: "Jane Doe" })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Seat" }));

      const banner = await screen.findByRole("alert");
      expect(banner).toHaveTextContent("Jane Doe was already seated.");
      expect(mockRefreshList).toHaveBeenCalled();
      expect(mockToast).not.toHaveBeenCalled();
    });

    it("disables seating when no table is available for the party size", () => {
      vi.mocked(useTables).mockReturnValue({
        data: [makeTable({ capacity: 2 })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 4 })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      renderPage();

      expect(screen.getByRole("button", { name: "Seat" })).toBeDisabled();
    });
  });

  describe("tables staff paused (#14413)", () => {
    const walkIn = vi.fn().mockResolvedValue({ id: "res-1" });
    const pausedTonight = (tableIds: string[]): StaffTonight => {
      const today = new Date().toISOString().slice(0, 10);
      const pause: AvailabilityBlock = {
        id: "r1",
        targetKind: "table",
        tableIds,
        startsOn: today,
        endsOn: today,
        repeatWeekdays: [],
        excludedDates: [],
        source: "tonight",
      };
      return {
        ...OPEN_TONIGHT,
        serviceDate: today,
        config: { ...DINNER_CONFIG, availabilityBlocks: [pause] },
      };
    };

    beforeEach(() => {
      walkIn.mockClear();
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 4 })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      vi.mocked(useTables).mockReturnValue({
        data: [
          makeTable({ id: "t4", name: "Table 4", capacity: 4 }),
          makeTable({ id: "t6", name: "Table 6", capacity: 6 }),
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
    });

    it("preselects the smallest table that is not paused", async () => {
      vi.mocked(useStaffTonight).mockReturnValue(pausedTonight(["t4"]));
      renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Seat" }));
      await waitFor(() =>
        expect(walkIn).toHaveBeenCalledWith(expect.objectContaining({ tableId: "t6" }))
      );
    });

    it("moves off its own choice when that table is paused later, but keeps the host's", async () => {
      const page = (
        <MemoryRouter>
          <WaitlistPage />
        </MemoryRouter>
      );
      const { rerender } = renderPage();
      vi.mocked(useStaffTonight).mockReturnValue(pausedTonight(["t4"]));
      rerender(page);
      const table = screen.getByLabelText("Table");
      expect(table).toHaveValue("t6");

      fireEvent.change(table, { target: { value: "t4" } });
      vi.mocked(useStaffTonight).mockReturnValue(pausedTonight(["t4", "t6"]));
      rerender(page);
      expect(screen.getByLabelText("Table")).toHaveValue("t4");
    });

    it("never preselects a join with a paused table, but lets the host pick it", async () => {
      vi.mocked(useStaffTonight).mockReturnValue(pausedTonight(["t6"]));
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 8 })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      vi.mocked(useTableCombinations).mockReturnValue({
        data: [makeJoin({ tableIds: ["t4", "t6"] })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();
      const seat = screen.getByRole("button", { name: "Seat" });
      expect(seat).toBeDisabled();

      fireEvent.change(screen.getByLabelText("Table"), { target: { value: "join-1" } });
      fireEvent.click(seat);
      await waitFor(() =>
        expect(walkIn).toHaveBeenCalledWith(expect.objectContaining({ combinationId: "join-1" }))
      );
    });

    it("holds Seat until the host picks one when every table that fits is paused", () => {
      vi.mocked(useStaffTonight).mockReturnValue(pausedTonight(["t4", "t6"]));
      renderPage();
      const seat = screen.getByRole("button", { name: "Seat" });
      expect(seat).toBeDisabled();
      expect(screen.getByText(/every table that fits is blocked/i)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Table"), { target: { value: "t6" } });
      expect(seat).toBeEnabled();
    });
  });

  describe("table auto-select", () => {
    /**
     * Asserting on the <select> element's DOM `.value` is not reliable here:
     * jsdom (like real browsers) falls back to displaying the first <option>
     * whenever the controlled `value` prop doesn't match any option, which
     * masks whether the underlying React `tableId` state was actually set.
     * Clicking Seat exercises the real state — an unset `tableId` short-circuits
     * with "Please select a table." instead of calling `walkIn`.
     */
    it("auto-selects the first eligible table once table data arrives asynchronously", async () => {
      const walkIn = vi.fn().mockResolvedValue({ id: "res-1" });
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 4 })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      // Simulate useTables not having resolved yet on first render.
      vi.mocked(useTables).mockReturnValue({
        data: undefined,
        isLoading: true,
        error: null,
        refetch: vi.fn(),
      });

      const { rerender } = renderPage();

      expect(screen.queryByLabelText(/table/i)).not.toBeInTheDocument();

      // Table data resolves on a subsequent render.
      vi.mocked(useTables).mockReturnValue({
        data: [makeTable({ id: "table-9", name: "Table 9", capacity: 4 })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      rerender(
        <MemoryRouter>
          <WaitlistPage />
        </MemoryRouter>
      );

      fireEvent.click(screen.getByRole("button", { name: "Seat" }));

      await waitFor(() => {
        expect(walkIn).toHaveBeenCalledWith(expect.objectContaining({ tableId: "table-9" }));
      });
      expect(screen.queryByText(/please select a table/i)).not.toBeInTheDocument();
    });

    it("does not overwrite a table the staff member already manually selected", async () => {
      const walkIn = vi.fn().mockResolvedValue({ id: "res-1" });
      vi.mocked(useApiClient).mockReturnValue({
        reservations: { walkIn },
      } as unknown as ReturnType<typeof useApiClient>);
      vi.mocked(useWaitlist).mockReturnValue({
        data: [makeEntry({ id: "wl-1", partySize: 4 })],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      vi.mocked(useTables).mockReturnValue({
        data: [
          makeTable({ id: "table-1", name: "Table 1", capacity: 4 }),
          makeTable({ id: "table-2", name: "Table 2", capacity: 6 }),
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });

      const { rerender } = renderPage();

      fireEvent.change(screen.getByLabelText(/table/i), { target: { value: "table-2" } });

      // A new, differently-ordered table list arrives (e.g. a background refetch).
      vi.mocked(useTables).mockReturnValue({
        data: [
          makeTable({ id: "table-3", name: "Table 3", capacity: 4 }),
          makeTable({ id: "table-2", name: "Table 2", capacity: 6 }),
        ],
        isLoading: false,
        error: null,
        refetch: vi.fn(),
      });
      rerender(
        <MemoryRouter>
          <WaitlistPage />
        </MemoryRouter>
      );

      fireEvent.click(screen.getByRole("button", { name: "Seat" }));

      await waitFor(() => {
        expect(walkIn).toHaveBeenCalledWith(expect.objectContaining({ tableId: "table-2" }));
      });
    });
  });

  describe("create-entry pattern (ADR-107)", () => {
    it("puts Add to waitlist in the page header and keeps the form off the page until it opens", () => {
      mockQueue([]);
      renderPage();

      const header = screen.getByTestId("page-header").parentElement!;
      const trigger = within(header).getByRole("button", { name: "Add to waitlist" });
      expect(trigger).toBeEnabled();
      expect(screen.queryByRole("dialog", { name: "Add to waitlist" })).toBeNull();
      expect(screen.queryByLabelText(/guest name/i)).toBeNull();

      fireEvent.click(trigger);
      expect(screen.getByRole("dialog", { name: "Add to waitlist" })).toBeInTheDocument();
      expect(screen.getByLabelText(/guest name/i)).toBeVisible();
    });

    it("offers the same create action in the empty state", () => {
      mockQueue([]);
      renderPage();

      const empty = screen.getByTestId("empty-state");
      fireEvent.click(within(empty).getByRole("button", { name: "Add to waitlist" }));
      expect(screen.getByRole("dialog", { name: "Add to waitlist" })).toBeInTheDocument();
    });

    it("on a phone, the header action opens the same dialog", () => {
      vi.mocked(useViewport).mockReturnValue("phone");
      mockQueue([makeEntry({ id: "w1" })]);
      renderPage();

      expect(screen.queryByLabelText(/guest name/i)).toBeNull();
      fireEvent.click(
        within(screen.getByTestId("page-header").parentElement!).getByRole("button", {
          name: "Add to waitlist",
        })
      );
      expect(screen.getByRole("dialog", { name: "Add to waitlist" })).toBeInTheDocument();
      expect(screen.getByLabelText(/guest name/i)).toBeVisible();
    });
  });
});
