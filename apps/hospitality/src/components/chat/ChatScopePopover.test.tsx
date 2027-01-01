import { render, screen } from "@testing-library/react";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChatScopePopover } from "./ChatScopePopover.js";

const mutateAsync = vi.fn(() => Promise.resolve());
const createNote = vi.fn(() => Promise.resolve());

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "v1" }),
}));

const LEVELS = {
  reservations: "confirm",
  availability: "propose",
  menus: "observe",
  guests: "confirm",
  settings: "confirm",
};
interface LevelsQuery {
  data?: typeof LEVELS;
  isLoading?: boolean;
  error?: Error;
  refetch?: () => void;
}
const mockUseAgentAutonomy = vi.fn((): LevelsQuery => ({ data: LEVELS }));
vi.mock("../../hooks/useAgentAutonomy.js", () => ({
  useAgentAutonomy: () => mockUseAgentAutonomy(),
}));

interface NotesQuery {
  data?: { id: string; content: string }[];
  isLoading: boolean;
  error?: Error;
  refetch?: () => void;
}
const mockUseAgentMemoryNotes = vi.fn((): NotesQuery => ({
  data: [{ id: "m1", content: "Seat VIPs in booth 4" }],
  isLoading: false,
}));

vi.mock("../../hooks/useAgentMemory.js", () => ({
  useAgentMemoryNotes: () => mockUseAgentMemoryNotes(),
  useCreateAgentMemoryNote: () => ({ mutateAsync: createNote }),
  useDeleteAgentMemoryNote: () => ({
    mutateAsync,
    isPending: false,
  }),
}));

const renderPopover = (onOpenSettings = vi.fn()) =>
  render(
    <ToastProvider>
      <ChatScopePopover onOpenSettings={onOpenSettings} />
    </ToastProvider>
  );

describe("ChatScopePopover (#13632)", () => {
  it("offers to put a deleted note back (ADR-099)", async () => {
    renderPopover();
    await userEvent.click(screen.getByRole("button", { name: /remove|delete/i }));
    expect(await screen.findByText("Note deleted")).toBeInTheDocument();

    createNote.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(createNote).toHaveBeenCalledWith({ venueId: "v1", content: "Seat VIPs in booth 4" });
    expect(await screen.findByText("The note could not be put back")).toBeInTheDocument();
  });

  it("says the notes could not be loaded instead of that there are none (#14509)", async () => {
    const refetch = vi.fn();
    mockUseAgentMemoryNotes.mockReturnValueOnce({
      data: undefined,
      isLoading: false,
      error: new Error("offline"),
      refetch,
    });
    renderPopover();
    expect(screen.getByText("Couldn't load memory notes")).toBeInTheDocument();
    expect(screen.queryByText("No saved memory notes yet.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalled();
  });

  it("claims no level it could not read (#14707)", async () => {
    const refetch = vi.fn();
    mockUseAgentAutonomy.mockReturnValueOnce({ error: new TypeError("Failed to fetch"), refetch });
    renderPopover();

    expect(screen.queryByText("Confirm")).toBeNull();
    expect(screen.getByText(/Couldn't load/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("says so when a note could not be deleted (#14694)", async () => {
    mutateAsync.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderPopover();

    await userEvent.click(screen.getAllByRole("button", { name: /remove|delete/i })[0]!);

    expect(await screen.findByRole("alert")).toHaveTextContent(/Can't reach/);
  });

  it("does not show the empty-notes message while memory notes are still loading", () => {
    mockUseAgentMemoryNotes.mockReturnValueOnce({ data: [], isLoading: true });

    renderPopover();

    expect(screen.queryByText("No saved memory notes yet.")).toBeNull();
  });

  it("shows live autonomy modes, venue memory notes, inline delete, and deep links", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();

    renderPopover(onOpenSettings);

    expect(screen.getByText("Autonomy modes")).toBeInTheDocument();
    expect(screen.getByText("Seat VIPs in booth 4")).toBeInTheDocument();

    const manageButtons = screen.getAllByRole("button", { name: "Manage" });
    await user.click(manageButtons[0]!);
    expect(onOpenSettings).toHaveBeenCalledWith("#chat-autonomy");

    await user.click(manageButtons[1]!);
    expect(onOpenSettings).toHaveBeenCalledWith("#chat-memory");

    await user.click(
      screen.getByRole("button", { name: "Delete memory note: Seat VIPs in booth 4" })
    );
    expect(mutateAsync).toHaveBeenCalledWith({ venueId: "v1", id: "m1" });
  });
});
