import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type * as ReactRouter from "react-router";
import { ApiClientError } from "@mbe/api-client";
import { BriefingPage, segmentForHour } from "./BriefingPage.js";
import { Stack, Text } from "@mattbutlerengineering/rialto";
import { useVenue } from "../contexts/VenueContext.js";
import type { VenueContextValue } from "../contexts/VenueContext.js";
import { useBriefing } from "../hooks/useBriefing.js";
import { useStaffTonight, type StaffTonight } from "../hooks/useStaffTonight.js";
import { ERROR_COPY } from "../lib/describe-api-error.js";
import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import enUS from "../i18n/catalogs/en-US.json";
import {
  EMPTY_NOTES,
  TWO_LINE_DISPLAYED,
  TWO_LINE_NOTE,
} from "../test/special-requests-fixtures.js";
import { withTimeZone } from "../test/with-time-zone.js";

// Pin the wall clock west of Greenwich: every evening booking here has already rolled to
// tomorrow in UTC (17:00 Pacific = 00:00Z), the exact case audit A2 measured.
withTimeZone("America/Los_Angeles");

const mockNavigate = vi.fn();
vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof ReactRouter>();
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock("../contexts/VenueContext.js", () => ({ useVenue: vi.fn() }));
vi.mock("../hooks/useBriefing.js", () => ({ useBriefing: vi.fn() }));
vi.mock("../hooks/useStaffTonight.js", () => ({ useStaffTonight: vi.fn() }));
vi.mock("../components/PreServiceNudges.js", () => ({
  PreServiceNudges: ({ venueId }: { venueId: string }) => (
    <div data-testid="pre-service-nudges">{venueId}</div>
  ),
}));
const viewport = vi.hoisted(() => ({ value: "desktop" as "phone" | "tablet" | "desktop" }));
vi.mock("../hooks/useViewport.js", () => ({ useViewport: () => viewport.value }));

const tonightAt = (serviceDate: string | null): StaffTonight => ({
  serviceDate,
  config: null,
  blocks: [],
  waitlistClosed: false,
  summary: null,
  readStatus: "ready",
  refetch: () => undefined,
});
vi.mock("../hooks/useSSESync.tsx", () => ({
  useSSEEventFeed: vi.fn(() => []),
  useSSEStatus: vi.fn(() => ({ isConnected: false, error: null })),
}));

