import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiClientError } from "@mbe/api-client";

const mockGetBySlug = vi.fn();
const mockGetPublicConfig = vi.fn();
const mockGetForVenue = vi.fn();
const mockConfirmForVenue = vi.fn();
const mockReleaseForVenue = vi.fn();
const mockSetSessionId = vi.fn();
const mockGetSessionId = vi.fn();

vi.mock("../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: () => ({
    venues: {
      getBySlug: mockGetBySlug,
      getPublicConfig: mockGetPublicConfig,
    },
    holds: {
      getForVenue: mockGetForVenue,
      confirmForVenue: mockConfirmForVenue,
      releaseForVenue: mockReleaseForVenue,
      setSessionId: mockSetSessionId,
      getSessionId: mockGetSessionId,
    },
    publicVenue: {
      depositIntent: vi.fn(),
    },
  }),
}));

vi.mock("../components/booking-widget/PaymentStep.js", () => ({
  PaymentStep: ({
    holdId,
    venueSlug,
    partySize,
    onSuccess,
    onCancel,
  }: {
    holdId: string;
    venueSlug: string;
    partySize: number;
    onSuccess: (pi: string) => void;
    onCancel?: () => void;
  }) => (
    <div data-testid="payment-step">
      <span>{`${venueSlug}:${holdId}:${partySize}`}</span>
      <button type="button" onClick={() => onSuccess("pi_checkout_1")}>
        Complete payment
      </button>
      {onCancel && (
        <button type="button" onClick={onCancel}>
          Cancel checkout
        </button>
      )}
    </div>
  ),
}));

vi.mock("../components/booking-widget/index.js", () => ({
  WidgetLocaleScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  VenueThemeScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ConfirmationView: ({ reservation }: { reservation: { id: string } }) => (
    <div data-testid="confirmation-view">{reservation.id}</div>
  ),
}));

import { PublicBookingCheckoutPage } from "./PublicBookingCheckoutPage.js";

const venueFixture = {
  id: "venue_1",
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  phone: "+15551234567",
  operatingHours: {},
};

const venueConfigFixture = {
  name: "The Oak Table",
  slug: "the-oak-table",
  ianaTimezone: "America/New_York",
  currencyCode: "USD",
  operatingHours: {},
  settings: {},
  deposit: {
    enabled: true,
    depositType: "per_person",
    amountCents: 2500,
    freeCancellationHours: 24,
    lateCancellationFeePercent: 50,
    noShowFeePercent: 100,
  },
};

const holdFixture = {
  id: "hold_1",
  venueId: "venue_1",
  tableId: "table_1",
  date: "2026-12-30",
  startTime: "2026-12-30T19:00:00.000Z",
  endTime: "2026-12-30T21:00:00.000Z",
  partySize: 2,
  sessionId: "sess_secret",
  expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  createdAt: new Date().toISOString(),
  upgradeFeeCents: null,
};

function renderPage(initialUrl: string, publishableKey = "pk_test_123") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialUrl]}>
        <Routes>
          <Route
            path="/book/:venueSlug/checkout"
            element={<PublicBookingCheckoutPage stripePublishableKey={publishableKey} />}
          />
          <Route path="/book/:venueSlug" element={<div data-testid="booking-home" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("PublicBookingCheckoutPage (#13694)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/book/the-oak-table/checkout?holdId=hold_1");
    mockGetBySlug.mockResolvedValue(venueFixture);
    mockGetPublicConfig.mockResolvedValue(venueConfigFixture);
    mockGetForVenue.mockResolvedValue(holdFixture);
    mockReleaseForVenue.mockResolvedValue(undefined);
    mockGetSessionId.mockReturnValue("sess_secret");
  });

  it("reads #session= from the fragment, stores it in sessionStorage, strips the URL fragment, resumes the hold, and confirms after payment", async () => {
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    window.history.replaceState(
      null,
      "",
      "/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret"
    );
    mockConfirmForVenue.mockResolvedValueOnce({
      reservation: { id: "res_1", status: "CONFIRMED" },
      manageToken: "manage_1",
    });

    renderPage("/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret");

    await waitFor(() => expect(screen.getByTestId("payment-step")).toBeInTheDocument());
    expect(window.sessionStorage.getItem("mbe:checkout-session:hold_1")).toBe("sess_secret");
    expect(window.location.hash).toBe("");
    expect(replaceSpy).toHaveBeenCalledWith(
      window.history.state,
      "",
      "/book/the-oak-table/checkout?holdId=hold_1"
    );
    expect(mockSetSessionId).toHaveBeenCalledWith("sess_secret");
    expect(mockGetForVenue).toHaveBeenCalledWith("the-oak-table", "hold_1");
    expect(screen.getByText("the-oak-table:hold_1:2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Complete payment" }));

    await waitFor(() => expect(screen.getByTestId("confirmation-view")).toHaveTextContent("res_1"));
    expect(mockConfirmForVenue).toHaveBeenCalledWith("the-oak-table", "hold_1", {});
    expect(window.sessionStorage.getItem("mbe:checkout-session:hold_1")).toBeNull();
  });

  it("recovers the session from sessionStorage after a reload", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");

    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    await waitFor(() => expect(screen.getByTestId("payment-step")).toBeInTheDocument());
    expect(mockSetSessionId).toHaveBeenCalledWith("sess_from_storage");
  });

  it("shows a recovery state when holdId or session is missing", () => {
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    expect(screen.getByText("Checkout link incomplete")).toBeInTheDocument();
    expect(mockGetForVenue).not.toHaveBeenCalled();
  });

  it("shows an expired state when the hold lookup fails or has expired", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_secret");
    mockGetForVenue.mockRejectedValueOnce(
      new ApiClientError({
        type: "about:blank",
        title: "Not Found",
        status: 404,
        detail: "Hold not found",
      })
    );

    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    await waitFor(() => expect(screen.getByText("Reservation hold expired")).toBeInTheDocument());
  });

  it("releases the hold and returns to the booking page on cancel", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_secret");

    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    await waitFor(() => expect(screen.getByTestId("payment-step")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Cancel checkout" }));

    await waitFor(() => expect(screen.getByTestId("booking-home")).toBeInTheDocument());
    expect(mockReleaseForVenue).toHaveBeenCalledWith("the-oak-table", "hold_1");
    expect(window.sessionStorage.getItem("mbe:checkout-session:hold_1")).toBeNull();
  });
});
