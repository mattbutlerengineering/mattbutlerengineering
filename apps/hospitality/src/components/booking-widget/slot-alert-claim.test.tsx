import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { BookingWidget } from "./BookingWidget.js";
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
});
