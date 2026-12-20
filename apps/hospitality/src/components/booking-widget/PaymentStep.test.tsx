import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import { ApiClientError } from "@mbe/api-client";
import { PaymentStep } from "./PaymentStep.js";
import type { BookingWidgetApiClient } from "./PaymentStep.js";
import type { DepositConfig } from "@mbe/types";
import { ERROR_COPY } from "../../lib/describe-api-error.js";

const capturedCardOptions = vi.hoisted(() => ({ current: null as unknown }));

// Mock Stripe
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="stripe-elements">{children}</div>
  ),
  CardElement: ({ options }: { options?: unknown }) => {
    capturedCardOptions.current = options;
    return <div data-testid="card-element" />;
  },
  useStripe: vi.fn(),
  useElements: vi.fn(),
}));

// The "/pure" entry defers injecting Stripe.js until loadStripe() is called;
// the main entry injects the script on import, so the booking page would load it eagerly.
vi.mock("@stripe/stripe-js/pure", () => ({
  loadStripe: vi.fn().mockResolvedValue({}),
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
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
    mockApi.holds.getSessionId.mockReturnValue("sess-123");
  });

  it("renders deposit amount for flat fee", () => {
    render(<PaymentStep {...defaultProps} />);
    expect(screen.getAllByText(/\$25\.00/).length).toBeGreaterThan(0);
  });

  it("renders deposit amount for per-person fee", () => {
    const perPersonConfig: DepositConfig = {
      ...mockDepositConfig,
      depositType: "per_person",
      amountCents: 1000,
    };
    render(<PaymentStep {...defaultProps} depositConfig={perPersonConfig} partySize={3} />);
    // 3 guests * $10 = $30
    expect(screen.getAllByText(/\$30\.00/).length).toBeGreaterThan(0);
  });

  it("renders cancellation policy summary", () => {
    render(<PaymentStep {...defaultProps} />);
    expect(screen.getByText(/free cancellation/i)).toBeDefined();
    expect(screen.getByText(/24/)).toBeDefined();
  });

  it("renders the consent screen's late-fee dollar amount from the charged TOTAL for per_person venues, and discloses the no-show term", () => {
    const perPersonConfig: DepositConfig = {
      ...mockDepositConfig,
      depositType: "per_person",
      amountCents: 1000, // $10/guest
      lateCancellationFeePercent: 50,
      noShowFeePercent: 100,
    };
    render(<PaymentStep {...defaultProps} depositConfig={perPersonConfig} partySize={4} />);
    // Total deposit = $10 x 4 guests = $40; 50% late fee = $20.00 (NOT $5.00, the per-person base)
    expect(screen.getByText(/free cancellation/i).textContent).toContain("$20.00");
    // No-show disclosure must be visible before the guest authorizes the hold
    expect(screen.getByText(/no-show/i)).toBeDefined();
  });

  it("loads Stripe.js through the side-effect-free /pure entry with the publishable key", async () => {
    const { loadStripe } = await import("@stripe/stripe-js/pure");
    render(<PaymentStep {...defaultProps} />);
    expect(loadStripe).toHaveBeenCalledWith("pk_test_key");
  });

  it("renders Stripe card element", () => {
    render(<PaymentStep {...defaultProps} />);
    expect(screen.getByTestId("stripe-elements")).toBeDefined();
    expect(screen.getByTestId("card-element")).toBeDefined();
  });

  it("programmatically associates the Card Details label with the CardElement container via aria-labelledby", () => {
    render(<PaymentStep {...defaultProps} />);
    const label = screen.getByText("Card Details");
    expect(label.id).toBeTruthy();

    const cardElement = screen.getByTestId("card-element");
    const labelledContainer = cardElement.closest("[aria-labelledby]");
    expect(labelledContainer).not.toBeNull();
    expect(labelledContainer?.getAttribute("aria-labelledby")).toBe(label.id);
  });

  it("passes resolved concrete colors (never raw CSS var strings) to Stripe CardElement (#12869)", () => {
    render(<PaymentStep {...defaultProps} />);
    const opts = capturedCardOptions.current as {
      style?: { base?: { color?: string; "::placeholder"?: { color?: string } } };
    };
    expect(opts?.style?.base?.color).toBeTruthy();
    expect(opts?.style?.base?.color).not.toContain("var(");
    expect(opts?.style?.base?.["::placeholder"]?.color).not.toContain("var(");
  });

  it("renders Back and Cancel escape hatches so guests are never trapped on payment (#12869)", () => {
    const onBack = vi.fn();
    const onCancel = vi.fn();
    render(<PaymentStep {...defaultProps} onBack={onBack} onCancel={onCancel} />);

    fireEvent.click(screen.getByTestId("back-button"));
    expect(onBack).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("cancel-button"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("disables Back once a card is authorized and finalizeError is shown (#12869)", () => {
    const onBack = vi.fn();
    render(
      <PaymentStep
        {...defaultProps}
        onBack={onBack}
        finalizeError="Payment authorized, confirmation failed"
      />
    );

    expect(screen.getByTestId("back-button")).toBeDisabled();
  });

  it("reuses hoisted existingClientSecret after Back -> Forward without re-calling depositIntent (#12869)", async () => {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    const confirmCardPayment = vi
      .fn()
      .mockResolvedValue({ paymentIntent: { id: "pi_reused_123" } });
    vi.mocked(useStripe).mockReturnValue({ confirmCardPayment } as never);
    const mockCardElement = { mount: vi.fn() };
    vi.mocked(useElements).mockReturnValue({
      getElement: vi.fn().mockReturnValue(mockCardElement),
    } as never);

    const onSuccess = vi.fn();
    render(
      <PaymentStep
        {...defaultProps}
        guest={{ name: "Jane Edited", email: "edited@example.com", phone: "" }}
        existingClientSecret="pi_secret_hoisted"
        onSuccess={onSuccess}
      />
    );

    fireEvent.click(screen.getByTestId("pay-button"));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith("pi_reused_123"));
    expect(mockApi.publicVenue.depositIntent).not.toHaveBeenCalled();
    expect(confirmCardPayment).toHaveBeenCalledWith("pi_secret_hoisted", expect.anything());
  });

  it("reads scoped dark VenueThemeScope colors from the card container over documentElement (#12869)", () => {
    const darkScopeText = "#f8fafc";
    const scopeStyle = { "--rialto-text-primary": darkScopeText } as React.CSSProperties;
    document.documentElement.style.setProperty("--rialto-text-primary", "#1a1a1a");
    try {
      render(
        <div style={scopeStyle}>
          <PaymentStep {...defaultProps} />
        </div>
      );
      const opts = capturedCardOptions.current as {
        style?: { base?: { color?: string } };
      };
      expect(opts?.style?.base?.color).toBe(darkScopeText);
    } finally {
      document.documentElement.style.removeProperty("--rialto-text-primary");
    }
  });

  it("shows loading state while processing", async () => {
    const stripeModule = await import("@stripe/react-stripe-js");
    const { useStripe, useElements } = vi.mocked(stripeModule);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (useStripe as any).mockReturnValue({
      confirmCardPayment: vi.fn().mockReturnValue(new Promise(() => {})),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (useElements as any).mockReturnValue({
      getElement: vi.fn().mockReturnValue({}),
    });
    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_test",
      depositId: "dep-1",
      amountCents: 2500,
      currency: "usd",
    });

    render(<PaymentStep {...defaultProps} />);
    const payButton = screen.getByTestId("pay-button");
    fireEvent.click(payButton);
    expect(payButton).toBeDisabled();
  });

  it("shows error when payment fails", async () => {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmCardPayment: vi.fn().mockResolvedValue({ error: { message: "Card declined" } }),
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({
      getElement: vi.fn().mockReturnValue({}),
    } as unknown as ReturnType<typeof useElements>);

    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_test",
      depositId: "dep-1",
      amountCents: 2500,
      currency: "usd",
    });

    render(<PaymentStep {...defaultProps} />);
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => {
      expect(screen.getByTestId("alert")).toBeDefined();
      expect(screen.getAllByText(/card declined/i).length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId("alert-title").textContent).toBe("Payment didn't go through");
  });

  it("shows the house error sentence, not the raw request line, when the deposit-intent request fails", async () => {
    mockApi.publicVenue.depositIntent.mockRejectedValue(
      new ApiClientError(
        { type: "about:blank", title: "Server Error", status: 500, detail: "Server error" },
        "POST",
        "/public/v1/venues/test-venue/deposits/intent"
      )
    );

    render(<PaymentStep {...defaultProps} />);
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => {
      expect(screen.getByTestId("alert")).toBeDefined();
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    });
    expect(screen.queryByText(/POST .* failed/i)).toBeNull();
  });

  it("calls onSuccess with paymentIntentId on success", async () => {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmCardPayment: vi.fn().mockResolvedValue({
        paymentIntent: { id: "pi_test_123", status: "requires_capture" },
      }),
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({
      getElement: vi.fn().mockReturnValue({}),
    } as unknown as ReturnType<typeof useElements>);

    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_test",
      depositId: "dep-1",
      amountCents: 2500,
      currency: "usd",
    });

    render(<PaymentStep {...defaultProps} />);
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => {
      expect(defaultProps.onSuccess).toHaveBeenCalledWith("pi_test_123");
    });
  });

  async function stubAuthorisingStripe(confirmCardPayment: ReturnType<typeof vi.fn>) {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmCardPayment,
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({
      getElement: vi.fn().mockReturnValue({ mount: vi.fn() }),
    } as unknown as ReturnType<typeof useElements>);
  }

  it("reports the hold's new expiry once payment starts (the one extension)", async () => {
    await stubAuthorisingStripe(
      vi.fn().mockResolvedValue({ paymentIntent: { id: "pi_1", status: "requires_capture" } })
    );
    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_test",
      depositId: "dep-1",
      amountCents: 2500,
      currency: "usd",
      holdExpiresAt: "2026-05-20T18:20:00.000Z",
    });

    render(<PaymentStep {...defaultProps} />);
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => {
      expect(defaultProps.onHoldExtended).toHaveBeenCalledWith("2026-05-20T18:20:00.000Z");
    });
  });

  it("retries a declined card on the same payment intent, never asking for a second deposit", async () => {
    const confirmCardPayment = vi
      .fn()
      .mockResolvedValueOnce({ error: { message: "Your card was declined." } })
      .mockResolvedValueOnce({ paymentIntent: { id: "pi_1", status: "requires_capture" } });
    await stubAuthorisingStripe(confirmCardPayment);
    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_test",
      depositId: "dep-1",
      amountCents: 2500,
      currency: "usd",
      holdExpiresAt: "2026-05-20T18:20:00.000Z",
    });

    render(<PaymentStep {...defaultProps} />);
    fireEvent.click(screen.getByTestId("pay-button"));
    await waitFor(() => expect(screen.getByTestId("alert")).toBeDefined());
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => expect(defaultProps.onSuccess).toHaveBeenCalledWith("pi_1"));
    expect(mockApi.publicVenue.depositIntent).toHaveBeenCalledTimes(1);
    expect(defaultProps.onHoldExtended).toHaveBeenCalledTimes(1);
    expect(confirmCardPayment).toHaveBeenNthCalledWith(2, "pi_secret_test", expect.anything());
  });

  it("shows why confirming after payment failed, and blocks a second charge while it runs", () => {
    render(<PaymentStep {...defaultProps} finalizing finalizeError="Please try again" />);

    expect(screen.getByText("Please try again")).toBeDefined();
    expect((screen.getByTestId("pay-button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends the booking session id as deposit ownership proof (#6304)", async () => {
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmCardPayment: vi.fn().mockResolvedValue({
        paymentIntent: { id: "pi_test_123", status: "requires_capture" },
      }),
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({
      getElement: vi.fn().mockReturnValue({ mount: vi.fn() }),
    } as unknown as ReturnType<typeof useElements>);
    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_test",
      depositId: "dep-1",
      amountCents: 2500,
      currency: "usd",
    });

    render(<PaymentStep {...defaultProps} />);
    fireEvent.click(screen.getByTestId("pay-button"));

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
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmCardPayment: vi.fn(),
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({
      getElement: vi.fn().mockReturnValue({ mount: vi.fn() }),
    } as unknown as ReturnType<typeof useElements>);
    mockApi.holds.getSessionId.mockReturnValue(null);

    render(<PaymentStep {...defaultProps} />);
    fireEvent.click(screen.getByTestId("pay-button"));

    await waitFor(() => {
      expect(screen.getByTestId("alert")).toBeDefined();
    });
    expect(mockApi.publicVenue.depositIntent).not.toHaveBeenCalled();
  });
});
