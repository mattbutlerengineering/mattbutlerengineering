import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { BookingWidget } from "./BookingWidget.js";
import { useBookingFlow } from "./useBookingFlow.js";
import { usePublicApiClient } from "../../hooks/usePublicApiClient.js";
import React from "react";

vi.mock("../../hooks/usePublicApiClient.js", () => ({
  usePublicApiClient: vi.fn(),
}));

vi.mock("../manage-reservation/PartyInviteCard.js", () => ({
  PartyInviteCard: () => null,
}));

vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CardElement: () => <div />,
  useStripe: vi.fn(),
  useElements: vi.fn(),
}));

vi.mock("@stripe/stripe-js/pure", () => ({
  loadStripe: vi.fn().mockResolvedValue(null),
}));

vi.mock("@mattbutlerengineering/rialto", () => ({
  PaperTicket: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  PaperStamp: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Stack: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  PaperLoader: (props: { "aria-label": string }) => (
    <div role="img" aria-label={props["aria-label"]} />
  ),
  Steps: ({ currentStep }: { currentStep: number }) => (
    <div data-testid="steps" data-current={currentStep} />
  ),
  Calendar: ({ value, onChange }: { value?: string | null; onChange?: (val: string) => void }) => (
    <input
      data-testid="calendar"
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
  Badge: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Select: ({
    label,
    value,
    onChange,
    options = [],
  }: {
    label?: string;
    value?: string;
    onChange?: (val: string) => void;
    options?: Array<{ value: string; label: string }>;
  }) => (
    <div>
      <label>{label}</label>
      <select aria-label={label} value={value ?? ""} onChange={(e) => onChange?.(e.target.value)}>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  ),
  Button: ({
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) => (
    <button {...props}>{children}</button>
  ),
  Input: ({
    label,
    error: _error,
    hint: _hint,
    value,
    onChange,
    ...props
  }: React.InputHTMLAttributes<HTMLInputElement> & {
    label?: string;
    error?: boolean;
    hint?: string;
  }) => (
    <div>
      <label>{label}</label>
      <input aria-label={label} value={value} onChange={onChange} {...props} />
    </div>
  ),
  TextArea: ({
    label,
    value,
    onChange,
    ...props
  }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string }) => (
    <div>
      <label>{label}</label>
      <textarea aria-label={label} value={value} onChange={onChange} {...props} />
    </div>
  ),
  Alert: ({
    children,
    title,
    variant,
  }: {
    children?: React.ReactNode;
    title?: string;
    variant?: string;
  }) => (
    <div data-testid="alert" data-variant={variant}>
      {title && <strong>{title}</strong>}
      <span>{children}</span>
    </div>
  ),
  EmptyState: ({
    heading,
    description,
    action,
  }: {
    heading?: string;
    description?: string;
    action?: React.ReactNode;
  }) => (
    <div data-testid="empty-state">
      <span>{heading}</span>
      <span>{description}</span>
      {action}
    </div>
  ),
  Heading: ({ children, level = 2 }: { children?: React.ReactNode; level?: number }) => {
    const Tag = `h${level}` as "h2";
    return <Tag>{children}</Tag>;
  },
  Text: ({
    children,
    as: As = "span",
  }: {
    children?: React.ReactNode;
    as?: "span" | "p" | "h2" | "h3" | "h4" | "label";
  }) => <As>{children}</As>,
}));

function makeMockApi() {
  return {
    venues: {
      getPublicConfig: vi.fn().mockResolvedValue({
        slug: "the-oak-table",
        name: "The Oak Table",
        ianaTimezone: "UTC",
        currencyCode: "USD",
        deposit: {
          enabled: false,
          depositType: null,
          amountCents: null,
          freeCancellationHours: null,
          lateCancellationFeePercent: null,
          noShowFeePercent: null,
        },
        settings: { maxAdvanceBooking: 30 },
      }),
    },
    availability: {
      getPublicAvailability: vi.fn().mockResolvedValue({ data: [] }),
      getClosedDates: vi.fn().mockResolvedValue([]),
      getPublicTableMap: vi.fn().mockResolvedValue({ enabled: false, tables: [] }),
    },
    holds: {
      getSessionId: vi.fn().mockReturnValue("sess-claim-1"),
      setSessionId: vi.fn(),
      createForVenue: vi.fn(),
      confirmForVenue: vi.fn(),
      releaseForVenue: vi.fn().mockResolvedValue(undefined),
    },
    publicVenue: {
      memberStatus: vi.fn().mockResolvedValue({ member: false, leadDays: 0 }),
      recognizeGuest: vi.fn().mockResolvedValue({ recognized: false }),
      joinWaitlist: vi.fn(),
      createSlotAlert: vi.fn(),
      claimSlotAlert: vi.fn(),
    },
  };
}

describe("BookingWidget slot-alert ?claim=<token> hydration (#12877)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it("claims via POST, sets sessionId, shows the claim banner, and skips pagehide hold teardown", async () => {
    const api = makeMockApi();
    const onHoldChange = vi.fn();
    const futureExpiry = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    api.publicVenue.claimSlotAlert.mockResolvedValueOnce({
      alertId: "alert-1",
      date: "2099-07-18",
      partySize: 4,
      expiresAt: futureExpiry,
      sessionId: "sess-claim-1",
      hold: {
        id: "hold-claim-1",
        venueId: "venue-1",
        tableId: "table-7",
        date: "2099-07-18",
        startTime: "2099-07-18T19:00:00.000Z",
        endTime: "2099-07-18T21:00:00.000Z",
        partySize: 4,
        sessionId: "sess-claim-1",
        expiresAt: futureExpiry,
        createdAt: new Date().toISOString(),
      },
    });
    vi.mocked(usePublicApiClient).mockReturnValue(api as never);

    render(
      <BookingWidget
        venueId="venue-1"
        venueSlug="the-oak-table"
        venueTimezone="UTC"
        slotAlertClaimToken="claim-tok-1"
        onHoldChange={onHoldChange}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Table held for you")).toBeDefined();
    });
    expect(api.publicVenue.claimSlotAlert).toHaveBeenCalledWith("the-oak-table", "claim-tok-1");
    expect(api.holds.setSessionId).toHaveBeenCalledWith("sess-claim-1");
    // Pre-held claimed backfill holds must NOT be registered for pagehide DELETE teardown.
    expect(onHoldChange).toHaveBeenLastCalledWith(null);

    // Stepping back to time-slot clears the claim banner and does not release the pre-held hold.
    fireEvent.click(screen.getByText(/Back/i));
    await waitFor(() => {
      expect(screen.queryByText("Table held for you")).toBeNull();
    });
    expect(api.holds.releaseForVenue).not.toHaveBeenCalled();

    // The day's times load, the held one among them, and picking it returns to that table (#14335).
    const heldTime = await screen.findByRole("option", { name: /7:00 PM/ });
    fireEvent.click(heldTime);
    await waitFor(() => {
      expect(screen.getByText("Table held for you")).toBeDefined();
    });
    expect(api.holds.createForVenue).not.toHaveBeenCalled();
  });

  it("shows a clear expired-claim notice when the claim token is expired (410)", async () => {
    const api = makeMockApi();
    api.publicVenue.claimSlotAlert.mockRejectedValueOnce(
      new ApiClientError(
        {
          type: "about:blank",
          title: "Claim Expired",
          status: 410,
          detail: "This claim link has expired.",
        },
        "POST",
        "/public/v1/venues/the-oak-table/slot-alerts/claim"
      )
    );
    vi.mocked(usePublicApiClient).mockReturnValue(api as never);

    render(
      <BookingWidget
        venueId="venue-1"
        venueSlug="the-oak-table"
        venueTimezone="UTC"
        slotAlertClaimToken="expired-tok"
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Claim link expired")).toBeDefined();
    });
    expect(
      screen.getByText(/This cancellation claim link has expired or the table was already claimed/i)
    ).toBeDefined();
  });

  it("does not call the link expired when the claim fails for a passing reason", async () => {
    const api = makeMockApi();
    api.publicVenue.claimSlotAlert.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.mocked(usePublicApiClient).mockReturnValue(api as never);

    render(
      <BookingWidget
        venueId="venue-1"
        venueSlug="the-oak-table"
        venueTimezone="UTC"
        slotAlertClaimToken="live-tok"
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Couldn't claim the table")).toBeDefined();
    });
    expect(screen.queryByText("Claim link expired")).toBeNull();
  });
});

