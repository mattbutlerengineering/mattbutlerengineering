import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { goAhead } from "../../test/answer-question.js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BookingWidget } from "./BookingWidget.js";
import { ApiClientError } from "@mbe/api-client";
import { MISSING_VENUE_SLUG_ERROR } from "./useBookingFlow.js";
import enUS from "../../i18n/catalogs/en-US.json";
import esMX from "../../i18n/catalogs/es-MX.json";
import { localeRuntime } from "../../i18n/runtime.js";
import { usePublicApiClient } from "../../hooks/usePublicApiClient.js";
import { addDays, venueDate } from "../../utils/service-day.js";
import React from "react";
import { withTimeZone } from "../../test/with-time-zone.js";

withTimeZone("UTC");

// Computed relative to the real clock (not a fixed literal) — canProceed now
// rejects a selected date before today (#4981), so a hardcoded past date
// would fail as soon as the calendar moved past it.
// Fixed clock (Date only) so slot fixtures dated 2026-05-20 are never "past".
const FIXED_NOW = new Date("2026-05-01T12:00:00Z");
const FUTURE_DATE = (() => {
  const d = new Date(FIXED_NOW);
  d.setDate(d.getDate() + 30);
  return d.toISOString().slice(0, 10);
})();

vi.mock("../../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: vi.fn(),
}));

// Mock Stripe so the real (unmocked) PaymentStep can render and be driven to
// completion — needed for the per_person-total regression test below, which
// must exercise the actual confirmation → payment → deposit-success path.
// Covered by its own suite; this file's rialto and API client mocks do not cover it.
vi.mock("../manage-reservation/PartyInviteCard.js", () => ({
  PartyInviteCard: () => null,
}));

vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="stripe-elements">{children}</div>
  ),
  PaymentElement: () => <div data-testid="payment-element" />,
  useStripe: vi.fn(),
  useElements: vi.fn(),
}));

vi.mock("@stripe/stripe-js/pure", () => ({
  loadStripe: vi.fn().mockResolvedValue(null),
}));

type MockInputProps = React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  error?: React.ReactNode;
  hint?: React.ReactNode;
};
type MockTextAreaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label?: string;
  error?: React.ReactNode;
  hint?: React.ReactNode;
};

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
  PaperLoader: (props: { "aria-label": string }) => (
    <div role="img" aria-label={props["aria-label"]} />
  ),
  PaperTicket: ({ children, stub }: { children: React.ReactNode; stub: React.ReactNode }) => (
    <div>
      {children}
      {stub}
    </div>
  ),
  PaperStamp: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  PaperEnvelope: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Steps: ({ currentStep, steps }: { currentStep: number; steps?: Array<{ label: string }> }) => (
    <div data-testid="steps" data-current={currentStep}>
      {steps?.[currentStep]?.label}
    </div>
  ),
  // Forwards ref, `as` and tabIndex so the widget's step heading can take focus (#9995).
  Text: ({
    children,
    as: Tag = "div",
    ref,
    tabIndex,
    className,
  }: {
    children: React.ReactNode;
    as?: React.ElementType;
    ref?: React.Ref<HTMLElement>;
    tabIndex?: number;
    className?: string;
  }) => (
    <Tag ref={ref} tabIndex={tabIndex} className={className}>
      {children}
    </Tag>
  ),
  Button: ({
    children,
    onClick,
    disabled,
    ref,
  }: {
    children: React.ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    ref?: React.Ref<HTMLButtonElement>;
  }) => (
    <button ref={ref} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Card: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Heading: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  Stack: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Skeleton: () => <div data-testid="skeleton" />,
  SkeletonGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Alert: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <div data-testid="alert">
      {title ? <strong>{title}</strong> : null}
      {children}
    </div>
  ),
  EmptyState: ({
    heading,
    description,
    action,
  }: {
    heading: React.ReactNode;
    description?: React.ReactNode;
    action?: React.ReactNode;
  }) => (
    <div>
      <div>{heading}</div>
      <div>{description}</div>
      {action}
    </div>
  ),
  // The date input stands in for the calendar grid; the probe button exposes
  // what the real grid would do to one date (disabled state and accessible name).
  Calendar: (props: {
    value: string | null;
    onChange: (value: string | null) => void;
    isDateDisabled?: (iso: string) => boolean;
    getDateLabel?: (iso: string) => string | undefined;
    onFocus?: React.FocusEventHandler<HTMLDivElement>;
  }) => (
    <div>
      <label htmlFor="date-input">Date</label>
      <input
        id="date-input"
        type="date"
        value={props.value ?? ""}
        max={
          [...Array(400).keys()]
            .map((n) => addDays("2026-05-01", n))
            .filter((iso) => !props.isDateDisabled?.(iso))
            .at(-1) ?? ""
        }
        onChange={(e) => props.onChange(e.target.value)}
      />
      <button
        type="button"
        data-testid="probe-day"
        disabled={props.isDateDisabled?.(FUTURE_DATE)}
        aria-label={props.getDateLabel?.(FUTURE_DATE)}
      />
    </div>
  ),
  Input: (props: MockInputProps) => {
    const { error: _error, hint: _hint, label, ...inputProps } = props;
    const id = inputProps.id || label?.replace(/\s+/g, "-").toLowerCase() || "input";
    return (
      <div>
        <label htmlFor={id}>{label}</label>
        <input
          id={id}
          {...inputProps}
          onChange={(e) =>
            inputProps.onChange?.({
              target: { value: e.target.value },
            } as unknown as React.ChangeEvent<HTMLInputElement>)
          }
        />
      </div>
    );
  },
  Label: ({ children }: { children: React.ReactNode }) => <label>{children}</label>,
  TextArea: (props: MockTextAreaProps) => {
    const { error: _error, hint: _hint, label, ...textAreaProps } = props;
    const id = textAreaProps.id || label?.replace(/\s+/g, "-").toLowerCase() || "textarea";
    return (
      <div>
        <label htmlFor={id}>{label}</label>
        <textarea
          id={id}
          {...textAreaProps}
          onChange={(e) =>
            textAreaProps.onChange?.(
              e.target.value as unknown as React.ChangeEvent<HTMLTextAreaElement>
            )
          }
        />
      </div>
    );
  },
  Select: ({
    label,
    value,
    onChange,
    options = [],
  }: {
    label?: string;
    value?: string;
    onChange?: (value: string) => void;
    options?: Array<{ value: string; label: string }>;
  }) => {
    const id = label?.replace(/\s+/g, "-").toLowerCase() || "select";
    return (
      <div>
        <label htmlFor={id}>{label}</label>
        <select id={id} value={value ?? ""} onChange={(e) => onChange?.(e.target.value)}>
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  },
  Icon: () => <div />,
}));

