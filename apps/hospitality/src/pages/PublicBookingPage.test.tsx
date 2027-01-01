import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import React, { StrictMode, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import type { Venue } from "@mbe/types";

// Mock react-router
vi.mock("react-router", () => ({
  useParams: vi.fn(),
  useSearchParams: vi.fn(() => [new URLSearchParams()]),
  useLocation: vi.fn(() => ({ state: null })),
  Link: ({
    to,
    viewTransition,
    children,
  }: {
    to: string;
    viewTransition?: boolean;
    children?: ReactNode;
  }) => (
    <a href={to} data-view-transition={viewTransition ? "true" : undefined}>
      {children}
    </a>
  ),
}));

// Hoisted mock for the seam hook — the public booking page resolves the venue
// through the unauthenticated by-slug read (getBySlug -> /api/v1/venues/by-slug/:slug),
// the endpoint dedicated to public booking URLs.
const {
  mockCountStep,
  mockGetBySlug,
  mockListPublicMenus,
  mockGetPublicConfig,
  mockGetPeek,
  mockGetOpenHours,
} = vi.hoisted(() => ({
  mockGetOpenHours: vi.fn(),
  mockGetPeek: vi.fn(),
  mockGetBySlug: vi.fn(),
  mockListPublicMenus: vi.fn(),
  mockGetPublicConfig: vi.fn(),
  mockCountStep: vi.fn(async () => undefined),
}));

vi.mock("../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: vi.fn(() => ({
    venues: {
      getBySlug: mockGetBySlug,
      getPublicConfig: mockGetPublicConfig,
    },
    publicVenue: { countBookingStep: mockCountStep },
    menus: { listPublic: mockListPublicMenus },
    availability: { getPublicFloorPlanPeek: mockGetPeek, getOpenHours: mockGetOpenHours },
  })),
}));

vi.mock("../components/floor-plan/FloorPlanPeek.js", () => ({
  FloorPlanPeek: ({ tables }: { tables: unknown[] }) => (
    <div data-testid="floor-plan-peek" data-count={tables.length} />
  ),
}));

// Mock BookingWidget — heavy component, not testing internals here. Imports the
// real (pure, separately unit-tested) hasOperatingHours module so its wiring is
// genuinely exercised, without pulling in the rest of the heavy booking-widget
// barrel (Stripe, GuestDetailsForm, etc.). The async factory + import is the
// required Vitest pattern: vi.mock is hoisted above top-level imports, so a
// static import cannot be referenced here.
vi.mock("../components/booking-widget/index.js", async () => {
  const { hasOperatingHours } = await import("../components/booking-widget/hasOperatingHours.js");
  const { WidgetLocaleScope } = await import("../components/booking-widget/WidgetLocaleScope.js");
  const { VenueThemeScope } = await import("../components/booking-widget/VenueThemeScope.js");
  return {
    WidgetLocaleScope,
    VenueThemeScope,
    BookingWidget: ({
      venueId,
      hasOperatingHours: hasHours,
      maxPartySize,
      phone,
      memberToken,
      bookingSource,
      slotAlertClaimToken,
      prefill,
      onHoldChange,
      onStepReached,
    }: {
      venueId: string;
      hasOperatingHours: boolean;
      maxPartySize?: number;
      phone?: string;
      memberToken?: string;
      bookingSource?: string;
      slotAlertClaimToken?: string;
      prefill?: {
        date: string;
        partySize: number;
        timeSlot?: string;
        sectionId?: string | null;
      } | null;
      onHoldChange?: (info: { holdId: string; sessionId: string | null } | null) => void;
      onStepReached?: (step: string) => void;
    }) => (
      <div
        data-testid="booking-widget"
        data-venue-id={venueId}
        data-has-operating-hours={String(hasHours)}
        data-max-party-size={maxPartySize ?? ""}
        data-phone={phone ?? ""}
        data-member-token={memberToken ?? ""}
        data-booking-source={bookingSource ?? ""}
        data-slot-alert-claim-token={slotAlertClaimToken ?? ""}
        data-prefill-date={prefill?.date ?? ""}
        data-prefill-party={prefill?.partySize ?? ""}
      >
        <button
          data-testid="trigger-hold-change"
          onClick={() => onHoldChange?.({ holdId: "hold-abc", sessionId: "sess-xyz" })}
        />
        <button data-testid="reach-time" onClick={() => onStepReached?.("time-slot")} />
        <button data-testid="trigger-hold-clear" onClick={() => onHoldChange?.(null)} />
      </div>
    ),
    hasOperatingHours,
  };
});

