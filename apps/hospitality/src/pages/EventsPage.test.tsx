import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { EventRequestList, EventRequestSummary } from "@mbe/types/schemas";

const useEventRequests = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useEventRequests.js", () => ({ useEventRequests }));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "venue-1" }),
}));

import { EventsPage } from "./EventsPage.js";

const request = (over: Partial<EventRequestSummary> = {}): EventRequestSummary => ({
  id: "evr-1",
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  guestPhone: null,
  partySize: 24,
  requestedDate: "2027-03-14",
  occasion: "Birthday",
  budgetBand: "1k_to_2_5k",
  notes: null,
  status: "NEW",
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

function page(data: EventRequestSummary[], total = data.length): EventRequestList {
  return { data, meta: { page: 1, pageSize: 25, total } };
}

function result(data: EventRequestList | undefined, over: Record<string, unknown> = {}) {
  return { data, isLoading: false, error: null, refetch: vi.fn(), ...over };
}

function renderPage() {
  const router = createMemoryRouter(
    [
      { path: "/events", element: <EventsPage /> },
      { path: "/events/:id", element: <p>detail page</p> },
    ],
    { initialEntries: ["/events"] }
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("EventsPage", () => {
  beforeEach(() => {
    // jsdom has no scrollIntoView; the Select listbox calls it when it opens.
    Element.prototype.scrollIntoView = vi.fn();
    useEventRequests.mockReset();
  });

  it("lists each request with party size, date, occasion and budget band, linking to its detail", () => {
    useEventRequests.mockReturnValue(result(page([request()])));
    renderPage();

    const link = screen.getByRole("link", { name: /Ada Lovelace/ });
    expect(link).toHaveAttribute("href", "/events/evr-1");
    expect(screen.getByText(/24/)).toBeInTheDocument();
    expect(screen.getByText(/March 14, 2027/)).toBeInTheDocument();
    expect(screen.getByText("Birthday")).toBeInTheDocument();
    expect(screen.getByText("1,000 to 2,500")).toBeInTheDocument();
  });

  it("explains what a request is when there are none", () => {
    useEventRequests.mockReturnValue(result(page([])));
    renderPage();

    expect(screen.getByRole("heading", { name: "No event requests yet" })).toBeInTheDocument();
    expect(screen.getByText(/is a guest asking for a table/)).toBeInTheDocument();
  });

  it("pages through hundreds of requests", () => {
    useEventRequests.mockReturnValue(result(page([request()], 120)));
    renderPage();

    expect(screen.getByText("Page 1 of 5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(useEventRequests).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
  });

  it("filters by status", () => {
    useEventRequests.mockReturnValue(result(page([request()])));
    renderPage();

    fireEvent.click(screen.getByRole("combobox", { name: "Status" }));
    fireEvent.click(screen.getByRole("option", { name: "New" }));

    expect(useEventRequests).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "NEW", page: 1 })
    );
  });

  it("shows a retry banner when the load fails", () => {
    const refetch = vi.fn();
    useEventRequests.mockReturnValue(result(undefined, { error: new Error("boom"), refetch }));
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(refetch).toHaveBeenCalled();
  });
});
