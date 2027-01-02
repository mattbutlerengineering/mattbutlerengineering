import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter } from "react-router";
import type * as ReactRouter from "react-router";
import { axe } from "vitest-axe";
import type { ActivityPage as ActivityPageData, AvailabilityChangeEntry, Venue } from "@mbe/types";
import type * as UseAvailability from "../hooks/useAvailability.js";
import type * as UseAvailabilityV2 from "../hooks/useAvailabilityV2.js";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { ActivityPage } from "./ActivityPage.js";

const mockNavigate = vi.fn();
const mockSetVenueId = vi.fn();
const mockFetchNextPage = vi.fn(() => Promise.resolve());
const mockRefetch = vi.fn(() => Promise.resolve({ error: null }));

vi.mock("react-router", async () => {
  const actual = await vi.importActual<typeof ReactRouter>("react-router");
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

let mockVenueContext = {
  venues: [] as readonly Venue[],
  selectedVenueId: null as string | null,
  selectedVenue: null as Venue | null,
  setVenueId: mockSetVenueId,
  isLoading: false,
  venuesError: null as Error | null,
  isMultiVenue: false,
  refetchVenues: vi.fn(() => Promise.resolve()),
};

vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => mockVenueContext,
}));

let mockActivityResult = {
  pages: [] as readonly ActivityPageData[],
  isLoading: false,
  isFetching: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  error: null as Error | null,
  fetchNextPage: mockFetchNextPage,
  refetch: mockRefetch,
};

const mockUseActivity = vi.fn(() => mockActivityResult);

const role = vi.hoisted(() => ({ isManager: true, isPending: false }));
vi.mock("../hooks/useIsManager.js", () => ({
  useManagerAccess: () => role,
  useIsHost: () => !role.isManager && !role.isPending,
}));
vi.mock("../hooks/useActivity.js", () => ({
  ACTIVITY_QUERY_KEY: "activity",
  useActivity: (...args: unknown[]) => mockUseActivity(...(args as [])),
}));

const revertChange = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useAvailability.js", async (importOriginal) => ({
  ...(await importOriginal<typeof UseAvailability>()),
  useRevertAvailabilityChange: () => ({ mutateAsync: revertChange }),
}));
vi.mock("../hooks/useAvailabilityV2.js", async (importOriginal) => ({
  ...(await importOriginal<typeof UseAvailabilityV2>()),
  useAvailabilityConfigV2: () => ({ data: { version: 7 } }),
}));

vi.mock("../hooks/useSSESync.js", () => ({
  useSSEStatus: () => ({ isConnected: true, error: null }),
}));

let mockNow = new Date("2026-12-25T23:00:00.000Z");
vi.mock("../hooks/useNow.js", () => ({
  useNow: () => mockNow,
}));

let mockServiceDate: string | null = null;
vi.mock("../hooks/useStaffTonight.js", () => ({
  useStaffTonight: () => ({ serviceDate: mockServiceDate }),
}));

