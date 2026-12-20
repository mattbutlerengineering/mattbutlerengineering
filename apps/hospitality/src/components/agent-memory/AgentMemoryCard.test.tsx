import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentMemoryNote } from "@mbe/api-client";
import { AgentMemoryCard } from "./AgentMemoryCard.js";

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "venue-1" }),
}));

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({
    agentMemory: {
      list: mockList,
      create: mockCreate,
      update: mockUpdate,
      delete: mockDelete,
    },
  }),
}));

const NOTE: AgentMemoryNote = {
  id: "mem_1",
  venueId: "venue-1",
  content: "Seat VIPs on the patio",
  createdAt: "2026-12-19T18:00:00.000Z",
  updatedAt: "2026-12-19T18:00:00.000Z",
};

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AgentMemoryCard />
    </QueryClientProvider>
  );
}

describe("AgentMemoryCard (#12055)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists, adds, edits, and deletes memory notes with confirmation", async () => {
    mockList.mockResolvedValue([NOTE]);
    mockCreate.mockResolvedValue({ ...NOTE, id: "mem_2", content: "Hold booth 4" });
    mockUpdate.mockResolvedValue({ ...NOTE, content: "Seat VIPs at booth 4" });
    mockDelete.mockResolvedValue(undefined);

    renderCard();

    expect(await screen.findByText("Seat VIPs on the patio")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/add a memory note/i), {
      target: { value: "Hold booth 4" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));
    await waitFor(() => {
      expect(mockCreate).toHaveBeenCalledWith("venue-1", "Hold booth 4");
    });

    fireEvent.click(screen.getByRole("button", { name: /^edit$/i }));
    fireEvent.change(screen.getByLabelText(/edit memory note/i), {
      target: { value: "Seat VIPs at booth 4" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith("venue-1", "mem_1", "Seat VIPs at booth 4");
    });

    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    const confirmButtons = screen.getAllByRole("button", { name: /^delete$/i });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);
    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith("venue-1", "mem_1");
    });
  });
});
