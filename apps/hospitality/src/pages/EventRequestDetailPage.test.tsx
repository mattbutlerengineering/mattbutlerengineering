import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import type { EventProposalSummary, EventRequestSummary } from "@mbe/types/schemas";
import { ApiClientError } from "@mbe/api-client";

const useEventRequest = vi.hoisted(() => vi.fn());
const useEventProposals = vi.hoisted(() => vi.fn());
const declineRequest = vi.hoisted(() => vi.fn());
const reissueLink = vi.hoisted(() => vi.fn());

vi.mock("../hooks/useEventRequests.js", () => ({
  useEventRequest,
  useEventProposals,
  useDeclineEventRequest: () => ({ mutateAsync: declineRequest, isPending: false }),
  useReissueProposalLink: () => ({ mutateAsync: reissueLink, isPending: false }),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenueId: "venue-1",
    selectedVenue: { id: "venue-1", ianaTimezone: "America/New_York", currencyCode: "USD" },
  }),
}));
vi.mock("../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { ianaTimezone: "America/New_York", currencyCode: "USD" },
  }),
}));

vi.mock("../components/events/ProposalBuilder.js", () => ({
  ProposalBuilder: ({
    onProposalSaved,
    onProposalSent,
  }: {
    onProposalSaved?: (id: string) => void;
    onProposalSent?: (sent: { proposal: { id: string }; link: string }) => void;
  }) => (
    <>
      <p>proposal-builder</p>
      <button type="button" onClick={() => onProposalSaved?.("evp-1")}>
        stub-save
      </button>
      <button
        type="button"
        onClick={() =>
          onProposalSent?.({ proposal: { id: "evp-1" }, link: "https://x.test/p/new" })
        }
      >
        stub-send
      </button>
    </>
  ),
}));

import { RecordCrumbContext } from "../components/availability/record-crumb.js";
import { EventRequestDetailPage } from "./EventRequestDetailPage.js";

const request: EventRequestSummary = {
  id: "evr-1",
  guestName: "Ada Lovelace",
  guestEmail: "ada@example.com",
  guestPhone: "+15550001111",
  partySize: 24,
  requestedDate: "2027-03-14",
  startTime: "18:00",
  endTime: "22:00",
  occasion: "Birthday",
  budgetBand: "1k_to_2_5k",
  notes: "Long table by the window",
  status: "NEW",
  createdAt: "2026-12-01T10:00:00.000Z",
};

const sentProposal: EventProposalSummary = {
  id: "evp-1",
  requestId: "evr-1",
  tableIds: ["t1", "t2"],
  seatCount: 24,
  startTime: "18:00",
  endTime: "22:00",
  pricePerHeadCents: 9500,
  minimumSpendCents: 200_000,
  depositCents: 50_000,
  status: "SENT",
  declineNote: null,
  createdAt: "2026-12-02T10:00:00.000Z",
};

function renderPage(setLabel = vi.fn()) {
  const router = createMemoryRouter(
    [
      { path: "/events", element: <p>inbox</p> },
      { path: "/events/:id", element: <EventRequestDetailPage /> },
    ],
    { initialEntries: ["/events/evr-1"] }
  );
  render(
    <RecordCrumbContext.Provider value={{ label: null, setLabel }}>
      <RouterProvider router={router} />
    </RecordCrumbContext.Provider>
  );
  return router;
}

const loaded = (data: EventRequestSummary | null | undefined, over = {}) => ({
  data,
  isLoading: false,
  error: null,
  refetch: vi.fn(),
  ...over,
});

