import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChatScopePopover } from "./ChatScopePopover.js";

const mutateAsync = vi.fn(() => Promise.resolve());

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({ selectedVenueId: "v1" }),
}));

vi.mock("../../hooks/useAgentAutonomy.js", () => ({
  useAgentAutonomy: () => ({
    data: {
      reservations: "confirm",
      availability: "propose",
      menus: "observe",
      guests: "confirm",
      settings: "confirm",
    },
  }),
}));

const mockUseAgentMemoryNotes = vi.fn(() => ({
  data: [{ id: "m1", content: "Seat VIPs in booth 4" }],
  isLoading: false,
}));

vi.mock("../../hooks/useAgentMemory.js", () => ({
  useAgentMemoryNotes: () => mockUseAgentMemoryNotes(),
  useDeleteAgentMemoryNote: () => ({
    mutateAsync,
    isPending: false,
  }),
}));

describe("ChatScopePopover (#13632)", () => {
  it("does not show the empty-notes message while memory notes are still loading", () => {
    mockUseAgentMemoryNotes.mockReturnValueOnce({ data: [], isLoading: true });

    render(<ChatScopePopover onOpenSettings={vi.fn()} />);

    expect(screen.queryByText("No saved memory notes yet.")).toBeNull();
  });

  it("shows live autonomy modes, venue memory notes, inline delete, and deep links", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();

    render(<ChatScopePopover onOpenSettings={onOpenSettings} />);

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