vi.mock("../components/PageHeader", () => ({
  PageHeader: ({ title }: { title: string }) => <div data-testid="page-header">{title}</div>,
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

vi.mock("@mattbutlerengineering/rialto", () => ({
  Badge: ({
    children,
    variant,
  }: {
    children: React.ReactNode;
    variant?: string;
    size?: string;
  }) => <span data-testid={`badge-${variant ?? "default"}`}>{children}</span>,
  Button: ({
    children,
    onClick,
    variant,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    variant?: string;
  }) => (
    <button data-variant={variant} onClick={onClick}>
      {children}
    </button>
  ),
  Card: ({ children }: { children: React.ReactNode }) => <div data-testid="card">{children}</div>,
  EmptyState: ({
    heading,
    description,
    action,
    size,
    variant,
  }: {
    heading: React.ReactNode;
    description?: React.ReactNode;
    action?: React.ReactNode;
    size?: string;
    variant?: string;
  }) => (
    <div data-testid="empty-state" data-size={size} data-variant={variant}>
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
  SegmentedControl: ({
    segments,
    value: _value,
    onChange,
  }: {
    segments?: Array<{ id: string; label: string; ariaLabel?: string }>;
    value?: string;
    onChange?: (id: string) => void;
  }) => (
    <div data-testid="segmented-control">
      {segments?.map((s) => (
        <button
          key={s.id}
          data-testid={`segment-${s.id}`}
          aria-label={s.ariaLabel}
          onClick={() => onChange?.(s.id)}
        >
          {s.label}
        </button>
      ))}
    </div>
  ),
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="skeleton-group">{children}</div>
  ),
  Stack: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => (
    <div
      {...Object.fromEntries(
        Object.entries(props).filter(([key]) => key === "role" || key.startsWith("aria-"))
      )}
    >
      {children}
    </div>
  ),
  Tag: ({ children, variant }: { children: React.ReactNode; variant?: string }) => (
    <span data-testid="tag" data-variant={variant ?? "default"}>
      {children}
    </span>
  ),
  Text: ({
    children,
    as: Tag = "span",
    ...props
  }: { children: React.ReactNode; as?: React.ElementType } & Record<string, unknown>) => (
    <Tag
      {...Object.fromEntries(
        Object.entries(props).filter(
          ([key]) => ["id", "dir", "className", "role"].includes(key) || key.startsWith("aria-")
        )
      )}
    >
      {children}
    </Tag>
  ),
}));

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

/** Service night under test: Friday 2026-09-04, clock at 20:00 local. */
const TODAY = "2026-09-04";
// An absolute instant, deliberately not `new Date(`${TODAY}T20:00:00`)`: this runs at module
// scope, before `withTimeZone`'s `beforeAll`, so a zone-less literal would be parsed in
// whatever zone the runner happens to be in. 03:00Z is 20:00 PDT on TODAY.
const NOW_LOCAL = new Date("2026-09-05T03:00:00Z");

/** A local wall-clock time on TODAY as the ISO instant the API would send. */
const atLocal = (hhmm: string) => new Date(`${TODAY}T${hhmm}:00`).toISOString();

const makeEntry = (overrides = {}) => ({
  id: "res-1",
  date: TODAY,
  startTime: atLocal("18:00"),
  endTime: atLocal("20:00"),
  partySize: 4,
  status: "CONFIRMED" as const,
  notes: "Window table please",
  cancellationReason: null,
  cancellationNote: null,
  guestName: "Jane Doe",
  guestId: "guest-1",
  userId: null,
  occasion: null,
  seatingPreference: null,
  tableId: "table-1",
  table: { id: "table-1", name: "Table 5", tableNumber: "5" },
  venueId: "venue-abc",
  createdAt: atLocal("00:00"),
  updatedAt: atLocal("00:00"),
  guest: {
    id: "guest-1",
    name: "Jane Doe",
    visitCount: 3,
    lastVisit: "2026-06-01",
    dietaryRestrictions: ["gluten-free"],
    notes: "Regular",
    staffNotes: [],
    tags: ["VIP"],
    communicationPreference: "email_only",
  },
  ...overrides,
});

type BriefingResult = ReturnType<typeof useBriefing>;

function mockBriefing(overrides: Partial<BriefingResult> = {}): BriefingResult {
  const result: BriefingResult = {
    data: [],
    isLoading: false,
    error: null,
    refetch: vi.fn().mockResolvedValue({ error: null }),
    ...overrides,
  };
  vi.mocked(useBriefing).mockReturnValue(result);
  return result;
}

function serverError(): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    "GET",
    "/api/v1/briefing"
  );
}

function renderPage(path = "/briefing") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <BriefingPage />
    </MemoryRouter>
  );
}

describe("segmentForHour", () => {
  it.each([
    [0, "early"],
    [17, "early"],
    [18, "dinner"],
    [20, "dinner"],
    [21, "late"],
    [23, "late"],
  ] as const)("hour %i → %s", (hour, segment) => {
    expect(segmentForHour(hour)).toBe(segment);
  });
});

