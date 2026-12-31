import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { ApiClientError } from "@mbe/api-client";

const mockGetBySlug = vi.fn();
const mockGetPublicConfig = vi.fn();
const mockGetForVenue = vi.fn();
const mockConfirmForVenue = vi.fn();
const mockReleaseForVenue = vi.fn();
const mockSetSessionId = vi.fn();
const mockGetSessionId = vi.fn();
const mockSetGuestToken = vi.fn();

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
      setGuestToken: mockSetGuestToken,
    },
    publicVenue: {
      depositIntent: vi.fn(),
      recognizeGuest: vi.fn().mockResolvedValue({ recognized: false }),
    },
  }),
}));

vi.mock("../components/booking-widget/PaymentStep.js", () => ({
  PaymentStep: ({
    holdId,
    venueSlug,
    partySize,
    guest,
    onSuccess,
    onHoldExtended,
    onBack,
    onCancel,
    guestToken,
    depositConfig,
    onIntentCreated,
    onDepositExists,
    finalizing,
  }: {
    depositConfig: { amountCents: number | null };
    onIntentCreated?: (
      holdId: string,
      clientSecret: string,
      intentType: "payment",
      amountCents: number
    ) => void;
    onDepositExists?: () => Promise<unknown>;
    finalizing?: boolean;
    guestToken?: string;
    holdId: string;
    venueSlug: string;
    partySize: number;
    guest: { name: string; email: string; phone: string };
    onSuccess: (pi: string) => void;
    onHoldExtended?: (expiresAt: string) => void;
    onBack?: () => void;
    onCancel?: () => void;
  }) => (
    <div data-testid="payment-step">
      <span data-testid="payment-finalizing">{String(Boolean(finalizing))}</span>
      <span>{`${venueSlug}:${holdId}:${partySize}`}</span>
      <span data-testid="payment-guest-token">{guestToken}</span>
      <span data-testid="payment-guest">{`${guest.name}|${guest.email}|${guest.phone}`}</span>
      {onHoldExtended && (
        <button
          type="button"
          onClick={() => onHoldExtended(new Date(Date.now() + 25 * 60_000).toISOString())}
        >
          Extend hold
        </button>
      )}
      {onBack && (
        <button type="button" onClick={onBack}>
          Back to details
        </button>
      )}
      <span data-testid="payment-amount">{depositConfig.amountCents}</span>
      <button
        type="button"
        onClick={() => onIntentCreated?.(holdId, "pi_secret_1", "payment", 1500)}
      >
        Open intent
      </button>
      <button type="button" onClick={() => onSuccess("pi_checkout_1")}>
        Complete payment
      </button>
      {onDepositExists && (
        <button
          type="button"
          onClick={(event) => {
            const button = event.currentTarget;
            void onDepositExists().then((refusal) => {
              button.dataset.refusal = String(refusal);
            });
          }}
        >
          Deposit exists
        </button>
      )}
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
  ConfirmationView: ({
    reservation,
    depositAmountCents,
    depositCurrency,
  }: {
    reservation: { id: string };
    depositAmountCents: number | null;
    depositCurrency: string | null;
  }) => (
    <div data-testid="confirmation-view">
      <span>{reservation.id}</span>
      <span data-testid="confirmation-deposit">
        {`${depositAmountCents ?? "none"}:${depositCurrency ?? "none"}`}
      </span>
    </div>
  ),
}));

import { PublicBookingCheckoutPage } from "./PublicBookingCheckoutPage.js";
import { connectionLost } from "../test/api-errors.js";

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

  it.each([
    ["the venue", mockGetBySlug],
    ["the venue's settings", mockGetPublicConfig],
    ["the held table", mockGetForVenue],
  ])("offers to try again when loading %s loses its connection (#14431)", async (_, request) => {
    window.history.replaceState(null, "", "#session=sess_secret");
    request.mockRejectedValueOnce(connectionLost());
    renderPage("/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret");
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("The Oak Table")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it.each([
    ["the venue", mockGetBySlug],
    ["the venue's settings", mockGetPublicConfig],
    ["the held table", mockGetForVenue],
  ])(
    "says it is loading, not that the booking is gone, while %s is asked for again",
    async (_, request) => {
      window.history.replaceState(null, "", "#session=sess_secret");
      request.mockRejectedValueOnce(connectionLost()).mockReturnValueOnce(new Promise(() => {}));
      renderPage("/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret");
      fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
      expect(await screen.findByText(/loading/i)).toBeDefined();
    }
  );

  it("goes on loading when the guest tries again while still offline", async () => {
    window.history.replaceState(null, "", "#session=sess_secret");
    mockGetForVenue.mockRejectedValueOnce(connectionLost());
    renderPage("/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret");
    const retry = await screen.findByRole("button", { name: "Try again" });
    onlineManager.setOnline(false);
    try {
      fireEvent.click(retry);
      expect(await screen.findByText(/loading/i)).toBeDefined();
    } finally {
      onlineManager.setOnline(true);
    }
    expect(await screen.findByText("The Oak Table")).toBeDefined();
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
    // This venue has saved no address, so there is nowhere to send the guest.
    expect(screen.queryByRole("link", { name: /Get directions to/ })).toBeNull();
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

  it("shows the intent's amount before authorising and on the confirmation (#15456)", async () => {
    // Deposits off with a stored amount: the server charges the table's fee alone.
    mockGetPublicConfig.mockResolvedValue({
      ...venueConfigFixture,
      deposit: { ...venueConfigFixture.deposit, enabled: false },
    });
    mockGetForVenue.mockResolvedValue({ ...holdFixture, upgradeFeeCents: 1500 });
    mockConfirmForVenue.mockResolvedValue({ reservation: { id: "res_1" }, manageToken: null });
    renderPage("/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret");

    fireEvent.click(await screen.findByRole("button", { name: "Open intent" }));
    expect(screen.getByTestId("payment-amount").textContent).toBe("1500");

    fireEvent.click(screen.getByRole("button", { name: "Complete payment" }));
    expect((await screen.findByTestId("confirmation-deposit")).textContent).toBe("1500:usd");
  });

  it("says where the venue is once the booking is made (#15159)", async () => {
    window.history.replaceState(null, "", "#session=sess_secret");
    mockGetPublicConfig.mockResolvedValue({
      ...venueConfigFixture,
      profile: {
        address: {
          line1: "1 Market St",
          city: "Portland",
          region: "OR",
          postalCode: "97201",
          country: "US",
        },
      },
    });
    mockConfirmForVenue.mockResolvedValueOnce({
      reservation: { id: "res_1", status: "CONFIRMED" },
      manageToken: "manage_1",
    });
    renderPage("/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret");

    fireEvent.click(await screen.findByRole("button", { name: "Complete payment" }));
    await screen.findByTestId("confirmation-view");

    expect(screen.getByText("1 Market St, Portland, OR 97201")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Get directions to/ })).toBeInTheDocument();
  });

  it("recovers the session from sessionStorage after a reload and completes payment without contact fields when none are required", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");
    mockConfirmForVenue.mockResolvedValueOnce({
      reservation: { id: "res_storage_1", status: "CONFIRMED" },
      manageToken: "manage_storage_1",
    });

    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    await waitFor(() => expect(screen.getByTestId("payment-step")).toBeInTheDocument());
    expect(mockSetSessionId).toHaveBeenCalledWith("sess_from_storage");

    fireEvent.click(screen.getByRole("button", { name: "Complete payment" }));

    await waitFor(() =>
      expect(screen.getByTestId("confirmation-view")).toHaveTextContent("res_storage_1")
    );
    expect(screen.getByTestId("confirmation-deposit")).toHaveTextContent("5000:usd");
    expect(mockConfirmForVenue).toHaveBeenCalledWith("the-oak-table", "hold_1", {});
    expect(window.sessionStorage.getItem("mbe:checkout-session:hold_1")).toBeNull();
  });

  // A reload after the card was authorised: the deposit request answers 409 (#15455).
  it("finishes the booking when a deposit already exists and the server accepts it", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");
    mockConfirmForVenue.mockResolvedValueOnce({
      reservation: { id: "res_resumed", status: "CONFIRMED" },
      manageToken: "manage_resumed",
    });
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    fireEvent.click(await screen.findByRole("button", { name: "Deposit exists" }));

    expect(await screen.findByTestId("confirmation-view")).toHaveTextContent("res_resumed");
    expect(window.sessionStorage.getItem("mbe:checkout-session:hold_1")).toBeNull();
  });

  it("shows the amount authorised before the reload, then that the booking is confirmed (#15467)", async () => {
    // Deposits off with a stored amount: the server charged the table's fee alone.
    mockGetPublicConfig.mockResolvedValue({
      ...venueConfigFixture,
      deposit: { ...venueConfigFixture.deposit, enabled: false },
    });
    mockGetForVenue.mockResolvedValue({ ...holdFixture, upgradeFeeCents: 1500 });
    mockConfirmForVenue.mockResolvedValueOnce({ reservation: { id: "res_1" }, manageToken: null });
    const url = "/book/the-oak-table/checkout?holdId=hold_1";
    const first = renderPage(`${url}#session=sess_secret`);
    fireEvent.click(await screen.findByRole("button", { name: "Open intent" }));
    first.unmount();

    const second = renderPage(url);
    expect((await screen.findByTestId("payment-amount")).textContent).toBe("1500");
    fireEvent.click(screen.getByRole("button", { name: "Deposit exists" }));
    expect((await screen.findByTestId("confirmation-deposit")).textContent).toBe("1500:usd");
    second.unmount();

    renderPage(url);
    expect(screen.getByText("Your booking is confirmed")).toBeInTheDocument();
  });

  it.each([
    ["is missing", null],
    ["is not an amount", "undefined"],
  ])("shows no amount after a reload when the stored one %s (#15467)", async (_case, stored) => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");
    if (stored) window.sessionStorage.setItem("mbe:checkout-amount:hold_1", stored);
    mockConfirmForVenue.mockResolvedValueOnce({ reservation: { id: "res_1" }, manageToken: null });
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    fireEvent.click(await screen.findByRole("button", { name: "Deposit exists" }));

    expect((await screen.findByTestId("confirmation-deposit")).textContent).toBe("none:none");
  });

  it("stays on the payment step when the existing deposit was never authorised", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");
    mockConfirmForVenue.mockRejectedValueOnce(
      new ApiClientError(
        { type: "about:blank", title: "Payment Required", status: 402, detail: "Pay first." },
        "POST",
        "/public/v1/venues/the-oak-table/holds/hold_1/confirm"
      )
    );
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    fireEvent.click(await screen.findByRole("button", { name: "Deposit exists" }));

    await waitFor(() => expect(mockConfirmForVenue).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("payment-step")).toBeInTheDocument();
    expect(screen.queryByTestId("confirmation-view")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Deposit exists" })).toHaveAttribute(
        "data-refusal",
        "undefined"
      )
    );
  });

  it("hands back why the server refused to confirm an existing deposit (#15460)", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");
    const refusal = new ApiClientError(
      { type: "about:blank", title: "Conflict", status: 409, detail: "Closed that night." },
      "POST",
      "/public/v1/venues/the-oak-table/holds/hold_1/confirm"
    );
    mockConfirmForVenue.mockRejectedValueOnce(refusal);
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    const button = await screen.findByRole("button", { name: "Deposit exists" });
    fireEvent.click(button);

    await waitFor(() => expect(button).toHaveAttribute("data-refusal", String(refusal)));
  });

  // Cancel releases the hold, so it must be locked while the confirm is in flight.
  it("marks the payment step finalizing while it confirms an existing deposit", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");
    mockConfirmForVenue.mockReturnValueOnce(new Promise(() => {}));
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    fireEvent.click(await screen.findByRole("button", { name: "Deposit exists" }));

    await waitFor(() => expect(screen.getByTestId("payment-finalizing")).toHaveTextContent("true"));
  });

  it("says the hold expired when confirming an existing deposit answers 410", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");
    mockConfirmForVenue.mockRejectedValueOnce(
      new ApiClientError(
        { type: "about:blank", title: "Gone", status: 410, detail: "Hold expired." },
        "POST",
        "/public/v1/venues/the-oak-table/holds/hold_1/confirm"
      )
    );
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    fireEvent.click(await screen.findByRole("button", { name: "Deposit exists" }));

    await waitFor(() => expect(screen.queryByTestId("payment-step")).not.toBeInTheDocument());
    expect(window.sessionStorage.getItem("mbe:checkout-session:hold_1")).toBeNull();
  });

  it("names the day the guest should arrive for a table after midnight (#14334)", async () => {
    // Tuesday's service; 12:30 AM on Wednesday in New York.
    mockGetForVenue.mockResolvedValue({
      ...holdFixture,
      date: "2026-12-29",
      startTime: "2026-12-30T05:30:00.000Z",
      endTime: "2026-12-30T07:30:00.000Z",
    });
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_from_storage");
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");
    expect(await screen.findByText(/Wednesday, December 30/)).toBeInTheDocument();
  });

  it("shows a recovery state when holdId or session is missing", () => {
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    expect(screen.getByText("Checkout link incomplete")).toBeInTheDocument();
    expect(mockGetForVenue).not.toHaveBeenCalled();
  });

  it("does not invite a second booking when the guest reloads after paying (#15457)", async () => {
    window.history.replaceState(null, "", "#session=sess_secret");
    mockConfirmForVenue.mockResolvedValueOnce({
      reservation: { id: "res_1", status: "CONFIRMED" },
      manageToken: "manage_1",
    });
    const first = renderPage("/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret");
    fireEvent.click(await screen.findByRole("button", { name: "Complete payment" }));
    await screen.findByTestId("confirmation-view");
    first.unmount();

    // The reload: same URL, fragment stripped, session already cleared from storage.
    renderPage("/book/the-oak-table/checkout?holdId=hold_1");

    expect(screen.getByText("Your booking is confirmed")).toBeInTheDocument();
    expect(screen.queryByText("Checkout link incomplete")).toBeNull();
    expect(screen.queryByText(/start a new reservation/i)).toBeNull();
  });

  it("lets the guest call when a deposit cannot be taken online (#15328)", async () => {
    window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_secret");
    renderPage("/book/the-oak-table/checkout?holdId=hold_1", "");

    expect(await screen.findByText("Online deposit unavailable")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+15551234567" })).toHaveAttribute(
      "href",
      "tel:+15551234567"
    );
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

  // #13792: a hold stores no contact, and the confirm after payment is refused without it.
  describe("at a venue that requires contact details", () => {
    beforeEach(() => {
      window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_secret");
      mockConfirmForVenue.mockResolvedValue({
        reservation: { id: "res_1", status: "CONFIRMED" },
        manageToken: "manage_1",
      });
    });

    const requireContact = (settings: { requireEmail?: boolean; requirePhone?: boolean }) =>
      mockGetPublicConfig.mockResolvedValue({ ...venueConfigFixture, settings });
    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
    const submitDetails = () =>
      fireEvent.click(screen.getByRole("button", { name: "Complete Reservation" }));

    it.each([
      {
        settings: { requirePhone: true },
        required: { label: "Phone", value: "5551234567" },
        sent: { guestPhone: "5551234567" },
        guest: "Jane Doe||5551234567",
      },
      {
        settings: { requireEmail: true },
        required: { label: "Email", value: "jane@example.com" },
        sent: { guestEmail: "jane@example.com" },
        guest: "Jane Doe|jane@example.com|",
      },
    ])(
      "collects the required $required.label before payment and sends it in the confirm",
      async ({ settings, required, sent, guest }) => {
        requireContact(settings);
        renderPage("/book/the-oak-table/checkout?holdId=hold_1");

        const input = await screen.findByLabelText(new RegExp(`^${required.label}`));
        expect(input).toBeRequired();
        expect(screen.queryByTestId("payment-step")).toBeNull();

        type("Name", "Jane Doe");
        submitDetails();
        expect(screen.queryByTestId("payment-step")).toBeNull();
        expect(input).toHaveFocus();

        type(required.label, required.value);
        submitDetails();
        expect(await screen.findByTestId("payment-guest")).toHaveTextContent(guest);

        fireEvent.click(screen.getByRole("button", { name: "Complete payment" }));
        await screen.findByTestId("confirmation-view");
        expect(mockConfirmForVenue).toHaveBeenCalledWith(
          "the-oak-table",
          "hold_1",
          expect.objectContaining({ guestName: "Jane Doe", ...sent })
        );
      }
    );

    it("collects both email and phone when the venue requires both", async () => {
      requireContact({ requireEmail: true, requirePhone: true });
      renderPage("/book/the-oak-table/checkout?holdId=hold_1");

      const emailInput = await screen.findByLabelText(/^Email/);
      const phoneInput = screen.getByLabelText(/^Phone/);
      expect(emailInput).toBeRequired();
      expect(phoneInput).toBeRequired();
      expect(screen.queryByTestId("payment-step")).toBeNull();

      type("Name", "Jane Doe");
      type("Email", "jane@example.com");
      submitDetails();
      expect(screen.queryByTestId("payment-step")).toBeNull();
      expect(phoneInput).toHaveFocus();

      type("Phone", "5551234567");
      submitDetails();
      expect(await screen.findByTestId("payment-guest")).toHaveTextContent(
        "Jane Doe|jane@example.com|5551234567"
      );

      fireEvent.click(screen.getByRole("button", { name: "Complete payment" }));
      await screen.findByTestId("confirmation-view");
      expect(mockConfirmForVenue).toHaveBeenCalledWith(
        "the-oak-table",
        "hold_1",
        expect.objectContaining({
          guestName: "Jane Doe",
          guestEmail: "jane@example.com",
          guestPhone: "5551234567",
        })
      );
    });

    it("keeps what the guest typed when they go back from payment", async () => {
      requireContact({ requirePhone: true });
      renderPage("/book/the-oak-table/checkout?holdId=hold_1");
      await screen.findByLabelText(/^Phone/);
      type("Name", "Jane Doe");
      type("Phone", "5551234567");
      submitDetails();

      fireEvent.click(await screen.findByRole("button", { name: "Back to details" }));

      expect(await screen.findByLabelText(/^Phone/)).toHaveValue("5551234567");
      expect(screen.getByLabelText(/^Name/)).toHaveValue("Jane Doe");
      expect(screen.queryByTestId("payment-step")).toBeNull();
    });

    it("preserves the extended hold expiry when returning from payment to guest details", async () => {
      requireContact({ requirePhone: true });
      mockGetForVenue.mockResolvedValueOnce({
        ...holdFixture,
        expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      });
      renderPage("/book/the-oak-table/checkout?holdId=hold_1");

      await screen.findByLabelText(/^Phone/);
      type("Name", "Jane Doe");
      type("Phone", "5551234567");
      submitDetails();

      fireEvent.click(await screen.findByRole("button", { name: "Extend hold" }));
      fireEvent.click(screen.getByRole("button", { name: "Back to details" }));

      await screen.findByLabelText(/^Phone/);
      expect(screen.getByText(/2[45]:\d{2}/)).toBeInTheDocument();
    });

    it("does not render a back or cancel button on the details step that releases the hold", async () => {
      requireContact({ requirePhone: true });
      renderPage("/book/the-oak-table/checkout?holdId=hold_1");

      await screen.findByLabelText(/^Phone/);
      expect(screen.queryByRole("button", { name: /back/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /cancel/i })).toBeNull();
      expect(mockReleaseForVenue).not.toHaveBeenCalled();
      expect(window.sessionStorage.getItem("mbe:checkout-session:hold_1")).toBe("sess_secret");
    });

    it("keeps sending the contact details when confirm retries after a 402", async () => {
      requireContact({ requireEmail: true, requirePhone: true });
      mockConfirmForVenue
        .mockReset()
        .mockRejectedValueOnce(
          new ApiClientError({
            type: "about:blank",
            title: "Payment Required",
            status: 402,
            detail: "Deposit pending",
          })
        )
        .mockResolvedValueOnce({
          reservation: { id: "res_retry_1", status: "CONFIRMED" },
          manageToken: "manage_retry_1",
        });

      renderPage("/book/the-oak-table/checkout?holdId=hold_1");

      await screen.findByLabelText(/^Email/);
      type("Name", "Jane Doe");
      type("Email", "jane@example.com");
      type("Phone", "5551234567");
      submitDetails();

      await screen.findByTestId("payment-step");
      fireEvent.click(screen.getByRole("button", { name: "Complete payment" }));

      expect(
        await screen.findByTestId("confirmation-view", {}, { timeout: 3000 })
      ).toHaveTextContent("res_retry_1");
      expect(mockConfirmForVenue).toHaveBeenCalledTimes(2);
      const expectedBody = expect.objectContaining({
        guestName: "Jane Doe",
        guestEmail: "jane@example.com",
        guestPhone: "5551234567",
      });
      expect(mockConfirmForVenue).toHaveBeenNthCalledWith(
        1,
        "the-oak-table",
        "hold_1",
        expectedBody
      );
      expect(mockConfirmForVenue).toHaveBeenNthCalledWith(
        2,
        "the-oak-table",
        "hold_1",
        expectedBody
      );
      expect(window.sessionStorage.getItem("mbe:checkout-session:hold_1")).toBeNull();
    });
  });

  // #13902: an agent's checkout link carries a signed token that says who the guest is.
  describe("with a guest token in the link", () => {
    const GUEST_KEY = "mbe:checkout-guest:hold_1";
    const url = "/book/the-oak-table/checkout?holdId=hold_1#session=sess_secret&guest=gc1.p.s";
    const missing = (email: boolean, phone: boolean) =>
      mockGetForVenue.mockResolvedValue({
        ...holdFixture,
        guestContactMissing: { email, phone },
      });

    beforeEach(() => {
      mockGetPublicConfig.mockResolvedValue({
        ...venueConfigFixture,
        settings: { requireEmail: true },
      });
      mockConfirmForVenue.mockResolvedValue({ reservation: { id: "res_1" } });
      window.history.replaceState(null, "", url);
    });

    it("stores the token, strips it from the URL and asks for nothing the record has", async () => {
      missing(false, false);
      renderPage(url);

      expect(await screen.findByTestId("payment-guest-token")).toHaveTextContent("gc1.p.s");
      expect(mockSetGuestToken).toHaveBeenCalledWith("gc1.p.s");
      expect(window.sessionStorage.getItem(GUEST_KEY)).toBe("gc1.p.s");
      expect(window.location.hash).toBe("");
      expect(screen.queryByLabelText(/^Email/)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Complete payment" }));
      await screen.findByTestId("confirmation-view");
      expect(mockConfirmForVenue).toHaveBeenCalledWith("the-oak-table", "hold_1", {});
      expect(window.sessionStorage.getItem(GUEST_KEY)).toBeNull();
    });

    it("keeps the token across a reload", async () => {
      window.sessionStorage.setItem("mbe:checkout-session:hold_1", "sess_secret");
      window.sessionStorage.setItem(GUEST_KEY, "gc1.stored.s");
      missing(false, false);

      renderPage("/book/the-oak-table/checkout?holdId=hold_1");

      await screen.findByTestId("payment-step");
      expect(mockSetGuestToken).toHaveBeenCalledWith("gc1.stored.s");
    });

    // What the guest types replaces the record on the booking, so the form asks for all of it.
    it("asks with the ordinary details form when the record lacks a required detail", async () => {
      missing(true, false);
      renderPage(url);

      const email = await screen.findByLabelText(/^Email/);
      fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Jane Doe" } });
      fireEvent.change(email, { target: { value: "jane@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Complete Reservation" }));
      fireEvent.click(await screen.findByRole("button", { name: "Complete payment" }));
      await screen.findByTestId("confirmation-view");

      expect(mockConfirmForVenue.mock.calls[0]![2]).toMatchObject({
        guestName: "Jane Doe",
        guestEmail: "jane@example.com",
      });
    });

    it("says the link is not valid when the server refuses the token", async () => {
      mockGetForVenue.mockRejectedValue(
        new ApiClientError({
          type: "about:blank",
          title: "Forbidden",
          status: 403,
          detail: "nope",
          code: "GUEST_LINK_INVALID",
        })
      );

      renderPage(url);

      expect(await screen.findByText("Checkout link not valid")).toBeInTheDocument();
      expect(screen.queryByTestId("payment-step")).toBeNull();
    });
  });
});
