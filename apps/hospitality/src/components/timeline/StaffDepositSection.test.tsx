import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { createApiClient, ApiClientError } from "@mbe/api-client";
import { StaffDepositSection } from "./StaffDepositSection.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";
import { DEPOSITS_QUERY_KEY } from "../../hooks/useDeposits.js";
import { RESERVATIONS_QUERY_KEY } from "../../hooks/useReservations.js";
import type { Deposit, DepositStatusView } from "@mbe/types";

/* ── Mock transport ─────────────────────────────────── */

// The component creates deposits through the real typed `api.deposits` resource;
// only the HTTP transport is stubbed, so the create runs end-to-end against the
// api-client mock transport rather than a hand-built resource stub.
const mockFetch = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", mockFetch);

vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => createApiClient({ baseUrl: "https://api.test.com", maxRetries: 0 }),
}));

const venueState = vi.hoisted(() => ({
  venue: null as { ianaTimezone: string; currencyCode: string } | null,
}));

vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => (venueState.venue ? { selectedVenue: venueState.venue } : null),
}));

const adminState = vi.hoisted(() => ({ isAdmin: true }));

vi.mock("../../hooks/useIsAdmin.js", () => ({
  useIsAdmin: () => adminState.isAdmin,
}));

beforeEach(() => {
  venueState.venue = null;
  adminState.isAdmin = true;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const mockToast = vi.hoisted(() => vi.fn());

vi.mock("@mattbutlerengineering/rialto", () => ({
  Button: ({
    children,
    onClick,
    disabled,
    variant,
    size,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    variant?: string;
    size?: string;
  }) => (
    <button
      data-testid={`btn-${variant ?? "default"}-${size ?? "default"}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  ),
  Alert: ({ children, variant }: { children: React.ReactNode; variant?: string }) => (
    <div data-testid="alert" data-variant={variant}>
      {children}
    </div>
  ),
  Text: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Input: ({
    label,
    value,
    onChange,
    placeholder,
    disabled,
    type,
  }: {
    label?: string;
    value?: string;
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
    placeholder?: string;
    disabled?: boolean;
    type?: string;
  }) => (
    <div>
      <label>{label}</label>
      <input
        data-testid="amount-input"
        type={type ?? "text"}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  ),
  useToast: () => ({ toast: mockToast }),
  ConfirmDialog: ({
    open,
    variant,
    description,
    confirmLabel,
    onConfirm,
  }: {
    open: boolean;
    variant?: string;
    description?: React.ReactNode;
    confirmLabel?: string;
    onConfirm: () => void;
  }) =>
    open ? (
      <div role={variant === "destructive" ? "alertdialog" : "dialog"}>
        {description}
        <button onClick={onConfirm}>{confirmLabel}</button>
      </div>
    ) : null,
}));

const mockDeposit: Deposit = {
  id: "dep-1",
  reservationId: "res-1",
  amountCents: 2500,
  currency: "usd",
  status: "held",
  stripePaymentIntentId: "pi_test",
  stripeCustomerId: null,
  heldAt: "2026-05-26T00:00:00Z",
  appliedAt: null,
  refundedAt: null,
  forfeitedAt: null,
  createdAt: "2026-05-26T00:00:00Z",
  updatedAt: "2026-05-26T00:00:00Z",
};

interface RenderOptions {
  existingDeposit?: DepositStatusView | null;
  isLoading?: boolean;
  fetchError?: unknown;
}

function renderSection({ existingDeposit, isLoading, fetchError }: RenderOptions = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <StaffDepositSection
        reservationId="res-1"
        existingDeposit={existingDeposit}
        isLoading={isLoading}
        fetchError={fetchError}
      />
    </QueryClientProvider>
  );
  /** What the refetch brings back. */
  const showDeposit = (next: RenderOptions["existingDeposit"]) =>
    utils.rerender(
      <QueryClientProvider client={queryClient}>
        <StaffDepositSection reservationId="res-1" existingDeposit={next} />
      </QueryClientProvider>
    );
  return { ...utils, invalidateSpy, showDeposit };
}

/** A 403 the way `@mbe/api-client` raises it — non-admin looking up a deposit. */
function forbiddenError(): ApiClientError {
  return new ApiClientError(
    { type: "about:blank", title: "Forbidden", status: 403, detail: "Admin role required" },
    "GET",
    "/api/v1/deposits"
  );
}

describe("StaffDepositSection", () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it("offers no deposit in a currency we do not charge (#15104)", () => {
    venueState.venue = { ianaTimezone: "Asia/Kuwait", currencyCode: "KWD" };
    renderSection({ existingDeposit: null });
    expect(screen.queryByText("+ Collect Deposit")).not.toBeInTheDocument();
  });

  it("shows collect deposit button when no existing deposit", () => {
    renderSection();
    expect(screen.getByText("+ Collect Deposit")).toBeDefined();
  });

  it("shows existing deposit amount and status", () => {
    renderSection({ existingDeposit: mockDeposit });
    expect(screen.getAllByText(/\$25\.00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Authorized/)).toBeDefined();
  });

  it("labels an uncollectable deposit (#5719 LOW)", () => {
    renderSection({ existingDeposit: { ...mockDeposit, status: "uncollectable" } });
    expect(screen.getByText(/Uncollectable/)).toBeDefined();
  });

  it("labels a deposit that was never charged as released, not refunded (#14411)", () => {
    renderSection({ existingDeposit: { ...mockDeposit, status: "refunded" } });
    expect(screen.getByText(/Released/)).toBeDefined();
    expect(screen.queryByText(/Refunded/)).toBeNull();
  });

  it("labels a partially refunded deposit (#5719 LOW)", () => {
    renderSection({ existingDeposit: { ...mockDeposit, status: "partial_refunded" } });
    expect(screen.getByText(/Partially Refunded/)).toBeDefined();
  });

  it("says what was charged after a visit at an upgraded table, not that it was refunded (#14805)", () => {
    renderSection({
      existingDeposit: {
        ...mockDeposit,
        amountCents: 7500,
        status: "partial_refunded",
        refundAmountCents: 2500,
        upgradeFeeChargedCents: 5000,
      },
    });
    expect(
      screen.getByText("$75.00 — only the $50.00 table upgrade fee was charged")
    ).toBeDefined();
    expect(screen.queryByText(/Refunded/)).toBeNull();
  });

  it("shows a post-capture Stripe refund when one was reconciled (#5749 MEDIUM-B)", () => {
    renderSection({
      existingDeposit: { ...mockDeposit, status: "applied", postCaptureRefundCents: 1250 },
    });
    expect(screen.getByText("Refunded $12.50 via Stripe")).toBeDefined();
  });

  it.each([
    ["null", null],
    ["zero", 0],
    ["absent", undefined],
  ] as const)("shows no post-capture refund line when it is %s", (_label, cents) => {
    renderSection({
      existingDeposit: { ...mockDeposit, status: "applied", postCaptureRefundCents: cents },
    });
    expect(screen.queryByText(/via Stripe/)).toBeNull();
  });

  describe("a refund the guest's bank sent back (#15129)", () => {
    const owed = {
      ...mockDeposit,
      status: "applied",
      postCaptureRefundCents: 2500,
      refundOwedCents: 2500,
    } as const;

    it("says it is still owed instead of refunded, and sends it again", async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ data: { ...mockDeposit, status: "applied" } }))
        .mockResolvedValueOnce(jsonResponse({ data: { ...mockDeposit, status: "applied" } }));
      renderSection({ existingDeposit: owed });

      expect(screen.getByText(/\$25\.00 is still owed/)).toBeDefined();
      expect(screen.queryByText(/via Stripe/)).toBeNull();
      fireEvent.click(screen.getByText("Send refund again"));

      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
      const [url, init] = mockFetch.mock.calls[1]!;
      expect(init?.method).toBe("POST");
      expect(String(url)).toMatch(/\/dep-1\/retry-refund$/);
    });

    it("still shows what the guest did get back on a partly refunded deposit", () => {
      renderSection({
        existingDeposit: {
          ...owed,
          status: "partial_refunded",
          postCaptureRefundCents: 500,
          refundOwedCents: 1500,
        },
      });

      expect(screen.getByText("Refunded $5.00 via Stripe")).toBeDefined();
    });

    it("marks it as paid another way, after asking (#15136)", async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ data: { ...mockDeposit, status: "applied" } }))
        .mockResolvedValueOnce(jsonResponse({ data: { ...mockDeposit, status: "applied" } }));
      renderSection({ existingDeposit: owed });

      fireEvent.click(screen.getByText("Paid another way"));
      expect(mockFetch).not.toHaveBeenCalled();
      // It cannot be undone, so the dialog starts on Cancel (#15154).
      expect(screen.getByRole("alertdialog")).toBeDefined();
      fireEvent.click(screen.getByText("Mark as paid"));

      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
      const [url, init] = mockFetch.mock.calls[1]!;
      expect(init?.method).toBe("POST");
      expect(String(url)).toMatch(/\/dep-1\/settle-refund$/);
      expect(JSON.parse(String(init?.body))).toEqual({ refundOwedCents: 2500 });
      await waitFor(() =>
        expect(mockToast).toHaveBeenCalledWith({
          title: "$25.00 paid to the guest another way",
          variant: "success",
        })
      );
    });

    it.each([
      ["Send refund again", null],
      ["Paid another way", "Mark as paid"],
    ])("%s: says so and reloads when the refund is being sent already", async (button, confirm) => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ data: { ...mockDeposit, status: "applied" } }))
        .mockResolvedValueOnce(
          jsonResponse(
            {
              type: "about:blank",
              title: "Conflict",
              status: 409,
              detail: "x",
              code: "deposit-changed",
            },
            409
          )
        );
      const { invalidateSpy, showDeposit } = renderSection({ existingDeposit: owed });
      fireEvent.click(screen.getByText(button));
      if (confirm) fireEvent.click(screen.getByText(confirm));

      await waitFor(() =>
        expect(screen.getByText(/colleague already changed this deposit/)).toBeDefined()
      );
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [RESERVATIONS_QUERY_KEY] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [DEPOSITS_QUERY_KEY] });
      // The colleague settled it, so nothing is owed any more; the reason must stay on screen.
      showDeposit({ ...owed, refundOwedCents: null, refundSettledCents: 2500 });
      expect(screen.getByText(/colleague already changed this deposit/)).toBeDefined();
    });

    it.each([
      ["Send refund again", null, "Paid another way", "Mark as paid"],
      ["Paid another way", "Mark as paid", "Send refund again", null],
    ])("%s was refused: trying the other way clears that", async (first, ok1, second, ok2) => {
      const refusal = {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        detail: "x",
        code: "deposit-changed",
      };
      const found = () => jsonResponse({ data: { ...mockDeposit, status: "applied" } });
      mockFetch
        .mockResolvedValueOnce(found())
        .mockResolvedValueOnce(jsonResponse(refusal, 409))
        .mockResolvedValueOnce(found())
        .mockResolvedValueOnce(found());
      renderSection({ existingDeposit: owed });
      fireEvent.click(screen.getByText(first));
      if (ok1) fireEvent.click(screen.getByText(ok1));
      await screen.findByText(/colleague already changed this deposit/);

      fireEvent.click(screen.getByText(second));
      if (ok2) fireEvent.click(screen.getByText(ok2));

      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(4));
      expect(screen.queryByText(/colleague already changed this deposit/)).toBeNull();
    });

    it("does not say money paid another way came back through Stripe (#15136)", () => {
      renderSection({
        existingDeposit: { ...owed, refundOwedCents: null, refundSettledCents: 1500 },
      });

      expect(screen.getByText("Refunded $10.00 via Stripe")).toBeDefined();
      expect(screen.getByText("$15.00 paid to the guest another way")).toBeDefined();
      expect(screen.queryByText("Send refund again")).toBeNull();
    });

    it("says so when it failed again at once", async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ data: { ...mockDeposit, status: "applied" } }))
        .mockResolvedValueOnce(
          jsonResponse({ data: { ...mockDeposit, status: "applied", refundOwedCents: 2500 } })
        );
      renderSection({ existingDeposit: owed });
      fireEvent.click(screen.getByText("Send refund again"));

      await waitFor(() => expect(screen.getByText(/failed again/)).toBeDefined());
    });

    it.each([
      ["Send refund again", null],
      ["Paid another way", "Mark as paid"],
    ])("%s: a server error goes once the booking shows nothing owed", async (button, confirm) => {
      if (confirm)
        mockFetch.mockResolvedValueOnce(
          jsonResponse({ data: { ...mockDeposit, status: "applied" } })
        );
      mockFetch.mockResolvedValue(jsonResponse({ title: "Server", status: 500 }, 500));
      const { showDeposit } = renderSection({ existingDeposit: owed });
      fireEvent.click(screen.getByText(button));
      if (confirm) fireEvent.click(screen.getByText(confirm));
      await screen.findByText(ERROR_COPY.serverError.detail);

      showDeposit({
        ...owed,
        refundOwedCents: null,
        refundSettledCents: confirm ? owed.refundOwedCents : null,
      });
      expect(screen.queryByText(ERROR_COPY.serverError.detail)).toBeNull();
    });

    it("keeps a failed 'Paid another way' until the booking shows it (#15183)", async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ data: { ...mockDeposit, status: "applied" } }))
        .mockResolvedValue(jsonResponse({ title: "Server", status: 500 }, 500));
      const { showDeposit } = renderSection({ existingDeposit: owed });
      fireEvent.click(screen.getByText("Paid another way"));
      fireEvent.click(screen.getByText("Mark as paid"));
      await screen.findByText(ERROR_COPY.serverError.detail);

      showDeposit({ ...owed, refundOwedCents: null });
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    });

    it("an earlier 'Paid another way' does not count as this one (#15183)", async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ data: { ...mockDeposit, status: "applied" } }))
        .mockResolvedValue(jsonResponse({ title: "Server", status: 500 }, 500));
      const settledBefore = { ...owed, refundSettledCents: 1000 };
      const { showDeposit } = renderSection({ existingDeposit: settledBefore });
      fireEvent.click(screen.getByText("Paid another way"));
      fireEvent.click(screen.getByText("Mark as paid"));
      await screen.findByText(ERROR_COPY.serverError.detail);

      showDeposit({ ...settledBefore, refundOwedCents: null });
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    });

    it("says why when it could not be sent", async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ title: "Server", status: 500 }, 500));
      renderSection({ existingDeposit: owed });
      fireEvent.click(screen.getByText("Send refund again"));

      await waitFor(() => expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined());
    });

    it("offers someone who is not an admin no button", () => {
      adminState.isAdmin = false;
      renderSection({ existingDeposit: owed });

      expect(screen.getByText(/Ask an admin to send it again or mark it as paid/)).toBeDefined();
      expect(screen.queryByText("Send refund again")).toBeNull();
    });
  });

  it("shows deposit form when collect button clicked", () => {
    renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));
    expect(screen.getByTestId("amount-input")).toBeDefined();
  });

  it("shows error for invalid amount without touching the transport", () => {
    renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));
    // Enter zero amount (passes the !amountInput check but fails validation).
    const input = screen.getByTestId("amount-input");
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByText("Create Deposit"));
    expect(screen.getByTestId("alert")).toBeDefined();
    expect(screen.getByText(/valid amount/i)).toBeDefined();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("creates a deposit via api.deposits and invalidates the timeline query", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { ...mockDeposit, status: "pending", heldAt: null } })
    );

    const { invalidateSpy } = renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));

    const input = screen.getByTestId("amount-input");
    fireEvent.change(input, { target: { value: "25" } });
    fireEvent.click(screen.getByText("Create Deposit"));

    // Form closes once the create resolves — the created deposit surfaces to
    // siblings through cache invalidation, not component-local state.
    await waitFor(() => {
      expect(screen.queryByTestId("amount-input")).toBeNull();
    });

    const [url, options] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://api.test.com/api/v1/deposits");
    expect(options?.method).toBe("POST");
    expect(JSON.parse(options?.body as string)).toEqual({
      reservationId: "res-1",
      amountCents: 2500,
      currency: "usd",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [RESERVATIONS_QUERY_KEY] });
  });

  it.each([
    ["12,50", 1250],
    ["12.50", 1250],
    ["1,500", 150000],
  ])("reads a typed %s as %i minor units", async (typed, amountCents) => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ data: mockDeposit }));

    renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));
    fireEvent.change(screen.getByTestId("amount-input"), { target: { value: typed } });
    fireEvent.click(screen.getByText("Create Deposit"));

    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const [, options] = mockFetch.mock.calls[0]!;
    expect(JSON.parse(options?.body as string)).toMatchObject({ amountCents });
  });

  it("creates the deposit in the selected venue's currency (CAD venue)", async () => {
    venueState.venue = { ianaTimezone: "America/Toronto", currencyCode: "CAD" };
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { ...mockDeposit, currency: "cad", status: "pending", heldAt: null } })
    );

    renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));
    fireEvent.change(screen.getByTestId("amount-input"), { target: { value: "25" } });
    fireEvent.click(screen.getByText("Create Deposit"));

    await waitFor(() => {
      expect(screen.queryByTestId("amount-input")).toBeNull();
    });
    const [, options] = mockFetch.mock.calls[0]!;
    expect(JSON.parse(options?.body as string)).toMatchObject({
      amountCents: 2500,
      currency: "cad",
    });
  });

  it("sends zero-decimal minor units for a JPY venue (2500 yen is 2500, not 250000)", async () => {
    venueState.venue = { ianaTimezone: "Asia/Tokyo", currencyCode: "JPY" };
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ data: { ...mockDeposit, currency: "jpy", status: "pending", heldAt: null } })
    );

    renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));
    fireEvent.change(screen.getByTestId("amount-input"), { target: { value: "2500" } });
    fireEvent.click(screen.getByText("Create Deposit"));

    await waitFor(() => {
      expect(screen.queryByTestId("amount-input")).toBeNull();
    });
    const [, options] = mockFetch.mock.calls[0]!;
    expect(JSON.parse(options?.body as string)).toMatchObject({
      amountCents: 2500,
      currency: "jpy",
    });
  });

  it("shows an existing JPY deposit in yen, not divided by 100", () => {
    renderSection({ existingDeposit: { ...mockDeposit, amountCents: 2500, currency: "jpy" } });
    expect(screen.getByText(/¥2,500/)).toBeDefined();
  });

  it("labels the amount field with the venue currency symbol", () => {
    venueState.venue = { ianaTimezone: "Asia/Tokyo", currencyCode: "JPY" };
    renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));
    expect(screen.getByText("Amount (¥)")).toBeDefined();
  });

  it("shows error when the deposit create fails", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "Bad Request", message: "Card declined", statusCode: 400 }, 400)
    );

    const { invalidateSpy } = renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));

    const input = screen.getByTestId("amount-input");
    fireEvent.change(input, { target: { value: "25" } });
    fireEvent.click(screen.getByText("Create Deposit"));

    await waitFor(() => {
      expect(screen.getByTestId("alert")).toBeDefined();
      expect(screen.getByText(/Card declined/)).toBeDefined();
    });
    // B1: the server's own 400 detail is written for the person — the request line never is.
    expect(screen.queryByText(/failed: 400/)).toBeNull();
    // A failed create must not invalidate the timeline cache.
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it("speaks the house sentence for a server error — never the request line", async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ error: "Internal Server Error", statusCode: 500 }, 500)
    );

    renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));

    fireEvent.change(screen.getByTestId("amount-input"), { target: { value: "25" } });
    fireEvent.click(screen.getByText("Create Deposit"));

    await waitFor(() => {
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
    });
    expect(screen.queryByText(/failed: 500/)).toBeNull();
  });

  it("hides form when cancel clicked", () => {
    renderSection();
    fireEvent.click(screen.getByText("+ Collect Deposit"));
    expect(screen.getByTestId("amount-input")).toBeDefined();
    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.queryByTestId("amount-input")).toBeNull();
  });

  describe("non-admin staff (Sentry HOSPITALITY-17)", () => {
    // POST /api/v1/deposits stays admin-only (it moves money), so offering the
    // button to a manager only produced a 403 warning in Sentry.
    it("offers no collect-deposit prompt when there is no deposit", () => {
      adminState.isAdmin = false;
      const { container } = renderSection();
      expect(screen.queryByText("+ Collect Deposit")).toBeNull();
      expect(container.firstChild).toBeNull();
    });

    it("still shows an existing deposit's status", () => {
      adminState.isAdmin = false;
      renderSection({ existingDeposit: mockDeposit });
      expect(screen.getByText(/Authorized/)).toBeDefined();
    });
  });

  describe("deposit lookup state (#5725 LOW-4)", () => {
    it("renders nothing while the deposit lookup is loading — never the collect-deposit prompt", () => {
      const { container } = renderSection({ isLoading: true });
      expect(screen.queryByText("+ Collect Deposit")).toBeNull();
      expect(container.firstChild).toBeNull();
    });

    it("renders nothing on a 403 (non-admin) — never falls through to the collect-deposit prompt", () => {
      const { container } = renderSection({ fetchError: forbiddenError() });
      expect(screen.queryByText("+ Collect Deposit")).toBeNull();
      expect(container.firstChild).toBeNull();
    });

    it("shows an error state for a non-403 lookup failure — never the collect-deposit prompt", () => {
      renderSection({
        fetchError: new ApiClientError(
          { type: "about:blank", title: "Internal Server Error", status: 500, detail: "boom" },
          "GET",
          "/api/v1/deposits"
        ),
      });
      expect(screen.queryByText("+ Collect Deposit")).toBeNull();
      expect(screen.getByTestId("alert")).toBeDefined();
    });

    it("prefers isLoading over a stale fetchError from a prior render", () => {
      renderSection({ isLoading: true, fetchError: forbiddenError() });
      expect(screen.queryByTestId("alert")).toBeNull();
      expect(screen.queryByText("+ Collect Deposit")).toBeNull();
    });
  });
});