const VENUE_ALPHA: Venue = {
  id: "venue-a",
  venueGroupId: "group-1",
  name: "Bistro Alpha",
  slug: "bistro-alpha",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

const VENUE_BETA: Venue = {
  id: "venue-b",
  venueGroupId: "group-1",
  name: "Osteria Beta",
  slug: "osteria-beta",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

const CLOSURE: AvailabilityChangeEntry = {
  id: "chg-1",
  actorId: "s-2",
  at: "2026-12-24T18:00:00.000Z",
  kind: "closure",
  summary: "Closed patio for rain",
  affectedFrom: "2026-12-26",
  affectedTo: "2026-12-26",
  notifiedGuests: false,
  revertedById: null,
  revertible: false,
  outcome: { cancelled: 2, moved: 0, kept: 0, closeEarly: false },
};

const SAMPLE_PAGE: ActivityPageData = {
  items: [
    {
      id: "reservation:rev-1",
      category: "reservation",
      kind: "created",
      occurredAt: "2026-12-25T22:45:00.000Z",
      venueId: "venue-b",
      venueName: "Osteria Beta",
      actorType: "guest",
      actorId: "g-1",
      actorName: null,
      actedVia: null,
      summary: "Reservation created for party of 4 · 12",
      detail: {
        reservationId: "res-1",
        serviceDate: "2026-12-25",
        partySize: 4,
        tableNumber: "12",
      },
    },
    {
      id: "table:tev-1",
      category: "table",
      kind: "status_changed",
      occurredAt: "2026-12-25T22:30:00.000Z",
      venueId: "venue-a",
      venueName: "Bistro Alpha",
      actorType: "staff",
      actorId: "s-1",
      actorName: null,
      actedVia: "agent",
      summary: "T4 status AVAILABLE → OCCUPIED",
      detail: {
        tableId: "t-4",
        tableNumber: "T4",
        floorPlanId: "fp-1",
        fromStatus: "AVAILABLE",
        toStatus: "OCCUPIED",
      },
    },
    {
      id: "availability:chg-1",
      category: "availability",
      kind: "closure",
      occurredAt: "2026-12-24T18:00:00.000Z",
      venueId: "venue-a",
      venueName: "Bistro Alpha",
      actorType: "staff",
      actorId: "s-2",
      actorName: "Sam",
      actedVia: null,
      summary: "Closed patio for rain",
      detail: { change: CLOSURE, serviceDate: "2026-12-26" },
    },
  ],
  nextCursor: "cursor-next",
  venues: [
    { id: "venue-a", name: "Bistro Alpha" },
    { id: "venue-b", name: "Osteria Beta" },
  ],
  venueGroup: { id: "group-1", name: "Alpha Group" },
};

function renderPage(initialEntry = "/activity") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ActivityPage />
    </MemoryRouter>,
    { wrapper: ToastProvider }
  );
}

it("lands focus on the title, since the link that led here is gone with its page", () => {
  renderPage();
  expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
});

describe("ActivityPage times", () => {
  it("follow the venue's clock, not the device's (#14330)", () => {
    // Tokyo and New York never share an hour, whatever zone this test runs in.
    const shown = (ianaTimezone: string) => {
      mockVenueContext = { ...mockVenueContext, selectedVenue: { ...VENUE_ALPHA, ianaTimezone } };
      mockActivityResult = { ...mockActivityResult, pages: [SAMPLE_PAGE] };
      const { container, unmount } = renderPage();
      const text = container.textContent ?? "";
      unmount();
      return text;
    };
    // 22:45 UTC
    expect(shown("America/New_York")).toContain("5:45 PM");
    expect(shown("Asia/Tokyo")).toContain("7:45 AM");
  });
});

