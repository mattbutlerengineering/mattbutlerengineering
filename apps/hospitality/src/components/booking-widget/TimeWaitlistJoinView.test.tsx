/* eslint-disable @typescript-eslint/no-explicit-any */
import type * as RialtoModule from "@mattbutlerengineering/rialto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import {
  TIME_WAITLIST_GUEST_NAME_MAX_LENGTH,
  TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH,
} from "@mbe/types";
import { ApiClientError } from "@mbe/api-client";
import { localeRuntime } from "../../i18n/runtime.js";
import { TimeWaitlistJoinView } from "./TimeWaitlistJoinView.js";

vi.mock("@mattbutlerengineering/rialto", async () => ({
  Button: (await vi.importActual<typeof RialtoModule>("@mattbutlerengineering/rialto")).Button,
  Input: ({
    label,
    value,
    onChange,
    placeholder,
    type,
    error,
    hint,
    required,
    ref,
    autoComplete,
    maxLength,
  }: any) => (
    <div>
      <label>{label}</label>
      <input
        ref={ref}
        type={type ?? "text"}
        autoComplete={autoComplete}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        required={required}
        maxLength={maxLength}
        data-testid={`input-${label?.toLowerCase().replace(/\s/g, "-")}`}
        aria-invalid={Boolean(error)}
      />
      {hint && <span data-testid={error ? "input-error" : "input-hint"}>{hint}</span>}
    </div>
  ),
  Alert: ({ children, variant }: any) => (
    <div data-testid="alert" data-variant={variant}>
      {children}
    </div>
  ),
  Text: ({ children, className }: any) => <span className={className}>{children}</span>,
  Heading: ({ children, className, level = 2, size }: any) => {
    const Tag = `h${level}` as any;
    return (
      <Tag className={className} data-size={size ?? level}>
        {children}
      </Tag>
    );
  },
}));

const mockApi = {
  publicVenue: {
    joinTimeWaitlist: vi.fn(),
  },
};

const DEFAULT_PROPS = {
  requestedDate: "2026-05-20",
  slot: { time: "19:00", start: "2026-05-20T19:00:00-04:00", reason: "no_table" as const },
  partySize: 2,
  venueSlug: "test-venue",
  api: mockApi as any,
  onJoined: vi.fn(),
  onBack: vi.fn(),
};

describe("TimeWaitlistJoinView", () => {
  afterEach(async () => {
    await act(async () => {
      await localeRuntime.i18n.changeLanguage("en-US");
    });
  });

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("caps name and phone input length to what the server's time-waitlist schema accepts (#9996 class)", () => {
    render(<TimeWaitlistJoinView {...DEFAULT_PROPS} />);
    expect((screen.getByTestId("input-name") as HTMLInputElement).maxLength).toBe(
      TIME_WAITLIST_GUEST_NAME_MAX_LENGTH
    );
    expect((screen.getByTestId("input-phone") as HTMLInputElement).maxLength).toBe(
      TIME_WAITLIST_GUEST_PHONE_MAX_LENGTH
    );
  });

  it("joins the time waitlist with the trimmed name and phone on submit", async () => {
    mockApi.publicVenue.joinTimeWaitlist.mockResolvedValue({
      statusToken: "tok-1",
      serviceDate: "2026-05-20",
      requestedTime: "19:00",
      partySize: 2,
      status: "WAITING",
    });
    const onJoined = vi.fn();
    await localeRuntime.i18n.changeLanguage("fr-CA");

    render(<TimeWaitlistJoinView {...DEFAULT_PROPS} onJoined={onJoined} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15551234567" } });
    fireEvent.click(screen.getByText(/Join Waitlist/i));

    await waitFor(() => {
      expect(onJoined).toHaveBeenCalled();
    });
    expect(mockApi.publicVenue.joinTimeWaitlist).toHaveBeenCalledWith(
      "test-venue",
      expect.objectContaining({
        guestName: "Jane Doe",
        guestPhone: "+15551234567",
        locale: "fr-CA",
      })
    );
  });

  it("ignores duplicate form submissions while joinTimeWaitlist is in flight", async () => {
    let resolveJoin!: (value: Record<string, unknown>) => void;
    mockApi.publicVenue.joinTimeWaitlist.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveJoin = resolve;
      })
    );
    const onJoined = vi.fn();
    const { container } = render(<TimeWaitlistJoinView {...DEFAULT_PROPS} onJoined={onJoined} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15551234567" } });

    const form = container.querySelector("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);

    expect(mockApi.publicVenue.joinTimeWaitlist).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveJoin({
        statusToken: "tok-1",
        serviceDate: "2026-05-20",
        requestedTime: "19:00",
        partySize: 2,
        status: "WAITING",
      });
    });
    await waitFor(() => {
      expect(onJoined).toHaveBeenCalledTimes(1);
    });
  });

  it("tells a guest whose time has just opened to book it (#14642)", async () => {
    mockApi.publicVenue.joinTimeWaitlist.mockRejectedValueOnce(
      new ApiClientError({
        type: "about:blank",
        title: "Waitlist Not Available",
        status: 409,
        detail: "This time is not eligible for the waitlist (available).",
        code: "available",
      })
    );
    render(<TimeWaitlistJoinView {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15035550100" } });
    fireEvent.submit(screen.getByTestId("input-name").closest("form")!);
    expect(await screen.findByTestId("alert")).toHaveTextContent(/a table is free at this time/);
  });

  it("shows a fallback message instead of the phone form when the venue cannot send texts", () => {
    render(<TimeWaitlistJoinView {...DEFAULT_PROPS} smsEnabled={false} />);
    expect(screen.queryByTestId("input-phone")).not.toBeInTheDocument();
    expect(screen.queryByText(/Join Waitlist/i)).not.toBeInTheDocument();
    expect(screen.getByText(/can.t text you/i)).toBeInTheDocument();
  });

  it("names the day the guest should arrive for a time after midnight (#14334)", () => {
    // Friday's service; 12:30 AM on Saturday in New York.
    render(
      <TimeWaitlistJoinView
        {...DEFAULT_PROPS}
        requestedDate="2026-05-22"
        slot={{ time: "00:30", start: "2026-05-23T00:30:00-04:00", reason: "no_table" }}
        venueTimezone="America/New_York"
      />
    );
    expect(screen.getByText(/Saturday, May 23/)).toBeDefined();
  });
});