describe("BriefingPage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW_LOCAL);
    vi.mocked(useVenue).mockReturnValue(mockVenue);
    vi.mocked(useStaffTonight).mockReturnValue(tonightAt(null));
    mockNavigate.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("loading", () => {
    it("shows three card skeletons inside an aria-busy status region with one spoken sentence", () => {
      mockBriefing({ data: undefined, isLoading: true });

      renderPage();

      const busy = screen
        .getAllByRole("status")
        .find((el) => el.getAttribute("aria-busy") === "true");
      expect(busy).toBeDefined();
      expect(busy).toHaveTextContent("Loading tonight's briefing…");
      expect(within(busy!).getAllByTestId("skeleton")).toHaveLength(3);
      expect(screen.getByTestId("skeleton-group")).toBeInTheDocument();
    });
  });

  it("defaults to the current service date when the clock is past midnight and no ?date is set", () => {
    vi.setSystemTime(new Date("2026-09-05T00:30:00"));
    vi.mocked(useStaffTonight).mockReturnValue(tonightAt("2026-09-04"));
    mockBriefing();

    renderPage();

    expect(screen.getByLabelText("Service date")).toHaveValue("2026-09-04");
    expect(vi.mocked(useBriefing)).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-09-04" })
    );
  });

  it("renders page title in header", () => {
    mockBriefing();

    renderPage();
    expect(screen.getByTestId("page-header")).toHaveTextContent("Tonight's Service");
  });

  it("exposes an accessible name for the service date input", () => {
    mockBriefing();

    renderPage();
    expect(screen.getByLabelText("Service date")).toBeInTheDocument();
  });

  describe("empty states (ux.md Screen 1)", () => {
    it("whole day: names the date, points at the Timeline, and offers Open Timeline", () => {
      mockBriefing({ data: [] });

      renderPage();

      const empty = screen.getByTestId("empty-state");
      expect(empty).toHaveAttribute("data-variant", "flat");
      expect(empty).toHaveTextContent("Nothing on the book for Friday, Sep 4.");
      expect(empty).toHaveTextContent("Change the date, or seat walk-ins from the Timeline.");
      const open = within(empty).getByRole("button", { name: "Open Timeline" });
      expect(open).toHaveAttribute("data-variant", "secondary");
      fireEvent.click(open);
      expect(mockNavigate).toHaveBeenCalledWith("/timeline");
    });

    it("one segment: a small flat empty state named for that segment", () => {
      mockBriefing({ data: [makeEntry({ startTime: atLocal("18:30") })] });

      renderPage();
      fireEvent.click(screen.getByTestId("segment-late"));

      const empty = screen.getByTestId("empty-state");
      expect(empty).toHaveAttribute("data-size", "sm");
      expect(empty).toHaveAttribute("data-variant", "flat");
      expect(empty).toHaveTextContent("No late seatings tonight.");
      expect(within(empty).queryByRole("button")).toBeNull();

      fireEvent.click(screen.getByTestId("segment-early"));
      expect(screen.getByTestId("empty-state")).toHaveTextContent("No early seatings tonight.");
    });

    it("does not wrap the empty state in its own live region (one region per page)", () => {
      mockBriefing({ data: [] });

      renderPage();

      const empty = screen.getByTestId("empty-state");
      expect(empty.closest("[aria-live]")).toBeNull();
    });
  });

  describe("cards", () => {
    it("names every table of a party on joined tables (#14380)", () => {
      mockBriefing({ data: [makeEntry({ joinedTableNames: ["Table 5", "Table 6"] })] });
      renderPage();
      // One badge each: a badge never wraps, so a single long one would run off a phone's card.
      expect(screen.getByText("Table 5")).toBeInTheDocument();
      expect(screen.getByText("Table 6")).toBeInTheDocument();
    });

    it("renders reservation cards with guest info", () => {
      mockBriefing({ data: [makeEntry()] });

      renderPage();
      expect(screen.getByText("Jane Doe")).toBeInTheDocument();
      expect(screen.getByText("4 covers")).toBeInTheDocument(); // party size badge
    });

    it("counts tonight on top of the guest's past visits (#14515)", () => {
      mockBriefing({ data: [makeEntry({ guest: { ...makeEntry().guest!, visitCount: 1 } })] });

      renderPage();
      expect(screen.getByText("2nd visit")).toBeInTheDocument();
    });

    it("renders the VIP segment badge from guest.tags (A10.1)", () => {
      mockBriefing({ data: [makeEntry({ guest: { ...makeEntry().guest, tags: ["VIP"] } })] });

      renderPage();

      expect(screen.getByTestId("badge-accent")).toHaveTextContent("VIP");
    });

    it("renders Repeat / New from the visit count when no vip tag", () => {
      mockBriefing({
        data: [
          makeEntry({ id: "r1", guest: { ...makeEntry().guest, tags: [], visitCount: 3 } }),
          makeEntry({
            id: "r2",
            guestName: "First Timer",
            guest: { ...makeEntry().guest, tags: null, visitCount: 1 },
          }),
        ],
      });

      renderPage();

      expect(screen.getByTestId("badge-success")).toHaveTextContent("Repeat");
      expect(screen.getAllByTestId("badge-neutral").map((b) => b.textContent)).toContain("New");
    });

    it("hides other guest.tags — only the segment badge speaks for them", () => {
      mockBriefing({
        data: [makeEntry({ guest: { ...makeEntry().guest, tags: ["VIP", "wine-club"] } })],
      });

      renderPage();

      expect(screen.queryByText("wine-club")).toBeNull();
    });

    it("tags dietary restrictions per tag: allergy → error prefixed 'Allergy:', else default (A10.2)", () => {
      mockBriefing({
        data: [
          makeEntry({
            guest: { ...makeEntry().guest, dietaryRestrictions: ["nut allergy", "vegetarian"] },
          }),
        ],
      });

      renderPage();

      const tags = screen.getAllByTestId("tag");
      expect(tags).toHaveLength(2);
      const errorTags = tags.filter((t) => t.getAttribute("data-variant") === "error");
      const defaultTags = tags.filter((t) => t.getAttribute("data-variant") === "default");
      expect(errorTags).toHaveLength(1);
      expect(errorTags[0]).toHaveTextContent("Allergy: nut allergy");
      expect(defaultTags).toHaveLength(1);
      expect(defaultTags[0]).toHaveTextContent("vegetarian");
      expect(screen.queryByText("nut allergy")).toBeNull();
    });

    it("prints the time with the shared formatter — no leading zero (A10.3)", () => {
      mockBriefing({ data: [makeEntry({ startTime: atLocal("17:30") })] });

      renderPage();

      expect(screen.getByText("5:30 PM")).toBeInTheDocument();
      expect(screen.queryByText("05:30 PM")).toBeNull();
    });
  });

  describe("notes on the guest's profile (#14585)", () => {
    const label = enUS.crm.drawer.notes;
    const show = (profileNotes: string | null, requests: string | null = null) => {
      mockBriefing({
        data: [
          makeEntry({ notes: requests, guest: { ...makeEntry().guest, notes: profileNotes } }),
        ],
      });
      renderPage();
      return screen.queryByRole("group", { name: label });
    };

    it("shows them under their own label", () => {
      expect(show("Carries an EpiPen", "High chair")?.textContent).toContain("Carries an EpiPen");
    });

    it.each([
      ["blank", "  ", null],
      ["the booking's own requests again", "High chair", "High chair "],
    ])("shows no group for %s", (_label, profileNotes, requests) => {
      expect(show(profileNotes, requests)).toBeNull();
    });
  });

  describe("Special Requests (remembered-on-arrival SC3)", () => {
    const label = enUS.bookingWidget.specialRequests.label;
    const STAFF_NOTE = "Comped dessert last visit";

    function entryWith(notes: string | null) {
      return makeEntry({
        notes,
        guest: {
          ...makeEntry().guest,
          staffNotes: [{ text: STAFF_NOTE, createdBy: "staff-1", createdAt: atLocal("12:00") }],
        },
      });
    }

    it("labels the guest's words as one text node inside a Special Requests group", () => {
      mockBriefing({ data: [entryWith(TWO_LINE_NOTE)] });
      renderPage();
      const group = screen.getByRole("group", { name: label });
      const words = group.querySelector<HTMLElement>('[dir="auto"]');
      expect(words).not.toBeNull();
      expect(words!.childNodes).toHaveLength(1);
      expect(words!.firstChild?.nodeType).toBe(Node.TEXT_NODE);
      expect(words!.firstChild?.nodeValue).toBe(TWO_LINE_DISPLAYED);
    });

    it("keeps the staff note outside the group, with no label of its own", () => {
      mockBriefing({ data: [entryWith(TWO_LINE_NOTE)] });
      renderPage();
      const group = screen.getByRole("group", { name: label });
      const staffNote = screen.getByText(STAFF_NOTE);
      expect(group.contains(staffNote)).toBe(false);
      expect(staffNote.closest('[role="group"]')).toBeNull();
      expect(screen.getAllByText(label)).toHaveLength(1);
    });

    it.each(EMPTY_NOTES)("shows no group and no label for %j", (notes) => {
      mockBriefing({ data: [entryWith(notes)] });
      renderPage();
      expect(screen.queryByRole("group", { name: label })).toBeNull();
      expect(screen.queryByText(label)).toBeNull();
      expect(screen.getByText(STAFF_NOTE)).toBeDefined();
    });

    it("shows every staff note, newest first (#15011)", () => {
      const entry = entryWith("");
      mockBriefing({
        data: [
          {
            ...entry,
            guest: {
              ...entry.guest!,
              staffNotes: [
                { text: "Likes the window", createdBy: "staff-1", createdAt: atLocal("12:00") },
                { text: "Carries an EpiPen", createdBy: "staff-2", createdAt: atLocal("09:00") },
              ],
            },
          },
        ],
      });
      renderPage();
      const newest = screen.getByText("Likes the window");
      const older = screen.getByText("Carries an EpiPen");
      expect(newest.compareDocumentPosition(older)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it("says which day each staff note was written, by the venue's clock (#15193)", () => {
      const entry = entryWith("");
      mockBriefing({
        data: [
          {
            ...entry,
            guest: {
              ...entry.guest!,
              staffNotes: [
                { text: "Likes the window", createdBy: "staff-1", createdAt: atLocal("12:00") },
                {
                  text: "Needs a low chair",
                  createdBy: "staff-2",
                  // Late evening at the venue; already the next day in UTC.
                  createdAt: new Date("2024-03-09T22:30:00").toISOString(),
                },
              ],
            },
          },
        ],
      });
      renderPage();
      const dated = screen.getByText("Staff note, Mar 9, 2024");
      const note = screen.getByText("Needs a low chair");
      expect(dated.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(screen.getByText("Staff note, Sep 4, 2026")).toBeInTheDocument();
    });

    it("sets the guest's words upright with the wrapping rule; the staff note stays italic (CSS text)", () => {
      const css = readFileSync(
        resolve(process.cwd(), "src/pages/BriefingPage.module.css"),
        "utf-8"
      );
      const rule = (name: string) =>
        css.match(new RegExp(`\\.${name}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
      expect(rule("requests")).toMatch(/white-space:\s*pre-wrap;/);
      expect(rule("requests")).toMatch(/overflow-wrap:\s*anywhere;/);
      expect(rule("requests")).not.toMatch(/italic/);
      expect(rule("notes")).toMatch(/font-style:\s*italic;/);
      // A long link in a note must not run past the card (#15011).
      expect(rule("notes")).toMatch(/overflow-wrap:\s*anywhere;/);
    });
  });

  describe("line-up summary (#15359)", () => {
    const book = () => [
      makeEntry({ id: "a", partySize: 2, startTime: atLocal("17:30"), notes: null }),
      makeEntry({ id: "b", partySize: 6, startTime: atLocal("19:00"), occasion: "birthday" }),
      makeEntry({ id: "c", partySize: 3, startTime: atLocal("19:00"), notes: null }),
      makeEntry({ id: "d", partySize: 5, startTime: atLocal("21:00"), notes: null }),
    ];

    it("adds up who is still to arrive, and follows the chosen period", () => {
      mockBriefing({ data: book() });
      renderPage();

      expect(screen.getByTestId("briefing-summary")).toHaveTextContent(
        "4 bookings still to arrive · 16 covers · Busiest at 7:00 PM · 1 occasion · 1 request"
      );

      fireEvent.click(screen.getByTestId("segment-late"));
      expect(screen.getByTestId("briefing-summary")).toHaveTextContent(
        /^1 booking still to arrive · 5 covers$/
      );
    });

    it.each([
      ["one seating", ["19:00", "19:00"], "Busiest at 7:00 PM"],
      ["a tie, the earlier time", ["20:00", "18:00"], "Busiest at 6:00 PM"],
    ])("names the busiest time for %s", (_case, times, expected) => {
      mockBriefing({
        data: times.map((time, i) => makeEntry({ id: `t${i}`, startTime: atLocal(time) })),
      });
      renderPage();

      expect(screen.getByTestId("briefing-summary")).toHaveTextContent(expected);
    });

    it("says nothing about arrivals on a day that has passed", () => {
      mockBriefing({ data: book() });
      renderPage("/briefing?date=2026-09-03");

      expect(screen.queryByTestId("briefing-summary")).toBeNull();
    });
  });

  describe("segments bucket on the local hour (A2)", () => {
    const night = () => [
      makeEntry({ id: "early", guestName: "Early Guest", startTime: atLocal("17:30") }),
      makeEntry({ id: "dinner", guestName: "Dinner Guest", startTime: atLocal("18:30") }),
      makeEntry({ id: "late", guestName: "Late Guest", startTime: atLocal("21:00") }),
    ];

    it("the fixture really is past the UTC rollover (17:30 Pacific is tomorrow in UTC)", () => {
      const startTime = atLocal("17:30");
      expect(new Date(startTime).getUTCDate()).toBe(new Date(NOW_LOCAL).getDate() + 1);
      expect(new Date(startTime).getUTCHours()).toBe(0);
    });

    it("All shows every party with its printed local time", () => {
      mockBriefing({ data: night() });

      renderPage();

      expect(screen.getByText("5:30 PM")).toBeInTheDocument();
      expect(screen.getByText("6:30 PM")).toBeInTheDocument();
      expect(screen.getByText("9:00 PM")).toBeInTheDocument();
    });

    it("lists a booking after midnight, on the next calendar day, under Late (#14429)", () => {
      mockBriefing({
        data: [
          makeEntry({
            id: "after-midnight",
            guestName: "Night Owl",
            date: `${TODAY}T00:00:00.000Z`,
            startTime: new Date("2026-09-05T00:30:00").toISOString(),
          }),
        ] as never,
      });
      renderPage();
      fireEvent.click(screen.getByTestId("segment-early"));
      expect(screen.queryByText("Night Owl")).toBeNull();
      fireEvent.click(screen.getByTestId("segment-late"));
      expect(screen.getByText("Night Owl")).toBeInTheDocument();
    });

    // #5276: the labels used to read "Dinner (6–8 PM)" / "Late (after 8 PM)" against an
    // 18:00–20:59 / ≥21:00 split, so a Host filtering Late at 20:30 was told "No late
    // seatings tonight." while a 20:30 party sat on the book under Dinner. ux.md:89 owns
    // the split; only the printed hours were wrong. These two tests pin label and bucket
    // together — move a boundary constant and the label assertion fails with it.
    it("the printed segment labels state the same boundaries the buckets enforce (#5276)", () => {
      mockBriefing({ data: night() });

      renderPage();

      expect(screen.getByTestId("segment-early")).toHaveTextContent("Early (before 6 PM)");
      expect(screen.getByTestId("segment-dinner")).toHaveTextContent(/^Dinner \(6\s*–\s*9 PM\)$/);
      expect(screen.getByTestId("segment-late")).toHaveTextContent("Late (from 9 PM)");
    });

    // #10234: four long labels overflow a 375px segmented control and cut "Late" off, so a phone
    // gets the boundary alone; the bucket names stay on desktop and tablet.
    it("a phone prints each boundary without the bucket name so the control fits (#10234)", () => {
      viewport.value = "phone";
      try {
        mockBriefing({ data: night() });

        renderPage();

        expect(screen.getByTestId("segment-early")).toHaveTextContent("Before 6 PM");
        expect(screen.getByTestId("segment-dinner")).toHaveTextContent(/^6\s*–\s*9 PM$/);
        expect(screen.getByTestId("segment-late")).toHaveTextContent("From 9 PM");
      } finally {
        viewport.value = "desktop";
      }
    });

    // #10238: the compact text drops the period name, so a screen reader would hear "6–9 PM,
    // radio". The accessible name stays the full label at every width.
    it("a phone keeps the bucket name in each segment's accessible name (#10238)", () => {
      viewport.value = "phone";
      try {
        mockBriefing({ data: night() });

        renderPage();

        expect(screen.getByRole("button", { name: "Early (before 6 PM)" })).toHaveTextContent(
          /^Before 6 PM$/
        );
        // An accessible name is not whitespace-normalised: ICU's range uses thin and narrow spaces.
        expect(
          screen.getByRole("button", { name: /^Dinner \(6\s*–\s*9\s*PM\)$/ })
        ).toHaveTextContent(/^6\s*–\s*9 PM$/);
        expect(screen.getByRole("button", { name: "Late (from 9 PM)" })).toHaveTextContent(
          /^From 9 PM$/
        );
        // "All" is not shortened, so it needs no override.
        expect(screen.getByTestId("segment-all")).not.toHaveAttribute("aria-label");
      } finally {
        viewport.value = "desktop";
      }
    });

    it("desktop segments carry no accessible-name override: the visible label is the name", () => {
      mockBriefing({ data: night() });

      renderPage();

      for (const id of ["all", "early", "dinner", "late"]) {
        expect(screen.getByTestId(`segment-${id}`)).not.toHaveAttribute("aria-label");
      }
    });

    // #10238: only a phone is compact. Without this, `!== "desktop"` kept every test green.
    it("a tablet prints the full labels, bucket name included (#10238)", () => {
      viewport.value = "tablet";
      try {
        mockBriefing({ data: night() });

        renderPage();

        expect(screen.getByTestId("segment-early")).toHaveTextContent("Early (before 6 PM)");
        expect(screen.getByTestId("segment-dinner")).toHaveTextContent(/^Dinner \(6\s*–\s*9 PM\)$/);
        expect(screen.getByTestId("segment-late")).toHaveTextContent("Late (from 9 PM)");
        for (const id of ["all", "early", "dinner", "late"]) {
          expect(screen.getByTestId(`segment-${id}`)).not.toHaveAttribute("aria-label");
        }
      } finally {
        viewport.value = "desktop";
      }
    });

    it("a 20:30 party files under the segment whose label covers 8:30 PM (#5276)", () => {
      mockBriefing({
        data: [
          makeEntry({ id: "half-eight", guestName: "Half Eight", startTime: atLocal("20:30") }),
        ],
      });

      renderPage();

      fireEvent.click(screen.getByTestId("segment-late"));
      expect(screen.queryByText("Half Eight")).toBeNull();

      fireEvent.click(screen.getByTestId("segment-dinner"));
      expect(screen.getByText("Half Eight")).toBeInTheDocument();
    });

    it.each([
      ["early", "Early Guest", "5:30 PM"],
      ["dinner", "Dinner Guest", "6:30 PM"],
      ["late", "Late Guest", "9:00 PM"],
    ])("%s segment files exactly the %s (%s)", (segment, guest, time) => {
      mockBriefing({ data: night() });

      renderPage();
      fireEvent.click(screen.getByTestId(`segment-${segment}`));

      expect(screen.getAllByTestId("card")).toHaveLength(1);
      expect(screen.getByText(guest)).toBeInTheDocument();
      expect(screen.getByText(time)).toBeInTheDocument();
    });
  });

  describe("error (B1)", () => {
    it("500 → one alert with the surface title and the serverError sentence; the request line is demoted to details", () => {
      const error = serverError();
      mockBriefing({ data: undefined, error });

      renderPage();

      const alerts = screen.getAllByRole("alert");
      expect(alerts).toHaveLength(1);
      expect(screen.getByTestId("banner-title")).toHaveTextContent(
        "Couldn't load tonight's briefing."
      );
      expect(screen.getByTestId("banner-detail")).toHaveTextContent(ERROR_COPY.serverError.detail);
      expect(screen.getByTestId("banner-detail")).not.toHaveTextContent(error.message);
      expect(screen.getByTestId("banner-details")).toHaveTextContent(error.message);
      // Segments stay operable beside the banner.
      expect(screen.getByTestId("segmented-control")).toBeInTheDocument();
      expect(screen.queryByTestId("empty-state")).toBeNull();
    });

    it("keeps the guest cards, and says they may be out of date, when a refresh fails (#14877)", async () => {
      const briefing = mockBriefing({ data: [makeEntry()], error: serverError() });

      renderPage();

      expect(screen.getByText("Jane Doe")).toBeInTheDocument();
      expect(screen.getByTestId("banner-title")).toHaveTextContent(
        enUS.errorBanner.refreshFailedTitle
      );
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      });
      expect(briefing.refetch).toHaveBeenCalledTimes(1);
    });

    it("says nothing about an empty night while its refresh is failing (#14877)", () => {
      mockBriefing({ data: [], error: serverError() });

      renderPage();

      expect(screen.getByTestId("banner-title")).toHaveTextContent(
        enUS.errorBanner.refreshFailedTitle
      );
      expect(screen.queryByTestId("empty-state")).toBeNull();
    });

    it("says nothing about an empty segment while its refresh is failing (#14877)", () => {
      mockBriefing({ data: [makeEntry({ startTime: atLocal("19:00") })], error: serverError() });

      renderPage();
      fireEvent.click(screen.getByTestId("segment-early"));

      expect(screen.queryByText("Jane Doe")).toBeNull();
      expect(screen.queryByTestId("empty-state")).toBeNull();
    });

    it("Retry calls useBriefing's refetch and, once it resolves, speaks one sentence", async () => {
      const failed = mockBriefing({ data: undefined, error: serverError() });

      const view = renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(failed.refetch).toHaveBeenCalledTimes(1);

      // The query recovers: rerender with data, then let the refetch promise settle.
      mockBriefing({ data: [makeEntry()], refetch: failed.refetch });
      await act(async () => {
        view.rerender(
          <MemoryRouter>
            <BriefingPage />
          </MemoryRouter>
        );
      });

      expect(screen.getByText("Jane Doe")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
      const spoken = screen.getAllByRole("status").find((el) => el.getAttribute("aria-live"));
      expect(spoken).toHaveTextContent("Briefing for Friday, Sep 4 loaded.");
    });

    it("stays silent when the retry fails again", async () => {
      const failed = mockBriefing({
        data: undefined,
        error: serverError(),
        refetch: vi.fn().mockResolvedValue({ error: serverError() }),
      });

      renderPage();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      });

      expect(failed.refetch).toHaveBeenCalledTimes(1);
      const spoken = screen.getAllByRole("status").find((el) => el.getAttribute("aria-live"));
      expect(spoken?.textContent).toBe("");
    });
  });
});

describe("rialto stub (test infrastructure)", () => {
  it("forwards role, aria-* and id, and honours as, so group names resolve", () => {
    render(
      <Stack role="group" aria-labelledby="t">
        <Text id="t" as="h3">
          Probe
        </Text>
      </Stack>
    );
    expect(screen.getByRole("group", { name: "Probe" })).toBeDefined();
    expect(screen.getByRole("heading", { level: 3, name: "Probe" })).toBeDefined();
  });
});