describe("BookingWidget reopened claim links (#14250)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  const hold = (expiresAt: string) => ({
    id: "hold-claim-1",
    venueId: "venue-1",
    tableId: "table-7",
    date: "2099-07-18",
    startTime: "2099-07-18T19:00:00.000Z",
    endTime: "2099-07-18T21:00:00.000Z",
    partySize: 4,
    sessionId: "sess-claim-1",
    expiresAt,
    createdAt: new Date().toISOString(),
  });
  const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

  /** The server takes each link once: a second claim is refused, as in production. */
  function onceOnlyApi(expiresAt: string) {
    const api = makeMockApi();
    const claim = {
      alertId: "alert-1",
      date: "2099-07-18",
      partySize: 4,
      expiresAt,
      sessionId: "sess-claim-1",
      hold: hold(expiresAt),
    };
    const publicVenue = {
      ...api.publicVenue,
      claimSlotAlert: vi
        .fn()
        .mockResolvedValueOnce(claim)
        .mockRejectedValue(new Error("already claimed")),
      claimTimeWaitlist: vi
        .fn()
        .mockResolvedValueOnce(claim)
        .mockRejectedValue(new Error("already claimed")),
    };
    vi.mocked(usePublicApiClient).mockReturnValue({ ...api, publicVenue } as never);
    return { ...api, publicVenue };
  }
  const open = (link: { slotAlertClaimToken?: string; waitlistClaimToken?: string }) =>
    render(
      <BookingWidget
        venueId="venue-1"
        venueSlug="the-oak-table"
        venueTimezone="UTC"
        onHoldChange={vi.fn()}
        {...link}
      />
    );

  it.each([
    ["a cancellation alert", { slotAlertClaimToken: "tok-1" }, "claimSlotAlert"],
    ["a waitlist offer", { waitlistClaimToken: "tok-1" }, "claimTimeWaitlist"],
  ] as const)("shows the same held table when %s is refreshed", async (_, link, call) => {
    const api = onceOnlyApi(inMinutes(10));
    const first = open(link);
    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    first.unmount();
    api.holds.setSessionId.mockClear();

    open(link);

    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    expect(api.publicVenue[call]).toHaveBeenCalledTimes(1);
    expect(api.holds.setSessionId).toHaveBeenCalledWith("sess-claim-1");
  });

  it("keeps a table claimed inside the widget for the texted link (#14290)", async () => {
    const api = onceOnlyApi(inMinutes(10));
    const first = renderHook(() =>
      useBookingFlow({
        api: api as never,
        venueSlug: "the-oak-table",
        venueTimezone: "UTC",
      })
    );
    await act(() => first.result.current.actions.claimTimeWaitlist("tok-1"));
    first.unmount();

    open({ waitlistClaimToken: "tok-1" });

    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    expect(api.publicVenue.claimTimeWaitlist).toHaveBeenCalledTimes(1);
  });

  it("forgets the claimed table once the guest holds another time", async () => {
    const api = onceOnlyApi(inMinutes(10));
    api.holds.createForVenue.mockResolvedValue({
      hold: { ...hold(inMinutes(10)), id: "hold-2", startTime: "2099-07-18T20:00:00.000Z" },
    });
    const { result } = renderHook(() =>
      useBookingFlow({ api: api as never, venueSlug: "the-oak-table", venueTimezone: "UTC" })
    );
    await act(() => result.current.actions.claimTimeWaitlist("tok-1"));
    expect(window.localStorage.getItem("mbe-claimed-hold")).toContain("tok-1");

    await act(() =>
      result.current.actions.selectSlotAndHold({
        time: "2099-07-18T20:00:00.000Z",
        available: true,
      })
    );

    expect(window.localStorage.getItem("mbe-claimed-hold")).not.toContain("tok-1");
  });

  it("asks the server again for a different link", async () => {
    const api = onceOnlyApi(inMinutes(10));
    const first = open({ slotAlertClaimToken: "tok-1" });
    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    first.unmount();

    open({ slotAlertClaimToken: "tok-2" });

    await waitFor(() => expect(api.publicVenue.claimSlotAlert).toHaveBeenCalledTimes(2));
  });

  it("does not bring back a hold that has ended", async () => {
    window.localStorage.setItem(
      "mbe-claimed-hold",
      JSON.stringify({ "tok-1": hold(inMinutes(-1)) })
    );
    const api = onceOnlyApi(inMinutes(10));

    open({ slotAlertClaimToken: "tok-1" });

    await waitFor(() => expect(api.publicVenue.claimSlotAlert).toHaveBeenCalledTimes(1));
  });

  it("shows the held table again after the guest went back to the date step", async () => {
    const api = onceOnlyApi(inMinutes(10));
    const first = open({ slotAlertClaimToken: "tok-1" });
    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    fireEvent.click(screen.getByText(/Back/i));
    await waitFor(() => expect(screen.queryByText("Table held for you")).toBeNull());
    window.history.back();
    await screen.findByTestId("calendar");
    first.unmount();

    open({ slotAlertClaimToken: "tok-1" });

    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    expect(api.publicVenue.claimSlotAlert).toHaveBeenCalledTimes(1);
  });

  it("keeps each link's hold when two are open", async () => {
    const api = onceOnlyApi(inMinutes(10));
    const first = open({ slotAlertClaimToken: "tok-1" });
    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    first.unmount();
    const second = open({ waitlistClaimToken: "tok-2" });
    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    second.unmount();

    open({ slotAlertClaimToken: "tok-1" });

    await screen.findByRole("heading", { name: "Enter your details to confirm" });
    expect(api.publicVenue.claimSlotAlert).toHaveBeenCalledTimes(1);
  });

  it("forgets the hold once it is booked", async () => {
    const api = onceOnlyApi(inMinutes(10));
    api.holds.confirmForVenue.mockResolvedValue({
      reservation: {
        id: "res-1",
        date: "2099-07-18",
        startTime: "2099-07-18T19:00:00.000Z",
        endTime: "2099-07-18T21:00:00.000Z",
        partySize: 4,
        status: "CONFIRMED",
      },
      manageToken: "manage-1",
    });
    open({ slotAlertClaimToken: "tok-1" });
    fireEvent.change(await screen.findByLabelText(/name/i), { target: { value: "Ada Lovelace" } });
    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "ada@example.com" } });
    expect(window.localStorage.getItem("mbe-claimed-hold")).toContain("tok-1");

    fireEvent.click(screen.getByRole("button", { name: /complete/i }));

    await waitFor(() => expect(api.holds.confirmForVenue).toHaveBeenCalled());
    await waitFor(() =>
      expect(window.localStorage.getItem("mbe-claimed-hold")).not.toContain("tok-1")
    );
  });
});
