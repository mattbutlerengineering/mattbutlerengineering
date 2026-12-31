import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ getEndOfServiceSummary: vi.fn() }));
const recoveryApi = vi.hoisted(() => ({ list: vi.fn() }));
const timeUpgradesApi = vi.hoisted(() => ({
  getReport: vi.fn().mockResolvedValue({
    venueId: "v1",
    from: "2026-11-20",
    to: "2026-11-20",
    timeUpgradeMode: "DISABLED",
    preferredTimeMatches: {
      moved: 0,
      observedMatch: 0,
      observedNoMatch: 0,
      noMatch: 0,
      stale: 0,
      skippedRecursion: 0,
    },
    directFills: 0,
    subsequentReservations: 0,
    completedCovers: { total: 0, upgraded: 0, direct: 0, subsequent: 0 },
    authorizations: { active: 0, consumed: 0, withdrawn: 0, expired: 0 },
    notifications: { pending: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 },
    byServiceDate: [],
  }),
}));

vi.mock("../hooks/useApiClient.js", () => ({
  useApiClient: vi.fn(() => ({
    reservations: api,
    timeUpgrades: timeUpgradesApi,
    recoveryCases: recoveryApi,
  })),
}));
vi.mock("../contexts/VenueContext.js", () => ({
  useVenue: vi.fn(() => ({
    selectedVenueId: "v1",
    selectedVenue: { id: "v1", ianaTimezone: "America/Toronto", currencyCode: "CAD" },
  })),
}));
const lastDay = vi.hoisted(() => ({
  value: { date: "2026-11-20", status: "ready" } as { date: string | null; status: string },
}));
vi.mock("../hooks/useLastServiceDate.js", () => ({
  useLastServiceDate: vi.fn(() => lastDay.value),
}));

vi.mock("@mattbutlerengineering/rialto", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PaperReceipt: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="paper-receipt">{children}</div>
  ),
}));

import { NightSummaryPage } from "./NightSummaryPage.js";
import { makeRecoveryCase } from "../components/recovery/recovery-fixtures.js";

const summary = (over: Record<string, unknown> = {}) => ({
  date: "2026-11-20",
  venueId: "v1",
  covers: 84,
  tableTurns: 31,
  noShows: 2,
  turnedAway: null,
  averageRating: null,
  ...over,
});

function renderPage(path = "/night") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <NightSummaryPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...view, queryClient };
}

