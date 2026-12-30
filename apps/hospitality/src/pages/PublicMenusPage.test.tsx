import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";

const { mockGetBySlug, mockGetPublicConfig, mockListPublic, mockGetPublic } = vi.hoisted(() => ({
  mockGetBySlug: vi.fn(),
  mockGetPublicConfig: vi.fn(),
  mockListPublic: vi.fn(),
  mockGetPublic: vi.fn(),
}));

vi.mock("../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: vi.fn(() => ({
    venues: { getBySlug: mockGetBySlug, getPublicConfig: mockGetPublicConfig },
    menus: { listPublic: mockListPublic, getPublic: mockGetPublic },
  })),
}));

import { PublicMenusPage } from "./PublicMenusPage.js";
import { connectionLost, notFoundError } from "../test/api-errors.js";

const venue = { id: "v1", name: "The Grand Table", slug: "grand", currencyCode: "USD" };

function renderPage(path = "/menu/grand") {
  // The app's own defaults turn focus rereads off (QueryProvider).
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="menu/:venueSlug" element={<PublicMenusPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("PublicMenusPage", () => {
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

  it("lists the venue's active menus as links to each menu", async () => {
    mockListPublic.mockResolvedValue([
      { id: "m1", name: "Dinner", slug: "dinner", description: "Evening plates", displayOrder: 0 },
      { id: "m2", name: "Brunch", slug: "brunch", description: null, displayOrder: 1 },
    ]);
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "The Grand Table" })).toBeTruthy();
    const dinner = screen.getByRole("link", { name: /Dinner/ });
    expect(dinner.getAttribute("href")).toBe("/menu/grand/dinner");
    expect(screen.getByText("Evening plates")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Brunch/ }).getAttribute("href")).toBe(
      "/menu/grand/brunch"
    );
    expect(mockListPublic).toHaveBeenCalledWith("grand");
    expect(mockGetPublic).not.toHaveBeenCalled();
  });

  it("rereads the menu when the guest comes back (#14989)", async () => {
    const dinner = { id: "m1", name: "Dinner", slug: "dinner", description: null, displayOrder: 0 };
    const withSteak = (status: string) => ({
      ...dinner,
      currencyCode: "USD",
      sections: [
        {
          id: "s1",
          name: "Mains",
          displayOrder: 0,
          items: [
            {
              id: "i1",
              name: "Steak",
              description: null,
              priceCents: 3250,
              status,
              displayOrder: 0,
            },
          ],
        },
      ],
    });
    mockListPublic.mockResolvedValue([dinner]);
    mockGetPublic.mockResolvedValue(withSteak("AVAILABLE"));
    renderPage();
    await screen.findByText("Steak");
    expect(screen.queryByText("Sold out")).toBeNull();
    try {
      mockGetPublic.mockResolvedValue(withSteak("SOLD_OUT"));
      await act(async () => focusManager.setFocused(false));
      await act(async () => focusManager.setFocused(true));
      expect(await screen.findByText("Sold out")).toBeTruthy();
      expect(mockListPublic).toHaveBeenCalledTimes(2);
    } finally {
      cleanup();
      focusManager.setFocused(undefined);
    }
  });

  it("shows the only menu's sections and prices, instead of a card that hides them", async () => {
    mockListPublic.mockResolvedValue([
      {
        id: "m1",
        name: "Dinner",
        slug: "dinner",
        description: "Seasonal plates from the Demo Bistro kitchen.",
        displayOrder: 0,
      },
    ]);
    mockGetPublic.mockResolvedValue({
      id: "m1",
      name: "Dinner",
      slug: "dinner",
      description: "Seasonal plates from the Demo Bistro kitchen.",
      displayOrder: 0,
      currencyCode: "USD",
      sections: [
        {
          id: "s1",
          name: "Starters",
          displayOrder: 0,
          items: [
            {
              id: "i1",
              name: "Burrata & Heirloom Tomato",
              description: "Basil oil, grilled sourdough",
              priceCents: 1400,
              status: "AVAILABLE",
              displayOrder: 0,
            },
          ],
        },
      ],
    });
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Dinner" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Starters" })).toBeTruthy();
    expect(screen.getByText("Burrata & Heirloom Tomato")).toBeTruthy();
    expect(screen.getByText("$14.00")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Dinner/ })).toBeNull();
    expect(mockGetPublic).toHaveBeenCalledWith("grand", "dinner");
  });

  it("keeps showing a loading state until the single menu's items arrive", async () => {
    mockListPublic.mockResolvedValue([
      { id: "m1", name: "Dinner", slug: "dinner", description: "Evening plates", displayOrder: 0 },
    ]);
    mockGetPublic.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(await screen.findByText("Loading menu...")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Dinner/ })).toBeNull();
    expect(screen.queryByText("Evening plates")).toBeNull();
    expect(document.title).toBe("Loading menu...");
  });

  it("gives the loading state an h1 too, so the page never goes without a top-level heading", async () => {
    mockListPublic.mockResolvedValue([
      { id: "m1", name: "Dinner", slug: "dinner", description: "Evening plates", displayOrder: 0 },
    ]);
    mockGetPublic.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Loading menu..." })).toBeTruthy();
  });

  it("sets the not-found tab title only once the fetch actually fails", async () => {
    mockListPublic.mockResolvedValue([
      { id: "m1", name: "Dinner", slug: "dinner", description: "Evening plates", displayOrder: 0 },
    ]);
    mockGetPublic.mockRejectedValue(notFoundError("/public/v1/venues/grand/menus/dinner"));
    renderPage();
    await waitFor(() => expect(screen.getByText("Menu not found")).toBeTruthy());
    expect(document.title).toBe("Menu not found");
  });

  it("shows not-found, not the summary card, when the only menu's detail fails", async () => {
    mockListPublic.mockResolvedValue([
      { id: "m1", name: "Dinner", slug: "dinner", description: "Evening plates", displayOrder: 0 },
    ]);
    mockGetPublic.mockRejectedValue(notFoundError("/public/v1/venues/grand/menus/dinner"));
    renderPage();
    await waitFor(() => expect(screen.getByText("Menu not found")).toBeTruthy());
    expect(screen.queryByText(/public\/v1/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Dinner/ })).toBeNull();
  });

  it("shows an empty state when the venue has no active menus", async () => {
    mockListPublic.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText("No menus yet")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Dinner/ })).toBeNull();
  });

  it("offers to try again after a lost connection, and never calls the menu missing (#14431)", async () => {
    mockGetBySlug.mockRejectedValueOnce(connectionLost());
    renderPage();
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText("Menu not found")).toBeNull();
    expect(document.title).not.toBe("Menu not found");
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
    expect(mockGetBySlug).toHaveBeenCalledTimes(2);
  });

  it("shows a not-found state, not a crash, for an unknown venue", async () => {
    mockGetBySlug.mockRejectedValue(notFoundError("/api/v1/venues/by-slug/nope"));
    mockListPublic.mockRejectedValue(notFoundError());
    renderPage("/menu/grand");
    await waitFor(() => expect(screen.getByText("Menu not found")).toBeTruthy());
    expect(screen.queryByText(/by-slug/)).toBeNull();
  });

  it("titles the not-found state with the page's h1, since nothing else on it is a heading", async () => {
    mockGetBySlug.mockRejectedValue(notFoundError());
    mockListPublic.mockRejectedValue(notFoundError());
    renderPage("/menu/grand");
    expect(await screen.findByRole("heading", { level: 1, name: "Menu not found" })).toBeTruthy();
  });

  it("wraps the menus page in VenueThemeScope when the venue has a theme (#12872)", async () => {
    mockListPublic.mockResolvedValue([
      { id: "m1", name: "Dinner", slug: "dinner", description: "Evening plates", displayOrder: 0 },
      { id: "m2", name: "Brunch", slug: "brunch", description: null, displayOrder: 1 },
    ]);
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
    await screen.findByRole("heading", { level: 1, name: "The Grand Table" });
    await waitFor(() => {
      const main = screen.getByRole("main");
      expect((main.parentElement as HTMLElement).style.getPropertyValue("--rialto-accent")).toBe(
        "#7a1f3d"
      );
    });
  });

  it("shows Ask the venue pill when guestBotEnabled is true on both multi-menu and single-menu views", async () => {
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
    mockListPublic.mockResolvedValue([
      { id: "m1", name: "Dinner", slug: "dinner", description: "Evening plates", displayOrder: 0 },
      { id: "m2", name: "Brunch", slug: "brunch", description: null, displayOrder: 1 },
    ]);
    const { unmount } = renderPage();
    await screen.findByRole("heading", { level: 1, name: "The Grand Table" });
    expect(await screen.findByRole("button", { name: "Ask the venue" })).toBeInTheDocument();
    unmount();

    mockListPublic.mockResolvedValue([
      { id: "m1", name: "Dinner", slug: "dinner", description: "Evening plates", displayOrder: 0 },
    ]);
    mockGetPublic.mockResolvedValue({
      id: "m1",
      name: "Dinner",
      slug: "dinner",
      description: "Evening plates",
      displayOrder: 0,
      currencyCode: "USD",
      sections: [],
    });
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "Dinner" });
    expect(await screen.findByRole("button", { name: "Ask the venue" })).toBeInTheDocument();
  });
});