vi.mock("@mattbutlerengineering/rialto", () => ({
  PaperLoader: (props: { "aria-label": string }) => (
    <div role="img" aria-label={props["aria-label"]} />
  ),
  PaperTicket: ({ children, stub }: { children: React.ReactNode; stub: React.ReactNode }) => (
    <div>
      {children}
      {stub}
    </div>
  ),
  PaperStamp: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Heading: ({ children, id }: { children: React.ReactNode; id?: string }) => (
    <h2 id={id}>{children}</h2>
  ),
  PaperEnvelope: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ContentReveal: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="content-reveal">{children}</div>
  ),
  Text: ({ children, as: As = "span" }: { children?: ReactNode; as?: "span" | "h1" }) => (
    <As>{children}</As>
  ),
  Stack: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  PaperTear: ({ children, lower }: { children?: ReactNode; lower?: ReactNode }) => (
    <div>
      {children}
      {lower}
    </div>
  ),
  Button: ({
    children,
    onClick,
    "aria-expanded": ariaExpanded,
    "aria-controls": ariaControls,
  }: {
    children?: ReactNode;
    onClick?: () => void;
    "aria-expanded"?: boolean;
    "aria-controls"?: string;
  }) => (
    <button onClick={onClick} aria-expanded={ariaExpanded} aria-controls={ariaControls}>
      {children}
    </button>
  ),
  EmptyState: ({
    heading,
    headingLevel = 2,
    description,
    action,
  }: {
    heading?: string;
    headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
    description?: string;
    action?: ReactNode;
  }) => {
    const Heading = `h${headingLevel}` as "h1";
    return (
      <div data-testid="empty-state">
        {heading ? <Heading>{heading}</Heading> : null}
        {description ? <p>{description}</p> : null}
        {action}
      </div>
    );
  },
}));

vi.mock("./PublicBookingPage.module.css", () => ({
  default: {
    page: "page",
    errorCenter: "errorCenter",
    header: "header",
    layout: "layout",
    intro: "intro",
    booking: "booking",
    details: "details",
    footer: "footer",
    menuLink: "menuLink",
    notFoundLink: "notFoundLink",
  },
}));

import { useParams, useSearchParams } from "react-router";
import { PublicBookingPage } from "./PublicBookingPage.js";
import { connectionLost, notFoundError } from "../test/api-errors.js";

const mockUseParams = vi.mocked(useParams);
const NEXT_MACROTASK_MS = 0;

const mockVenue: Venue = {
  id: "venue-abc",
  venueGroupId: null,
  name: "The Grand Table",
  slug: "the-grand-table",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: null,
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
};

// Minimal PublicVenueConfig — the payload VenueThemeScope's theme comes from (#11823).
const mockVenueConfig = {
  name: "The Grand Table",
  slug: "the-grand-table",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: null,
  settings: {},
  deposit: {
    enabled: false,
    depositType: null,
    amountCents: null,
    freeCancellationHours: null,
    lateCancellationFeePercent: null,
    noShowFeePercent: null,
  },
};

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function renderPage() {
  const Wrapper = createWrapper();
  return render(
    <Wrapper>
      <PublicBookingPage />
    </Wrapper>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
  mockListPublicMenus.mockResolvedValue([]);
  mockGetPublicConfig.mockResolvedValue(mockVenueConfig);
  mockGetOpenHours.mockResolvedValue([]);
});

