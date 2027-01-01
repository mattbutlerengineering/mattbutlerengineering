import { describe, it, expect, vi, beforeEach } from "vitest";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { Venue, VenueSettings } from "@mbe/types";

const mutateAsync = vi.fn();
const venueContext = vi.hoisted(() => ({ value: null as unknown }));

const role = vi.hoisted(() => ({ isManager: true }));
vi.mock("../../hooks/useIsManager.js", () => ({ useIsManager: () => role.isManager }));
vi.mock("../../hooks/useVenues.js", () => ({ useUpdateVenue: () => ({ mutateAsync }) }));
vi.mock("../../contexts/VenueContext.js", () => ({ useVenue: () => venueContext.value }));

import { RemedyPolicyCard } from "./RemedyPolicyCard.js";

function setVenue(settings: VenueSettings | null): void {
  const venue = { id: "venue-1", settings } as unknown as Venue;
  venueContext.value = { selectedVenueId: "venue-1", selectedVenue: venue };
}

describe("RemedyPolicyCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    role.isManager = true;
    mutateAsync.mockResolvedValue({ id: "venue-1" });
    setVenue({ maxPartySize: 12 });
  });

  it("renders nothing with no venue selected", () => {
    venueContext.value = { selectedVenueId: undefined, selectedVenue: undefined };
    render(<RemedyPolicyCard />, { wrapper: ToastProvider });
    expect(screen.queryByLabelText("General remedy")).toBeNull();
  });

  it("renders nothing for a Host, whose save the API would refuse", () => {
    role.isManager = false;
    render(<RemedyPolicyCard />, { wrapper: ToastProvider });
    expect(screen.queryByLabelText("General remedy")).toBeNull();
  });

  it("seeds the fields from the stored policy", () => {
    setVenue({
      maxPartySize: 12,
      remedyPolicy: {
        lateSeatingThresholdMinutes: 20,
        lateSeatingRemedy: "Offer a round of drinks.",
        depositDisputeRemedy: "Refund in full.",
        generalRemedy: "Offer a discount.",
        toneGuidelines: "Warm and concise.",
      },
    });
    render(<RemedyPolicyCard />, { wrapper: ToastProvider });

    expect(screen.getByLabelText("Late-seating remedy")).toHaveValue("Offer a round of drinks.");
    expect(screen.getByLabelText("Deposit-dispute remedy")).toHaveValue("Refund in full.");
    expect(screen.getByLabelText("General remedy")).toHaveValue("Offer a discount.");
    expect(screen.getByLabelText("Tone guidelines")).toHaveValue("Warm and concise.");
  });

  it("saves the policy as a settingsPatch, keeping other settings", async () => {
    render(<RemedyPolicyCard />, { wrapper: ToastProvider });

    fireEvent.change(screen.getByLabelText("General remedy"), {
      target: { value: "Offer a 20% discount on the next visit." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save remedy policy" }));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: {
          settingsPatch: {
            remedyPolicy: {
              lateSeatingThresholdMinutes: 15,
              generalRemedy: "Offer a 20% discount on the next visit.",
            },
          },
        },
      })
    );
    expect(await screen.findByText("Remedy policy saved.")).toBeInTheDocument();
  });

  it("omits blank remedy text fields from the saved policy", async () => {
    setVenue({
      maxPartySize: 12,
      remedyPolicy: { generalRemedy: "Offer a discount.", toneGuidelines: "Warm." },
    });
    render(<RemedyPolicyCard />, { wrapper: ToastProvider });

    fireEvent.change(screen.getByLabelText("General remedy"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save remedy policy" }));

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: {
          settingsPatch: {
            remedyPolicy: { lateSeatingThresholdMinutes: 15, toneGuidelines: "Warm." },
          },
        },
      })
    );
  });

  it("marks the save button busy and unclickable while saving (ADR-057)", async () => {
    mutateAsync.mockReturnValueOnce(new Promise(() => {}));
    render(<RemedyPolicyCard />, { wrapper: ToastProvider });

    fireEvent.click(screen.getByRole("button", { name: "Save remedy policy" }));

    const button = await screen.findByRole("button", { name: /Saving/ });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
  });

  it("shows the server error when saving fails", async () => {
    mutateAsync.mockRejectedValueOnce(new Error("boom"));
    render(<RemedyPolicyCard />, { wrapper: ToastProvider });

    fireEvent.click(screen.getByRole("button", { name: "Save remedy policy" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("keeps a running save and its failure with the venue it was for (#14958)", async () => {
    let failFirst: (error: Error) => void = () => {};
    mutateAsync.mockReturnValueOnce(new Promise((_, reject) => (failFirst = reject)));
    const { rerender } = render(<RemedyPolicyCard />, { wrapper: ToastProvider });
    fireEvent.click(screen.getByRole("button", { name: "Save remedy policy" }));

    const first = venueContext.value;
    venueContext.value = {
      selectedVenueId: "venue-2",
      selectedVenue: { id: "venue-2", settings: { maxPartySize: 12 } },
    };
    rerender(<RemedyPolicyCard />);
    expect(screen.getByRole("button", { name: "Save remedy policy" })).toBeEnabled();

    await act(async () => failFirst(new Error("boom")));
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
    venueContext.value = first;
    rerender(<RemedyPolicyCard />);
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();
  });
});
