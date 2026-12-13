import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { EventRequestSummary } from "@mbe/types/schemas";
import { ApiClientError } from "@mbe/api-client";

const useEventRequest = vi.hoisted(() => vi.fn());
vi.mock("../hooks/useEventRequests.js", () => ({ useEventRequest }));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "venue-1" }),
}));

vi.mock("../components/events/ProposalBuilder.js", () => ({
  ProposalBuilder: () => <p>proposal-builder</p>,
}));

import { EventRequestDetailPage } from "./EventRequestDetailPage.js";

const request: EventRequestSummary = {
  id: "evr-1",
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  guestPhone: "+15550001111",
  partySize: 24,
  requestedDate: "2027-03-14",
  occasion: "Birthday",
  budgetBand: "1k_to_2_5k",
  notes: "Long table by the window",
  status: "NEW",
  createdAt: "2026-12-01T10:00:00.000Z",
};

function renderPage() {
  const router = createMemoryRouter(
    [
      { path: "/events", element: <p>inbox</p> },
      { path: "/events/:id", element: <EventRequestDetailPage /> },
    ],
    { initialEntries: ["/events/evr-1"] }
  );
  render(<RouterProvider router={router} />);
}

const loaded = (data: EventRequestSummary | null | undefined, over = {}) => ({
  data,
  isLoading: false,
  error: null,
  refetch: vi.fn(),
  ...over,
});

describe("EventRequestDetailPage", () => {
  beforeEach(() => useEventRequest.mockReset());

  it("shows everything the guest asked for and a way back to the inbox", () => {
    useEventRequest.mockReturnValue(loaded(request));
    renderPage();

    expect(screen.getByRole("heading", { name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(screen.getByText("+15550001111")).toBeInTheDocument();
    expect(screen.getByText("24")).toBeInTheDocument();
    expect(screen.getByText(/March 14, 2027/)).toBeInTheDocument();
    expect(screen.getByText("Birthday")).toBeInTheDocument();
    expect(screen.getByText("1,000 to 2,500")).toBeInTheDocument();
    expect(screen.getByText("Long table by the window")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All event requests" })).toHaveAttribute(
      "href",
      "/events"
    );
  });

  it("opens the proposal builder from Build proposal", async () => {
    useEventRequest.mockReturnValue(loaded(request));
    renderPage();
    expect(screen.queryByText("proposal-builder")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Build proposal" }));

    expect(screen.getByText("proposal-builder")).toBeInTheDocument();
  });

  it("says the request wasn't found for a 404", () => {
    const notFound = new ApiClientError(
      { type: "about:blank", title: "Not Found", status: 404, detail: "Event request not found" },
      "GET",
      "/api/v1/event-requests/evr-1"
    );
    useEventRequest.mockReturnValue(loaded(undefined, { error: notFound }));
    renderPage();

    expect(screen.getByText("This event request wasn't found.")).toBeInTheDocument();
  });
});
