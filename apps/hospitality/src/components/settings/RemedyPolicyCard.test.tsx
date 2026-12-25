import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@mattbutlerengineering/rialto";
import type { Venue } from "@mbe/types";
import { localeRuntime } from "../../i18n/runtime.js";
import esMX from "../../i18n/catalogs/es-MX.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { RemedyPolicyCard } from "./RemedyPolicyCard.js";

const mockMutateAsync = vi.fn();
let mockSelectedVenue: Venue | null = null;

vi.mock("../../contexts/VenueContext.js", () => ({
  useVenue: () => ({
    selectedVenueId: mockSelectedVenue?.id ?? null,
    selectedVenue: mockSelectedVenue,
  }),
}));

vi.mock("../../hooks/useVenues.js", () => ({
  useUpdateVenue: () => ({
    mutateAsync: mockMutateAsync,
    isPending: false,
  }),
}));

function makeVenue(remedyPolicy?: Record<string, unknown>): Venue {
  return {
    id: "venue-1",
    venueGroupId: null,
    name: "Bistro Test",
    slug: "bistro-test",
    ianaTimezone: "America/Los_Angeles",
    currencyCode: "USD",
    operatingHours: null,
    settings: remedyPolicy ? { remedyPolicy } : {},
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <RemedyPolicyCard />
      </ToastProvider>
    </QueryClientProvider>
  );
}

describe("RemedyPolicyCard (#13686)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSelectedVenue = makeVenue({
      lateSeatingThresholdMinutes: 20,
      lateSeatingRemedy: "Offer complimentary dessert",
      depositDisputeRemedy: "Refund on venue-side cancellation",
      generalRemedy: "Follow up personally",
      toneGuidelines: "Calm and factual",
    });
  });

  afterAll(async () => {
    await localeRuntime.i18n.changeLanguage("en-US");
  });

  it("renders stored remedy policy and saves updates via settingsPatch", async () => {
    mockMutateAsync.mockResolvedValue(mockSelectedVenue);
    renderCard();

    expect(screen.getByDisplayValue("20")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Offer complimentary dessert")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/late seating threshold/i), {
      target: { value: "25" },
    });
    fireEvent.change(screen.getByLabelText(/late seating remedy/i), {
      target: { value: "  Offer appetizer and apology  " },
    });
    fireEvent.click(screen.getByTestId("remedy-policy-save-button"));

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: {
          settingsPatch: {
            remedyPolicy: {
              lateSeatingThresholdMinutes: 25,
              lateSeatingRemedy: "Offer appetizer and apology",
              depositDisputeRemedy: "Refund on venue-side cancellation",
              generalRemedy: "Follow up personally",
              toneGuidelines: "Calm and factual",
            },
          },
        },
      });
    });
  });

  it("rejects out-of-range late seating threshold without calling update API", async () => {
    renderCard();

    fireEvent.change(screen.getByLabelText(/late seating threshold/i), {
      target: { value: "240" },
    });
    fireEvent.click(screen.getByTestId("remedy-policy-save-button"));

    expect(await screen.findByText(/whole number between 0 and 180/i)).toBeInTheDocument();
    expect(mockMutateAsync).not.toHaveBeenCalled();
  });

  it("clears remedyPolicy with null when all fields are emptied", async () => {
    mockSelectedVenue = makeVenue({ generalRemedy: "Follow up" });
    mockMutateAsync.mockResolvedValue(makeVenue());
    renderCard();

    fireEvent.change(screen.getByLabelText(/general remedy/i), {
      target: { value: "   " },
    });
    fireEvent.click(screen.getByTestId("remedy-policy-save-button"));

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        venueId: "venue-1",
        data: { settingsPatch: { remedyPolicy: null } },
      });
    });
  });

  it("shows an error alert when saving fails", async () => {
    mockMutateAsync.mockRejectedValue(new Error("Network error"));
    renderCard();

    fireEvent.click(screen.getByTestId("remedy-policy-save-button"));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it.each([
    {
      tag: "es-MX" as const,
      catalog: esMX,
      title: "Política de compensaciones",
      saveLabel: "Guardar política",
    },
    {
      tag: "fr-CA" as const,
      catalog: frCA,
      title: "Politique de dédommagement",
      saveLabel: "Enregistrer la politique",
    },
  ])("renders localized copy in $tag", async ({ tag, catalog, title, saveLabel }) => {
    localeRuntime.i18n.addResourceBundle(tag, "translation", catalog, true, true);
    await localeRuntime.i18n.changeLanguage(tag);

    renderCard();

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: saveLabel })).toBeInTheDocument();
  });
});
