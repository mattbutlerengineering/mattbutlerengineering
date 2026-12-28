import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AgentMemoryNote } from "@mbe/api-client";
import { AgentMemoryCard } from "./AgentMemoryCard.js";

const mockList = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

let currentVenueId = "venue-1";

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: currentVenueId }),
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
    currentVenueId = "venue-1";
  });

  it("says the notes could not be loaded instead of that there are none (#14509)", async () => {
    mockList.mockRejectedValueOnce(new Error("offline")).mockResolvedValue([NOTE]);
    renderCard();
    expect(await screen.findByText("Couldn't load memory notes")).toBeInTheDocument();
    expect(screen.queryByText("No saved memory notes yet.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Seat VIPs on the patio")).toBeInTheDocument();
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

  it("ignores synchronous double-click while adding a memory note", async () => {
    const resolvers: Array<(value: AgentMemoryNote) => void> = [];
    mockList.mockResolvedValue([]);
    mockCreate.mockImplementation(
      () =>
        new Promise<AgentMemoryNote>((resolve) => {
          resolvers.push(resolve);
        })
    );

    renderCard();

    const input = await screen.findByLabelText(/add a memory note/i);
    fireEvent.change(input, { target: { value: "Hold booth 4" } });
    const saveBtn = screen.getByRole("button", { name: /save note/i });
    act(() => {
      saveBtn.click();
      saveBtn.click();
    });

    await waitFor(() => expect(mockCreate.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(mockCreate).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!({ ...NOTE, id: "mem_2", content: "Hold booth 4" });
    });
    await waitFor(() => expect(screen.getByLabelText(/add a memory note/i)).toHaveValue(""));

    fireEvent.change(screen.getByLabelText(/add a memory note/i), {
      target: { value: "Hold booth 5" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save note/i }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
  });

  it("ignores synchronous double-click while confirming note deletion", async () => {
    const resolvers: Array<() => void> = [];
    mockList.mockResolvedValue([NOTE]);
    mockDelete.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        })
    );

    renderCard();
    expect(await screen.findByText(NOTE.content)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    const btns = screen.getAllByRole("button", { name: /^delete$/i });
    const confirmBtn = btns[btns.length - 1]!;
    act(() => {
      confirmBtn.click();
      confirmBtn.click();
    });

    await waitFor(() => expect(mockDelete.mock.calls.length).toBeGreaterThanOrEqual(1));
    await Promise.resolve();
    await Promise.resolve();
    expect(mockDelete).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!();
    });

    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    const nextBtns = screen.getAllByRole("button", { name: /^delete$/i });
    fireEvent.click(nextBtns[nextBtns.length - 1]!);
    await waitFor(() => expect(mockDelete).toHaveBeenCalledTimes(2));
  });

  it("does not show the empty-notes message while notes are still loading", async () => {
    mockList.mockReturnValue(new Promise<AgentMemoryNote[]>(() => undefined));

    renderCard();

    expect(screen.queryByText("No saved memory notes yet.")).toBeNull();
  });

  it("resets draft and edit state when the selected venue changes", async () => {
    mockList.mockResolvedValue([NOTE]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <AgentMemoryCard />
      </QueryClientProvider>
    );

    expect(await screen.findByText(NOTE.content)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/add a memory note/i), {
      target: { value: "Venue 1 draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^edit$/i }));
    expect(screen.getByLabelText(/edit memory note/i)).toBeInTheDocument();

    currentVenueId = "venue-2";
    rerender(
      <QueryClientProvider client={qc}>
        <AgentMemoryCard />
      </QueryClientProvider>
    );

    expect(screen.getByLabelText(/add a memory note/i)).toHaveValue("");
    expect(screen.queryByLabelText(/edit memory note/i)).toBeNull();
  });
});