describe("BookingWidget", () => {
  const mockApi = {
    availability: {
      // Staff route — 401s for anonymous guests; asserted never called.
      getTimeSlots: vi.fn(),
      // Public slug-scoped route — what the widget calls for slots.
      getPublicAvailability: vi.fn().mockResolvedValue({ data: [] }),
      // Public sister-venue overflow route (#13701, #13702).
      getOverflowAvailability: vi.fn().mockResolvedValue({ siblings: [] }),
      // Public table map — off by default unless a test turns Choose Your Table on.
      getPublicTableMap: vi.fn().mockResolvedValue({ enabled: false, tables: [] }),
      // Public closed-dates listing — read once on mount for the calendar.
      getClosedDates: vi.fn(),
    },
    holds: {
      create: vi.fn(),
      confirm: vi.fn(),
      release: vi.fn().mockResolvedValue(undefined),
      // Slug-scoped public surface — what the widget calls since #4487.
      createForVenue: vi.fn(),
      confirmForVenue: vi.fn(),
      releaseForVenue: vi.fn().mockResolvedValue(undefined),
      getSessionId: vi.fn().mockReturnValue("s1"),
      setSessionId: vi.fn(),
    },
    venues: {
      getPublicConfig: vi.fn(),
    },
    publicVenue: {
      depositIntent: vi.fn(),
      memberStatus: vi.fn(),
      joinWaitlist: vi.fn(),
      waitlistEstimate: vi.fn(),
      joinTimeWaitlist: vi.fn(),
      timeWaitlistStatus: vi.fn(),
      leaveTimeWaitlist: vi.fn(),
      claimTimeWaitlist: vi.fn(),
    },
    reservations: {
      manageReservation: vi.fn(),
    },
  };

  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(FIXED_NOW);
    vi.resetAllMocks();
    // resetAllMocks wipes the "s1" default; PaymentStep needs the booking
    // session as deposit ownership proof (#6304).
    mockApi.holds.getSessionId.mockReturnValue("s1");
    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_default",
      intentType: "payment",
      depositId: "dep-default",
      amountCents: 2500,
      currency: "usd",
    });
    mockApi.availability.getClosedDates.mockResolvedValue([]);
    mockApi.availability.getOverflowAvailability.mockResolvedValue({ siblings: [] });
    vi.mocked(usePublicApiClient).mockReturnValue(
      mockApi as unknown as ReturnType<typeof usePublicApiClient>
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // venueSlug is mandatory for booking since #4487 — the hold lifecycle runs
  // through /public/v1/venues/:slug/holds, the only hold route an anonymous
  // widget may call.
  const renderWidget = (props: Partial<React.ComponentProps<typeof BookingWidget>> = {}) => {
    const client = new QueryClient();
    return render(<BookingWidget venueId="v1" venueSlug="the-oak-table" {...props} />, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
  };

  it("tells the page which step the guest is on, from the first one (ADR-103)", async () => {
    const onStepReached = vi.fn();
    await act(async () => {
      renderWidget({ onStepReached });
    });
    expect(onStepReached.mock.calls).toEqual([["date-party"]]);
  });

  it("bounds the date picker by the venue's maxAdvanceBooking", async () => {
    mockApi.venues.getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: { maxAdvanceBooking: 14 },
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });
    renderWidget();

    const expectedMax = addDays(venueDate(new Date(), "America/New_York"), 14);
    await waitFor(() =>
      expect((screen.getByLabelText("Date") as HTMLInputElement).max).toBe(expectedMax)
    );
  });

  describe("closed-dates request does not wait on the booking window (#10120)", () => {
    const configWith = (settings: Record<string, number>) => ({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings,
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });
    const today = () => venueDate(new Date());
    const lastClosedDatesTo = () =>
      (mockApi.availability.getClosedDates.mock.calls.at(-1)?.[1] as { to: string } | undefined)
        ?.to;

    it("asks for the whole lookahead once, without waiting for the venue config", async () => {
      mockApi.venues.getPublicConfig.mockReturnValue(new Promise(() => undefined));
      renderWidget();

      await waitFor(() => expect(mockApi.availability.getClosedDates).toHaveBeenCalled());
      expect(mockApi.availability.getClosedDates).toHaveBeenCalledTimes(1);
      expect(lastClosedDatesTo()).toBe(addDays(today(), 60));
    });

    it("does not ask again when the venue config or a member's lead days arrive", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(configWith({ maxAdvanceBooking: 14 }));
      mockApi.publicVenue.memberStatus.mockResolvedValue({ member: true, leadDays: 7 });
      render(<BookingWidget venueId="v1" venueSlug="the-oak-table" memberToken="tok" />);

      // The calendar bounds itself on the config; the feed was already asked for.
      const calendarMax = addDays(venueDate(new Date(), "America/New_York"), 21);
      await waitFor(() =>
        expect((screen.getByLabelText("Date") as HTMLInputElement).max).toBe(calendarMax)
      );
      expect(mockApi.availability.getClosedDates).toHaveBeenCalledTimes(1);
      expect(lastClosedDatesTo()).toBe(addDays(today(), 60));
    });
  });

  describe("weekly closed days while the closed-dates feed is unavailable (#9949)", () => {
    // FUTURE_DATE (2026-05-31) is a Sunday; the venue's weekly hours close Sundays.
    const closedSundayConfig = {
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: {
        saturday: { open: "17:00", close: "22:00" },
        sunday: { open: "00:00", close: "00:00", closed: true },
      },
      settings: { maxAdvanceBooking: 60 },
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    };

    it("disables the weekly closed day when the feed fails", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(closedSundayConfig);
      mockApi.availability.getClosedDates.mockRejectedValue(new Error("down"));
      renderWidget();

      await waitFor(() =>
        expect((screen.getByTestId("probe-day") as HTMLButtonElement).disabled).toBe(true)
      );
    });

    it("disables the weekly closed day while the feed is still loading", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(closedSundayConfig);
      mockApi.availability.getClosedDates.mockReturnValue(new Promise(() => undefined));
      renderWidget();

      await waitFor(() =>
        expect((screen.getByTestId("probe-day") as HTMLButtonElement).disabled).toBe(true)
      );
    });

    it("keeps disabling a weekly closed day in a member's widened tail when the feed fails", async () => {
      // Public window ends 2026-05-15; the member's runs to 2026-06-14, past FUTURE_DATE.
      mockApi.venues.getPublicConfig.mockResolvedValue({
        ...closedSundayConfig,
        settings: { maxAdvanceBooking: 14 },
      });
      mockApi.publicVenue.memberStatus.mockResolvedValue({ member: true, leadDays: 30 });
      mockApi.availability.getClosedDates.mockRejectedValue(new Error("down"));
      render(<BookingWidget venueId="v1" venueSlug="the-oak-table" memberToken="tok" />);

      // FUTURE_DATE is past the public window, inside the member's: only the weekly fallback can disable it.
      await waitFor(() =>
        expect((screen.getByLabelText("Date") as HTMLInputElement).max > FUTURE_DATE).toBe(true)
      );
      await waitFor(() =>
        expect((screen.getByTestId("probe-day") as HTMLButtonElement).disabled).toBe(true)
      );
    });

    it("lets a successful feed win, re-opening a day the weekly hours close", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(closedSundayConfig);
      mockApi.availability.getClosedDates.mockResolvedValue([]);
      renderWidget();

      // The venue config has landed once its 60-day window bounds the picker.
      const expectedMax = addDays(venueDate(new Date(), "America/New_York"), 60);
      await waitFor(() =>
        expect((screen.getByLabelText("Date") as HTMLInputElement).max).toBe(expectedMax)
      );
      await waitFor(() =>
        expect((screen.getByTestId("probe-day") as HTMLButtonElement).disabled).toBe(false)
      );
    });
  });

  describe("Regulars Club member link (#9627)", () => {
    const venueConfig = {
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: { maxAdvanceBooking: 14 },
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    };
    const renderMember = () =>
      render(<BookingWidget venueId="v1" venueSlug="the-oak-table" memberToken="tok" />);

    it("hands the member link to the public client, so every call carries it", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(venueConfig);
      mockApi.publicVenue.memberStatus.mockResolvedValue({ member: true, leadDays: 7 });
      renderMember();

      expect(usePublicApiClient).toHaveBeenCalledWith(
        expect.objectContaining({ memberToken: "tok" })
      );
      await waitFor(() => expect(mockApi.publicVenue.memberStatus).toHaveBeenCalled());
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("tells a member how many days early they book and opens those dates", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(venueConfig);
      mockApi.publicVenue.memberStatus.mockResolvedValue({ member: true, leadDays: 7 });
      renderMember();

      expect(await screen.findByText("Members book 7 days early")).toBeDefined();
      const expectedMax = addDays(venueDate(new Date(), "America/New_York"), 14 + 7);
      await waitFor(() =>
        expect((screen.getByLabelText("Date") as HTMLInputElement).max).toBe(expectedMax)
      );
    });

    it("claims no head start when the member gets none", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(venueConfig);
      mockApi.publicVenue.memberStatus.mockResolvedValue({ member: true, leadDays: 0 });
      renderMember();

      await waitFor(() => expect(mockApi.publicVenue.memberStatus).toHaveBeenCalled());
      await screen.findByLabelText("Date");
      expect(screen.queryByText(/days? early/)).toBeNull();
    });

    it("shows a public guest nothing new, and never asks the member route", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(venueConfig);
      renderWidget();

      const expectedMax = addDays(venueDate(new Date(), "America/New_York"), 14);
      await waitFor(() =>
        expect((screen.getByLabelText("Date") as HTMLInputElement).max).toBe(expectedMax)
      );
      expect(screen.queryByText(/Members book/)).toBeNull();
      expect(screen.queryByText(/member link/i)).toBeNull();
      expect(mockApi.publicVenue.memberStatus).not.toHaveBeenCalled();
    });

    it("degrades an invalid or revoked link to the public window with a plain notice", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue(venueConfig);
      mockApi.publicVenue.memberStatus.mockResolvedValue({ member: false, leadDays: 0 });
      renderMember();

      expect(
        await screen.findByText(
          "This member link isn't active. Showing the dates open to everyone."
        )
      ).toBeDefined();
      expect(screen.getByText("Member link not active")).toBeDefined();
      const expectedMax = addDays(venueDate(new Date(), "America/New_York"), 14);
      expect((screen.getByLabelText("Date") as HTMLInputElement).max).toBe(expectedMax);
    });
  });

  it("completes the full booking flow", async () => {
    // Step 1: Date & Party
    renderWidget();
    expect(screen.getByText("Date & Party")).toBeDefined();

    // Simulate date selection
    const dateInput = screen.getByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: FUTURE_DATE } });

    mockApi.availability.getPublicAvailability.mockResolvedValue({
      data: [
        { time: "2026-05-20T18:00:00", available: true },
        { time: "2026-05-20T19:00:00", available: true },
      ],
    });

    const nextBtn = screen.getByText("Find Available Times");
    fireEvent.click(nextBtn);

    // Step 2: Time
    await waitFor(() => expect(screen.getByText("Time")).toBeDefined());
    // Slots come from the public slug-scoped route, never the staff
    // /api/v1/availability route that 401s for anonymous guests.
    expect(mockApi.availability.getPublicAvailability).toHaveBeenCalledWith("the-oak-table", {
      date: FUTURE_DATE,
      partySize: 2,
    });
    expect(mockApi.availability.getTimeSlots).not.toHaveBeenCalled();
    // Slots render asynchronously after the "Time" heading; await the first slot
    // so the click below doesn't race the slot list render (flaky on slow CI).
    expect(await screen.findByText(/6:00 PM/i)).toBeDefined();
    expect(screen.getByText(/7:00 PM/i)).toBeDefined();

    mockApi.holds.createForVenue.mockResolvedValue({
      hold: {
        id: "hold-1",
        expiresAt: new Date(Date.now() + 600000).toISOString(),
      },
    });

    fireEvent.click(screen.getByText(/6:00 PM/i));

    // Step 3: Details
    await waitFor(() => expect(screen.getByText("Details")).toBeDefined());

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "John Doe" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "john@example.com" } });

    mockApi.holds.confirmForVenue.mockResolvedValue({
      reservation: {
        id: "res-123",
        status: "CONFIRMED",
        date: "2026-05-20",
        startTime: "18:00",
        partySize: 2,
      },
      manageToken: "tok_test123",
    });

    fireEvent.click(screen.getByText("Complete Reservation"));

    // Step 4: Confirmation
    await waitFor(() => expect(screen.getByText("Reservation Confirmed!")).toBeDefined());
    expect(screen.getByText("RES-123")).toBeDefined();
  });

  it("handles availability errors with the house sentence, never the debug message", async () => {
    renderWidget();
    const dateInput = screen.getByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: FUTURE_DATE } });

    mockApi.availability.getPublicAvailability.mockRejectedValue(new Error("API Down"));

    fireEvent.click(screen.getByText("Find Available Times"));

    await waitFor(() => expect(screen.getByText(enUS.guestApiError.unknown)).toBeDefined());
    expect(screen.queryByText("API Down")).toBeNull();
  });

  it("shows payment step for risky guest even when venue has no deposit policy", async () => {
    // The server decides the deposit from the submitted contact and says so
    // in the confirm response (depositRequired below); the policy is off.
    mockApi.venues.getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: {},
      deposit: {
        enabled: false,
        depositType: "flat",
        amountCents: 5000,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });

    render(
      <BookingWidget venueId="v1" venueSlug="the-oak-table" stripePublishableKey="pk_test_abc" />
    );

    // Step 1: Date & Party
    const dateInput = screen.getByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: FUTURE_DATE } });

    mockApi.availability.getPublicAvailability.mockResolvedValue({
      data: [{ time: "2026-05-20T18:00:00", available: true }],
    });
    fireEvent.click(screen.getByText("Find Available Times"));

    // Step 2: Time
    await waitFor(() => expect(screen.getByText("Time")).toBeDefined());
    mockApi.holds.createForVenue.mockResolvedValue({
      hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    // Slots render asynchronously after the "Time" heading; await the slot so the
    // click doesn't race the slot list render (flaky on slow CI — Node 20 leg).
    fireEvent.click(await screen.findByText(/6:00 PM/i));

    // Step 3: Details
    await waitFor(() => expect(screen.getByText("Details")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Risky Guest" } });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "risky@example.com" },
    });

    // The deposit is owed and not yet authorised: the server keeps the hold and says 402 (ADR-040).
    mockApi.holds.confirmForVenue.mockRejectedValue(
      new ApiClientError(
        { type: "about:blank", title: "Payment Required", status: 402, detail: "Deposit needed" },
        "POST",
        "/public/v1/venues/the-oak-table/holds/hold-1/confirm"
      )
    );

    fireEvent.click(screen.getByText("Complete Reservation"));

    // Should go to Payment step (not skip to Confirmation)
    await waitFor(() => expect(screen.getByText("Payment")).toBeDefined());
  });

  it("shows the charged TOTAL (base × partySize) as the authorized amount for per_person deposits", async () => {
    // Regression test for #2982: the confirmation screen must show what
    // Stripe actually authorized (base × partySize), not the per-person
    // base amount.
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmPayment: vi.fn().mockResolvedValue({
        paymentIntent: { id: "pi_test_total" },
      }),
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({} as unknown as ReturnType<typeof useElements>);

    mockApi.venues.getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: {},
      deposit: {
        enabled: true,
        depositType: "per_person",
        amountCents: 1000, // $10.00 per guest
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });
    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_test",
      depositId: "dep-1",
      amountCents: 4000,
      currency: "usd",
    });

    render(
      <BookingWidget venueId="v1" venueSlug="the-oak-table" stripePublishableKey="pk_test_abc" />
    );

    // Step 1: Date & party of 4
    const dateInput = screen.getByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: FUTURE_DATE } });
    fireEvent.click(screen.getByRole("button", { name: "4" }));

    mockApi.availability.getPublicAvailability.mockResolvedValue({
      data: [{ time: "2026-05-20T18:00:00", available: true }],
    });
    fireEvent.click(screen.getByText("Find Available Times"));

    // Step 2: Time
    await waitFor(() => expect(screen.getByText("Time")).toBeDefined());
    mockApi.holds.createForVenue.mockResolvedValue({
      hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    fireEvent.click(await screen.findByText(/6:00 PM/i));

    // Step 3: Details
    await waitFor(() => expect(screen.getByText("Details")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Party Of Four" } });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "party@example.com" },
    });

    mockApi.holds.confirmForVenue.mockResolvedValue({
      reservation: {
        id: "res-per-person",
        status: "CONFIRMED",
        date: "2026-05-20",
        startTime: "2026-05-20T18:00:00.000Z",
        endTime: "2026-05-20T20:00:00.000Z",
        partySize: 4,
      },
      manageToken: "tok_test123",
    });

    fireEvent.click(screen.getByText("Complete Reservation"));

    // Step 4: Payment — real PaymentStep renders (only Stripe internals mocked).
    // 4 guests × $10.00 = $40.00 is the amount Stripe actually authorizes.
    await screen.findByTestId("payment-element");
    fireEvent.click(screen.getByRole("button", { name: "Authorize $40.00" }));

    // Step 5: Confirmation — the deposit notice must show the
    // charged TOTAL ($40.00), never the per-person base ($10.00).
    await waitFor(() => expect(screen.getByText("Reservation Confirmed!")).toBeDefined());
    const depositNotice = screen.getByText(/your card secures a deposit of/i);
    expect(depositNotice.textContent).toContain("$40.00");
    expect(depositNotice.textContent).not.toContain("$10.00");
  });

  it("reaches the payment step and shows correct cancellation terms for a risky guest when the venue's general deposit policy is disabled but a deposit is configured", async () => {
    // Regression test for #3094: fetchDepositConfig previously gated on
    // venueConfig.deposit.enabled, so a "configured then disabled" venue
    // (general policy off, but deposit fields still populated) never set
    // data.depositConfig — making the risky-guest override in
    // effectiveDepositPolicy unreachable in production. The gate must key
    // off whether a deposit was ever configured, not the enabled flag.
    const { useStripe, useElements } = await import("@stripe/react-stripe-js");
    vi.mocked(useStripe).mockReturnValue({
      confirmPayment: vi.fn().mockResolvedValue({
        paymentIntent: { id: "pi_test_risky_override" },
      }),
    } as unknown as ReturnType<typeof useStripe>);
    vi.mocked(useElements).mockReturnValue({} as unknown as ReturnType<typeof useElements>);

    mockApi.venues.getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: {},
      deposit: {
        enabled: false,
        depositType: "flat",
        amountCents: 5000,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      },
    });
    mockApi.publicVenue.depositIntent.mockResolvedValue({
      clientSecret: "pi_secret_test",
      depositId: "dep-2",
      amountCents: 5000,
      currency: "usd",
    });

    render(
      <BookingWidget venueId="v1" venueSlug="the-oak-table" stripePublishableKey="pk_test_abc" />
    );

    const dateInput = screen.getByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: FUTURE_DATE } });

    mockApi.availability.getPublicAvailability.mockResolvedValue({
      data: [{ time: "2026-05-20T18:00:00", available: true }],
    });
    fireEvent.click(screen.getByText("Find Available Times"));

    await waitFor(() => expect(screen.getByText("Time")).toBeDefined());
    mockApi.holds.createForVenue.mockResolvedValue({
      hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    fireEvent.click(await screen.findByText(/6:00 PM/i));

    await waitFor(() => expect(screen.getByText("Details")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Risky Guest" } });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "risky@example.com" },
    });

    // The deposit is owed and not yet authorised: the server keeps the hold and says 402 (ADR-040).
    mockApi.holds.confirmForVenue.mockRejectedValue(
      new ApiClientError(
        { type: "about:blank", title: "Payment Required", status: 402, detail: "Deposit needed" },
        "POST",
        "/public/v1/venues/the-oak-table/holds/hold-1/confirm"
      )
    );

    fireEvent.click(screen.getByText("Complete Reservation"));

    // Venue's general policy is disabled — the risky-guest override must
    // still route to the payment step.
    // The loader can render the same amount before the Stripe form mounts.
    await screen.findByTestId("payment-element");
    // Payment came first: the booking confirms only once the card is authorised.
    expect(mockApi.holds.confirmForVenue).toHaveBeenCalledTimes(1);
    mockApi.holds.confirmForVenue.mockResolvedValue({
      reservation: {
        id: "res-risky-override",
        status: "CONFIRMED",
        date: "2026-05-20",
        startTime: "2026-05-20T18:00:00.000Z",
        endTime: "2026-05-20T20:00:00.000Z",
        partySize: 2,
      },
      manageToken: "tok_test123",
      depositRequired: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Authorize $50.00" }));

    // Confirmation must show the correct cancellation terms for the deposit
    // actually collected via the override — not the blank/no-deposit case.
    await waitFor(() => expect(screen.getByText("Reservation Confirmed!")).toBeDefined());
    expect(
      screen.getByText(/Free cancellation up to 24 hours before your reservation/)
    ).toBeDefined();
  });

  it("hides cancellation-policy terms on confirmation when the venue's deposit policy is disabled and the guest isn't risky (configured-then-disabled)", async () => {
    // Regression test for #3094: once fetchDepositConfig stops gating on
    // `.enabled`, data.depositConfig becomes non-null for any venue that has
    // ever configured a deposit — even one that later disabled it.
    // ConfirmationView must not render cancellation terms for a booking
    // where no deposit was actually required, even though depositConfig
    // itself is non-null.
    mockApi.venues.getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: {},
      deposit: {
        enabled: false,
        depositType: "flat",
        amountCents: 5000,
        freeCancellationHours: 24,
        lateCancellationFeePercent: 50,
        noShowFeePercent: 100,
      },
    });

    render(
      <BookingWidget venueId="v1" venueSlug="the-oak-table" stripePublishableKey="pk_test_abc" />
    );

    const dateInput = screen.getByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: FUTURE_DATE } });

    mockApi.availability.getPublicAvailability.mockResolvedValue({
      data: [{ time: "2026-05-20T18:00:00", available: true }],
    });
    fireEvent.click(screen.getByText("Find Available Times"));

    await waitFor(() => expect(screen.getByText("Time")).toBeDefined());
    mockApi.holds.createForVenue.mockResolvedValue({
      hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    fireEvent.click(await screen.findByText(/6:00 PM/i));

    await waitFor(() => expect(screen.getByText("Details")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Trusted Guest" } });
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "trusted@example.com" },
    });

    mockApi.holds.confirmForVenue.mockResolvedValue({
      reservation: {
        id: "res-no-override",
        status: "CONFIRMED",
        date: "2026-05-20",
        startTime: "2026-05-20T18:00:00.000Z",
        endTime: "2026-05-20T20:00:00.000Z",
        partySize: 2,
      },
      manageToken: "tok_test123",
      depositRequired: false,
    });

    fireEvent.click(screen.getByText("Complete Reservation"));

    // Not risky + policy disabled → straight to confirmation, no payment step.
    await waitFor(() => expect(screen.getByText("Reservation Confirmed!")).toBeDefined());
    expect(screen.queryByText(/Free cancellation up to 24 hours/)).toBeNull();
    expect(screen.queryByText("Cancellation Policy")).toBeNull();
  });

  it("shows the Add to Calendar section on confirmation once the venue's public config resolves", async () => {
    mockApi.venues.getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: {},
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });

    render(<BookingWidget venueId="v1" venueSlug="the-oak-table" />);

    const dateInput = screen.getByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: FUTURE_DATE } });

    mockApi.availability.getPublicAvailability.mockResolvedValue({
      data: [{ time: "2026-05-20T18:00:00", available: true }],
    });
    fireEvent.click(screen.getByText("Find Available Times"));

    await waitFor(() => expect(screen.getByText("Time")).toBeDefined());
    mockApi.holds.createForVenue.mockResolvedValue({
      hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    fireEvent.click(await screen.findByText(/6:00 PM/i));

    await waitFor(() => expect(screen.getByText("Details")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Cal Guest" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "cal@example.com" } });

    mockApi.holds.confirmForVenue.mockResolvedValue({
      reservation: {
        id: "res-cal-1",
        status: "CONFIRMED",
        date: "2026-05-20",
        startTime: "2026-05-20T18:00:00.000Z",
        endTime: "2026-05-20T20:00:00.000Z",
        partySize: 2,
      },
      manageToken: "tok_test123",
    });

    fireEvent.click(screen.getByText("Complete Reservation"));

    await waitFor(() => expect(screen.getByText("Reservation Confirmed!")).toBeDefined());
    expect(screen.getByText("Add to Calendar")).toBeDefined();
    expect(screen.getByText("Apple or other calendar")).toBeDefined();
    expect(screen.getByText("Google Calendar")).toBeDefined();
    expect(screen.getByText("Outlook")).toBeDefined();
  });

  // Replaces an earlier test that reached the confirmation view with no
  // venueSlug (asserting Add to Calendar was hidden). That path no longer
  // exists: since #4487 a slug-less widget cannot hold a slot at all, so it can
  // never reach confirmation. What matters now is that it says so rather than
  // falling back to the authenticated /api/v1/holds and 401ing.
  it("cannot book when no venueSlug is provided, and never calls a staff route", async () => {
    render(<BookingWidget venueId="v1" />);
    const dateInput = screen.getByLabelText("Date");
    fireEvent.change(dateInput, { target: { value: FUTURE_DATE } });

    fireEvent.click(screen.getByText("Find Available Times"));

    // Without a slug there is no public availability route to call either, so
    // the dead end surfaces at the slot step instead of a 401 from the staff
    // /api/v1/availability route.
    await waitFor(() =>
      expect(screen.getByText(MISSING_VENUE_SLUG_ERROR, { exact: false })).toBeDefined()
    );
    expect(mockApi.availability.getTimeSlots).not.toHaveBeenCalled();
    expect(mockApi.availability.getPublicAvailability).not.toHaveBeenCalled();
    expect(mockApi.holds.create).not.toHaveBeenCalled();
    expect(mockApi.holds.createForVenue).not.toHaveBeenCalled();
    expect(mockApi.venues.getPublicConfig).not.toHaveBeenCalled();
  });

  describe("venue availability notices (ux.md F9)", () => {
    function chooseDateAndFindTimes() {
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
      fireEvent.click(screen.getByText("Find Available Times"));
    }

    it("disables and names a closed date on the first visit, before any date is opened", async () => {
      mockApi.availability.getClosedDates.mockResolvedValue([
        { date: FUTURE_DATE, closure: { message: "Closed for a private event" } },
      ]);
      renderWidget();

      await waitFor(() =>
        expect((screen.getByTestId("probe-day") as HTMLButtonElement).disabled).toBe(true)
      );
      expect(screen.getByTestId("probe-day").getAttribute("aria-label")).toMatch(
        /closed.*Closed for a private event/i
      );
      expect(mockApi.availability.getPublicAvailability).not.toHaveBeenCalled();
    });

    it("shows a closed date's message, then disables and names that date in the calendar", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [],
        closure: { message: "Closed for a private event" },
      });
      renderWidget();
      expect((screen.getByTestId("probe-day") as HTMLButtonElement).disabled).toBe(false);

      chooseDateAndFindTimes();
      await waitFor(() => expect(screen.getByText("Closed for a private event")).toBeDefined());

      fireEvent.click(screen.getByRole("button", { name: "See other dates" }));
      const day = (await screen.findByTestId("probe-day")) as HTMLButtonElement;
      expect(day.disabled).toBe(true);
      expect(day.getAttribute("aria-label")).toMatch(/closed.*Closed for a private event/i);
    });

    describe("our own notices, in the guest's language (#14787)", () => {
      afterEach(() => act(() => localeRuntime.changeLocale("en-US")));
      const slotCopy = esMX.bookingWidget.timeSlot;

      it("words a closure the venue left without a message", async () => {
        const closure = { message: "Closed on this date.", isDefault: true };
        mockApi.availability.getClosedDates.mockResolvedValue([{ date: FUTURE_DATE, closure }]);
        mockApi.availability.getPublicAvailability.mockResolvedValue({ data: [], closure });
        renderWidget();
        await waitFor(() =>
          expect(screen.getByTestId("probe-day").getAttribute("aria-label")).toMatch(
            /Closed on this date/
          )
        );
        await act(() => localeRuntime.changeLocale("es-MX"));
        expect(screen.getByTestId("probe-day").getAttribute("aria-label")).toContain(
          slotCopy.closedDefault
        );
      });

      it.each([
        ["", slotCopy.pausedDefault],
        ["(555) 123-4567", slotCopy.pausedCallDefault],
      ])("words a pause the venue left without a message (phone %j)", async (phone, copy) => {
        mockApi.availability.getPublicAvailability.mockResolvedValue({
          data: [],
          bookingPaused: {
            message: "Server English.",
            isDefault: true,
            ...(phone ? { phone } : {}),
          },
        });
        renderWidget();
        chooseDateAndFindTimes();
        expect(await screen.findByText("Online booking is paused right now")).toBeDefined();
        await act(() => localeRuntime.changeLocale("es-MX"));
        expect(screen.queryByText(/Server English/)).toBeNull();
        expect(screen.getByText((text) => text.startsWith(copy))).toBeDefined();
      });
    });

    it("shows the paused state with the phone while phone booking is open", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [],
        bookingPaused: { message: "Back at nine.", phone: "(555) 123-4567" },
      });
      renderWidget();
      chooseDateAndFindTimes();

      await waitFor(() =>
        expect(screen.getByText("Online booking is paused right now")).toBeDefined()
      );
      expect(screen.getByText(/Call \(555\) 123-4567/)).toBeDefined();
    });

    it("shows the not-configured state instead of an empty picker", async () => {
      render(
        <BookingWidget
          venueId="v1"
          venueSlug="the-oak-table"
          hasOperatingHours={false}
          phone="(555) 987-6543"
        />
      );
      expect(screen.getByText("Not taking online bookings yet")).toBeDefined();
      expect(screen.getByText(/Call \(555\) 987-6543/)).toBeDefined();
      expect(screen.queryByText("Find Available Times")).toBeNull();
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("a closure at confirm releases the hold and offers other times inline", async () => {
      const slots = [
        { time: "2026-05-20T18:00:00", available: true },
        { time: "2026-05-20T19:00:00", available: true },
      ];
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      renderWidget();
      chooseDateAndFindTimes();
      fireEvent.click(await screen.findByText(/6:00 PM/i));
      await waitFor(() => expect(screen.getByText("Details")).toBeDefined());
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "John Doe" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "john@example.com" } });

      mockApi.holds.confirmForVenue.mockRejectedValue({
        category: "validationError",
        problemDetails: {
          status: 422,
          code: "outside-availability",
          reason: "closed",
          detail: "Closed for a private event",
        },
      });
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: [slots[1]] });
      fireEvent.click(screen.getByText("Complete Reservation"));

      await waitFor(() => expect(screen.getByText("This time just closed")).toBeDefined());
      expect(screen.getByText(/Closed for a private event/)).toBeDefined();
      expect(await screen.findByText(/7:00 PM/i)).toBeDefined();
      expect(screen.getByRole("button", { name: "Pick another date" })).toBeDefined();
      expect(mockApi.holds.releaseForVenue).toHaveBeenCalledWith("the-oak-table", "hold-1");
    });

    it("a closure at confirm shows a Spanish guest no English (#14783)", async () => {
      const slots = [{ time: "2026-05-20T18:00:00", available: true }];
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      renderWidget();
      chooseDateAndFindTimes();
      fireEvent.click(await screen.findByText(/6:00 PM/i));
      await waitFor(() => expect(screen.getByText("Details")).toBeDefined());
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "John Doe" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "john@example.com" } });
      mockApi.holds.confirmForVenue.mockRejectedValue({
        category: "validationError",
        problemDetails: {
          status: 422,
          code: "outside-availability",
          reason: "closed",
          detail: "The venue is closed at this time.",
        },
      });
      const submit = screen.getByText("Complete Reservation");
      await act(() => localeRuntime.changeLocale("es-MX"));
      try {
        fireEvent.click(submit);
        expect(await screen.findByText(esMX.bookingWidget.timeSlot.justClosed)).toBeDefined();
        expect(screen.getByText(esMX.guestApiError.timeUnavailable)).toBeDefined();
        expect(screen.queryByText(/venue is closed/)).toBeNull();
      } finally {
        await act(() => localeRuntime.changeLocale("en-US"));
      }
    });
  });

  describe("Back restores the reservation's current state", () => {
    const slots = [{ time: "2026-05-20T18:00:00", available: true }];

    async function confirmBooking() {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      mockApi.holds.confirmForVenue.mockResolvedValue({
        reservation: {
          id: "res-back-1",
          status: "CONFIRMED",
          date: "2026-05-20",
          startTime: "2026-05-20T18:00:00.000Z",
          endTime: "2026-05-20T19:30:00.000Z",
          partySize: 2,
          guestName: "Back Guest",
          guestEmail: "back@example.com",
          notes: null,
        },
        manageToken: "tok_back",
        depositRequired: false,
      });
      renderWidget();
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
      fireEvent.click(screen.getByText("Find Available Times"));
      fireEvent.click(await screen.findByText(/6:00 PM/i));
      await screen.findByLabelText("Name");
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Back Guest" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "back@example.com" } });
      fireEvent.click(screen.getByText("Complete Reservation"));
      await screen.findByRole("heading", { name: "Reservation Confirmed!" });
    }

    function showPage(persisted: boolean) {
      const event = new Event("pageshow");
      Object.defineProperty(event, "persisted", { value: persisted });
      act(() => {
        window.dispatchEvent(event);
      });
    }

    it("hides the confirmed stamp on pagehide and shows the cancelled reservation after Back", async () => {
      mockApi.reservations.manageReservation.mockResolvedValue({
        reservation: {
          id: "res-back-1",
          date: "2026-05-20",
          startTime: "2026-05-20T19:30:00.000Z",
          endTime: "2026-05-20T21:00:00.000Z",
          partySize: 2,
          guestName: "Back Guest",
          guestEmail: "back@example.com",
          status: "CANCELLED",
          notes: null,
        },
        venue: null,
      });
      await confirmBooking();

      act(() => {
        window.dispatchEvent(new Event("pagehide"));
      });
      expect(screen.queryByRole("heading", { name: "Reservation Confirmed!" })).toBeNull();
      expect(screen.getByText("Checking your reservation…")).toBeDefined();
      expect(screen.queryByText("Manage Reservation")).toBeNull();

      showPage(true);

      expect(
        await screen.findByRole("heading", { name: "This reservation has been cancelled." })
      ).toBeDefined();
      expect(screen.queryByRole("heading", { name: "Reservation Confirmed!" })).toBeNull();
      expect(screen.queryByText("Manage Reservation")).toBeNull();
      expect(screen.getByText("Make Another Reservation")).toBeDefined();
    });

    it("shows the updated time when Back returns to a reservation that is still confirmed", async () => {
      mockApi.reservations.manageReservation.mockResolvedValue({
        reservation: {
          id: "res-back-1",
          date: "2026-05-20",
          startTime: "2026-05-20T19:30:00.000Z",
          endTime: "2026-05-20T21:00:00.000Z",
          partySize: 2,
          guestName: "Back Guest",
          guestEmail: "back@example.com",
          status: "CONFIRMED",
          notes: null,
        },
        venue: null,
      });
      await confirmBooking();
      showPage(true);

      expect(await screen.findByText(/7:30\s*PM/)).toBeDefined();
      expect(screen.getByRole("heading", { name: "Reservation Confirmed!" })).toBeDefined();
      expect(screen.queryByText(/6:00\s*PM/)).toBeNull();
      expect(screen.getByText("Manage Reservation")).toBeDefined();
    });

    it("revalidates when pageshow fires immediately on confirmation DOM commit before passive effects flush", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      mockApi.holds.confirmForVenue.mockResolvedValue({
        reservation: {
          id: "res-back-1",
          status: "CONFIRMED",
          date: "2026-05-20",
          startTime: "2026-05-20T18:00:00.000Z",
          endTime: "2026-05-20T19:30:00.000Z",
          partySize: 2,
          guestName: "Back Guest",
          guestEmail: "back@example.com",
          notes: null,
        },
        manageToken: "tok_back",
        depositRequired: false,
      });
      mockApi.reservations.manageReservation.mockResolvedValue({
        reservation: {
          id: "res-back-1",
          date: "2026-05-20",
          startTime: "2026-05-20T19:30:00.000Z",
          endTime: "2026-05-20T21:00:00.000Z",
          partySize: 2,
          guestName: "Back Guest",
          guestEmail: "back@example.com",
          status: "CONFIRMED",
          notes: null,
        },
        venue: null,
      });

      const { container } = renderWidget();
      const observer = new MutationObserver(() => {
        if (container.textContent?.includes("Reservation Confirmed!")) {
          observer.disconnect();
          const event = new Event("pageshow");
          Object.defineProperty(event, "persisted", { value: true });
          window.dispatchEvent(event);
        }
      });
      observer.observe(container, { childList: true, subtree: true, characterData: true });

      try {
        fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
        fireEvent.click(screen.getByText("Find Available Times"));
        fireEvent.click(await screen.findByText(/6:00 PM/i));
        await screen.findByLabelText("Name");
        fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Back Guest" } });
        fireEvent.change(screen.getByLabelText("Email"), { target: { value: "back@example.com" } });
        fireEvent.click(screen.getByText("Complete Reservation"));

        expect(await screen.findByText(/7:30\s*PM/)).toBeDefined();
        expect(mockApi.reservations.manageReservation).toHaveBeenCalledWith("tok_back");
      } finally {
        observer.disconnect();
      }
    });
  });

  // Each step swaps the content under the keyboard; without this focus falls to <body> and
  // the next Tab restarts at the locale button (#9995).
  describe("keyboard focus across step changes (#9995)", () => {
    const slots = [
      { time: "2026-05-20T18:00:00", available: true },
      { time: "2026-05-20T19:00:00", available: true },
    ];

    const TODAY_DATE = FIXED_NOW.toISOString().slice(0, 10);

    function findTimes(date: string = FUTURE_DATE) {
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: date } });
      fireEvent.click(screen.getByText("Find Available Times"));
    }

    async function pickSlot() {
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      fireEvent.click(await screen.findByText(/6:00 PM/i));
    }

    it("leaves focus alone on first render", async () => {
      renderWidget();
      expect(document.body).toHaveFocus();
      await act(async () => {
        await Promise.resolve();
      });
    });

    it("moves focus to the time step's heading after Find Available Times", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();

      const heading = await screen.findByRole("heading", { name: "Choose an available time" });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(heading.getAttribute("tabindex")).toBe("-1");
    });

    it("moves focus to the details step's heading after picking a time", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();
      await pickSlot();

      const heading = await screen.findByRole("heading", {
        name: "Enter your details to confirm",
      });
      await waitFor(() => expect(heading).toHaveFocus());
    });

    it("returns focus to the time step's heading when the guest goes Back from details", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();
      await pickSlot();
      await screen.findByRole("heading", { name: "Enter your details to confirm" });

      fireEvent.click(screen.getByText("← Back"));

      const heading = await screen.findByRole("heading", { name: "Choose an available time" });
      await waitFor(() => expect(heading).toHaveFocus());
    });

    // The date step renders synchronously, so the control that advanced is there to return to.
    it("returns focus to Find Available Times when the guest goes Back from times", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();
      await screen.findByText(/6:00 PM/i);

      fireEvent.click(screen.getByText("← Back"));

      const findTimesButton = await screen.findByRole("button", { name: "Find Available Times" });
      await waitFor(() => expect(findTimesButton).toHaveFocus());
    });

    it("moves focus to the waitlist heading after Join Waitlist", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: [] });
      renderWidget();
      findTimes(TODAY_DATE);

      fireEvent.click(await screen.findByText("Join Waitlist"));

      const heading = await screen.findByRole("heading", { name: "No tables available" });
      await waitFor(() => expect(heading).toHaveFocus());
    });

    it("returns focus to the time step's heading when the guest goes Back from the waitlist", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: [] });
      renderWidget();
      findTimes(TODAY_DATE);
      fireEvent.click(await screen.findByText("Join Waitlist"));
      await screen.findByRole("heading", { name: "No tables available" });

      fireEvent.click(screen.getByText("← Back"));

      const heading = await screen.findByRole("heading", { name: "Choose an available time" });
      await waitFor(() => expect(heading).toHaveFocus());
    });

    it("does not offer a paused waitlist (#14447)", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [],
        waitlistPaused: true,
      });
      renderWidget();
      findTimes(TODAY_DATE);
      expect(await screen.findByText("No available times")).toBeInTheDocument();
      expect(screen.queryByText("Join Waitlist")).toBeNull();
    });

    it("moves focus to the waitlist confirmation heading after joining", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: [] });
      mockApi.publicVenue.joinWaitlist.mockResolvedValue({
        statusToken: "wl-token",
        position: 3,
        estimatedWaitMinutes: 20,
      });
      mockApi.publicVenue.waitlistEstimate.mockReturnValue(new Promise(() => undefined));
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <BookingWidget venueId="v1" venueSlug="the-oak-table" />
        </QueryClientProvider>
      );
      findTimes(TODAY_DATE);
      fireEvent.click(await screen.findByText("Join Waitlist"));
      await screen.findByRole("heading", { name: "No tables available" });

      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ada Guest" } });
      fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "(555) 123-4567" } });
      fireEvent.click(screen.getByRole("button", { name: "Join Waitlist" }));

      const heading = await screen.findByRole("heading", { name: "Added to Waitlist" });
      await waitFor(() => expect(heading).toHaveFocus());
    });

    it("completes the time-based waitlist join and status flow on a future date (ADR-042)", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue({
        name: "The Oak Table",
        slug: "the-oak-table",
        ianaTimezone: "America/New_York",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        smsEnabled: true,
        deposit: {
          enabled: false,
          depositType: null,
          amountCents: null,
          freeCancellationHours: null,
          lateCancellationFeePercent: null,
          noShowFeePercent: null,
        },
      });
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [],
        waitlistTimes: [
          { time: "19:00", start: `${FUTURE_DATE}T19:00:00.000Z`, reason: "no_table" },
        ],
      });
      mockApi.publicVenue.joinTimeWaitlist.mockResolvedValue({
        statusToken: "tw-token",
        serviceDate: FUTURE_DATE,
        requestedTime: "19:00",
        partySize: 2,
        status: "WAITING",
      });
      mockApi.publicVenue.timeWaitlistStatus.mockReturnValue(new Promise(() => undefined));
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <BookingWidget venueId="v1" venueSlug="the-oak-table" venueTimezone="UTC" />
        </QueryClientProvider>
      );
      findTimes(FUTURE_DATE);
      fireEvent.click(await screen.findByRole("button", { name: /7:00 PM/ }));
      await screen.findByRole("heading", { name: "Join the waitlist" });

      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ada Guest" } });
      fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "(555) 123-4567" } });
      fireEvent.click(screen.getByRole("button", { name: "Join Waitlist" }));

      const heading = await screen.findByRole("heading", { name: /You’re on the waitlist/ });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(mockApi.publicVenue.joinTimeWaitlist).toHaveBeenCalledWith("the-oak-table", {
        serviceDate: FUTURE_DATE,
        requestedTime: "19:00",
        partySize: 2,
        guestName: "Ada Guest",
        guestPhone: "(555) 123-4567",
        locale: "en-US",
      });
    });

    it("moves focus to the confirmation heading after Complete Reservation", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      mockApi.holds.confirmForVenue.mockResolvedValue({
        reservation: {
          id: "res-123",
          status: "CONFIRMED",
          date: "2026-05-20",
          startTime: "18:00",
          partySize: 2,
        },
        manageToken: "tok_test123",
      });
      renderWidget();
      findTimes();
      await pickSlot();
      await screen.findByRole("heading", { name: "Enter your details to confirm" });

      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "John Doe" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "john@example.com" } });
      fireEvent.click(screen.getByText("Complete Reservation"));

      const heading = await screen.findByRole("heading", { name: "Reservation Confirmed!" });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(screen.getAllByRole("heading")[0]).toBe(heading);
    });

    it("moves focus to the time step's heading when the hold expires on details", async () => {
      vi.useRealTimers();
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date", "setInterval", "clearInterval"] });
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();
      await pickSlot();
      await screen.findByRole("heading", { name: "Enter your details to confirm" });

      // The hold runs 10 minutes; the flow's 1 s expiry check sees the clock past it.
      vi.setSystemTime(new Date(FIXED_NOW.getTime() + 11 * 60_000));
      await act(() => vi.advanceTimersByTimeAsync(1000));

      const heading = await screen.findByRole("heading", { name: "Choose an available time" });
      await waitFor(() => expect(heading).toHaveFocus());
    });
  });

  describe("time-based waitlist claim and status error handling (#10480)", () => {
    it("claims a waitlistClaimToken on mount, sets sessionId, and opens guest details", async () => {
      const claimedHold = {
        id: "hold-claimed-1",
        venueId: "v1",
        tableId: "t1",
        date: FUTURE_DATE,
        startTime: `${FUTURE_DATE}T19:00:00.000Z`,
        endTime: `${FUTURE_DATE}T20:30:00.000Z`,
        partySize: 4,
        sessionId: "sess-claimed-1",
        expiresAt: new Date(FIXED_NOW.getTime() + 10 * 60_000).toISOString(),
        createdAt: FIXED_NOW.toISOString(),
      };
      mockApi.publicVenue.claimTimeWaitlist.mockResolvedValueOnce({
        hold: claimedHold,
        sessionId: "sess-claimed-1",
      });

      render(
        <BookingWidget
          venueId="v1"
          venueSlug="the-oak-table"
          venueTimezone="UTC"
          waitlistClaimToken="tok-claim-1"
        />
      );

      await screen.findByRole("heading", { name: "Enter your details to confirm" });
      expect(mockApi.publicVenue.claimTimeWaitlist).toHaveBeenCalledWith(
        "the-oak-table",
        "tok-claim-1"
      );
      expect(mockApi.holds.setSessionId).toHaveBeenCalledWith("sess-claimed-1");
    });

    it("surfaces an error alert when a waitlistClaimToken is expired or unavailable", async () => {
      mockApi.publicVenue.claimTimeWaitlist.mockRejectedValueOnce(new Error("Offer expired"));

      render(
        <BookingWidget
          venueId="v1"
          venueSlug="the-oak-table"
          venueTimezone="UTC"
          waitlistClaimToken="tok-expired"
        />
      );

      const alert = await screen.findByTestId("alert");
      expect(alert).toHaveTextContent(/Offer unavailable/i);
    });

    it("says an offer link opened too late has run out (#14642)", async () => {
      mockApi.publicVenue.claimTimeWaitlist.mockRejectedValueOnce(
        new ApiClientError({
          type: "about:blank",
          title: "Offer Expired",
          status: 410,
          detail: "This waitlist offer has expired.",
        })
      );
      render(
        <BookingWidget
          venueId="v1"
          venueSlug="the-oak-table"
          venueTimezone="UTC"
          waitlistClaimToken="tok-late"
        />
      );
      const alert = await screen.findByTestId("alert");
      expect(alert).toHaveTextContent(/offer has run out/i);
      expect(alert).not.toHaveTextContent(/manager/i);
    });

    it("offers a Claim button when status is OFFERED and surfaces an error if leaving fails", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue({
        name: "The Oak Table",
        slug: "the-oak-table",
        ianaTimezone: "America/New_York",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        smsEnabled: true,
        deposit: {
          enabled: false,
          depositType: null,
          amountCents: null,
          freeCancellationHours: null,
          lateCancellationFeePercent: null,
          noShowFeePercent: null,
        },
      });
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [],
        waitlistTimes: [
          { time: "19:00", start: `${FUTURE_DATE}T19:00:00.000Z`, reason: "no_table" },
        ],
      });
      mockApi.publicVenue.joinTimeWaitlist.mockResolvedValue({
        statusToken: "tw-token",
        serviceDate: FUTURE_DATE,
        requestedTime: "19:00",
        partySize: 2,
        status: "WAITING",
      });
      mockApi.publicVenue.timeWaitlistStatus.mockResolvedValue({
        serviceDate: FUTURE_DATE,
        requestedTime: "19:00",
        partySize: 2,
        status: "OFFERED",
        offerExpiresAt: new Date(FIXED_NOW.getTime() + 30 * 60_000).toISOString(),
        claimToken: "tok-live-claim",
      });
      mockApi.publicVenue.leaveTimeWaitlist.mockRejectedValueOnce(new Error("network down"));

      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <BookingWidget venueId="v1" venueSlug="the-oak-table" venueTimezone="UTC" />
        </QueryClientProvider>
      );
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
      fireEvent.click(screen.getByText("Find Available Times"));
      fireEvent.click(await screen.findByRole("button", { name: /7:00 PM/ }));
      await screen.findByRole("heading", { name: "Join the waitlist" });

      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ada Guest" } });
      fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "(555) 123-4567" } });
      fireEvent.click(screen.getByRole("button", { name: "Join Waitlist" }));

      const claimBtn = await screen.findByRole("button", { name: "Claim table" });
      expect(claimBtn).toBeInTheDocument();

      // Failing to leave surfaces an error alert instead of swallowing the rejection
      fireEvent.click(screen.getByRole("button", { name: "Leave waitlist" }));
      goAhead("Leave waitlist");
      const alert = await screen.findByTestId("alert");
      expect(alert).toHaveTextContent(/Could not leave waitlist/i);

      // Clicking Claim claims the offer and advances to guest details
      mockApi.publicVenue.claimTimeWaitlist.mockResolvedValueOnce({
        hold: {
          id: "hold-from-status",
          venueId: "v1",
          tableId: "t1",
          date: FUTURE_DATE,
          startTime: `${FUTURE_DATE}T19:00:00.000Z`,
          endTime: `${FUTURE_DATE}T20:30:00.000Z`,
          partySize: 2,
          sessionId: "sess-from-status",
          expiresAt: new Date(FIXED_NOW.getTime() + 10 * 60_000).toISOString(),
          createdAt: FIXED_NOW.toISOString(),
        },
        sessionId: "sess-from-status",
      });
      fireEvent.click(claimBtn);
      await screen.findByRole("heading", { name: "Enter your details to confirm" });
      expect(mockApi.publicVenue.claimTimeWaitlist).toHaveBeenCalledWith(
        "the-oak-table",
        "tok-live-claim"
      );
      expect(mockApi.holds.setSessionId).toHaveBeenCalledWith("sess-from-status");
    });
  });

  describe("paid table upgrades with configured-but-disabled venue deposit (#12876)", () => {
    async function reachPaymentWithUpgradedTable() {
      mockApi.venues.getPublicConfig.mockResolvedValue({
        name: "The Oak Table",
        slug: "the-oak-table",
        ianaTimezone: "UTC",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        deposit: {
          enabled: false,
          depositType: "flat",
          amountCents: 2500,
          freeCancellationHours: 24,
          lateCancellationFeePercent: 50,
          noShowFeePercent: 100,
        },
      });
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [{ time: `${FUTURE_DATE}T19:00:00.000Z`, available: true }],
      });
      mockApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [
          {
            id: "tbl-window",
            name: "Window 1",
            shapeMetadata: null,
            capacity: 4,
            features: ["window"],
            upgradeFeeCents: 1500,
            minimumSpendCents: null,
            available: true,
          },
        ],
      });
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: {
          id: "hold-upgrade-1",
          venueId: "v1",
          tableId: "tbl-window",
          date: FUTURE_DATE,
          startTime: `${FUTURE_DATE}T19:00:00.000Z`,
          endTime: `${FUTURE_DATE}T20:30:00.000Z`,
          partySize: 2,
          sessionId: "sess-upgrade",
          expiresAt: new Date(FIXED_NOW.getTime() + 10 * 60_000).toISOString(),
          createdAt: FIXED_NOW.toISOString(),
          upgradeFeeCents: 1500,
        },
        sessionId: "sess-upgrade",
      });

      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <BookingWidget
            venueId="v1"
            venueSlug="the-oak-table"
            venueTimezone="UTC"
            stripePublishableKey="pk_test_123"
          />
        </QueryClientProvider>
      );

      fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
      fireEvent.click(screen.getByText("Find Available Times"));
      fireEvent.click(await screen.findByRole("button", { name: /7:00 PM/ }));

      // Select Window 1 in Choose Your Table and confirm
      const tableOption = await screen.findByRole("button", { name: /Window 1/ });
      fireEvent.click(tableOption);
      fireEvent.click(screen.getByRole("button", { name: "Confirm this table" }));

      // Fill guest details and proceed to PaymentStep
      await screen.findByLabelText("Name");
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ada Guest" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
      fireEvent.click(screen.getByRole("button", { name: "Complete Reservation" }));
      await screen.findByTestId("stripe-elements");
    }

    it("shows only the $15.00 table upgrade fee (not $40.00) when venue deposit is disabled", async () => {
      mockApi.publicVenue.depositIntent.mockResolvedValue({
        clientSecret: "pi_secret_upgrade",
        intentType: "payment",
        depositId: "dep-upgrade",
        amountCents: 1500,
        currency: "usd",
      });
      await reachPaymentWithUpgradedTable();

      // PaymentStep must display $15.00 (upgrade fee only), NEVER $40.00 ($25 disabled base + $15 upgrade)
      expect(screen.getByRole("button", { name: /\$15\.00/ })).toBeInTheDocument();
      expect(screen.queryByText(/\$40\.00/)).toBeNull();
    });

    it("shows the intent's amount when the server adds the base deposit to the fee (#15456)", async () => {
      const { useStripe, useElements } = await import("@stripe/react-stripe-js");
      vi.mocked(useStripe).mockReturnValue({
        confirmPayment: vi.fn().mockResolvedValue({ paymentIntent: { id: "pi_risky" } }),
      } as unknown as ReturnType<typeof useStripe>);
      vi.mocked(useElements).mockReturnValue({} as unknown as ReturnType<typeof useElements>);
      // A guest the venue rates risky pays the $25 base on top of the $15 fee.
      mockApi.publicVenue.depositIntent.mockResolvedValue({
        clientSecret: "pi_secret_risky",
        intentType: "payment",
        depositId: "dep-risky",
        amountCents: 4000,
        currency: "usd",
      });
      mockApi.holds.confirmForVenue.mockResolvedValue({
        reservation: {
          id: "res-risky",
          venueId: "v1",
          date: FUTURE_DATE,
          startTime: `${FUTURE_DATE}T19:00:00.000Z`,
          endTime: `${FUTURE_DATE}T20:30:00.000Z`,
          partySize: 2,
          status: "CONFIRMED",
          guestName: "Ada Guest",
        },
        manageToken: null,
      });
      await reachPaymentWithUpgradedTable();

      await screen.findByTestId("payment-element");
      fireEvent.click(screen.getByRole("button", { name: "Authorize $40.00" }));

      await waitFor(() => expect(screen.getByText("Reservation Confirmed!")).toBeDefined());
      expect(screen.getByText(/your card secures a deposit of/i).textContent).toContain("$40.00");
    });
  });

  describe("preferred time and fallback visibility (#13119)", () => {
    it("sends optional preferred time and window while keeping 4 PM fallback selectable", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [{ time: "2026-05-20T16:00:00", available: true }],
      });
      renderWidget();

      fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
      fireEvent.change(screen.getByLabelText(/preferred time/i), { target: { value: "19:00" } });
      fireEvent.change(screen.getByLabelText(/how close is good/i), { target: { value: "15" } });
      fireEvent.click(screen.getByText("Find Available Times"));

      await waitFor(() =>
        expect(mockApi.availability.getPublicAvailability).toHaveBeenCalledWith("the-oak-table", {
          date: FUTURE_DATE,
          partySize: 2,
          time: "19:00",
          windowMinutes: 15,
        })
      );
      expect(await screen.findByText(/4:00 PM/i)).toBeDefined();
    });
  });

  describe("browser Back and Forward between booking steps", () => {
    const slots = [
      { time: "2026-05-20T18:00:00", available: true },
      { time: "2026-05-20T19:00:00", available: true },
    ];

    function findTimes() {
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
      fireEvent.click(screen.getByText("Find Available Times"));
    }

    async function pickSlot() {
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      fireEvent.click(await screen.findByText(/6:00 PM/i));
    }

    async function goToDetails() {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();
      await pickSlot();
      await screen.findByLabelText("Name");
    }

    async function browserBack() {
      await act(async () => {
        window.history.back();
      });
    }

    async function browserForward() {
      await act(async () => {
        window.history.forward();
      });
    }

    it("records each advanced step in the URL so Back can return to it", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();
      await screen.findByText(/6:00 PM/i);

      expect(new URL(window.location.href).searchParams.get("step")).toBe("time-slot");

      await pickSlot();
      await screen.findByLabelText("Name");
      expect(new URL(window.location.href).searchParams.get("step")).toBe("guest-details");
    });

    it("browser Back from details returns to the time step, releases the hold, and keeps the typed name", async () => {
      await goToDetails();
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Back Guest" } });

      await browserBack();

      expect(
        await screen.findByRole("heading", { name: "Choose an available time" })
      ).toBeDefined();
      expect(mockApi.holds.releaseForVenue).toHaveBeenCalledWith("the-oak-table", "hold-1");
      expect(new URL(window.location.href).searchParams.get("step")).toBe("time-slot");

      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-2", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      fireEvent.click(await screen.findByText(/6:00 PM/i));
      expect(await screen.findByLabelText("Name")).toHaveValue("Back Guest");
    });

    it("browser Back from the time step returns to date and party", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();
      await screen.findByText(/6:00 PM/i);

      await browserBack();

      expect(await screen.findByRole("button", { name: "Find Available Times" })).toBeDefined();
      expect(new URL(window.location.href).searchParams.get("step")).toBeNull();
    });

    it("browser Forward from date and party returns to the time step", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      renderWidget();
      findTimes();
      await screen.findByText(/6:00 PM/i);
      await browserBack();
      await screen.findByRole("button", { name: "Find Available Times" });

      await browserForward();

      expect(
        await screen.findByRole("heading", { name: "Choose an available time" })
      ).toBeDefined();
      expect(new URL(window.location.href).searchParams.get("step")).toBe("time-slot");
    });

    it("browser Forward after Back re-holds the previous slot and restores details", async () => {
      await goToDetails();
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Forward Guest" } });
      await browserBack();
      await screen.findByRole("heading", { name: "Choose an available time" });

      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-2", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      await browserForward();

      expect(await screen.findByLabelText("Name")).toHaveValue("Forward Guest");
      expect(mockApi.holds.createForVenue).toHaveBeenCalledTimes(2);
    });

    it("in-page Back still returns one step and stays aligned with browser history", async () => {
      await goToDetails();
      fireEvent.click(screen.getByText("← Back"));

      expect(
        await screen.findByRole("heading", { name: "Choose an available time" })
      ).toBeDefined();
      expect(mockApi.holds.releaseForVenue).toHaveBeenCalledWith("the-oak-table", "hold-1");
      expect(new URL(window.location.href).searchParams.get("step")).toBe("time-slot");
    });

    it("falls a direct later-step URL back to the first valid step", async () => {
      window.history.replaceState(null, "", "/?step=guest-details");
      renderWidget();

      expect(await screen.findByRole("button", { name: "Find Available Times" })).toBeDefined();
      expect(screen.queryByLabelText("Name")).toBeNull();
      await waitFor(() =>
        expect(new URL(window.location.href).searchParams.get("step")).toBeNull()
      );
    });

    it("does not re-hold a previous day's slot after the guest changes the date", async () => {
      await goToDetails();
      await browserBack();
      await screen.findByRole("heading", { name: "Choose an available time" });
      await browserBack();
      await screen.findByRole("button", { name: "Find Available Times" });

      const nextDate = addDays(FUTURE_DATE, 1);
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: nextDate } });
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [{ time: `${nextDate}T18:00:00`, available: true }],
      });
      await browserForward();
      await screen.findByRole("heading", { name: "Choose an available time" });

      mockApi.holds.createForVenue.mockClear();
      await browserForward();

      expect(screen.queryByLabelText("Name")).toBeNull();
      expect(mockApi.holds.createForVenue).not.toHaveBeenCalled();
      expect(
        await screen.findByRole("heading", { name: "Choose an available time" })
      ).toBeDefined();
    });

    it("returns the URL to the time step when Forward cannot re-hold", async () => {
      await goToDetails();
      await browserBack();
      await screen.findByRole("heading", { name: "Choose an available time" });

      mockApi.holds.createForVenue.mockRejectedValue(new Error("slot gone"));
      await browserForward();

      expect(
        await screen.findByRole("heading", { name: "Choose an available time" })
      ).toBeDefined();
      await waitFor(() =>
        expect(new URL(window.location.href).searchParams.get("step")).toBe("time-slot")
      );
    });

    it("browser Forward restores the payment step after Back", async () => {
      mockApi.venues.getPublicConfig.mockResolvedValue({
        name: "The Oak Table",
        slug: "the-oak-table",
        ianaTimezone: "America/New_York",
        currencyCode: "USD",
        operatingHours: null,
        settings: {},
        deposit: {
          enabled: false,
          depositType: "flat",
          amountCents: 5000,
          freeCancellationHours: null,
          lateCancellationFeePercent: null,
          noShowFeePercent: null,
        },
      });
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      mockApi.holds.confirmForVenue.mockRejectedValue(
        new ApiClientError(
          { type: "about:blank", title: "Payment Required", status: 402, detail: "Deposit needed" },
          "POST",
          "/public/v1/venues/the-oak-table/holds/hold-1/confirm"
        )
      );
      render(
        <BookingWidget venueId="v1" venueSlug="the-oak-table" stripePublishableKey="pk_test_abc" />
      );
      findTimes();
      fireEvent.click(await screen.findByText(/6:00 PM/i));
      await screen.findByLabelText("Name");
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Pay Guest" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "pay@example.com" } });
      fireEvent.click(screen.getByText("Complete Reservation"));
      await screen.findByText("Payment");

      await browserBack();
      await screen.findByLabelText("Name");
      await browserForward();

      expect(await screen.findByText("Payment")).toBeDefined();
      expect(new URL(window.location.href).searchParams.get("step")).toBe("payment");
    });

    it("browser Back from details after a table choice returns to Choose your table", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({
        data: [{ time: `${FUTURE_DATE}T19:00:00.000Z`, available: true }],
      });
      mockApi.availability.getPublicTableMap.mockResolvedValue({
        enabled: true,
        tables: [
          {
            id: "tbl-window",
            name: "Window 1",
            shapeMetadata: null,
            capacity: 4,
            features: ["window"],
            upgradeFeeCents: 1500,
            minimumSpendCents: null,
            available: true,
          },
        ],
      });
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: {
          id: "hold-table-1",
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        },
      });
      renderWidget();
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
      fireEvent.click(screen.getByText("Find Available Times"));
      fireEvent.click(await screen.findByRole("button", { name: /7:00 PM/ }));
      fireEvent.click(await screen.findByRole("button", { name: /Window 1/ }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm this table" }));
      await screen.findByLabelText("Name");

      await browserBack();

      expect(await screen.findByText("Choose your table")).toBeDefined();
      expect(new URL(window.location.href).searchParams.get("step")).toBe("table-choice");
    });

    it("does not release a claimed waitlist hold when Back leaves guest details", async () => {
      mockApi.publicVenue.claimTimeWaitlist.mockResolvedValueOnce({
        hold: {
          id: "hold-claimed-back",
          date: FUTURE_DATE,
          startTime: `${FUTURE_DATE}T19:00:00.000Z`,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        },
        sessionId: "sess-claimed-back",
      });
      render(
        <BookingWidget
          venueId="v1"
          venueSlug="the-oak-table"
          venueTimezone="UTC"
          waitlistClaimToken="tok-claim-back"
        />
      );
      await screen.findByRole("heading", { name: "Enter your details to confirm" });

      await browserBack();

      expect(mockApi.holds.releaseForVenue).not.toHaveBeenCalled();
    });

    it("does not write booking step params on the staff demo widget", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      render(
        <BookingWidget
          venueId="v1"
          venueSlug="the-oak-table"
          audience="staff"
          venueTimezone="UTC"
        />
      );
      findTimes();
      await screen.findByText(/6:00 PM/i);

      expect(new URL(window.location.href).searchParams.get("step")).toBeNull();
    });

    it("browser Back from confirmation starts a fresh booking instead of trapping the guest", async () => {
      mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
      mockApi.holds.createForVenue.mockResolvedValue({
        hold: { id: "hold-1", expiresAt: new Date(Date.now() + 600000).toISOString() },
      });
      mockApi.holds.confirmForVenue.mockResolvedValue({
        reservation: {
          id: "res-123",
          status: "CONFIRMED",
          date: FUTURE_DATE,
          startTime: "2026-05-20T18:00:00",
          partySize: 2,
          guestName: "Back Guest",
        },
        manageToken: "tok_test123",
      });
      renderWidget();
      findTimes();
      await pickSlot();
      await screen.findByLabelText("Name");
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Back Guest" } });
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "back@example.com" } });
      fireEvent.click(screen.getByText("Complete Reservation"));
      await screen.findByRole("heading", { name: "Reservation Confirmed!" });

      await browserBack();

      expect(await screen.findByRole("button", { name: "Find Available Times" })).toBeDefined();
      expect(screen.queryByRole("heading", { name: "Reservation Confirmed!" })).toBeNull();
    });
  });

  // #13792: BookingWidget passes the venue's required contact settings to GuestDetailsForm.
  it("forwards requirePhone from venue config to GuestDetailsForm", async () => {
    const slots = [{ time: `${FUTURE_DATE}T18:00:00`, available: true }];
    mockApi.venues.getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: { requirePhone: true },
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });
    mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
    mockApi.holds.createForVenue.mockResolvedValue({
      hold: { id: "hold-req-phone", expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    mockApi.holds.confirmForVenue.mockResolvedValue({
      reservation: {
        id: "res-req-phone",
        status: "CONFIRMED",
        date: FUTURE_DATE,
        startTime: `${FUTURE_DATE}T18:00:00`,
        endTime: `${FUTURE_DATE}T19:30:00`,
        partySize: 2,
        guestName: "Jane Doe",
      },
      manageToken: "tok_req_phone",
    });

    renderWidget();
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
    fireEvent.click(screen.getByText("Find Available Times"));
    fireEvent.click(await screen.findByText(/6:00 PM/i));

    const phoneInput = await screen.findByLabelText("Phone");
    await waitFor(() => expect(phoneInput).toBeRequired());

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "jane@example.com" } });
    fireEvent.click(screen.getByText("Complete Reservation"));

    expect(mockApi.holds.confirmForVenue).not.toHaveBeenCalled();
    expect(phoneInput).toHaveFocus();

    fireEvent.change(phoneInput, { target: { value: "5551234567" } });
    fireEvent.click(screen.getByText("Complete Reservation"));

    await screen.findByRole("heading", { name: "Reservation Confirmed!" });
    expect(mockApi.holds.confirmForVenue).toHaveBeenCalledWith(
      "the-oak-table",
      "hold-req-phone",
      expect.objectContaining({ guestPhone: "5551234567" })
    );
  });

  it("forwards requireEmail from venue config to GuestDetailsForm", async () => {
    const slots = [{ time: `${FUTURE_DATE}T18:00:00`, available: true }];
    mockApi.venues.getPublicConfig.mockResolvedValue({
      name: "The Oak Table",
      slug: "the-oak-table",
      ianaTimezone: "America/New_York",
      currencyCode: "USD",
      operatingHours: null,
      settings: { requireEmail: true },
      deposit: {
        enabled: false,
        depositType: null,
        amountCents: null,
        freeCancellationHours: null,
        lateCancellationFeePercent: null,
        noShowFeePercent: null,
      },
    });
    mockApi.availability.getPublicAvailability.mockResolvedValue({ data: slots });
    mockApi.holds.createForVenue.mockResolvedValue({
      hold: { id: "hold-req-email", expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    mockApi.holds.confirmForVenue.mockResolvedValue({
      reservation: {
        id: "res-req-email",
        status: "CONFIRMED",
        date: FUTURE_DATE,
        startTime: `${FUTURE_DATE}T18:00:00`,
        endTime: `${FUTURE_DATE}T19:30:00`,
        partySize: 2,
        guestName: "Jane Doe",
      },
      manageToken: "tok_req_email",
    });

    renderWidget();
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: FUTURE_DATE } });
    fireEvent.click(screen.getByText("Find Available Times"));
    fireEvent.click(await screen.findByText(/6:00 PM/i));

    const emailInput = await screen.findByLabelText("Email");
    await waitFor(() => expect(emailInput).toBeRequired());

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "5551234567" } });
    fireEvent.click(screen.getByText("Complete Reservation"));

    expect(mockApi.holds.confirmForVenue).not.toHaveBeenCalled();
    expect(emailInput).toHaveFocus();

    fireEvent.change(emailInput, { target: { value: "jane@example.com" } });
    fireEvent.click(screen.getByText("Complete Reservation"));

    await screen.findByRole("heading", { name: "Reservation Confirmed!" });
    expect(mockApi.holds.confirmForVenue).toHaveBeenCalledWith(
      "the-oak-table",
      "hold-req-email",
      expect.objectContaining({ guestEmail: "jane@example.com" })
    );
  });
});
