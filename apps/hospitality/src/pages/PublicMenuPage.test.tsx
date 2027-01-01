import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";

const { mockGetBySlug, mockGetPublicConfig, mockGetPublic } = vi.hoisted(() => ({
  mockGetBySlug: vi.fn(),
  mockGetPublicConfig: vi.fn(),
  mockGetPublic: vi.fn(),
}));

vi.mock("../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: vi.fn(() => ({
    venues: { getBySlug: mockGetBySlug, getPublicConfig: mockGetPublicConfig },
    menus: { getPublic: mockGetPublic },
  })),
}));

import { PublicMenuPage } from "./PublicMenuPage.js";
import { connectionLost, notFoundError } from "../test/api-errors.js";

const venue = { id: "v1", name: "The Grand Table", slug: "grand", currencyCode: "USD" };

function menu(currencyCode: string) {
  return {
    id: "m1",
    name: "Dinner",
    slug: "dinner",
    description: "Evening plates",
    displayOrder: 0,
    currencyCode,
    sections: [
      {
        id: "s2",
        name: "Mains",
        displayOrder: 1,
        items: [
          {
            id: "i3",
            name: "Steak",
            description: "Dry aged",
            priceCents: 3250,
            status: "AVAILABLE",
            displayOrder: 0,
          },
        ],
      },
      {
        id: "s1",
        name: "Starters",
        displayOrder: 0,
        items: [
          {
            id: "i2",
            name: "Soup",
            description: null,
            priceCents: 900,
            status: "SOLD_OUT",
            displayOrder: 1,
          },
          {
            id: "i1",
            name: "Bread",
            description: "Warm",
            priceCents: 450,
            status: "AVAILABLE",
            displayOrder: 0,
          },
        ],
      },
    ],
  };
}

function BookRouteSpy() {
  const location = useLocation();
  return (
    <div data-testid="book-route">
      {location.pathname}
      {location.search}
    </div>
  );
}

