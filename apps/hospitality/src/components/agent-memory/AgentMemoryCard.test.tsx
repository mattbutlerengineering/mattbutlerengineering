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

  it("keeps what is typed in a note while an earlier save is running", async () => {
    mockList.mockResolvedValue([NOTE, { ...NOTE, id: "mem_2", content: "Bar opens at 4" }]);
    let finish = (_note: AgentMemoryNote) => {};
    mockUpdate.mockReturnValueOnce(
      new Promise<AgentMemoryNote>((resolve) => {
        finish = resolve;
      })
    );
    renderCard();
    fireEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Edit memory note"), {
      target: { value: "Bar opens at 5" },
    });
    const reads = mockList.mock.calls.length;
    finish(NOTE);
    await waitFor(() => expect(mockList.mock.calls.length).toBeGreaterThan(reads));

    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(screen.getByLabelText("Edit memory note")).toHaveValue("Bar opens at 5");
  });

  it("keeps what is typed while a new note is being added", async () => {
    mockList.mockResolvedValue([]);
    let finish = (_note: AgentMemoryNote) => {};
    mockCreate.mockReturnValueOnce(
      new Promise<AgentMemoryNote>((resolve) => {
        finish = resolve;
      })
    );
    renderCard();
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "Patio closes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    fireEvent.change(field, { target: { value: "Patio closes at 10" } });
    finish(NOTE);

    await waitFor(() => expect(screen.getByRole("button", { name: "Save note" })).toBeEnabled());
    expect(field).toHaveValue("Patio closes at 10");
  });

  it("does not show a save that fails after the venue switch", async () => {
    mockList.mockResolvedValue([]);
    let fail = (_error: Error) => {};
    mockCreate.mockReturnValueOnce(
      new Promise<AgentMemoryNote>((_resolve, reject) => {
        fail = reject;
      })
    );
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const card = () => (
      <QueryClientProvider client={qc}>
        <AgentMemoryCard />
      </QueryClientProvider>
    );
    const { rerender } = render(card());
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Patio closes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalled());
    currentVenueId = "venue-2";
    rerender(card());
    await act(async () => fail(new Error("offline")));

    expect(screen.queryByRole("alert")).toBeNull();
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