describe("PublicBookingPage", () => {
  describe("floor-plan peek (#12538)", () => {
    const peekTables = [{ shape: "square", x: 1, y: 2, width: 3, height: 4 }];

    it("never asks for the peek when the venue has not opted in", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();
      await screen.findByTestId("booking-widget");
      expect(mockGetPeek).not.toHaveBeenCalled();
      expect(screen.queryByTestId("floor-plan-peek")).toBeNull();
    });

    it("shows the peek when the venue opted in and has tables", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      mockGetPublicConfig.mockResolvedValue({
        ...mockVenueConfig,
        profile: { showFloorPlan: true },
      });
      mockGetPeek.mockResolvedValue({ enabled: true, tables: peekTables });
      renderPage();
      const peek = await screen.findByTestId("floor-plan-peek");
      expect(peek).toHaveAttribute("data-count", "1");
      expect(mockGetPeek).toHaveBeenCalledWith("the-grand-table");
    });

    it("omits the peek when the request fails", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      mockGetPublicConfig.mockResolvedValue({
        ...mockVenueConfig,
        profile: { showFloorPlan: true },
      });
      mockGetPeek.mockRejectedValue(new Error("boom"));
      renderPage();
      await screen.findByTestId("booking-widget");
      await waitFor(() => expect(mockGetPeek).toHaveBeenCalled());
      expect(screen.queryByTestId("floor-plan-peek")).toBeNull();
    });
  });

  describe("document title (#4973)", () => {
    it("sets a venue-specific booking title once the venue resolves", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await waitFor(() => {
        expect(document.title).toBe("Book a table — The Grand Table");
      });
    });
  });

  describe("menu link", () => {
    it("links to the venue's menus when it has at least one active menu", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      mockListPublicMenus.mockResolvedValue([
        { id: "m1", name: "Dinner", slug: "dinner", description: null, displayOrder: 0 },
      ]);
      renderPage();
      const link = await screen.findByRole("link", { name: "View menu" });
      expect(link.getAttribute("href")).toBe("/menu/the-grand-table");
      expect(link).toHaveAttribute("data-view-transition", "true");
      expect(screen.getByTestId("content-reveal")).toContainElement(
        screen.getByTestId("booking-widget")
      );
    });

    it("shows no menu link when the venue has no active menus", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();
      await waitFor(() => expect(screen.getByTestId("booking-widget")).toBeDefined());
      await waitFor(() => expect(mockListPublicMenus).toHaveBeenCalled());
      expect(screen.queryByRole("link", { name: "View menu" })).toBeNull();
    });

    it("still renders the booking widget when the menus request fails", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      mockListPublicMenus.mockRejectedValue(new Error("boom"));
      renderPage();
      await waitFor(() => expect(screen.getByTestId("booking-widget")).toBeDefined());
      expect(screen.queryByRole("link", { name: "View menu" })).toBeNull();
    });
  });

  describe("main landmark (axe landmark-one-main / region)", () => {
    it("wraps the loading state in a single main landmark", async () => {
      mockGetBySlug.mockReturnValue(new Promise<Venue>(() => {}));
      renderPage();
      expect(screen.getAllByRole("main")).toHaveLength(1);
      expect(screen.getByRole("main").textContent).toContain("Loading venue...");
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("wraps the not-found state in a single main landmark", async () => {
      mockGetBySlug.mockRejectedValue(notFoundError());
      renderPage();
      await waitFor(() => {
        expect(screen.getByRole("main").textContent).toContain("Venue not found");
      });
      expect(screen.getAllByRole("main")).toHaveLength(1);
    });

    it("titles the not-found state with the page's h1, since nothing else on it is a heading", async () => {
      mockGetBySlug.mockRejectedValue(notFoundError());
      renderPage();
      expect(
        await screen.findByRole("heading", { level: 1, name: "Venue not found" })
      ).toBeDefined();
    });

    it("wraps the resolved page (heading + widget) in a single main landmark", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });
      const main = screen.getByRole("main");
      expect(screen.getAllByRole("main")).toHaveLength(1);
      expect(main.contains(screen.getByTestId("booking-widget"))).toBe(true);
      expect(main.textContent).toContain("The Grand Table");
    });
  });

  describe("page heading (shared PageHeader)", () => {
    it("titles the loading state with exactly one h1", async () => {
      mockGetBySlug.mockReturnValue(new Promise<Venue>(() => {}));
      renderPage();
      const headings = screen.getAllByRole("heading", { level: 1 });
      expect(headings).toHaveLength(1);
      expect(headings[0]?.textContent).toBe("Loading venue...");
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("titles the resolved page with exactly one h1, the venue name", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();
      await waitFor(() => expect(screen.getByTestId("booking-widget")).toBeDefined());
      const headings = screen.getAllByRole("heading", { level: 1 });
      expect(headings).toHaveLength(1);
      expect(headings[0]?.textContent).toBe("The Grand Table");
    });

    it("keeps exactly one h1 in the not-found state", async () => {
      mockGetBySlug.mockRejectedValue(notFoundError());
      renderPage();
      await screen.findByRole("heading", { level: 1, name: "Venue not found" });
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    });
  });

  describe("loading state", () => {
    it("shows loading text while fetching venue", async () => {
      // Never-resolving promise keeps the query pending.
      const pending = new Promise<Venue>(() => {});
      mockGetBySlug.mockReturnValue(pending);
      renderPage();
      expect(screen.getByText("Loading venue...")).toBeDefined();
      await act(async () => {
        await Promise.resolve();
      });
    });
  });

  describe("resolution", () => {
    it("resolves the venue via the typed getBySlug client with the slug from params", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await waitFor(() => {
        expect(mockGetBySlug).toHaveBeenCalledWith("the-grand-table");
      });
    });
  });

  describe("a load that fails for a moment (#14431)", () => {
    it("offers to try again after a lost connection, and then shows the venue", async () => {
      mockGetBySlug.mockRejectedValueOnce(connectionLost()).mockResolvedValue(mockVenue);
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
      expect(await screen.findByTestId("booking-widget")).toBeDefined();
    });

    it("goes on loading when the guest tries again while still offline", async () => {
      mockGetBySlug.mockRejectedValueOnce(connectionLost()).mockResolvedValue(mockVenue);
      renderPage();
      const retry = await screen.findByRole("button", { name: "Try again" });
      onlineManager.setOnline(false);
      try {
        fireEvent.click(retry);
        expect(await screen.findByText(/loading/i)).toBeDefined();
      } finally {
        act(() => onlineManager.setOnline(true));
      }
      expect(await screen.findByTestId("booking-widget")).toBeDefined();
    });

    it("never calls the venue missing", async () => {
      mockGetBySlug.mockRejectedValue(connectionLost());
      renderPage();
      await screen.findByRole("button", { name: "Try again" });
      expect(screen.queryByText("Venue not found")).toBeNull();
      expect(screen.getAllByRole("main")).toHaveLength(1);
    });

    it("keeps a loaded page, and the booking typed into it, when a refresh fails", async () => {
      mockGetBySlug.mockResolvedValueOnce(mockVenue).mockRejectedValue(connectionLost());
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <PublicBookingPage />
        </QueryClientProvider>
      );
      await screen.findByTestId("booking-widget");
      await act(() => queryClient.refetchQueries({ queryKey: ["publicVenueBySlug"] }));
      expect(mockGetBySlug).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId("booking-widget")).toBeDefined();
    });
  });

  describe("unknown / error slug", () => {
    it("shows a branded not-found message and never leaks the internal API path", async () => {
      mockGetBySlug.mockRejectedValue(notFoundError("/api/v1/venues/by-slug/the-grand-table"));
      const { container } = renderPage();

      await waitFor(() => {
        expect(screen.getByText("Venue not found")).toBeDefined();
      });

      // The raw transport error — including any internal endpoint path — must
      // not appear anywhere in the rendered output. Fragments are matched
      // without a leading "/api/" so this assertion is not itself a hardcoded
      // route.
      const rendered = container.textContent ?? "";
      expect(rendered).not.toContain("v1/venues");
      expect(rendered).not.toContain("by-slug");
      expect(rendered).not.toContain("failed: 404");
      expect(screen.getByTestId("empty-state")).toBeDefined();
    });

    it("shows the branded not-found when no slug is present in params", async () => {
      mockUseParams.mockReturnValue({});
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Venue not found")).toBeDefined();
      });
      expect(mockGetBySlug).not.toHaveBeenCalled();
      // axe landmark-one-main: the no-slug state is also wrapped in one <main>.
      expect(screen.getAllByRole("main")).toHaveLength(1);
      expect(screen.getByRole("main").textContent).toContain("Venue not found");
    });

    it("offers a real navigable link, not a bare history.back() action, when there is no browser history", async () => {
      const historyLengthSpy = vi.spyOn(window.history, "length", "get").mockReturnValue(1);
      try {
        mockGetBySlug.mockRejectedValue(notFoundError("/api/v1/venues/by-slug/the-grand-table"));
        renderPage();

        await waitFor(() => {
          expect(screen.getByText("Venue not found")).toBeDefined();
        });

        const link = screen.getByRole("link");
        // Pin the destination, not just its existence: a truthy href is equally
        // satisfied by a link into the auth-gated staff dashboard, which is not
        // an exit for a guest. The home is the serving host's root (#7709):
        // the marketing site on mattbutlerengineering.com, the eat-sheet
        // landing on eat-sheet.com — never a hard-coded domain.
        expect(link.getAttribute("href")).toBe(`${window.location.origin}/`);
        expect(screen.queryByRole("button")).toBeNull();
      } finally {
        historyLengthSpy.mockRestore();
      }
    });

    it("keeps the Go Back button when real browser history is available", async () => {
      const historyLengthSpy = vi.spyOn(window.history, "length", "get").mockReturnValue(2);
      try {
        mockGetBySlug.mockRejectedValue(notFoundError("/api/v1/venues/by-slug/the-grand-table"));
        renderPage();

        await waitFor(() => {
          expect(screen.getByText("Venue not found")).toBeDefined();
        });

        expect(screen.getByRole("button", { name: "Go Back" })).toBeDefined();
        expect(screen.queryByRole("link")).toBeNull();
      } finally {
        historyLengthSpy.mockRestore();
      }
    });
  });

  describe("valid slug", () => {
    it("renders the BookingWidget with the venue id from the resolved venue", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("The Grand Table")).toBeDefined();
      });

      const widget = screen.getByTestId("booking-widget");
      expect(widget).toBeDefined();
      expect(widget.getAttribute("data-venue-id")).toBe("venue-abc");
    });

    it("passes hasOperatingHours=false when the venue has no hours configured", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue); // operatingHours: null
      renderPage();

      await waitFor(() => {
        const widget = screen.getByTestId("booking-widget");
        expect(widget.getAttribute("data-has-operating-hours")).toBe("false");
      });
    });

    it("passes hasOperatingHours=true when the venue has hours configured", async () => {
      mockGetBySlug.mockResolvedValue({
        ...mockVenue,
        operatingHours: { monday: { open: "09:00", close: "22:00" } },
      });
      renderPage();

      await waitFor(() => {
        const widget = screen.getByTestId("booking-widget");
        expect(widget.getAttribute("data-has-operating-hours")).toBe("true");
      });
    });

    it("shows the footer branding", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await waitFor(() => {
        expect(screen.getByText("Powered by Matt Butler Engineering")).toBeDefined();
      });
    });

    // #4979: the widget defaulted maxPartySize to a hardcoded 8 regardless of
    // the venue's real cap because the page never read it off the resolved
    // venue at all.
    it("forwards maxPartySize from the venue's settings to BookingWidget", async () => {
      mockGetBySlug.mockResolvedValue({ ...mockVenue, settings: { maxPartySize: 12 } });
      renderPage();

      await waitFor(() => {
        const widget = screen.getByTestId("booking-widget");
        expect(widget.getAttribute("data-max-party-size")).toBe("12");
      });
    });

    it("forwards the member link from ?member= to BookingWidget (#9627)", async () => {
      vi.mocked(useSearchParams).mockReturnValue([
        new URLSearchParams("member=signed-token"),
        vi.fn(),
      ]);
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await waitFor(() => {
        const widget = screen.getByTestId("booking-widget");
        expect(widget.getAttribute("data-member-token")).toBe("signed-token");
      });
      vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), vi.fn()]);
    });

    it("counts a step the guest reaches, for this venue (ADR-103)", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();
      fireEvent.click(await screen.findByTestId("reach-time"));
      expect(mockCountStep).toHaveBeenCalledWith("the-grand-table", "time-slot");
    });

    it("does not count a visit from an offer link, which skips steps (ADR-103)", async () => {
      vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams("claim=tok"), vi.fn()]);
      mockCountStep.mockClear();
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();
      fireEvent.click(await screen.findByTestId("reach-time"));
      expect(mockCountStep).not.toHaveBeenCalled();
      vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), vi.fn()]);
    });

    it("forwards the venue phone to BookingWidget", async () => {
      mockGetBySlug.mockResolvedValue({ ...mockVenue, phone: "+1-555-0100" });
      renderPage();

      await waitFor(() => {
        const widget = screen.getByTestId("booking-widget");
        expect(widget.getAttribute("data-phone")).toBe("+1-555-0100");
      });
    });

    it("lets BookingWidget fall back to its own default when the venue has no maxPartySize configured", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue); // settings: null
      renderPage();

      await waitFor(() => {
        const widget = screen.getByTestId("booking-widget");
        expect(widget.getAttribute("data-max-party-size")).toBe("");
      });
    });
  });

  describe("venue theme (#11823, #12872)", () => {
    it("applies the venue's theme vars around the entire public page (header, hero, and widget)", async () => {
      mockGetBySlug.mockResolvedValue({
        ...mockVenue,
        operatingHours: { monday: { open: "17:00", close: "22:00" } },
      });
      mockGetPublicConfig.mockResolvedValue({
        ...mockVenueConfig,
        profile: { description: "Handmade pasta." },
        theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
      });
      renderPage();

      await screen.findByTestId("booking-widget");
      const main = screen.getByRole("main");
      await waitFor(() => {
        expect((main.parentElement as HTMLElement).style.getPropertyValue("--rialto-accent")).toBe(
          "#7a1f3d"
        );
      });
      expect(main.contains(screen.getByRole("heading", { level: 1 }))).toBe(true);
      expect(main.contains(screen.getByTestId("venue-hero"))).toBe(true);
      expect(main.contains(screen.getByTestId("booking-widget"))).toBe(true);
    });

    it("leaves stock rialto around the page when the venue has no theme", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await screen.findByTestId("booking-widget");
      const main = screen.getByRole("main");
      expect((main.parentElement as HTMLElement).style.getPropertyValue("--rialto-accent")).toBe(
        ""
      );
    });
  });

  describe("venue hero (#12536)", () => {
    const hours = {
      monday: { open: "17:00", close: "22:00" },
      tuesday: { open: "17:00", close: "22:00" },
    };

    it("shows the venue's profile and collapsed hours disclosure beside the booking widget", async () => {
      mockGetBySlug.mockResolvedValue({ ...mockVenue, operatingHours: hours });
      mockGetPublicConfig.mockResolvedValue({
        ...mockVenueConfig,
        profile: {
          description: "Handmade pasta.",
          website: "https://example.com",
          address: {
            line1: "1 Main St",
            city: "Brooklyn",
            region: "NY",
            postalCode: "11201",
            country: "US",
          },
        },
      });
      renderPage();
      await waitFor(() => {
        expect(screen.getByText("Handmade pasta.")).toBeInTheDocument();
      });
      expect(screen.getByRole("link", { name: /Get directions/ })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Visit website/ })).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Hours" })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /all hours/i }));
      expect(screen.getByRole("list", { name: "Hours" })).toBeInTheDocument();
      expect(screen.getByTestId("booking-widget")).toBeInTheDocument();
    });

    it("renders no hero for a venue with an empty profile and no hours", async () => {
      mockGetBySlug.mockResolvedValue(mockVenue);
      mockGetPublicConfig.mockResolvedValue({ ...mockVenueConfig, profile: {} });
      renderPage();
      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeInTheDocument();
      });
      expect(screen.queryByTestId("venue-hero")).not.toBeInTheDocument();
    });
  });

  describe("release-hold on tab close", () => {
    beforeEach(async () => {
      await act(async () => {
        await new Promise((resolve) => {
          window.setTimeout(resolve, NEXT_MACROTASK_MS);
        });
      });
    });

    afterEach(async () => {
      cleanup();
      // Unmount schedules the hold-release timeout; wait it out before
      // restoring fetch so a late DELETE cannot hit the real client.
      await act(async () => {
        await new Promise((resolve) => {
          window.setTimeout(resolve, NEXT_MACROTASK_MS);
        });
      });
      vi.unstubAllGlobals();
    });

    it("dispatches a DELETE with keepalive to release the active hold on pagehide", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });

      fireEvent.click(screen.getByTestId("trigger-hold-change"));
      window.dispatchEvent(new Event("pagehide"));

      // #4487: the release must target the hardened slug-scoped public route.
      // The staff hold routes now require a JWT this page never has, so an
      // anonymous DELETE there would 401 and leave the table held until expiry.
      // Asserting the full public path (not just the hold id) is what pins
      // that the staff path is not used.
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/public/v1/venues/the-grand-table/holds/hold-abc"),
        expect.objectContaining({
          method: "DELETE",
          keepalive: true,
          headers: expect.objectContaining({ "x-session-id": "sess-xyz" }),
        })
      );
    });

    it("does not dispatch a release on pagehide when no hold is active", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });

      window.dispatchEvent(new Event("pagehide"));

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("clears the tracked hold once onHoldChange reports it released", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      mockGetBySlug.mockResolvedValue(mockVenue);
      renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });

      fireEvent.click(screen.getByTestId("trigger-hold-change"));
      fireEvent.click(screen.getByTestId("trigger-hold-clear"));
      window.dispatchEvent(new Event("pagehide"));

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("does not release a hold when StrictMode remounts the booking page", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      mockGetBySlug.mockResolvedValue(mockVenue);
      const Wrapper = createWrapper();
      render(
        <StrictMode>
          <Wrapper>
            <PublicBookingPage />
          </Wrapper>
        </StrictMode>
      );

      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("trigger-hold-change"));
      await act(async () => {
        await Promise.resolve();
      });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("does not dispatch a release on unmount when no hold is active", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      mockGetBySlug.mockResolvedValue(mockVenue);
      const { unmount } = renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });
      unmount();
      await act(async () => {
        await Promise.resolve();
      });

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("does not release twice when pagehide already released the hold before unmount", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      mockGetBySlug.mockResolvedValue(mockVenue);
      const { unmount } = renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("trigger-hold-change"));
      window.dispatchEvent(new Event("pagehide"));
      unmount();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    it("releases the previous venue hold when the booking slug changes in place", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      mockGetBySlug.mockResolvedValue(mockVenue);
      const { rerender } = renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });
      fireEvent.click(screen.getByTestId("trigger-hold-change"));

      mockUseParams.mockReturnValue({ venueSlug: "other-venue" });
      mockGetBySlug.mockResolvedValue({ ...mockVenue, slug: "other-venue", name: "Other Venue" });
      const Wrapper = createWrapper();
      rerender(
        <Wrapper>
          <PublicBookingPage />
        </Wrapper>
      );

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          expect.stringContaining("/public/v1/venues/the-grand-table/holds/hold-abc"),
          expect.objectContaining({ method: "DELETE", keepalive: true })
        );
      });
    });

    it("releases the active hold when the booking page unmounts after an in-app navigation", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      mockGetBySlug.mockResolvedValue(mockVenue);
      const { unmount } = renderPage();

      await waitFor(() => {
        expect(screen.getByTestId("booking-widget")).toBeDefined();
      });

      fireEvent.click(screen.getByTestId("trigger-hold-change"));
      unmount();

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          expect.stringContaining("/public/v1/venues/the-grand-table/holds/hold-abc"),
          expect.objectContaining({
            method: "DELETE",
            keepalive: true,
            headers: expect.objectContaining({ "x-session-id": "sess-xyz" }),
          })
        );
      });
    });
  });
});

