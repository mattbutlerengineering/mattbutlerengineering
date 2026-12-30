import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { Venue } from "@mbe/types";
import type { VenueContextValue } from "../../contexts/venue-context-object.js";

const mutateAsync = vi.fn();
const mutationState = { isPending: false };

vi.mock("../../hooks/useVenues.js", () => ({
  VENUES_QUERY_KEY: "venues",
  useUpdateVenue: () => ({ mutateAsync, isPending: mutationState.isPending }),
}));

const venueContext = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("../../contexts/VenueContext.js", () => ({ useVenue: () => venueContext.value }));

import { DepositPolicyCard } from "./DepositPolicyCard.js";

function renderCard(overrides: Partial<Venue> = {}) {
  const venue: Venue = {
    id: "venue-1",
    venueGroupId: null,
    name: "The Oak Table",
    slug: "the-oak-table",
    ianaTimezone: "America/Los_Angeles",
    currencyCode: "USD",
    operatingHours: null,
    settings: null,
    depositEnabled: false,
    depositType: null,
    depositAmountCents: null,
    freeCancellationHours: null,
    lateCancellationFeePercent: null,
    noShowFeePercent: null,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
  venueContext.value = {
    venues: [venue],
    selectedVenueId: venue.id,
    selectedVenue: venue,
    setVenueId: vi.fn(),
    isLoading: false,
    venuesError: null,
    isMultiVenue: false,
    refetchVenues: vi.fn(),
  } satisfies VenueContextValue;

  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <DepositPolicyCard />
      </ToastProvider>
    </QueryClientProvider>
  );
}

