import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { goAhead } from "../../test/answer-question.js";
import React from "react";
import { ApiClientError } from "@mbe/api-client";
import { PaymentStep } from "./PaymentStep.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import type { DepositConfig } from "@mbe/types";
import enUS from "../../i18n/catalogs/en-US.json";
import frCA from "../../i18n/catalogs/fr-CA.json";
import { localeRuntime } from "../../i18n/runtime.js";

const capturedElementsOptions = vi.hoisted(() => ({ current: null as unknown }));

// Mock Stripe
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children, options }: { children: React.ReactNode; options?: unknown }) => {
    capturedElementsOptions.current = options;
    return <div data-testid="stripe-elements">{children}</div>;
  },
  PaymentElement: () => <div data-testid="payment-element" />,
  useStripe: vi.fn(),
  useElements: vi.fn(),
}));

// The "/pure" entry defers injecting Stripe.js until loadStripe() is called;
// the main entry injects the script on import, so the booking page would load it eagerly.
vi.mock("@stripe/stripe-js/pure", () => ({
  loadStripe: vi.fn().mockResolvedValue({}),
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  ConfirmDialog: ({
    open,
    title,
    confirmLabel,
    onConfirm,
  }: {
    open: boolean;
    title: string;
    confirmLabel: string;
    onConfirm: () => void;
  }) =>
    open ? (
      <div role="alertdialog" aria-label={title}>
        <button onClick={onConfirm}>{confirmLabel}</button>
      </div>
    ) : null,
  Button: ({
    children,
    onClick,
    disabled,
    variant,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    variant?: string;
  }) => (
    <button
      data-testid={
        variant === "ghost"
          ? "back-button"
          : variant === "secondary"
            ? "cancel-button"
            : "pay-button"
      }
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  ),
  Alert: ({
    children,
    variant,
    title,
  }: {
    children: React.ReactNode;
    variant?: string;
    title?: string;
  }) => (
    <div data-testid="alert" data-variant={variant}>
      {title && <strong data-testid="alert-title">{title}</strong>}
      {children}
    </div>
  ),
  Text: ({
    children,
    as: Tag = "span",
    ...rest
  }: {
    children: React.ReactNode;
    as?: React.ElementType;
    [key: string]: unknown;
  }) => <Tag {...rest}>{children}</Tag>,
}));

const mockDepositConfig: DepositConfig = {
  enabled: true,
  amountCents: 2500,
  currency: "usd",
  depositType: "flat",
  freeCancellationHours: 24,
  lateCancellationFeePercent: 50,
  noShowFeePercent: 100,
};

const mockApi = {
  publicVenue: {
    depositIntent: vi.fn(),
  },
  holds: {
    getSessionId: vi.fn(),
  },
};

