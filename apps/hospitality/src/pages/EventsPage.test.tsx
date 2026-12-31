import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import type {
  EventPipelineSummary,
  EventRequestList,
  EventRequestSummary,
} from "@mbe/types/schemas";

const useEventRequests = vi.hoisted(() => vi.fn());
const useEventPipeline = vi.hoisted(() => vi.fn());
const createRequest = vi.hoisted(() => vi.fn());
const currentVenue = vi.hoisted(() => ({ id: "venue-1" }));

vi.mock("../hooks/useEventRequests.js", () => ({
  useEventRequests,
  useEventPipeline,
  useCreateEventRequest: () => ({ mutateAsync: createRequest, isPending: false }),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenueId: currentVenue.id,
    selectedVenue: { id: "venue-1", ianaTimezone: "America/New_York", currencyCode: "USD" },
  }),
}));
vi.mock("../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { ianaTimezone: "America/New_York", currencyCode: "USD" },
  }),
}));

import { EventsPage } from "./EventsPage.js";

const request = (over: Partial<EventRequestSummary> = {}): EventRequestSummary => ({
  id: "evr-1",
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  guestPhone: null,
  partySize: 24,
  requestedDate: "2027-03-14",
  startTime: "18:00",
  endTime: "22:00",
  occasion: "Birthday",
  budgetBand: "1k_to_2_5k",
  notes: null,
  status: "NEW",
  createdAt: "2026-12-01T10:00:00.000Z",
  ...over,
});