function renderPage(path = "/menu/grand/dinner") {
  // The app's own defaults turn focus rereads off (QueryProvider).
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="menu/:venueSlug/:menuSlug" element={<PublicMenuPage />} />
          <Route path="book/:venueSlug" element={<BookRouteSpy />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("PublicMenuPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetBySlug.mockResolvedValue(venue);
    mockGetPublicConfig.mockResolvedValue({
      name: venue.name,
      slug: venue.slug,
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
    });
  });

  it("rereads when the guest comes back, so a dish that sold out says so (#14989)", async () => {
    const dinner = menu("USD");
    mockGetPublic.mockResolvedValue(dinner);
    renderPage();
    await screen.findByText("Steak");
    expect(screen.getAllByText("Sold out")).toHaveLength(1);
    try {
      const [mains, starters] = dinner.sections;
      mockGetPublic.mockResolvedValue({
        ...dinner,
        sections: [
          { ...mains, items: mains?.items.map((item) => ({ ...item, status: "SOLD_OUT" })) },
          starters,
        ],
      });
      await act(async () => focusManager.setFocused(false));
      await act(async () => focusManager.setFocused(true));
      await waitFor(() => expect(screen.getAllByText("Sold out")).toHaveLength(2));
    } finally {
      cleanup();
      focusManager.setFocused(undefined);
    }
  });

  it("renders sections and items in display order", async () => {
    mockGetPublic.mockResolvedValue(menu("USD"));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Dinner" })).toBeTruthy();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(["Starters", "Mains"]);
    const names = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(names[0]).toContain("Bread");
    expect(names[1]).toContain("Soup");
    expect(names[2]).toContain("Steak");
    expect(mockGetPublic).toHaveBeenCalledWith("grand", "dinner");
  });

  it("gives the guest a course index that jumps to each section, in menu order", async () => {
    mockGetPublic.mockResolvedValue(menu("USD"));
    renderPage();
    const index = await screen.findByRole("navigation", { name: "Courses" });
    const links = within(index).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual(["Starters", "Mains"]);
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["#s-s1", "#s-s2"]);
    for (const link of links) {
      const target = document.getElementById(link.getAttribute("href")?.slice(1) ?? "");
      expect(target?.tagName).toBe("H2");
    }
  });

  it("leaves the course index out when there is only one course to jump to", async () => {
    const [mains] = menu("USD").sections;
    mockGetPublic.mockResolvedValue({ ...menu("USD"), sections: [mains] });
    renderPage();
    await screen.findByRole("heading", { level: 2, name: "Mains" });
    expect(screen.queryByRole("navigation", { name: "Courses" })).toBeNull();
  });

  it("formats prices in the venue currency (USD)", async () => {
    mockGetPublic.mockResolvedValue(menu("USD"));
    renderPage();
    expect(await screen.findByText("$32.50")).toBeTruthy();
    expect(screen.getByText("$4.50")).toBeTruthy();
  });

  it("formats prices in the venue currency (CAD)", async () => {
    mockGetPublic.mockResolvedValue(menu("CAD"));
    renderPage();
    expect(await screen.findByText("CA$32.50")).toBeTruthy();
  });

  it("marks sold-out items visibly with text a screen reader announces", async () => {
    mockGetPublic.mockResolvedValue(menu("USD"));
    renderPage();
    const badge = await screen.findByText("Sold out");
    expect(badge.getAttribute("aria-hidden")).not.toBe("true");
    expect(badge.closest("li")?.textContent).toContain("Soup");
    expect(screen.getAllByText("Sold out")).toHaveLength(1);
  });

  it("shows an empty state when the menu has no sections yet", async () => {
    mockGetPublic.mockResolvedValue({ ...menu("USD"), sections: [] });
    renderPage();
    expect(await screen.findByText("No items yet")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("hides a section whose items are all unavailable, instead of showing a blank heading", async () => {
    const withEmptySection = menu("USD");
    withEmptySection.sections.push({ id: "s3", name: "Desserts", displayOrder: 2, items: [] });
    mockGetPublic.mockResolvedValue(withEmptySection);
    renderPage();
    await screen.findByRole("heading", { level: 2, name: "Starters" });
    expect(screen.queryByRole("heading", { level: 2, name: "Desserts" })).toBeNull();
  });

  it("shows the empty-menu state when every section has no items left", async () => {
    mockGetPublic.mockResolvedValue({
      ...menu("USD"),
      sections: [{ id: "s3", name: "Desserts", displayOrder: 0, items: [] }],
    });
    renderPage();
    expect(await screen.findByText("No items yet")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows a not-found state, not a crash, for an unknown menu", async () => {
    mockGetPublic.mockRejectedValue(notFoundError("/public/v1/venues/grand/menus/x"));
    renderPage("/menu/grand/x");
    await waitFor(() => expect(screen.getByText("Menu not found")).toBeTruthy());
    expect(screen.queryByText(/public\/v1/)).toBeNull();
  });

  it("keeps a neutral tab title while the menu is still loading, not the not-found title", async () => {
    mockGetPublic.mockReturnValue(new Promise(() => {}));
    renderPage();
    await screen.findByText("Loading menu...");
    expect(document.title).toBe("Loading menu...");
  });

  it("gives the loading state an h1 too, so the page never goes without a top-level heading", async () => {
    mockGetPublic.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Loading menu..." })).toBeTruthy();
  });

  it("sets the not-found tab title only once the fetch actually fails", async () => {
    mockGetPublic.mockRejectedValue(notFoundError("/public/v1/venues/grand/menus/x"));
    renderPage("/menu/grand/x");
    await waitFor(() => expect(screen.getByText("Menu not found")).toBeTruthy());
    expect(document.title).toBe("Menu not found");
  });

  it("gives the not-found state an h1 so the page always has a top-level heading", async () => {
    mockGetPublic.mockRejectedValue(notFoundError());
    renderPage("/menu/grand/x");
    expect(await screen.findByRole("heading", { level: 1, name: "Menu not found" })).toBeTruthy();
  });

  it("drops a menu the venue has unpublished, and shows it again once it is back (#14991)", async () => {
    const comeBack = async () => {
      await act(async () => focusManager.setFocused(false));
      await act(async () => focusManager.setFocused(true));
    };
    mockGetPublic.mockResolvedValue(menu("USD"));
    renderPage();
    await screen.findByText("Steak");
    try {
      mockGetPublic.mockRejectedValue(connectionLost());
      await comeBack();
      expect(mockGetPublic).toHaveBeenCalledTimes(2);
      expect(screen.getByText("Steak")).toBeTruthy();

      mockGetPublic.mockRejectedValue(notFoundError());
      await comeBack();
      expect(await screen.findByText("Menu not found")).toBeTruthy();
      expect(screen.queryByText("Steak")).toBeNull();

      // A read that fails in passing does not bring the old menu back.
      mockGetPublic.mockRejectedValue(connectionLost());
      await comeBack();
      expect(mockGetPublic).toHaveBeenCalledTimes(4);
      expect(screen.queryByText("Steak")).toBeNull();

      mockGetPublic.mockResolvedValue(menu("USD"));
      await comeBack();
      expect(await screen.findByText("Steak")).toBeTruthy();
    } finally {
      cleanup();
      focusManager.setFocused(undefined);
    }
  });

  it("offers to try again after a lost connection, and never calls the menu missing (#14431)", async () => {
    mockGetBySlug.mockRejectedValueOnce(connectionLost());
    mockGetPublic.mockReturnValue(new Promise(() => {}));
    renderPage();
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText("Menu not found")).toBeNull();
    expect(document.title).not.toBe("Menu not found");
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
    expect(mockGetBySlug).toHaveBeenCalledTimes(2);
  });

  it("shows a not-found state for an unknown venue", async () => {
    mockGetBySlug.mockRejectedValue(notFoundError());
    mockGetPublic.mockRejectedValue(notFoundError());
    renderPage();
    await waitFor(() => expect(screen.getByText("Menu not found")).toBeTruthy());
  });

  it("wraps the menu page in VenueThemeScope when the venue has a theme (#12872)", async () => {
    mockGetPublic.mockResolvedValue(menu("USD"));
    mockGetPublicConfig.mockResolvedValue({
      name: venue.name,
      slug: venue.slug,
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
      theme: { accent: "#7a1f3d", accentHover: "#8c2a4a", source: "manual" },
    });
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Dinner" });
    await waitFor(() => {
      const main = screen.getByRole("main");
      expect((main.parentElement as HTMLElement).style.getPropertyValue("--rialto-accent")).toBe(
        "#7a1f3d"
      );
    });
  });

  it("shows Ask the venue pill only when guestBotEnabled is true (#12949)", async () => {
    mockGetPublic.mockResolvedValue(menu("USD"));
    mockGetPublicConfig.mockResolvedValue({
      name: venue.name,
      slug: venue.slug,
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: { guestBotEnabled: false },
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });
    const { unmount } = renderPage();
    await screen.findByRole("heading", { level: 1, name: "Dinner" });
    expect(screen.queryByRole("button", { name: "Ask the venue" })).not.toBeInTheDocument();
    unmount();

    mockGetPublicConfig.mockResolvedValue({
      name: venue.name,
      slug: venue.slug,
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: { guestBotEnabled: true },
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Dinner" });
    expect(await screen.findByRole("button", { name: "Ask the venue" })).toBeInTheDocument();
  });

  it("hides Ask the venue pill when legacy config omits guestBotEnabled and navigates on slot chip (#12949)", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: "We have 7:00 PM on the patio.",
            slotChips: [
              {
                date: "2026-12-25",
                timeSlot: "2026-12-25T19:00:00",
                partySize: 4,
                sectionId: "sec-patio",
                tableId: "tbl-9",
                label: "7:00 PM · Patio",
              },
            ],
            citations: [],
            allergenDisclaimer: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );
    try {
      mockGetPublic.mockResolvedValue(menu("USD"));
      mockGetPublicConfig.mockResolvedValue({
        name: venue.name,
        slug: venue.slug,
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
      });
      const { unmount } = renderPage();
      await screen.findByRole("heading", { level: 1, name: "Dinner" });
      expect(screen.queryByRole("button", { name: "Ask the venue" })).not.toBeInTheDocument();
      unmount();

      mockGetPublicConfig.mockResolvedValue({
        name: venue.name,
        slug: venue.slug,
        ianaTimezone: "America/New_York",
        currencyCode: "USD",
        operatingHours: null,
        settings: { guestBotEnabled: true },
        deposit: {
          enabled: false,
          depositType: null,
          amountCents: null,
          freeCancellationHours: null,
          lateCancellationFeePercent: null,
          noShowFeePercent: null,
        },
      });
      renderPage();
      await user.click(await screen.findByRole("button", { name: "Ask the venue" }));
      const input = await screen.findByPlaceholderText("Ask about tables or menu…");
      await user.type(input, "Patio for 4?");
      await user.click(screen.getByRole("button", { name: "Ask" }));
      await user.click(await screen.findByRole("button", { name: "7:00 PM · Patio · 4 guests" }));

      const route = await screen.findByTestId("book-route");
      expect(route.textContent).toBe(
        "/book/grand?date=2026-12-25&partySize=4&timeSlot=2026-12-25T19%3A00%3A00&sectionId=sec-patio&tableId=tbl-9"
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