describe("NightSummaryPage", () => {
  beforeEach(() => {
    api.getEndOfServiceSummary.mockReset();
    lastDay.value = { date: "2026-11-20", status: "ready" };
    api.getEndOfServiceSummary.mockResolvedValue(summary());
    recoveryApi.list.mockReset();
    recoveryApi.list.mockResolvedValue([]);
  });

  it("shows average guest rating and open recovery cases without guest details", async () => {
    const base = makeRecoveryCase();
    const withRating = (id: string, rating: number, status: "OPEN" | "RESOLVED") =>
      makeRecoveryCase({
        id,
        status,
        evidenceSnapshot: {
          ...base.evidenceSnapshot,
          feedback: {
            id: `fb_${id}`,
            rating,
            tags: [],
            comment: "Private comment",
            submittedAt: "2026-11-20T22:00:00Z",
          },
        },
      });
    recoveryApi.list.mockResolvedValue([
      withRating("a", 2, "OPEN"),
      withRating("b", 3, "RESOLVED"),
    ]);
    // 4 and 5 star replies open no case, so only the server sees every rating (#14308).
    api.getEndOfServiceSummary.mockResolvedValue(summary({ averageRating: 3.5 }));
    renderPage();

    const rating = await screen.findByRole("group", { name: "Average guest rating" });
    expect(rating).toHaveTextContent("3.5");
    expect(await screen.findByRole("group", { name: "Open recovery cases" })).toHaveTextContent(
      "1"
    );
    expect(screen.getByRole("link", { name: "Open the Recovery Desk" })).toHaveAttribute(
      "href",
      "/guests?tab=recovery"
    );
    expect(screen.queryByText("Private comment")).not.toBeInTheDocument();
    expect(recoveryApi.list).toHaveBeenCalledWith("v1");
  });

  it("shows the rating, and says so, when the recovery cases can't be read (#14829)", async () => {
    recoveryApi.list.mockRejectedValueOnce(new Error("down"));
    api.getEndOfServiceSummary.mockResolvedValue(summary({ averageRating: 3.5 }));
    renderPage();

    const rating = await screen.findByRole("group", { name: "Average guest rating" });
    expect(rating).toHaveTextContent("3.5");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load recovery cases.");
    expect(screen.queryByRole("group", { name: "Open recovery cases" })).toBeNull();

    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("group", { name: "Open recovery cases" })).toHaveTextContent(
      "0"
    );
  });

  it("shows a dash for the rating when no guest rated the night", async () => {
    renderPage();

    const rating = await screen.findByRole("group", { name: "Average guest rating" });
    expect(rating).toHaveTextContent("—");
    expect(await screen.findByRole("group", { name: "Open recovery cases" })).toHaveTextContent(
      "0"
    );
    expect(screen.queryByRole("link", { name: "Open the Recovery Desk" })).toBeNull();
  });

  it("shows covers, table turns and no-shows for the service date", async () => {
    renderPage();

    const covers = await screen.findByRole("group", { name: "Covers served" });
    expect(covers).toHaveTextContent("84");
    expect(screen.getByRole("group", { name: "Table turns" })).toHaveTextContent("31");
    expect(screen.getByRole("group", { name: "No-shows" })).toHaveTextContent("2");
    expect(api.getEndOfServiceSummary).toHaveBeenCalledWith({
      venueId: "v1",
      date: "2026-11-20",
    });
  });

  it("prints the figures on a paper receipt (#11298)", async () => {
    renderPage();
    const covers = await screen.findByRole("group", { name: "Covers served" });
    expect(screen.getByTestId("paper-receipt")).toContainElement(covers);
  });

  it("shows no dead tile for turned away while it is null", async () => {
    renderPage();
    await screen.findByRole("group", { name: "Covers served" });
    expect(screen.queryByRole("group", { name: "Turned away" })).not.toBeInTheDocument();
  });

  it("shows turned away once the server reports it", async () => {
    api.getEndOfServiceSummary.mockResolvedValue(summary({ turnedAway: 7 }));
    renderPage();
    expect(await screen.findByRole("group", { name: "Turned away" })).toHaveTextContent("7");
  });

  it("shows a quiet-night message when nothing happened", async () => {
    api.getEndOfServiceSummary.mockResolvedValue(summary({ covers: 0, tableTurns: 0, noShows: 0 }));
    renderPage();
    expect(await screen.findByText(/No seatings were completed/)).toBeInTheDocument();
  });

  it("shows a retryable error and recovers on retry", async () => {
    api.getEndOfServiceSummary.mockRejectedValueOnce(new Error("down"));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the night");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("group", { name: "Covers served" })).toHaveTextContent("84");
  });

  it("keeps the night's figures on screen when a refresh fails (#14664)", async () => {
    const { queryClient } = renderPage();
    await screen.findByRole("group", { name: "Covers served" });
    api.getEndOfServiceSummary.mockRejectedValue(new Error("down"));
    await act(() => queryClient.refetchQueries());

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the night");
    expect(screen.getByRole("group", { name: "Covers served" })).toHaveTextContent("84");
  });

  it("refetches for the new date when the date changes", async () => {
    renderPage();
    await screen.findByRole("group", { name: "Covers served" });

    api.getEndOfServiceSummary.mockResolvedValue(summary({ date: "2026-11-19", covers: 12 }));
    fireEvent.change(screen.getByLabelText("Service date"), { target: { value: "2026-11-19" } });

    await waitFor(() =>
      expect(api.getEndOfServiceSummary).toHaveBeenLastCalledWith({
        venueId: "v1",
        date: "2026-11-19",
      })
    );
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Covers served" })).toHaveTextContent("12")
    );
  });

  it("titles the figures with the service date", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: /Nov 20/ })).toBeInTheDocument();
  });

  it("waits for the service day before fetching, showing the skeleton", () => {
    lastDay.value = { date: null, status: "loading" };
    renderPage();
    expect(
      screen.getByText("Loading the night in numbers…").closest("[aria-busy]")
    ).toHaveAttribute("aria-busy", "true");
    expect(api.getEndOfServiceSummary).not.toHaveBeenCalled();
  });

  it("falls back to the device date only once the config read has failed, and says so", async () => {
    lastDay.value = { date: null, status: "error" };
    renderPage();
    await screen.findByRole("group", { name: "Covers served" });
    expect(api.getEndOfServiceSummary).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/couldn't read your hours/i)).toBeInTheDocument();
  });

  it("steps to the previous night and back, and cannot go past the last service day", async () => {
    renderPage();
    await screen.findByRole("group", { name: "Covers served" });
    expect(screen.getByRole("button", { name: "Next night" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Previous night" }));
    await waitFor(() =>
      expect(api.getEndOfServiceSummary).toHaveBeenLastCalledWith({
        venueId: "v1",
        date: "2026-11-19",
      })
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Next night" })).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Next night" }));
    await waitFor(() =>
      expect(api.getEndOfServiceSummary).toHaveBeenLastCalledWith({
        venueId: "v1",
        date: "2026-11-20",
      })
    );
  });

  // At 375 px a worded "Next night" wrapped onto its own row; icon-only steps
  // keep Previous, the date and Next on one row in every locale.
  it("steps by icon-only buttons so the toolbar stays on one row on a phone", async () => {
    renderPage();
    await screen.findByRole("group", { name: "Covers served" });
    for (const name of ["Previous night", "Next night"]) {
      const step = screen.getByRole("button", { name });
      expect(step.textContent?.trim()).toBe("");
      expect(step.querySelector("svg")).not.toBeNull();
    }
  });

  it("announces the loaded date on every date change", async () => {
    renderPage();
    await screen.findByRole("group", { name: "Covers served" });
    api.getEndOfServiceSummary.mockResolvedValue(summary({ date: "2026-11-19" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous night" }));
    expect(await screen.findByText(/Nov 19.* loaded\./)).toBeInTheDocument();
  });

  it("reads the date from ?date= when present", async () => {
    renderPage("/night?date=2026-11-18");
    await screen.findByRole("group", { name: "Covers served" });
    expect(api.getEndOfServiceSummary).toHaveBeenCalledWith({ venueId: "v1", date: "2026-11-18" });
  });

  it("renders direct covers, formatted deposit revenue, and channel breakdown when attribution is present (#12879)", async () => {
    api.getEndOfServiceSummary.mockResolvedValue(
      summary({
        attribution: {
          directCovers: 54,
          directDepositCents: 12500,
          totalDepositCents: 12500,
          bySource: [
            { source: "direct", covers: 40, reservations: 14, depositCents: 8000 },
            { source: "win_back", covers: 14, reservations: 5, depositCents: 4500 },
            { source: "staff", covers: 30, reservations: 12, depositCents: 0 },
          ],
        },
      })
    );

    renderPage();

    expect(
      await screen.findByRole("heading", { name: "Booking channels & direct revenue" })
    ).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Direct covers" })).toHaveTextContent("54");
    // Venue currency is CAD from mocked useVenue
    expect(screen.getByRole("group", { name: "Direct deposit revenue" })).toHaveTextContent(
      /125\.00/
    );
    expect(screen.getByText("Direct link")).toBeInTheDocument();
    expect(screen.getByText("Win-back")).toBeInTheDocument();
    expect(screen.getByText("Staff & walk-in")).toBeInTheDocument();
  });

  it("omits the channel attribution section when attribution has no attributed bookings (even if legacy deposits exist)", async () => {
    api.getEndOfServiceSummary.mockResolvedValue(
      summary({
        attribution: {
          directCovers: 0,
          directDepositCents: 0,
          totalDepositCents: 5000,
          bySource: [],
        },
      })
    );

    renderPage();
    await screen.findByRole("group", { name: "Covers served" });
    expect(
      screen.queryByRole("heading", { name: "Booking channels & direct revenue" })
    ).not.toBeInTheDocument();
  });
});