const defaultPipeline: EventPipelineSummary = {
  newCount: 2,
  newRevenueCents: 350_000,
  proposedCount: 1,
  proposedRevenueCents: 240_000,
  acceptedCount: 1,
  acceptedRevenueCents: 500_000,
  totalRevenueCents: 1_090_000,
};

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
    useEventPipeline.mockReset();
    createRequest.mockReset();
    currentVenue.id = "venue-1";
    useEventPipeline.mockReturnValue({ data: defaultPipeline, isLoading: false, error: null });
  });

  it("lists each request with party size, date, time window, occasion and budget band, linking to its detail", () => {
    useEventRequests.mockReturnValue(result(page([request()])));
    renderPage();

    const link = screen.getByRole("link", { name: /Ada Lovelace/ });
    expect(link).toHaveAttribute("href", "/events/evr-1");
    expect(screen.getByText(/24/)).toBeInTheDocument();
    expect(screen.getByText(/March 14, 2027/)).toBeInTheDocument();
    expect(screen.getByText(/6:00 PM/)).toBeInTheDocument();
    expect(screen.getByText("Birthday")).toBeInTheDocument();
    expect(screen.getByText("1,000 to 2,500")).toBeInTheDocument();
  });

  it("shows pipeline revenue summary totals formatted via useVenueFormat", () => {
    useEventRequests.mockReturnValue(result(page([request()])));
    renderPage();

    const pipelineRegion = screen.getByRole("region", { name: "Events pipeline summary" });
    expect(pipelineRegion).toHaveTextContent("New (2)");
    expect(pipelineRegion).toHaveTextContent("$3,500.00");
    expect(pipelineRegion).toHaveTextContent("Proposed (1)");
    expect(pipelineRegion).toHaveTextContent("$2,400.00");
    expect(pipelineRegion).toHaveTextContent("Accepted (1)");
    expect(pipelineRegion).toHaveTextContent("$5,000.00");
    expect(pipelineRegion).toHaveTextContent("$10,900.00");
  });

  it("shows no amount for a stage that has no price yet", () => {
    useEventRequests.mockReturnValue(result(page([request()])));
    useEventPipeline.mockReturnValue({
      data: { ...defaultPipeline, newRevenueCents: 0 },
      isLoading: false,
      error: null,
    });
    renderPage();

    const pipelineRegion = screen.getByRole("region", { name: "Events pipeline summary" });
    expect(pipelineRegion).toHaveTextContent("New (2)");
    expect(pipelineRegion).not.toHaveTextContent("$0.00");
  });

  it("creates a new staff event inquiry from the + New Event Inquiry dialog", async () => {
    useEventRequests.mockReturnValue(result(page([])));
    createRequest.mockResolvedValueOnce(request());
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "+ New Event Inquiry" }));
    fireEvent.change(screen.getByLabelText(/^Guest/i), { target: { value: "Grace Hopper" } });
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: "grace@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Party size/i), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText(/^Requested date/i), {
      target: { value: "2099-06-20" },
    });
    fireEvent.change(screen.getByLabelText(/Start time/i), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText(/End time/i), { target: { value: "22:00" } });

    fireEvent.click(screen.getByRole("button", { name: "Add inquiry" }));

    await waitFor(() =>
      expect(createRequest).toHaveBeenCalledWith({
        venueId: "venue-1",
        body: expect.objectContaining({
          guestName: "Grace Hopper",
          guestEmail: "grace@example.com",
          partySize: 30,
          requestedDate: "2099-06-20",
          startTime: "18:00",
          endTime: "22:00",
        }),
      })
    );
  });

  it("says a past date has passed instead of adding the inquiry (#15363)", async () => {
    useEventRequests.mockReturnValue(result(page([])));
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "+ New Event Inquiry" }));
    fireEvent.change(screen.getByLabelText(/^Guest/i), { target: { value: "Grace Hopper" } });
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: "grace@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Requested date/i), {
      target: { value: "2020-06-20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add inquiry" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That date has passed.");
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("rejects a malformed email the server would also reject, instead of round-tripping to a server error", async () => {
    useEventRequests.mockReturnValue(result(page([])));
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "+ New Event Inquiry" }));
    fireEvent.change(screen.getByLabelText(/^Guest/i), { target: { value: "Grace Hopper" } });
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: "grace@" } });
    fireEvent.change(screen.getByLabelText(/^Party size/i), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText(/^Requested date/i), {
      target: { value: "2099-06-20" },
    });
    fireEvent.change(screen.getByLabelText(/Start time/i), { target: { value: "18:00" } });
    fireEvent.change(screen.getByLabelText(/End time/i), { target: { value: "22:00" } });

    fireEvent.click(screen.getByRole("button", { name: "Add inquiry" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a full email address, like name@example.com."
    );
    expect(createRequest).not.toHaveBeenCalled();
  });

  it("adds an inquiry for an event that ends at midnight (#14423)", async () => {
    useEventRequests.mockReturnValue(result(page([])));
    createRequest.mockResolvedValueOnce(request());
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "+ New Event Inquiry" }));
    fireEvent.change(screen.getByLabelText(/^Guest/i), { target: { value: "Grace Hopper" } });
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: "grace@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Party size/i), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText(/^Requested date/i), {
      target: { value: "2099-06-20" },
    });
    fireEvent.change(screen.getByLabelText(/Start time/i), { target: { value: "19:00" } });
    fireEvent.change(screen.getByLabelText(/End time/i), { target: { value: "00:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Add inquiry" }));

    await waitFor(() =>
      expect(createRequest).toHaveBeenCalledWith({
        venueId: "venue-1",
        body: expect.objectContaining({ startTime: "19:00", endTime: "00:00" }),
      })
    );
  });

  it("ignores synchronous double-taps on Add inquiry and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<EventRequestSummary>((_, reject) => {
      rejectFirst = reject;
    });
    useEventRequests.mockReturnValue(result(page([])));
    createRequest.mockImplementationOnce(() => firstAttempt).mockResolvedValueOnce(request());
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: "+ New Event Inquiry" }));
    fireEvent.change(screen.getByLabelText(/^Guest/i), { target: { value: "Grace Hopper" } });
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: "grace@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Party size/i), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText(/^Requested date/i), {
      target: { value: "2099-06-20" },
    });

    const submitBtn = screen.getByRole("button", { name: "Add inquiry" });
    act(() => {
      submitBtn.click();
      submitBtn.click();
    });

    expect(createRequest).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Network error"));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Add inquiry" }));
    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(2));
  });

  it("explains what a request is when there are none", () => {
    useEventRequests.mockReturnValue(result(page([])));
    renderPage();

    expect(screen.getByRole("heading", { name: "No event requests yet" })).toBeInTheDocument();
    expect(screen.getByText(/is a guest asking for a table/)).toBeInTheDocument();
  });

  it("says no request has the chosen status, not that there are none at all", () => {
    useEventRequests.mockReturnValue(result(page([])));
    renderPage();
    fireEvent.click(screen.getByRole("combobox", { name: "Status" }));
    fireEvent.click(screen.getByRole("option", { name: "Declined" }));
    expect(screen.getByText("No requests with this status")).toBeInTheDocument();
    expect(screen.queryByText("No event requests yet")).not.toBeInTheDocument();
  });

  it("goes back to the last page when the one on screen no longer exists", () => {
    useEventRequests.mockReturnValue(result(page([request()], 26)));
    renderPage();
    useEventRequests.mockImplementation(({ page: asked }: { page: number }) =>
      result(page(asked === 1 ? [request()] : [], 25))
    );
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
  });

  it("pages through hundreds of requests", () => {
    useEventRequests.mockReturnValue(result(page([request()], 120)));
    renderPage();

    expect(screen.getByText("Page 1 of 5")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(useEventRequests).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
  });

  it("starts at page 1 again when the venue changes", () => {
    useEventRequests.mockReturnValue(result(page([request()], 120)));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    currentVenue.id = "venue-2";
    // The venue mock is not React state: opening the dialog re-renders the page.
    fireEvent.click(screen.getByRole("button", { name: "+ New Event Inquiry" }));

    expect(useEventRequests).toHaveBeenLastCalledWith(
      expect.objectContaining({ venueId: "venue-2", page: 1 })
    );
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

  it("keeps the requests on screen when a refresh fails (#14664)", () => {
    useEventRequests.mockReturnValue(result(page([request()]), { error: new Error("boom") }));
    renderPage();
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ada Lovelace/ })).toBeInTheDocument();
  });

  it("shows a retry banner when the load fails", () => {
    const refetch = vi.fn();
    useEventRequests.mockReturnValue(result(undefined, { error: new Error("boom"), refetch }));
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(refetch).toHaveBeenCalled();
  });
});