describe("PublicBookingPage venue details layout (#12584)", () => {
  it("holds the loading state until the public config resolves, so the hero cannot push the widget down", async () => {
    mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
    mockGetBySlug.mockResolvedValue(mockVenue);
    mockListPublicMenus.mockResolvedValue([]);
    let resolveConfig: (value: unknown) => void = () => {};
    mockGetPublicConfig.mockReturnValue(
      new Promise((resolve) => {
        resolveConfig = resolve;
      })
    );

    renderPage();
    // The document title names the venue once its own query has resolved.
    await waitFor(() => expect(document.title).toContain("The Grand Table"));
    expect(screen.queryByTestId("booking-widget")).not.toBeInTheDocument();

    resolveConfig({ ...mockVenueConfig, profile: { description: "Handmade pasta." } });
    expect(await screen.findByTestId("booking-widget")).toBeInTheDocument();
    expect(screen.getByTestId("venue-hero")).toHaveTextContent("Handmade pasta.");
  });

  it("puts the booking widget straight after the venue name, before the venue details", async () => {
    mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
    mockGetBySlug.mockResolvedValue(mockVenue);
    mockListPublicMenus.mockResolvedValue([]);
    mockGetPublicConfig.mockResolvedValue({
      ...mockVenueConfig,
      profile: { description: "Handmade pasta." },
    });

    renderPage();
    const widget = await screen.findByTestId("booking-widget");
    const heading = screen.getByRole("heading", { level: 1, name: "The Grand Table" });
    const hero = screen.getByTestId("venue-hero");
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    // A guest on a phone, or tabbing through, reaches the calendar before the venue's story.
    expect(heading.compareDocumentPosition(widget) & FOLLOWING).toBeTruthy();
    expect(widget.compareDocumentPosition(hero) & FOLLOWING).toBeTruthy();
    // The wide layout names its regions so the booking column sits beside the details.
    expect(widget.closest("[data-region='booking']")).not.toBeNull();
    expect(hero.closest("[data-region='details']")).not.toBeNull();
  });

  it("still shows the booking widget when the public config request fails", async () => {
    mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
    mockGetBySlug.mockResolvedValue(mockVenue);
    mockListPublicMenus.mockResolvedValue([]);
    mockGetPublicConfig.mockRejectedValue(new Error("boom"));

    renderPage();
    expect(await screen.findByTestId("booking-widget")).toBeInTheDocument();
  });

  it("keeps the booking widget mounted when a failed config refetches on reconnect", async () => {
    mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
    mockGetBySlug.mockResolvedValue(mockVenue);
    mockListPublicMenus.mockResolvedValue([]);
    mockGetPublicConfig.mockReset();
    mockGetPublicConfig
      .mockRejectedValueOnce(new Error("boom"))
      .mockReturnValue(new Promise(() => {}));

    renderPage();
    const widget = await screen.findByTestId("booking-widget");
    try {
      act(() => onlineManager.setOnline(false));
      act(() => onlineManager.setOnline(true));
      await waitFor(() => expect(mockGetPublicConfig).toHaveBeenCalledTimes(2));
      expect(screen.getByTestId("booking-widget")).toBe(widget);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("propagates validated ?src= query parameter as bookingSource to BookingWidget (#12879)", async () => {
    const { useSearchParams } = await import("react-router");
    vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams("src=win_back"), vi.fn()]);
    try {
      mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
      mockGetBySlug.mockResolvedValue(mockVenue);
      mockListPublicMenus.mockResolvedValue([]);
      mockGetPublicConfig.mockResolvedValue(mockVenueConfig);

      renderPage();
      const widget = await screen.findByTestId("booking-widget");
      expect(widget).toHaveAttribute("data-booking-source", "win_back");
    } finally {
      vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), vi.fn()]);
    }
  });

  it("propagates validated ?source=group_overflow as bookingSource to BookingWidget (#13702)", async () => {
    const { useSearchParams } = await import("react-router");
    vi.mocked(useSearchParams).mockReturnValue([
      new URLSearchParams(
        "date=2026-12-25&partySize=4&time=2026-12-25T23%3A30%3A00Z&source=group_overflow"
      ),
      vi.fn(),
    ]);
    try {
      mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
      mockGetBySlug.mockResolvedValue(mockVenue);
      mockListPublicMenus.mockResolvedValue([]);
      mockGetPublicConfig.mockResolvedValue(mockVenueConfig);

      renderPage();
      const widget = await screen.findByTestId("booking-widget");
      expect(widget).toHaveAttribute("data-booking-source", "group_overflow");
    } finally {
      vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), vi.fn()]);
    }
  });

  it("falls back to direct when ?src= is absent, invalid, or privileged (staff/event_proposal) (#12879)", async () => {
    const { useSearchParams } = await import("react-router");
    for (const forbidden of ["not_a_real_channel", "staff", "event_proposal"]) {
      vi.mocked(useSearchParams).mockReturnValue([
        new URLSearchParams(`src=${forbidden}`),
        vi.fn(),
      ]);
      try {
        mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
        mockGetBySlug.mockResolvedValue(mockVenue);
        mockListPublicMenus.mockResolvedValue([]);
        mockGetPublicConfig.mockResolvedValue(mockVenueConfig);

        const { unmount } = renderPage();
        const widget = await screen.findByTestId("booking-widget");
        expect(widget).toHaveAttribute("data-booking-source", "direct");
        unmount();
      } finally {
        vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), vi.fn()]);
      }
    }
  });

  it("gives ?member= precedence over ?src= so member links resolve to regulars_club (#12879)", async () => {
    const { useSearchParams } = await import("react-router");
    vi.mocked(useSearchParams).mockReturnValue([
      new URLSearchParams("member=signed-token&src=direct"),
      vi.fn(),
    ]);
    try {
      mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
      mockGetBySlug.mockResolvedValue(mockVenue);
      mockListPublicMenus.mockResolvedValue([]);
      mockGetPublicConfig.mockResolvedValue(mockVenueConfig);

      renderPage();
      const widget = await screen.findByTestId("booking-widget");
      expect(widget).toHaveAttribute("data-booking-source", "regulars_club");
    } finally {
      vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), vi.fn()]);
    }
  });

  it("forwards ?claim=<token> from the URL to BookingWidget (#12877)", async () => {
    mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
    vi.mocked(useSearchParams).mockReturnValue([
      new URLSearchParams("claim=claim-abc-123"),
      vi.fn(),
    ]);
    mockGetBySlug.mockResolvedValue(mockVenue);
    mockListPublicMenus.mockResolvedValue([]);
    mockGetPublicConfig.mockResolvedValue(mockVenueConfig);

    try {
      renderPage();
      const widget = await screen.findByTestId("booking-widget");
      expect(widget.getAttribute("data-slot-alert-claim-token")).toBe("claim-abc-123");
    } finally {
      vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), vi.fn()]);
    }
  });

  it("shows Ask the venue pill only when guestBotEnabled is true (#12949)", async () => {
    mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
    mockGetBySlug.mockResolvedValue(mockVenue);
    mockListPublicMenus.mockResolvedValue([]);
    mockGetPublicConfig.mockResolvedValue({
      ...mockVenueConfig,
      settings: { ...mockVenueConfig.settings, guestBotEnabled: false },
    });

    const { unmount } = renderPage();
    await screen.findByTestId("booking-widget");
    expect(screen.queryByRole("button", { name: "Ask the venue" })).not.toBeInTheDocument();
    unmount();

    mockGetPublicConfig.mockResolvedValue({
      ...mockVenueConfig,
      settings: { ...mockVenueConfig.settings, guestBotEnabled: true },
    });
    renderPage();
    await screen.findByTestId("booking-widget");
    expect(await screen.findByRole("button", { name: "Ask the venue" })).toBeInTheDocument();
  });

  it("forwards ?date= and ?partySize= URL params into BookingWidget prefill (#12949)", async () => {
    const { useSearchParams } = await import("react-router");
    vi.mocked(useSearchParams).mockReturnValue([
      new URLSearchParams("date=2026-12-25&partySize=4&timeSlot=2026-12-25T19:00:00"),
      vi.fn(),
    ]);
    mockUseParams.mockReturnValue({ venueSlug: "the-grand-table" });
    mockGetBySlug.mockResolvedValue(mockVenue);
    mockListPublicMenus.mockResolvedValue([]);
    mockGetPublicConfig.mockResolvedValue(mockVenueConfig);

    try {
      renderPage();
      const widget = await screen.findByTestId("booking-widget");
      expect(widget).toHaveAttribute("data-prefill-date", "2026-12-25");
      expect(widget).toHaveAttribute("data-prefill-party", "4");
    } finally {
      vi.mocked(useSearchParams).mockReturnValue([new URLSearchParams(), vi.fn()]);
    }
  });
});