describe("PaymentStep", () => {
  const defaultProps = {
    api: mockApi as unknown as BookingWidgetApiClient,
    depositConfig: mockDepositConfig,
    partySize: 2,
    holdId: "hold-123",
    guest: { name: "Jane Doe", email: "jane@example.com", phone: "" },
    onSuccess: vi.fn(),
    onHoldExtended: vi.fn(),
    venueSlug: "test-venue",
    stripePublishableKey: "pk_test_key",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    capturedElementsOptions.current = null;
    mockApi.holds.getSessionId.mockReturnValue("sess-123");
    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_default",
      intentType: "payment",
      depositId: "dep-default",
      amountCents: 2500,
      currency: "usd",
    });
  });

  it("passes a checkout guest token to the deposit intent (#13902)", async () => {
    render(<PaymentStep {...defaultProps} guestToken="gc1.p.s" />);

    await waitFor(() => expect(mockApi.publicVenue.depositIntent).toHaveBeenCalled());
    expect(mockApi.publicVenue.depositIntent.mock.calls[0]![3]).toBe("gc1.p.s");
  });

  it("renders deposit amount for flat fee", async () => {
    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    expect(screen.getAllByText(/\$25\.00/).length).toBeGreaterThan(0);
  });

  it("renders deposit amount for per-person fee", async () => {
    const perPersonConfig: DepositConfig = {
      ...mockDepositConfig,
      depositType: "per_person",
      amountCents: 1000,
    };
    render(<PaymentStep {...defaultProps} depositConfig={perPersonConfig} partySize={3} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    // 3 guests * $10 = $30
    expect(screen.getAllByText(/\$30\.00/).length).toBeGreaterThan(0);
  });

  it("renders cancellation policy summary", async () => {
    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    expect(screen.getByText(/free cancellation/i)).toBeDefined();
    expect(screen.getByText(/24/)).toBeDefined();
  });

  it("renders the consent screen's late-fee dollar amount from the charged TOTAL for per_person venues, and discloses the no-show term", async () => {
    const perPersonConfig: DepositConfig = {
      ...mockDepositConfig,
      depositType: "per_person",
      amountCents: 1000, // $10/guest
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    };
    render(<PaymentStep {...defaultProps} depositConfig={perPersonConfig} partySize={4} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    // Total deposit = $10 x 4 guests = $40; 50% late fee = $20.00 (NOT $5.00, the per-person base)
    expect(screen.getByText(/free cancellation/i).textContent).toContain("$20.00");
    // No-show disclosure must be visible before the guest authorizes the hold
    expect(screen.getByText(/no-show/i)).toBeDefined();
  });

  it("loads Stripe.js through the side-effect-free /pure entry with the publishable key", async () => {
    const { loadStripe } = await import("@stripe/stripe-js/pure");
    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    expect(loadStripe).toHaveBeenCalledWith("pk_test_key", { locale: "en" });
  });

  it.each([
    [409, 1, /already a deposit/i],
    [422, 0, /doesn't need a deposit/i],
  ])(
    "after a %i from the deposit request, reports an existing deposit %i times (#15455)",
    async (status, calls, sentence) => {
      const onDepositExists = vi.fn(async () => undefined);
      mockApi.publicVenue.depositIntent.mockRejectedValueOnce(
        new ApiClientError(
          { type: "about:blank", title: "Refused", status, detail: "Refused." },
          "POST",
          "/public/v1/venues/test-venue/deposits/intent"
        )
      );

      render(<PaymentStep {...defaultProps} onDepositExists={onDepositExists} />);

      await screen.findByText(sentence);
      expect(onDepositExists).toHaveBeenCalledTimes(calls);
    }
  );

  // A refusal here must not lock the guest in or outlive a retry (#15460).
  it("gives the reason a resumed booking was refused, then the retry's own answer", async () => {
    const refuse = (status: number, detail: string) =>
      new ApiClientError({ type: "about:blank", title: "Refused", status, detail }, "POST", "/x");
    mockApi.publicVenue.depositIntent
      .mockRejectedValueOnce(refuse(409, "Refused."))
      .mockRejectedValueOnce(refuse(422, "Refused."));
    const onDepositExists = vi.fn(async () => refuse(422, "The venue is closed that night."));
    render(<PaymentStep {...defaultProps} onCancel={vi.fn()} onDepositExists={onDepositExists} />);

    expect(await screen.findByText("The venue is closed that night.")).toBeInTheDocument();
    expect(screen.queryByText(/already a deposit/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: /authorize/i }));

    expect(await screen.findByText(/doesn't need a deposit/i)).toBeInTheDocument();
    expect(screen.queryByText("The venue is closed that night.")).not.toBeInTheDocument();
  });

  describe("in the language the guest picked (#14800)", () => {
    afterEach(async () => {
      await act(async () => {
        await localeRuntime.changeLocale("en-US");
      });
    });

    it.each([
      [409, frCA.bookingWidget.payment.depositExists],
      [422, frCA.bookingWidget.payment.depositNotNeeded],
      [404, frCA.bookingWidget.errors.holdExpired],
      [502, frCA.guestApiError.serverError],
    ])("words a %i from the deposit request in French", async (status, sentence) => {
      await localeRuntime.changeLocale("fr-CA");
      mockApi.publicVenue.depositIntent.mockRejectedValueOnce(
        new ApiClientError(
          { type: "about:blank", title: "Refused", status, detail: "Our own English sentence." },
          "POST",
          "/public/v1/venues/test-venue/deposits/intent"
        )
      );

      render(<PaymentStep {...defaultProps} />);

      expect(await screen.findByText(sentence)).toBeDefined();
      expect(screen.queryByText(/our own english/i)).toBeNull();
    });

    it("words a failed card confirmation for a guest, not for staff", async () => {
      const { useStripe, useElements } = await import("@stripe/react-stripe-js");
      vi.mocked(useStripe).mockReturnValue({
        confirmPayment: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
      } as never);
      vi.mocked(useElements).mockReturnValue({} as never);

      render(<PaymentStep {...defaultProps} />);
      await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
      fireEvent.click(screen.getByTestId("pay-button"));

      expect(await screen.findByText(enUS.guestApiError.network)).toBeDefined();
    });

    const switchToFrench = () => act(() => localeRuntime.changeLocale("fr-CA"));

    it("re-words a refused deposit when the guest switches language", async () => {
      mockApi.publicVenue.depositIntent.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      render(<PaymentStep {...defaultProps} />);
      expect(await screen.findByText(enUS.guestApiError.network)).toBeDefined();

      await switchToFrench();

      expect(await screen.findByText(frCA.guestApiError.network)).toBeDefined();
    });

    // Stripe words a refusal in the language it was loaded with, and loading it again would
    // empty the card form.
    it("keeps Stripe's reason between two kinds of English", async () => {
      const { useStripe, useElements } = await import("@stripe/react-stripe-js");
      vi.mocked(useStripe).mockReturnValue({
        confirmPayment: vi
          .fn()
          .mockResolvedValue({ error: { message: "Your card was declined." } }),
      } as never);
      vi.mocked(useElements).mockReturnValue({} as never);
      render(<PaymentStep {...defaultProps} />);
      await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
      await act(() => localeRuntime.changeLocale("en-GB"));

      fireEvent.click(screen.getByTestId("pay-button"));

      expect(await screen.findByText("Your card was declined.")).toBeDefined();
    });

    it("drops Stripe's own words once they are in the wrong language", async () => {
      const { useStripe, useElements } = await import("@stripe/react-stripe-js");
      vi.mocked(useStripe).mockReturnValue({
        confirmPayment: vi
          .fn()
          .mockResolvedValue({ error: { message: "Your card was declined." } }),
      } as never);
      vi.mocked(useElements).mockReturnValue({} as never);
      render(<PaymentStep {...defaultProps} />);
      await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
      fireEvent.click(screen.getByTestId("pay-button"));
      expect(await screen.findByText("Your card was declined.")).toBeDefined();

      await switchToFrench();

      expect(await screen.findByText(frCA.bookingWidget.payment.failed)).toBeDefined();
      expect(screen.queryByText("Your card was declined.")).toBeNull();
      expect(capturedElementsOptions.current).toMatchObject({ locale: "fr-CA" });
    });

    it.each([
      ["en-US", "en"],
      ["en-GB", "en-GB"],
      ["es-MX", "es-419"],
      ["fr-CA", "fr-CA"],
    ] as const)("asks Stripe for %s card messages as %s", async (language, locale) => {
      const { loadStripe } = await import("@stripe/stripe-js/pure");
      await localeRuntime.changeLocale(language);

      render(<PaymentStep {...defaultProps} />);
      await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

      expect(loadStripe).toHaveBeenCalledWith("pk_test_key", { locale });
      expect(capturedElementsOptions.current).toMatchObject({ locale });
    });
  });

  it("renders Stripe Elements with clientSecret and PaymentElement (#12870)", async () => {
    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    expect(screen.getByTestId("stripe-elements")).toBeDefined();
    expect(capturedElementsOptions.current).toMatchObject({
      clientSecret: "pi_secret_default",
    });
  });

  it("programmatically associates the Card Details label with the PaymentElement container via aria-labelledby", async () => {
    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    const label = screen.getByText("Card Details");
    expect(label.id).toBeTruthy();

    const paymentElement = screen.getByTestId("payment-element");
    const labelledContainer = paymentElement.closest("[aria-labelledby]");
    expect(labelledContainer).not.toBeNull();
    expect(labelledContainer?.getAttribute("aria-labelledby")).toBe(label.id);
  });

  it("passes resolved concrete appearance colors (never raw CSS var strings) to Stripe Elements (#12869, #12870)", async () => {
    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    const opts = capturedElementsOptions.current as {
      appearance?: { variables?: { colorText?: string; colorTextPlaceholder?: string } };
    };
    expect(opts?.appearance?.variables?.colorText).toBeTruthy();
    expect(JSON.stringify(opts?.appearance)).not.toContain("var(");
  });

  it("renders Back and Cancel escape hatches so guests are never trapped on payment (#12869)", async () => {
    const onBack = vi.fn();
    const onCancel = vi.fn();
    render(<PaymentStep {...defaultProps} onBack={onBack} onCancel={onCancel} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

    fireEvent.click(screen.getByTestId("back-button"));
    expect(onBack).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("cancel-button"));
    goAhead("Cancel booking");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("disables Back once a card is authorized and finalizeError is shown (#12869)", async () => {
    const onBack = vi.fn();
    render(
      <PaymentStep
        {...defaultProps}
        onBack={onBack}
        finalizeError="Payment authorized, confirmation failed"
      />
    );
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

    expect(screen.getByTestId("back-button")).toBeDisabled();
  });

  it("reuses hoisted existingClientSecret after Back -> Forward without re-calling depositIntent (#12869)", async () => {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    const confirmPayment = vi.fn().mockResolvedValue({ paymentIntent: { id: "pi_reused_123" } });
    vi.mocked(useStripe).mockReturnValue({ confirmPayment } as never);
    const mockElements = { submit: vi.fn() };
    vi.mocked(useElements).mockReturnValue(mockElements as never);

    const onSuccess = vi.fn();
    render(
      <PaymentStep
        {...defaultProps}
        guest={{ name: "Jane Edited", email: "edited@example.com", phone: "" }}
        existingClientSecret="pi_secret_hoisted"
        existingIntentType="payment"
        onSuccess={onSuccess}
      />
    );

    fireEvent.click(screen.getByTestId("pay-button"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("pi_reused_123"));
    expect(mockApi.publicVenue.depositIntent).not.toHaveBeenCalled();
    expect(confirmPayment).toHaveBeenCalledWith({
      elements: mockElements,
      redirect: "if_required",
    });
  });

  it("confirms via stripe.confirmSetup when intentType is 'setup' (>6 days advance booking, #12870)", async () => {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    const confirmSetup = vi
      .fn()
      .mockResolvedValue({ setupIntent: { id: "seti_adv_123", status: "succeeded" } });
    const confirmPayment = vi.fn();
    vi.mocked(useStripe).mockReturnValue({ confirmSetup, confirmPayment } as never);
    const mockElements = { submit: vi.fn() };
    vi.mocked(useElements).mockReturnValue(mockElements as never);

    mockApi.publicVenue.depositIntent.mockResolvedValueOnce({
      clientSecret: "seti_secret_adv",
      intentType: "setup",
      depositId: "dep-setup",
      amountCents: 2500,
      currency: "usd",
      holdExpiresAt: "2026-12-20T18:20:00.000Z",
    });

    const onIntentCreated = vi.fn();
    render(<PaymentStep {...defaultProps} onIntentCreated={onIntentCreated} />);

    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    expect(screen.getByText(/saved securely on file/i)).toBeDefined();
    expect(screen.getByTestId("pay-button").textContent).toBe("Save Payment Method");
    expect(onIntentCreated).toHaveBeenCalledWith("hold-123", "seti_secret_adv", "setup", 2500);

    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => expect(defaultProps.onSuccess).toHaveBeenCalledWith("seti_adv_123"));
    expect(confirmSetup).toHaveBeenCalledWith({
      elements: mockElements,
      redirect: "if_required",
    });
    expect(confirmPayment).not.toHaveBeenCalled();
  });

  it.each([
    ["payment", /will be authorized for/i],
    ["setup", /saved securely on file/i],
  ] as const)(
    "says before a %s deposit that dining costs the guest none of it (#14411)",
    async (intentType, notice) => {
      mockApi.publicVenue.depositIntent.mockResolvedValueOnce({
        clientSecret: "secret",
        intentType,
        depositId: "dep-1",
        amountCents: 2500,
        currency: "usd",
        holdExpiresAt: "2026-12-20T18:20:00.000Z",
      });
      const depositConfig = { ...defaultProps.depositConfig, freeCancellationHours: 24 };
      render(<PaymentStep {...defaultProps} depositConfig={depositConfig} />);
      const shown = (await screen.findByText(notice)).textContent;
      expect(shown).toMatch(/only be charged .*if you cancel late or don't show up/);
    }
  );

  it.each([
    ["payment", 24],
    ["payment", null],
    ["setup", 24],
    ["setup", null],
  ] as const)(
    "says before a %s deposit that dining costs the table upgrade fee (#14805, free cancellation %s)",
    async (intentType, freeCancellationHours) => {
      mockApi.publicVenue.depositIntent.mockResolvedValueOnce({
        clientSecret: "secret",
        intentType,
        depositId: "dep-1",
        amountCents: 2500,
        currency: "usd",
        holdExpiresAt: "2026-12-20T18:20:00.000Z",
      });
      const depositConfig = {
        ...defaultProps.depositConfig,
        freeCancellationHours,
        upgradeFeeCents: 1000,
      };
      render(<PaymentStep {...defaultProps} depositConfig={depositConfig} />);
      const shown = (
        await screen.findByText(
          intentType === "setup" ? /saved securely on file/i : /will be authorized for/i
        )
      ).textContent;
      expect(shown).toMatch(/When you dine, .*\$10\.00 table upgrade fee/);
      expect(shown).not.toMatch(/only be charged/);
      expect(shown).toMatch(
        freeCancellationHours === null ? /no late-cancellation or no-show fee/ : /up to \$25\.00/
      );
      expect(mockApi.publicVenue.depositIntent.mock.calls[0]![1]).toMatchObject({
        shownUpgradeFeeCents: 1000,
      });
    }
  );

  it.each([
    ["payment", /will be authorized for/i],
    ["setup", /saved securely on file/i],
  ] as const)(
    "says before a %s deposit that nothing is charged when the venue has no cancellation policy (#14685)",
    async (intentType, notice) => {
      mockApi.publicVenue.depositIntent.mockResolvedValueOnce({
        clientSecret: "secret",
        intentType,
        depositId: "dep-1",
        amountCents: 2500,
        currency: "usd",
        holdExpiresAt: "2026-12-20T18:20:00.000Z",
      });
      const depositConfig = { ...defaultProps.depositConfig, freeCancellationHours: null };
      render(<PaymentStep {...defaultProps} depositConfig={depositConfig} />);
      const shown = (await screen.findByText(notice)).textContent;
      expect(shown).toMatch(/no late-cancellation or no-show fee/);
      expect(shown).not.toMatch(/cancel late/);
    }
  );

  it("reads scoped dark VenueThemeScope colors from the container over documentElement (#12869)", async () => {
    const darkScopeText = "#f8fafc";
    const scopeStyle = { "--rialto-text-primary": darkScopeText } as React.CSSProperties;
    document.documentElement.style.setProperty("--rialto-text-primary", "#1a1a1a");
    try {
      render(
        <div style={scopeStyle}>
          <PaymentStep {...defaultProps} existingClientSecret="pi_secret_dark" />
        </div>
      );
      await waitFor(() => {
        const opts = capturedElementsOptions.current as {
          appearance?: { variables?: { colorText?: string } };
        };
        expect(opts?.appearance?.variables?.colorText).toBe(darkScopeText);
      });
    } finally {
      document.documentElement.style.removeProperty("--rialto-text-primary");
    }
  });

  it("shows loading state while processing", async () => {
    const stripeModule = await import("@stripe/react-stripe-js");
    const { useStripe, useElements } = vi.mocked(stripeModule);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (useStripe as any).mockReturnValue({
      confirmPayment: vi.fn().mockReturnValue(new Promise(() => {})),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (useElements as any).mockReturnValue({});

    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

    const payButton = screen.getByTestId("pay-button");
    fireEvent.click(payButton);
    expect(payButton).toBeDisabled();
  });

  it("shows error when payment fails", async () => {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmPayment: vi.fn().mockResolvedValue({ error: { message: "Card declined" } }),
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({} as unknown as ReturnType<typeof useElements>);

    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => {
      expect(screen.getByTestId("alert")).toBeDefined();
      expect(screen.getAllByText(/card declined/i).length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId("alert-title").textContent).toBe("Payment didn't go through");
  });

  it("shows the house error sentence, not the raw request line, when the deposit-intent request fails", async () => {
    mockApi.publicVenue.depositIntent.mockRejectedValueOnce(
      new ApiClientError(
        { type: "about:blank", title: "Server Error", status: 500, detail: "Server error" },
        "POST",
        "/public/v1/venues/test-venue/deposits/intent"
      )
    );

    render(<PaymentStep {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByTestId("alert")).toBeDefined();
      expect(screen.getByText(enUS.guestApiError.serverError)).toBeDefined();
    });
    expect(screen.queryByText(/POST .* failed/i)).toBeNull();
  });

  it("calls onSuccess with paymentIntentId on success", async () => {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmPayment: vi.fn().mockResolvedValue({
        paymentIntent: { id: "pi_test_123", status: "requires_capture" },
      }),
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({} as unknown as ReturnType<typeof useElements>);

    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => {
      expect(defaultProps.onSuccess).toHaveBeenCalledWith("pi_test_123");
    });
  });

  async function stubAuthorisingStripe(confirmPayment: ReturnType<typeof vi.fn>) {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmPayment,
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({} as unknown as ReturnType<typeof useElements>);
  }

  it("reports the hold's new expiry once payment starts (the one extension)", async () => {
    await stubAuthorisingStripe(
      vi.fn().mockResolvedValue({ paymentIntent: { id: "pi_1", status: "requires_capture" } })
    );
    mockApi.publicVenue.depositIntent.mockResolvedValueOnce({
      clientSecret: "pi_secret_test",
      intentType: "payment",
      depositId: "dep-1",
      amountCents: 2500,
      currency: "usd",
      holdExpiresAt: "2026-05-20T18:20:00.000Z",
    });

    render(<PaymentStep {...defaultProps} />);

    await waitFor(() => {
      expect(defaultProps.onHoldExtended).toHaveBeenCalledWith("2026-05-20T18:20:00.000Z");
    });
  });

  it("retries a declined card on the same payment intent, never asking for a second deposit", async () => {
    const confirmPayment = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Your card was declined." } })
      .mockResolvedValueOnce({ paymentIntent: { id: "pi_1", status: "requires_capture" } });
    await stubAuthorisingStripe(confirmPayment);
    mockApi.publicVenue.depositIntent.mockResolvedValueOnce({
      clientSecret: "pi_secret_test",
      intentType: "payment",
      depositId: "dep-1",
      amountCents: 2500,
      currency: "usd",
      holdExpiresAt: "2026-05-20T18:20:00.000Z",
    });

    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

    fireEvent.click(screen.getByTestId("pay-button"));
    await waitFor(() => expect(screen.getByTestId("alert")).toBeDefined());
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => expect(defaultProps.onSuccess).toHaveBeenCalledWith("pi_1"));
    expect(mockApi.publicVenue.depositIntent).toHaveBeenCalledTimes(1);
    expect(defaultProps.onHoldExtended).toHaveBeenCalledTimes(1);
    expect(confirmPayment).toHaveBeenCalledTimes(2);
  });

  it("shows why confirming after payment failed, and blocks a second charge while it runs", async () => {
    render(<PaymentStep {...defaultProps} finalizing finalizeError="Please try again" />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

    expect(screen.getByText("Please try again")).toBeDefined();
    expect((screen.getByTestId("pay-button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("retries onSuccess with the authorized intent id without re-calling confirmPayment", async () => {
    const confirmPayment = vi
      .fn()
      .mockResolvedValueOnce({ paymentIntent: { id: "pi_auth_1", status: "requires_capture" } });
    await stubAuthorisingStripe(confirmPayment);
    const onSuccess = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <PaymentStep {...defaultProps} onSuccess={onSuccess} onCancel={onCancel} />
    );
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

    fireEvent.click(screen.getByTestId("pay-button"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("pi_auth_1"));

    // Parent finalization failed: re-render with finalizeError and finalizing=false.
    rerender(
      <PaymentStep
        {...defaultProps}
        onSuccess={onSuccess}
        onCancel={onCancel}
        finalizing={false}
        finalizeError="Hold confirm failed"
      />
    );
    expect((screen.getByTestId("cancel-button") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("pay-button").textContent).toBe("Complete Reservation");
    fireEvent.click(screen.getByTestId("pay-button"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2));
    expect(onSuccess).toHaveBeenLastCalledWith("pi_auth_1");
    expect(confirmPayment).toHaveBeenCalledTimes(1);
  });

  it("locks Cancel on finalizeError/authorization while keeping Cancel enabled on decline", async () => {
    const confirmPayment = vi.fn().mockResolvedValueOnce({ error: { message: "Card declined" } });
    await stubAuthorisingStripe(confirmPayment);
    const { rerender } = render(<PaymentStep {...defaultProps} onCancel={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

    fireEvent.click(screen.getByTestId("pay-button"));
    await waitFor(() => expect(screen.getByTestId("alert")).toBeDefined());
    expect((screen.getByTestId("cancel-button") as HTMLButtonElement).disabled).toBe(false);

    rerender(
      <PaymentStep {...defaultProps} onCancel={vi.fn()} finalizeError="Hold confirm failed" />
    );
    expect((screen.getByTestId("cancel-button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("locks the fallback Cancel button when intent is absent and finalizeError is set", async () => {
    mockApi.holds.getSessionId.mockReturnValue(null);
    render(
      <PaymentStep {...defaultProps} onCancel={vi.fn()} finalizeError="Hold confirm failed" />
    );
    await waitFor(() => expect(screen.getByTestId("cancel-button")).toBeDefined());
    expect(screen.queryByTestId("payment-element")).toBeNull();
    expect(mockApi.publicVenue.depositIntent).not.toHaveBeenCalled();
    expect((screen.getByTestId("cancel-button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("ignores synchronous double-clicks before isProcessing renders", async () => {
    let finish: () => void = () => {};
    const confirmPayment = vi.fn(
      () =>
        new Promise<{ paymentIntent: { id: string; status: string } }>((resolve) => {
          finish = () => resolve({ paymentIntent: { id: "pi_once", status: "requires_capture" } });
        })
    );
    await stubAuthorisingStripe(confirmPayment);
    render(<PaymentStep {...defaultProps} />);
    await waitFor(() => expect(screen.getByTestId("payment-element")).toBeDefined());

    const payButton = screen.getByTestId("pay-button") as HTMLButtonElement;
    // Dispatch both clicks inside one act() batch before React flushes setIsProcessing(true).
    act(() => {
      payButton.click();
      payButton.click();
    });
    expect(confirmPayment).toHaveBeenCalledTimes(1);
    expect(payButton.disabled).toBe(true);

    finish();
    await waitFor(() => expect(defaultProps.onSuccess).toHaveBeenCalledWith("pi_once"));
  });

  it("sends the booking session id as deposit ownership proof (#6304)", async () => {
    render(<PaymentStep {...defaultProps} />);

    await waitFor(() => {
      expect(mockApi.publicVenue.depositIntent).toHaveBeenCalledWith(
        "test-venue",
        {
          holdId: "hold-123",
          guestEmail: "jane@example.com",
          guestName: "Jane Doe",
          guestPhone: undefined,
        },
        "sess-123"
      );
    });
  });

  it("shows an error and requests no payment intent when the booking session is gone", async () => {
    mockApi.holds.getSessionId.mockReturnValue(null);

    render(<PaymentStep {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByTestId("alert")).toBeDefined();
    });
    expect(mockApi.publicVenue.depositIntent).not.toHaveBeenCalled();
  });
});
