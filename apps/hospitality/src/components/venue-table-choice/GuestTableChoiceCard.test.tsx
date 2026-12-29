import { describe, it, expect, vi, beforeEach } from "vitest";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { Venue } from "@mbe/types";

const mutateAsync = vi.fn();
const teamState = vi.hoisted(() => ({ value: null as unknown }));
const venueContext = vi.hoisted(() => ({ value: null as unknown }));

vi.mock("../../hooks/useVenues.js", () => ({ useUpdateVenue: () => ({ mutateAsync }) }));
vi.mock("../../hooks/useVenueTeam.js", () => ({ useVenueTeam: () => teamState.value }));
vi.mock("../../contexts/VenueContext.js", () => ({ useVenue: () => venueContext.value }));

import { GuestTableChoiceCard } from "./GuestTableChoiceCard.js";

function setVenue(guestTableChoice: boolean | undefined): void {
  const venue = { id: "venue-1", guestTableChoice } as unknown as Venue;
  venueContext.value = { selectedVenueId: "venue-1", selectedVenue: venue };
}

function setRole(viewerRole: "manager" | "host"): void {
  teamState.value = { data: { viewerRole, members: [] }, isLoading: false };
}

describe("GuestTableChoiceCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mutateAsync.mockResolvedValue({ id: "venue-1" });
    setVenue(undefined);
    setRole("manager");
  });

  it("renders nothing for a Host, who cannot change it", () => {
    setRole("host");
    render(<GuestTableChoiceCard />, { wrapper: ToastProvider });
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("is off for a venue that never set it", () => {
    render(<GuestTableChoiceCard />, { wrapper: ToastProvider });
    expect(screen.getByRole("switch", { name: "Let guests choose their table" })).not.toBeChecked();
  });

  it("reflects a venue that has it on", () => {
    setVenue(true);
    render(<GuestTableChoiceCard />, { wrapper: ToastProvider });
    expect(screen.getByRole("switch", { name: "Let guests choose their table" })).toBeChecked();
  });

  it("turning it on saves the flag", async () => {
    render(<GuestTableChoiceCard />, { wrapper: ToastProvider });
    fireEvent.click(screen.getByRole("switch", { name: "Let guests choose their table" }));
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: { guestTableChoice: true },
      })
    );
  });

  it("shows an error when saving fails", async () => {
    mutateAsync.mockRejectedValueOnce(new Error("boom"));
    render(<GuestTableChoiceCard />, { wrapper: ToastProvider });
    fireEvent.click(screen.getByRole("switch", { name: "Let guests choose their table" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("does not show a save that fails after the venue switch", async () => {
    let fail = (_error: Error) => {};
    mutateAsync.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    const { rerender } = render(<GuestTableChoiceCard />, { wrapper: ToastProvider });
    fireEvent.click(screen.getByRole("switch", { name: "Let guests choose their table" }));
    venueContext.value = { selectedVenueId: "venue-2", selectedVenue: { id: "venue-2" } };
    rerender(<GuestTableChoiceCard />);
    await act(async () => fail(new Error("boom")));
    expect(screen.queryByRole("alert")).toBeNull();

    setVenue(undefined);
    rerender(<GuestTableChoiceCard />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("does not show one venue's failed save on the next venue", async () => {
    mutateAsync.mockRejectedValueOnce(new Error("boom"));
    const { rerender } = render(<GuestTableChoiceCard />, { wrapper: ToastProvider });
    fireEvent.click(screen.getByRole("switch", { name: "Let guests choose their table" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    venueContext.value = { selectedVenueId: "venue-2", selectedVenue: { id: "venue-2" } };
    rerender(<GuestTableChoiceCard />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
