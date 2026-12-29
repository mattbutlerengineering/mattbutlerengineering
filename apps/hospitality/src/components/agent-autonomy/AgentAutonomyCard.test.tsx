import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentAutonomySettings } from "@mbe/api-client";
import { AgentAutonomyCard } from "./AgentAutonomyCard.js";

const mockGet = vi.fn();
const mockUpdate = vi.fn();

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "venue-1" }),
}));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({
    agentAutonomy: {
      get: mockGet,
      update: mockUpdate,
    },
  }),
}));

const SETTINGS: AgentAutonomySettings = {
  reservations: "confirm",
  availability: "confirm",
  menus: "propose",
  guests: "confirm",
  settings: "observe",
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AgentAutonomyCard />
    </QueryClientProvider>
  );
}

describe("AgentAutonomyCard (#12056)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders per-task autonomy tiers, updates a tier, and keeps Autonomous disabled", async () => {
    mockGet.mockResolvedValue(SETTINGS);
    mockUpdate.mockResolvedValue({ ...SETTINGS, reservations: "observe" });

    renderCard();

    const reservationsGroup = await screen.findByRole("radiogroup", { name: "Reservations" });
    fireEvent.click(within(reservationsGroup).getByRole("radio", { name: "Observe" }));

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("venue-1", { reservations: "observe" });
    });

    const autonomousButtons = screen.getAllByRole("button", { name: "Autonomous" });
    expect(autonomousButtons).toHaveLength(5);
    for (const btn of autonomousButtons) {
      expect(btn).toBeDisabled();
    }
  });

  it("claims no level it has not read, and reads again on Retry (#14707)", async () => {
    mockGet.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderCard();
    expect(screen.queryByRole("radio")).toBeNull();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Couldn't load/);
    expect(screen.queryByRole("radio")).toBeNull();

    mockGet.mockResolvedValue(SETTINGS);
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    const settingsGroup = await screen.findByRole("radiogroup", { name: "Venue settings" });
    expect(within(settingsGroup).getByRole("radio", { name: "Observe" })).toBeChecked();
  });
});
