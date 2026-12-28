import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ChatHandoff } from "@mbe/api-client";
import { OpenHandoffsBanner, OpenHandoffsIndicator } from "./OpenHandoffsBanner.js";

const mockList = vi.fn();
const mockClaim = vi.fn();
const mockResolve = vi.fn();
const mockGetTeam = vi.fn();

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "venue-1" }),
}));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({
    chatHandoffs: {
      list: mockList,
      claim: mockClaim,
      resolve: mockResolve,
    },
    venueTeam: {
      get: mockGetTeam,
    },
  }),
}));

const HANDOFF: ChatHandoff = {
  id: "ho_1",
  venueId: "venue-1",
  fromUserId: "u1",
  toUserId: "u2",
  toLabel: "Sam",
  reason: "Shift handoff",
  summary: "VIP table 14 late arrival",
  suggestedNextStep: "Hold table until 8pm",
  note: "Confirm wine pairing",
  pendingActions: [],
  status: "open",
  claimedByUserId: null,
  createdAt: "2026-12-19T20:00:00.000Z",
  updatedAt: "2026-12-19T20:00:00.000Z",
};

function renderBanner() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/chat"]}>
        <OpenHandoffsBanner />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function renderIndicator(initialPath: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialPath]}>
        <OpenHandoffsIndicator />
        <Routes>
          <Route path="/host" element={<div>Host Stand</div>} />
          <Route path="/timeline" element={<div>Timeline</div>} />
          <Route path="/briefing" element={<div>Briefing</div>} />
          <Route path="/chat" element={<div>Chat Page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("OpenHandoffsBanner (#12606, #12857, #12942)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTeam.mockResolvedValue({
      members: [],
      hostEmergencyClose: false,
      viewerRole: "manager",
      viewerCanChangeOwners: true,
    });
  });

  it("displays open shift handoffs and lets staff claim or resolve them", async () => {
    mockList.mockResolvedValue([HANDOFF]);
    mockClaim.mockResolvedValue({ ...HANDOFF, status: "claimed" });
    mockResolve.mockResolvedValue({ ...HANDOFF, status: "resolved" });

    renderBanner();

    expect(
      await screen.findByText("Confirm wine pairing", undefined, { timeout: 5000 })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /claim/i }));
    await waitFor(() => {
      expect(mockClaim).toHaveBeenCalledWith("venue-1", "ho_1");
    });

    fireEvent.click(screen.getByRole("button", { name: /resolve/i }));
    await waitFor(() => {
      expect(mockResolve).toHaveBeenCalledWith("venue-1", "ho_1");
    });
  });

  it.each([
    ["claim", mockClaim],
    ["resolve", mockResolve],
  ])("says so when %s fails", async (action, mutation) => {
    mockList.mockResolvedValue([HANDOFF]);
    mutation.mockRejectedValue(new Error("boom"));
    renderBanner();

    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(action, "i") }, { timeout: 5000 })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(/update the handoff/i);
  });

  it("never displays raw auth0 ids stored in legacy toLabel", async () => {
    mockList.mockResolvedValue([{ ...HANDOFF, toLabel: "auth0|legacy-123 (host)" }]);
    renderBanner();
    expect(await screen.findByText("Open shift queue")).toBeInTheDocument();
    expect(screen.queryByText(/auth0\|/i)).not.toBeInTheDocument();
  });
});

describe("OpenHandoffsIndicator (#12942)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTeam.mockResolvedValue({
      members: [],
      hostEmergencyClose: false,
      viewerRole: "manager",
      viewerCanChangeOwners: true,
    });
  });

  it("shows a handoff sent while the screen was already open (#14616)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockList.mockResolvedValueOnce([]).mockResolvedValue([HANDOFF]);
      renderIndicator("/host");
      await waitFor(() => expect(mockList).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId("open-handoffs-indicator")).not.toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
      expect(await screen.findByTestId("open-handoffs-indicator")).toHaveTextContent(/Sam/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts a handoff nobody has claimed ahead of a newer claimed one (#14616)", async () => {
    mockList.mockResolvedValue([
      { ...HANDOFF, id: "ho_2", toLabel: "Alex", status: "claimed" },
      HANDOFF,
    ]);
    renderIndicator("/host");
    expect(await screen.findByTestId("open-handoffs-indicator")).toHaveTextContent(/Sam/);
    expect(screen.getByRole("button", { name: /claim/i })).toBeVisible();
  });

  it.each(["/host", "/timeline", "/briefing"])(
    "surfaces compact open handoff indicator on %s with Claim and Open chat actions",
    async (route) => {
      mockList.mockResolvedValue([HANDOFF]);
      mockClaim.mockResolvedValue({ ...HANDOFF, status: "claimed" });

      renderIndicator(route);

      const indicator = await screen.findByTestId("open-handoffs-indicator");
      expect(indicator).toHaveTextContent(/1 shift handoff/i);
      expect(indicator).toHaveTextContent(/Sam: Confirm wine pairing/);

      fireEvent.click(screen.getByRole("button", { name: /claim/i }));
      await waitFor(() => {
        expect(mockClaim).toHaveBeenCalledWith("venue-1", "ho_1");
      });

      fireEvent.click(screen.getByRole("button", { name: /open chat/i }));
      expect(await screen.findByText("Chat Page")).toBeInTheDocument();
    }
  );

  it("says so when a claim from the indicator fails", async () => {
    mockList.mockResolvedValue([HANDOFF]);
    mockClaim.mockRejectedValue(new Error("boom"));
    renderIndicator("/host");

    fireEvent.click(await screen.findByRole("button", { name: /claim/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/update the handoff/i);
  });

  it("does not duplicate on /chat where OpenHandoffsBanner already mounts", async () => {
    mockList.mockResolvedValue([HANDOFF]);
    renderIndicator("/chat");
    expect(screen.getByText("Chat Page")).toBeInTheDocument();
    expect(screen.queryByTestId("open-handoffs-indicator")).not.toBeInTheDocument();
    expect(mockList).not.toHaveBeenCalled();
  });
});