describe("PublicBookingPage open-now chip and closed dates", () => {
  const allDay = { open: "00:00", close: "00:00" };
  const alwaysOpen = {
    monday: allDay,
    tuesday: allDay,
    wednesday: allDay,
    thursday: allDay,
    friday: allDay,
    saturday: allDay,
    sunday: allDay,
  };

  /** Every date of the asked range, with the same open hours. */
  function everyDate(windows: { from: number; to: number }[]) {
    mockGetOpenHours.mockImplementation(async (_slug: string, range: { from: string }) =>
      Array.from({ length: 10 }, (_, i) => {
        const date = new Date(`${range.from}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() + i);
        return { date: date.toISOString().slice(0, 10), windows };
      })
    );
  }

  it("does not say open on a day the venue is closed", async () => {
    mockGetBySlug.mockResolvedValue({ ...mockVenue, operatingHours: alwaysOpen });
    everyDate([]);
    renderPage();
    await screen.findByTestId("venue-hero");
    await waitFor(() => expect(screen.queryByText(/Open now/)).not.toBeInTheDocument());
  });

  it("says open while the day's real hours run, though the week says closed (#14540)", async () => {
    mockGetBySlug.mockResolvedValue({
      ...mockVenue,
      operatingHours: { monday: { ...allDay, closed: true } },
    });
    everyDate([{ from: 0, to: 1440 }]);
    renderPage();
    expect(await screen.findByText(/Open now/)).toBeInTheDocument();
  });

  it("claims nothing about today when the real hours do not load (#14709)", async () => {
    mockGetBySlug.mockResolvedValue({ ...mockVenue, operatingHours: alwaysOpen });
    mockGetOpenHours.mockRejectedValue(new Error("offline"));
    renderPage();
    await screen.findByTestId("venue-hero");
    await waitFor(() => expect(mockGetOpenHours).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByText(/Open now/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /all hours/i })).toBeInTheDocument();
  });
});