describe("EventRequestDetailPage", () => {
  beforeEach(() => {
    useEventRequest.mockReset();
    useEventProposals.mockReset();
    declineRequest.mockReset();
    reissueLink.mockReset();
    useEventProposals.mockReturnValue({ data: [], isLoading: false, error: null });
  });

  it("shows everything the guest asked for without a raw back link (breadcrumb handles navigation per ADR-046)", () => {
    useEventRequest.mockReturnValue(loaded(request));
    renderPage();

    expect(screen.getByRole("heading", { name: "Ada Lovelace" })).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(screen.getByText("+15550001111")).toBeInTheDocument();
    expect(screen.getByText("24")).toBeInTheDocument();
    expect(screen.getByText(/March 14, 2027/)).toBeInTheDocument();
    expect(screen.getByText(/6:00 PM/)).toBeInTheDocument();
    expect(screen.getByText("Birthday")).toBeInTheDocument();
    expect(screen.getByText("1,000 to 2,500")).toBeInTheDocument();
    expect(screen.getByText("Long table by the window")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "All event requests" })).not.toBeInTheDocument();
  });

  it("does not offer the builder until the existing proposals have loaded", () => {
    useEventRequest.mockReturnValue(loaded(request));
    useEventProposals.mockReturnValue({ data: undefined, isLoading: true, error: null });
    renderPage();

    expect(screen.getByRole("button", { name: "Build proposal" })).toBeDisabled();
  });

  it("says the proposals failed to load and offers a retry", async () => {
    const refetch = vi.fn();
    useEventRequest.mockReturnValue(loaded(request));
    useEventProposals.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error("boom"),
      refetch,
    });
    renderPage();

    expect(screen.getByRole("button", { name: "Build proposal" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
    expect(refetch).toHaveBeenCalled();
  });

  it("keeps an open proposal when a refresh fails (#14654)", async () => {
    const user = userEvent.setup();
    useEventRequest.mockReturnValue(loaded(request));
    useEventProposals.mockReturnValue(loaded([] as never));
    const router = renderPage();
    await user.click(screen.getByRole("button", { name: "Build proposal" }));

    const refetch = vi.fn();
    useEventRequest.mockReturnValue(loaded(request, { error: new Error("offline"), refetch }));
    await act(() => router.navigate("/events/evr-1?again"));

    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByText("proposal-builder")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("opens the proposal builder from Build proposal", async () => {
    useEventRequest.mockReturnValue(loaded(request));
    renderPage();
    expect(screen.queryByText("proposal-builder")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Build proposal" }));

    expect(screen.getByText("proposal-builder")).toBeInTheDocument();
  });

  it("displays existing proposals with status badge and lets staff explicitly generate a new shareable link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    useEventRequest.mockReturnValue(loaded({ ...request, status: "PROPOSED" }));
    useEventProposals.mockReturnValue({ data: [sentProposal], isLoading: false, error: null });
    reissueLink.mockResolvedValueOnce({
      proposal: sentProposal,
      link: "https://x.test/p/reissued-token",
    });

    renderPage();

    expect(screen.getByRole("heading", { name: "Proposals" })).toBeInTheDocument();
    expect(screen.getByText("Sent")).toBeInTheDocument();
    expect(screen.getByText(/\$95\.00 \/ guest/)).toBeInTheDocument();
    expect(screen.getByText(/\$500\.00 deposit/)).toBeInTheDocument();
    expect(
      screen.getByText("Generating a new link replaces the previous one.")
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Generate new link" }));

    await waitFor(() =>
      expect(reissueLink).toHaveBeenCalledWith({
        venueId: "venue-1",
        requestId: "evr-1",
        proposalId: "evp-1",
      })
    );
    expect(writeText).toHaveBeenCalledWith("https://x.test/p/reissued-token");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(
      screen.queryByText("Generating a new link replaces the previous one.")
    ).not.toBeInTheDocument();
  });

  it("forgets a cached link once a revision has revoked it", async () => {
    useEventRequest.mockReturnValue(loaded({ ...request, status: "PROPOSED" }));
    useEventProposals.mockReturnValue({ data: [sentProposal], isLoading: false, error: null });
    reissueLink.mockResolvedValueOnce({ proposal: sentProposal, link: "https://x.test/p/old" });
    renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Generate new link" }));
    await screen.findByRole("button", { name: "Copied" });

    await userEvent.click(screen.getByRole("button", { name: /(build|revise|edit).*proposal/i }));
    await userEvent.click(screen.getByRole("button", { name: "stub-save" }));

    expect(
      screen.getByText("Generating a new link replaces the previous one.")
    ).toBeInTheDocument();

    // The clipboard still holds the old link, so the new one must not read as copied.
    await userEvent.click(screen.getByRole("button", { name: "stub-send" }));
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });

  it("lets staff decline an open request via confirmation dialog", async () => {
    useEventRequest.mockReturnValue(loaded(request));
    declineRequest.mockResolvedValueOnce({ ...request, status: "DECLINED" });
    renderPage();

    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    await userEvent.click(screen.getByRole("button", { name: "Decline request" }));

    await waitFor(() =>
      expect(declineRequest).toHaveBeenCalledWith({ venueId: "venue-1", id: "evr-1" })
    );
  });

  it.each(["ACCEPTED", "DECLINED"] as const)(
    "hides Build proposal and Decline once request is %s",
    (status) => {
      useEventRequest.mockReturnValue(loaded({ ...request, status }));
      renderPage();

      expect(screen.queryByRole("button", { name: "Build proposal" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Decline" })).not.toBeInTheDocument();
    }
  );

  it("shows guest decline note on a declined proposal", () => {
    useEventRequest.mockReturnValue(loaded({ ...request, status: "DECLINED" }));
    useEventProposals.mockReturnValue({
      data: [{ ...sentProposal, status: "DECLINED", declineNote: "Need a later start time" }],
      isLoading: false,
      error: null,
    });
    renderPage();

    expect(screen.getByText(/Guest note: Need a later start time/)).toBeInTheDocument();
  });

  it("ignores rapid double-click on Generate new link while a reissue is in flight", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    let resolveReissue!: (value: { proposal: EventProposalSummary; link: string }) => void;
    reissueLink.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReissue = resolve;
        })
    );
    useEventRequest.mockReturnValue(loaded({ ...request, status: "PROPOSED" }));
    useEventProposals.mockReturnValue({ data: [sentProposal], isLoading: false, error: null });

    renderPage();

    const btn = screen.getByRole("button", { name: "Generate new link" });
    act(() => {
      btn.click();
      btn.click();
    });

    await waitFor(() => expect(reissueLink.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(reissueLink).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveReissue({
        proposal: sentProposal,
        link: "https://x.test/p/reissued-token",
      });
    });
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("ignores rapid double-click on Decline request while a decline is in flight", async () => {
    let resolveDecline!: (value: EventRequestSummary) => void;
    declineRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDecline = resolve;
        })
    );
    useEventRequest.mockReturnValue(loaded(request));
    renderPage();

    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    const confirmBtn = screen.getByRole("button", { name: "Decline request" });
    act(() => {
      confirmBtn.click();
      confirmBtn.click();
    });

    await waitFor(() => expect(declineRequest.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(declineRequest).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDecline({ ...request, status: "DECLINED" });
    });
    expect(screen.queryByRole("button", { name: "Decline request" })).not.toBeInTheDocument();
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

    // Deleted while open: the cached request must not keep naming the page (#15348).
    cleanup();
    const setLabel = vi.fn();
    useEventRequest.mockReturnValue(loaded(request, { error: notFound }));
    renderPage(setLabel);
    expect(setLabel).not.toHaveBeenCalled();

    cleanup();
    useEventRequest.mockReturnValue(loaded(request));
    renderPage(setLabel);
    expect(setLabel).toHaveBeenLastCalledWith(request.guestName);
  });
});
