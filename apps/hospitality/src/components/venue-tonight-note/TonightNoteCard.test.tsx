import { describe, it, expect, vi, beforeEach } from "vitest";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { Venue, VenueSettings } from "@mbe/types";

const mutateAsync = vi.fn();
const teamState = vi.hoisted(() => ({ value: null as unknown }));
const venueContext = vi.hoisted(() => ({ value: null as unknown }));

vi.mock("../../hooks/useVenues.js", () => ({ useUpdateVenue: () => ({ mutateAsync }) }));
vi.mock("../../hooks/useVenueTeam.js", () => ({ useVenueTeam: () => teamState.value }));
vi.mock("../../contexts/VenueContext.js", () => ({ useVenue: () => venueContext.value }));

import { TonightNoteCard } from "./TonightNoteCard.js";

function setVenue(settings: VenueSettings | null): void {
  const venue = { id: "venue-1", settings } as unknown as Venue;
  venueContext.value = { selectedVenueId: "venue-1", selectedVenue: venue };
}

function setTeam(isOwner: boolean): void {
  teamState.value = {
    data: {
      members: [{ userSub: "me", role: "manager", isViewer: true, isOwner }],
      viewerCanChangeOwners: isOwner,
    },
    isLoading: false,
  };
}

describe("TonightNoteCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mutateAsync.mockResolvedValue({ id: "venue-1" });
    setVenue({ maxPartySize: 12, tonightNote: "Park on Elm St" });
    setTeam(true);
  });

  it("renders nothing for a viewer who is not an owner", () => {
    setTeam(false);
    render(<TonightNoteCard />, { wrapper: ToastProvider });
    expect(screen.queryByLabelText("Tonight note")).toBeNull();
  });

  it("renders for a platform admin who has no membership row at this venue", () => {
    teamState.value = {
      data: { members: [], viewerCanChangeOwners: true },
      isLoading: false,
    };
    render(<TonightNoteCard />, { wrapper: ToastProvider });
    expect(screen.getByLabelText("Tonight note")).toBeInTheDocument();
  });

  it("seeds the field from the stored note", () => {
    render(<TonightNoteCard />, { wrapper: ToastProvider });
    expect(screen.getByLabelText("Tonight note")).toHaveValue("Park on Elm St");
  });

  it("saves the note and keeps other settings", async () => {
    render(<TonightNoteCard />, { wrapper: ToastProvider });
    fireEvent.change(screen.getByLabelText("Tonight note"), {
      target: { value: "Walk-ins at the bar" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: { settingsPatch: { tonightNote: "Walk-ins at the bar" } },
      })
    );
    expect(await screen.findByText("Tonight note saved.")).toBeInTheDocument();
  });

  it("clearing the field drops the key", async () => {
    render(<TonightNoteCard />, { wrapper: ToastProvider });
    fireEvent.change(screen.getByLabelText("Tonight note"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: { settingsPatch: { tonightNote: null } },
      })
    );
  });

  it("shows the server error when saving fails", async () => {
    mutateAsync.mockRejectedValueOnce(new Error("boom"));
    render(<TonightNoteCard />, { wrapper: ToastProvider });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("ignores synchronous double-click while a save is in flight", async () => {
    const resolvers: Array<(value: { id: string }) => void> = [];
    mutateAsync.mockImplementation(
      () =>
        new Promise<{ id: string }>((resolve) => {
          resolvers.push(resolve);
        })
    );
    render(<TonightNoteCard />, { wrapper: ToastProvider });

    const saveButton = screen.getByRole("button", { name: "Save note" });
    act(() => {
      saveButton.click();
      saveButton.click();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvers[0]!({ id: "venue-1" });
    });
    expect(await screen.findByText("Tonight note saved.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledTimes(2);
    });
  });

  it("saves the next venue's note while the last venue's save still runs, and keeps that failure there (#14958)", async () => {
    let failFirst: (error: Error) => void = () => {};
    mutateAsync.mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject)));
    const { rerender } = render(<TonightNoteCard />, { wrapper: ToastProvider });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    const first = venueContext.value;
    venueContext.value = {
      selectedVenueId: "venue-2",
      selectedVenue: { id: "venue-2", settings: { maxPartySize: 12, tonightNote: "Patio open" } },
    };
    rerender(<TonightNoteCard />);
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    expect(mutateAsync).toHaveBeenLastCalledWith({
      venueId: "venue-2",
      data: { settingsPatch: { tonightNote: "Patio open" } },
    });
    expect(await screen.findByText("Tonight note saved.")).toBeInTheDocument();

    await act(async () => failFirst(new Error("boom")));
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
    venueContext.value = first;
    rerender(<TonightNoteCard />);
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();
  });
});