describe("ActivityPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNow = new Date("2026-12-25T23:00:00.000Z");
    mockServiceDate = null;
    role.isManager = true;
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    mockVenueContext = {
      venues: [VENUE_ALPHA, VENUE_BETA],
      selectedVenueId: VENUE_ALPHA.id,
      selectedVenue: VENUE_ALPHA,
      setVenueId: mockSetVenueId,
      isLoading: false,
      venuesError: null,
      isMultiVenue: true,
      refetchVenues: vi.fn(() => Promise.resolve()),
    };
    mockActivityResult = {
      pages: [SAMPLE_PAGE],
      isLoading: false,
      isFetching: false,
      isFetchingNextPage: false,
      hasNextPage: true,
      error: null,
      fetchNextPage: mockFetchNextPage,
      refetch: mockRefetch,
    };
  });

  // Button centres its content and wraps it in one inline span, so each card needs a full-width
  // column of its own or every card floats at a different indent (#15213).
  it("lays each entry out in one full-width column that can wrap", () => {
    renderPage();
    const column = screen.getByTestId("activity-entry-reservation:rev-1").querySelector("div");
    expect(column).toHaveClass("entryContent");
    expect(column).toHaveTextContent("Party of 4");
    const css = readFileSync(join(__dirname, "ActivityPage.module.css"), "utf8");
    expect(css).toMatch(/\.entryButton\s*\{[^}]*display:\s*block;[^}]*white-space:\s*normal;/);
    expect(css).toMatch(/\.entryBadges > \*\s*\{[^}]*white-space:\s*normal;/);
    expect(css).toMatch(/\.entryTime\s*\{[^}]*margin-inline-start:\s*auto;/);
  });

  it("renders day-grouped activity entries with venue chip, AI agent badge, and live indicator", () => {
    renderPage();

    expect(screen.getByText("Live")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Yesterday" })).toBeInTheDocument();
    expect(screen.getByText("Reservation created · Party of 4 · 12")).toBeInTheDocument();
    expect(screen.getByText("via AI agent")).toBeInTheDocument();
    const resEntry = screen.getByTestId("activity-entry-reservation:rev-1");
    expect(within(resEntry).getByText("Osteria Beta")).toBeInTheDocument();
  });

  it("keeps the venue filter once one venue is chosen, so all venues can be shown again (#15197)", async () => {
    const user = userEvent.setup();
    // The server lists only the venue it was asked for.
    mockActivityResult = {
      ...mockActivityResult,
      pages: [{ ...SAMPLE_PAGE, venues: [{ id: "venue-b", name: "Osteria Beta" }] }],
    };
    renderPage("/activity?venue=venue-b");
    expect(mockUseActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ venueId: "venue-b" })
    );
    await user.click(screen.getByRole("combobox", { name: "Venue" }));
    await user.click(screen.getByRole("option", { name: "All venues in group" }));
    expect(mockUseActivity).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ venueId: expect.anything() })
    );
  });

  it("ignores a venue filter left from another group's venue (#15197)", () => {
    const solo: Venue = { ...VENUE_ALPHA, id: "venue-c", venueGroupId: null, name: "Cafe Solo" };
    mockVenueContext = {
      ...mockVenueContext,
      venues: [VENUE_ALPHA, VENUE_BETA, solo],
      selectedVenueId: solo.id,
      selectedVenue: solo,
    };
    renderPage("/activity?venue=venue-b");
    expect(mockUseActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ venueId: "venue-c" })
    );
  });

  it("switches venue when clicking another venue's entry and navigates to the destination", async () => {
    const order: string[] = [];
    mockSetVenueId.mockImplementation((id: string) => order.push(`venue:${id}`));
    mockNavigate.mockImplementation((path: string) => order.push(`nav:${path}`));

    renderPage();

    await userEvent.click(screen.getByTestId("activity-entry-reservation:rev-1"));
    await userEvent.click(screen.getByTestId("activity-entry-table:tev-1"));
    await userEvent.click(screen.getByTestId("activity-entry-availability:chg-1"));

    expect(order).toEqual([
      "venue:venue-b",
      "nav:/timeline?date=2026-12-25&selected=res-1",
      "nav:/availability/floor-plans/fp-1",
      "nav:/availability/calendar?date=2026-12-26",
    ]);
  });

  it("takes a host from a table event to the Host Stand, not the managers' editor (#14937)", async () => {
    role.isManager = false;
    try {
      renderPage();
      await userEvent.click(screen.getByTestId("activity-entry-table:tev-1"));
    } finally {
      role.isManager = true;
    }

    expect(mockNavigate).toHaveBeenLastCalledWith("/host");
  });

  it.each([
    ["manager", "/availability/floor-plans/fp-1"],
    ["host", "/host"],
  ])(
    "waits for the role at another venue before opening its table event as %s (#14937)",
    async (there, destination) => {
      const tableEvent = SAMPLE_PAGE.items.find((item) => item.id === "table:tev-1")!;
      mockActivityResult = {
        ...mockActivityResult,
        pages: [{ ...SAMPLE_PAGE, items: [{ ...tableEvent, venueId: VENUE_BETA.id }] }],
      };
      const { rerender } = renderPage();
      const switchTo = (over: Partial<typeof role>) => {
        Object.assign(role, over);
        mockVenueContext = { ...mockVenueContext, selectedVenueId: VENUE_BETA.id };
        rerender(
          <MemoryRouter initialEntries={["/activity"]}>
            <ActivityPage />
          </MemoryRouter>
        );
      };

      try {
        // A manager here, whatever they are there.
        await userEvent.click(screen.getByTestId("activity-entry-table:tev-1"));
        expect(mockSetVenueId).toHaveBeenCalledWith(VENUE_BETA.id);
        switchTo({ isManager: false, isPending: true });
        expect(mockNavigate).not.toHaveBeenCalled();

        switchTo({ isManager: there === "manager", isPending: false });
        expect(mockNavigate.mock.calls).toEqual([[destination]]);
      } finally {
        Object.assign(role, { isManager: true, isPending: false });
      }
    }
  );

  it("opens another venue's reservation at once: its Timeline is for every role (#14937)", async () => {
    const reservation = SAMPLE_PAGE.items.find((item) => item.id === "reservation:rev-1")!;
    mockActivityResult = {
      ...mockActivityResult,
      pages: [
        {
          ...SAMPLE_PAGE,
          items: [{ ...reservation, detail: { ...reservation.detail, floorPlanId: "fp-1" } }],
        },
      ],
    };
    renderPage();
    await userEvent.click(screen.getByTestId("activity-entry-reservation:rev-1"));

    expect(mockSetVenueId).toHaveBeenCalledWith(VENUE_BETA.id);
    expect(mockNavigate).toHaveBeenCalledWith("/timeline?date=2026-12-25&selected=res-1");
  });

  describe("an availability change", () => {
    const show = (change: Partial<AvailabilityChangeEntry>, venueId = "venue-a") => {
      const item = {
        ...SAMPLE_PAGE.items[2]!,
        venueId,
        detail: { change: { ...CLOSURE, ...change } },
      };
      mockActivityResult = {
        ...mockActivityResult,
        pages: [{ ...SAMPLE_PAGE, items: [item] }],
      };
      return renderPage();
    };

    it("says what happened, whether guests were told and whether it was undone", () => {
      show({ notifiedGuests: true, revertedById: "chg-9" });
      const entry = screen.getByTestId("activity-entry-availability:chg-1");
      expect(entry).toHaveTextContent("Closed Sat, Dec 26: 2 bookings cancelled");
      expect(within(entry).getByText("Guests were told")).toBeInTheDocument();
      expect(within(entry).getByText("Undone")).toBeInTheDocument();
    });

    it("opens the calendar when the change has no single day", async () => {
      show({});
      await userEvent.click(screen.getByTestId("activity-entry-availability:chg-1"));
      expect(mockNavigate).toHaveBeenCalledWith("/availability");
    });

    it("lets a Manager undo it from here", async () => {
      revertChange.mockResolvedValue({ version: 8, changeId: "chg-2" });
      show({ revertible: true });
      await userEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(revertChange).toHaveBeenCalledWith({
        venueId: "venue-a",
        changeId: "chg-1",
        expectedVersion: 7,
      });
    });

    it("offers no undo to a Host, on a change past undoing, or at another venue", () => {
      const undo = () => screen.queryByRole("button", { name: "Undo" });
      show({ revertible: false }).unmount();
      expect(undo()).not.toBeInTheDocument();
      const elsewhere = show({ revertible: true }, "venue-b");
      expect(undo()).not.toBeInTheDocument();
      elsewhere.unmount();
      role.isManager = false;
      show({ revertible: true });
      expect(undo()).not.toBeInTheDocument();
    });
  });

  it("does not say nothing matched while older activity is still unsearched", () => {
    mockActivityResult = { ...mockActivityResult, pages: [], hasNextPage: true };
    renderPage();

    expect(screen.getByText("Nothing found yet")).toBeInTheDocument();
    expect(screen.queryByText(/No matching activity|No activity tonight/)).toBeNull();
    expect(screen.getByRole("button", { name: "Load older activity" })).toBeInTheDocument();
  });

  it("keeps the evening in Tonight past midnight while service still runs (#14453)", () => {
    mockNow = new Date("2026-12-26T05:30:00.000Z"); // 12:30 AM in New York
    mockServiceDate = "2026-12-25";
    renderPage();
    expect(mockUseActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ from: "2026-12-25", to: "2026-12-26" })
    );
  });

  it("also asks for the entries whose words on the page hold the search (#14846)", async () => {
    renderPage();
    await userEvent.type(screen.getByRole("searchbox"), "refused");
    await waitFor(() =>
      expect(mockUseActivity).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "refused", shown: "reservation:transition_rejected" })
      )
    );
  });

  it("never sends a ?q= longer than the server limit and caps the box (#15771)", () => {
    renderPage(`/activity?q=${"a".repeat(101)}`);
    expect(screen.getByRole("searchbox")).toHaveAttribute("maxlength", "100");
    expect(screen.getByRole("searchbox")).toHaveValue("a".repeat(100));
    expect(mockUseActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "a".repeat(100) })
    );
  });

  it("keeps the space typed between two words when the search runs in between (#14452)", async () => {
    renderPage();
    const box = screen.getByRole("searchbox");
    await userEvent.type(box, "john ");
    await waitFor(() =>
      expect(mockUseActivity).toHaveBeenLastCalledWith(expect.objectContaining({ q: "john" }))
    );
    await userEvent.type(box, "smith");
    expect(box).toHaveValue("john smith");
  });

  it("keeps a letter typed while the search is still taking effect (#14740)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      renderPage();
      const box = screen.getByRole("searchbox");
      fireEvent.change(box, { target: { value: "john " } });
      // One act: the search starts, and the next letter lands before the page has caught up.
      await act(async () => {
        vi.advanceTimersByTime(250);
        fireEvent.change(box, { target: { value: "john s" } });
      });
      expect(mockUseActivity).toHaveBeenCalledWith(expect.objectContaining({ q: "john" }));
      expect(box).toHaveValue("john s");
    } finally {
      vi.useRealTimers();
    }
  });

  it("follows the address when it brings another search (#14740)", async () => {
    render(
      <MemoryRouter initialEntries={["/activity"]}>
        <Link to="/activity?q=smith">smith</Link>
        <ActivityPage />
      </MemoryRouter>
    );
    await userEvent.type(screen.getByRole("searchbox"), "john");
    await waitFor(() =>
      expect(mockUseActivity).toHaveBeenLastCalledWith(expect.objectContaining({ q: "john" }))
    );
    await userEvent.click(screen.getByRole("link", { name: "smith" }));
    expect(screen.getByRole("searchbox")).toHaveValue("smith");
  });

  it("offers 1-click preset switches from Tonight empty state", async () => {
    mockActivityResult = { ...mockActivityResult, pages: [], hasNextPage: false };

    renderPage();
    expect(screen.getByText("No activity tonight yet")).toBeInTheDocument();

    const emptyButtons = screen.getAllByRole("button", { name: "Last 7 days" });
    await userEvent.click(emptyButtons[emptyButtons.length - 1]!);
    expect(mockUseActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({
        venueGroupId: "group-1",
        from: "2026-12-19",
        to: "2026-12-25",
      })
    );
  });

  it("calls fetchNextPage when clicking Load older activity", async () => {
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Load older activity" }));
    expect(mockFetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("renders ErrorRetryBanner on load error and retries", async () => {
    mockActivityResult = {
      ...mockActivityResult,
      pages: [],
      hasNextPage: false,
      error: new Error("GET /api/venues/activity failed: 500"),
    };

    renderPage();
    expect(screen.getByRole("alert")).toHaveTextContent("Activity timeline could not be loaded.");
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it("puts the filters behind one phone button that says how many are set (#15393)", () => {
    const { unmount } = renderPage();
    const toggle = screen.getByRole("button", { name: "Filters" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(within(panel).getByRole("group", { name: "Time range" })).toBeInTheDocument();
    expect(within(panel).getByRole("searchbox", { name: "Search" })).toBeInTheDocument();
    unmount();

    // One venue has no venue filter to open or clear, so a venue in the link is not counted.
    mockVenueContext = { ...mockVenueContext, venues: [VENUE_ALPHA], isMultiVenue: false };
    renderPage(`/activity?preset=7d&category=table&actor=staff&q=T4&venue=${VENUE_ALPHA.id}`);
    expect(screen.getByRole("button", { name: "Filters · 4" })).toBeInTheDocument();
  });

  it("passes axe accessibility checks", async () => {
    const { container } = renderPage();
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