describe("DepositPolicyCard", () => {
  beforeEach(() => {
    mutateAsync.mockReset();
    mutateAsync.mockResolvedValue({ id: "venue-1" });
    mutationState.isPending = false;
  });

  it("renders disabled state with guest preview when venue has no deposit enabled", () => {
    renderCard({ depositEnabled: false });
    expect(screen.getByRole("heading", { name: /deposits & no-show protection/i })).toBeVisible();
    expect(screen.getByText(/no deposit required/i)).toBeVisible();
    expect(screen.getByRole("button", { name: /save deposit policy/i })).toBeDisabled();
  });

  it("applies the Standard Peak Protection preset and previews guest-facing policy", async () => {
    renderCard({ depositEnabled: false });
    fireEvent.click(screen.getByRole("button", { name: /standard peak protection/i }));

    expect(screen.getByLabelText(/deposit amount/i)).toHaveValue("25");
    expect(screen.getByLabelText(/free cancellation window/i)).toHaveValue(24);
    expect(screen.getByLabelText(/late cancellation fee/i)).toHaveValue(50);
    expect(screen.getByLabelText(/no-show fee/i)).toHaveValue(100);
    expect(screen.getByTestId("deposit-policy-preview").textContent).toContain("$25.00");
    expect(screen.getByTestId("deposit-policy-preview").textContent).toContain("24");

    fireEvent.click(screen.getByRole("button", { name: /save deposit policy/i }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "venue-1",
      data: {
        depositEnabled: true,
        depositType: "per_person",
        depositAmountCents: 2500,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      },
    });
    expect(await screen.findByText(/deposit policy saved/i)).toBeInTheDocument();
  });

  it.each(["per_person", "flat"] as const)(
    "previews free cancellation until the start for a zero-hour window on a %s deposit (#14685)",
    (depositType) => {
      renderCard({
        depositEnabled: true,
        depositType,
        depositAmountCents: 2500,
        freeCancellationHours: 0,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      });
      const preview = screen.getByTestId("deposit-policy-preview").textContent;
      expect(preview).toContain("Free cancellation until the reservation starts");
      expect(preview).toContain("100% fee for no-shows");
      expect(preview).not.toContain("50%");
    }
  );

  it("applies the Flat Table Hold preset and saves flat deposit policy", async () => {
    renderCard({ depositEnabled: false });
    fireEvent.click(screen.getByRole("button", { name: /flat table hold/i }));

    expect(screen.getByLabelText(/deposit amount/i)).toHaveValue("50");
    expect(screen.getByLabelText(/late cancellation fee/i)).toHaveValue(100);
    expect(screen.getByTestId("deposit-policy-preview").textContent).toContain("$50.00");

    fireEvent.click(screen.getByRole("button", { name: /save deposit policy/i }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "venue-1",
      data: {
        depositEnabled: true,
        depositType: "flat",
        depositAmountCents: 5000,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 100,
        noShowFeePercent: 100,
      },
    });
  });

  it("applies the No Deposit preset to turn off an active policy", async () => {
    renderCard({
      depositEnabled: true,
      depositType: "per_person",
      depositAmountCents: 2500,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });

    fireEvent.click(screen.getByRole("button", { name: /no deposit/i }));
    expect(screen.getByText(/no deposit required/i)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: /save deposit policy/i }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "venue-1",
      data: expect.objectContaining({
        depositEnabled: false,
      }),
    });
  });

  it("validates amount >= 100 cents when enabled and disables save on invalid values", () => {
    renderCard({
      depositEnabled: true,
      depositType: "flat",
      depositAmountCents: 2500,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });

    fireEvent.change(screen.getByLabelText(/deposit amount/i), { target: { value: "0.5" } });
    expect(screen.getByRole("button", { name: /save deposit policy/i })).toBeDisabled();
  });

  it("converts decimal major currency units cleanly to cents and formats with venue currency", async () => {
    renderCard({
      currencyCode: "EUR",
      depositEnabled: true,
      depositType: "per_person",
      depositAmountCents: 1500,
      freeCancellationHours: 12,
      lateCancellationFeePercent: 25,
      noShowFeePercent: 75,
    });

    fireEvent.change(screen.getByLabelText(/deposit amount/i), { target: { value: "19,50" } });
    expect(screen.getByTestId("deposit-policy-preview").textContent).toContain("€19.50");

    fireEvent.click(screen.getByRole("button", { name: /save deposit policy/i }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "venue-1",
      data: expect.objectContaining({
        depositAmountCents: 1950,
      }),
    });
  });

  it("displays an error alert when saving fails", async () => {
    mutateAsync.mockRejectedValueOnce(new Error("Server error"));
    renderCard({ depositEnabled: false });

    fireEvent.click(screen.getByRole("button", { name: /standard peak protection/i }));
    fireEvent.click(screen.getByRole("button", { name: /save deposit policy/i }));

    expect(await screen.findByText(/couldn't save deposit policy/i)).toBeVisible();
  });

  it("ignores synchronous double-taps on Save deposit policy before pending state commits and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
    mutateAsync.mockImplementationOnce(() => firstAttempt).mockResolvedValueOnce(undefined);
    renderCard({ depositEnabled: false });

    fireEvent.click(screen.getByRole("button", { name: /standard peak protection/i }));
    const saveBtn = screen.getByRole("button", { name: /save deposit policy/i });
    act(() => {
      saveBtn.click();
      saveBtn.click();
    });

    expect(mutateAsync).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Server error"));
    await screen.findByText(/couldn't save deposit policy/i);

    fireEvent.click(screen.getByRole("button", { name: /save deposit policy/i }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
  });

  it("handles 0-decimal currencies (JPY) without dividing or multiplying by 100 and rejects decimals", async () => {
    renderCard({
      currencyCode: "JPY",
      depositEnabled: true,
      depositType: "per_person",
      depositAmountCents: 2500,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });

    const amountInput = screen.getByLabelText(/deposit amount \(JPY\)/i);
    expect(amountInput).toHaveValue("2500");

    fireEvent.change(amountInput, { target: { value: "3000.5" } });
    expect(screen.getByRole("button", { name: /save deposit policy/i })).toBeDisabled();

    fireEvent.change(amountInput, { target: { value: "3000" } });
    expect(screen.getByTestId("deposit-policy-preview").textContent).toContain("¥3,000");

    fireEvent.click(screen.getByRole("button", { name: /save deposit policy/i }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "venue-1",
      data: expect.objectContaining({ depositAmountCents: 3000 }),
    });
  });

  it("handles 3-decimal currencies (KWD) and rejects excessive fractional digits", async () => {
    renderCard({
      currencyCode: "KWD",
      depositEnabled: true,
      depositType: "flat",
      depositAmountCents: 2500,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 100,
      noShowFeePercent: 100,
    });

    const amountInput = screen.getByLabelText(/deposit amount \(KWD\)/i);
    expect(amountInput).toHaveValue("2.500");

    fireEvent.change(amountInput, { target: { value: "1.2555" } });
    expect(screen.getByRole("button", { name: /save deposit policy/i })).toBeDisabled();

    fireEvent.change(amountInput, { target: { value: "1.255" } });
    fireEvent.click(screen.getByRole("button", { name: /save deposit policy/i }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith({
      venueId: "venue-1",
      data: expect.objectContaining({ depositAmountCents: 1255 }),
    });
  });

  it("rejects inputs with more than 2 decimals for USD instead of silently rounding", () => {
    renderCard({
      currencyCode: "USD",
      depositEnabled: true,
      depositType: "flat",
      depositAmountCents: 2500,
      freeCancellationHours: 24,
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    });

    fireEvent.change(screen.getByLabelText(/deposit amount/i), { target: { value: "19.999" } });
    expect(screen.getByRole("button", { name: /save deposit policy/i })).toBeDisabled();
  });
});
