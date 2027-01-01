/* eslint-disable @typescript-eslint/no-explicit-any */
import type * as RialtoModule from "@mattbutlerengineering/rialto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render as renderBare,
  screen,
  fireEvent,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { ApiClientError } from "@mbe/api-client";
import { GUEST_NAME_MAX_LENGTH, GUEST_PHONE_MAX_LENGTH } from "@mbe/types";
import { WaitlistJoinView } from "./WaitlistJoinView.js";
import enUS from "../../i18n/catalogs/en-US.json";
import { localeRuntime } from "../../i18n/runtime.js";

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
  Checkbox: ({ label, checked, onCheckedChange, description, error, required, disabled }: any) => (
    <div>
      <label>
        <input
          type="checkbox"
          checked={Boolean(checked)}
          required={required}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          onChange={(e) => onCheckedChange?.(e.target.checked)}
        />
        {label}
      </label>
      {description && <span>{description}</span>}
      {error && <span data-testid="checkbox-error">{error}</span>}
    </div>
  ),
  // Mirrors GuestDetailsForm.test.tsx's Select mock: Rialto's real Select is a
  // custom listbox, not a native <select>, so onChange hands back the plain
  // string value rather than a change event.
  Select: ({ label, value, onChange, options = [] }: any) => {
    const id = label?.toLowerCase().replace(/\s/g, "-") ?? "select";
    return (
      <div data-testid="select-wrapper">
        <label htmlFor={id}>{label}</label>
        <select
          id={id}
          data-testid={id}
          value={value ?? ""}
          onChange={(e) => onChange?.(e.target.value)}
        >
          {options.map((opt: { value: string; label: string }) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  },
}));

const render = (ui: ReactElement) => {
  const client = new QueryClient();
  return renderBare(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
};

const mockApi = {
  availability: { getOpenHours: vi.fn() },
  publicVenue: {
    joinWaitlist: vi.fn(),
    createSlotAlert: vi.fn(),
  },
};

const DEFAULT_PROPS = {
  requestedDate: "2026-05-20",
  partySize: 2,
  estimatedWaitMinutes: 30,
  venueSlug: "test-venue",
  venueId: "venue-1",
  api: mockApi as any,
  onJoined: vi.fn(),
  onBack: vi.fn(),
};

describe("WaitlistJoinView", () => {
  afterEach(async () => {
    await act(async () => {
      await localeRuntime.i18n.changeLanguage("en-US");
    });
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mockApi.availability.getOpenHours.mockRejectedValue(new Error("offline"));
  });

  it("shows no invented wait estimate when the server has not supplied one", () => {
    const { estimatedWaitMinutes: _omit, ...withoutEstimate } = DEFAULT_PROPS;
    render(<WaitlistJoinView {...withoutEstimate} />);
    expect(screen.queryByText(/Estimated wait/)).toBeNull();
    expect(screen.queryByText(/~30 min/)).toBeNull();
  });

  it("shows no-availability message with estimated wait time", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect(screen.getAllByText(/No tables available/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/~30 min/i)).toBeDefined();
  });

  it("titles no-availability with a small h3 under the card's h2, and says it once (#9998)", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    const heading = screen.getByRole("heading", { name: /No tables available/i });
    expect(heading.tagName).toBe("H3");
    expect(heading.getAttribute("data-size")).toBe("5");
    expect(screen.getAllByText(/No tables available/i)).toHaveLength(1);
  });

  it("shows the requested date in the no-availability message without a fabricated time", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    // Renders the date (May 20) — not a hardcoded clock time like "7:00 PM".
    expect(screen.getByText(/May 20/)).toBeDefined();
    expect(screen.queryByText(/7:00/)).toBeNull();
    expect(screen.queryByText(/\d:\d\d\s?[AP]M/i)).toBeNull();
  });

  it("renders phone number input", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect(screen.getByTestId("input-phone")).toBeDefined();
  });

  it("takes the phone placeholder from the locale catalog, not a hardcoded US example", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect(screen.getByTestId("input-phone").getAttribute("placeholder")).toBe(
      enUS.bookingWidget.waitlist.phonePlaceholder
    );
  });

  it("renders name input", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect(screen.getByTestId("input-name")).toBeDefined();
  });

  it("tells autofill which guest field is which (WCAG 1.3.5)", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect(screen.getByTestId("input-name").getAttribute("autocomplete")).toBe("name");
    expect(screen.getByTestId("input-phone").getAttribute("autocomplete")).toBe("tel");
  });

  it("renders Join Waitlist button", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect(screen.getByText(/Join Waitlist/i)).toBeDefined();
  });

  it("Join Waitlist button is reachable (enabled) on an empty form", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: /Join Waitlist/i })).toBeEnabled();
  });

  it("marks name and phone as required", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect((screen.getByTestId("input-name") as HTMLInputElement).required).toBe(true);
    expect((screen.getByTestId("input-phone") as HTMLInputElement).required).toBe(true);
  });

  it("empty submit explains both errors, focuses the name field and does not join", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByText(/Join Waitlist/i));
    expect(screen.getAllByTestId("input-error")).toHaveLength(2);
    expect(screen.getByTestId("input-name").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("input-phone").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(screen.getByTestId("input-name"));
    expect(mockApi.publicVenue.joinWaitlist).not.toHaveBeenCalled();
  });

  it("focuses the phone field when only the phone is missing", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.click(screen.getByText(/Join Waitlist/i));
    expect(screen.getAllByTestId("input-error")).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByTestId("input-phone"));
    expect(mockApi.publicVenue.joinWaitlist).not.toHaveBeenCalled();
  });

  it("clears an error once the field is fixed after a failed submit", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByText(/Join Waitlist/i));
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane" } });
    expect(screen.getAllByTestId("input-error")).toHaveLength(1);
    expect(screen.getByTestId("input-name").getAttribute("aria-invalid")).toBe("false");
  });

  it("shows validation error when phone is invalid on submit", async () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "bad-phone" } });
    const btn = screen.getByText(/Join Waitlist/i);
    fireEvent.click(btn);
    expect(screen.getByTestId("input-error")).toBeDefined();
  });

  it("accepts a short, non-US phone number the server itself accepts (#validatePhone mirrors >=7 digits)", async () => {
    const onJoined = vi.fn();
    mockApi.publicVenue.joinWaitlist.mockResolvedValue({
      statusToken: "tok-2",
      position: 1,
      estimatedWaitMinutes: 10,
    });

    render(<WaitlistJoinView {...DEFAULT_PROPS} onJoined={onJoined} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "555-1234" } });
    fireEvent.click(screen.getByText(/Join Waitlist/i));

    await waitFor(() => {
      expect(onJoined).toHaveBeenCalled();
    });
    expect(mockApi.publicVenue.joinWaitlist).toHaveBeenCalledWith(
      "test-venue",
      expect.objectContaining({ guestPhone: "555-1234" })
    );
  });

  it("caps name and phone input length to what the server's waitlist schema accepts (#9996 class)", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect((screen.getByTestId("input-name") as HTMLInputElement).maxLength).toBe(
      GUEST_NAME_MAX_LENGTH
    );
    expect((screen.getByTestId("input-phone") as HTMLInputElement).maxLength).toBe(
      GUEST_PHONE_MAX_LENGTH
    );
  });

  it("swaps the phone hint to the no-SMS copy when the venue has SMS disabled", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} smsEnabled={false} />);
    const hint = within(screen.getByTestId("input-phone").parentElement!).getByTestId("input-hint");
    expect(hint.textContent).toBe(enUS.bookingWidget.waitlist.phoneHintNoSms);
  });

  it("swaps the phone-required error to the no-SMS copy when the venue has SMS disabled", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} smsEnabled={false} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.click(screen.getByText(/Join Waitlist/i));
    const error = within(screen.getByTestId("input-phone").parentElement!).getByTestId(
      "input-error"
    );
    expect(error.textContent).toBe(enUS.bookingWidget.waitlist.phoneRequiredNoSms);
  });

  it("still shows the SMS phone hint when the venue has SMS enabled", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} smsEnabled />);
    const hint = within(screen.getByTestId("input-phone").parentElement!).getByTestId("input-hint");
    expect(hint.textContent).toBe(enUS.bookingWidget.waitlist.phoneHint);
  });

  it("calls onBack when back button is clicked", () => {
    const onBack = vi.fn();
    render(<WaitlistJoinView {...DEFAULT_PROPS} onBack={onBack} />);
    fireEvent.click(screen.getByText(/Back/i));
    expect(onBack).toHaveBeenCalled();
  });

  it("calls onJoined with position and estimatedWaitMinutes after successful join", async () => {
    const onJoined = vi.fn();
    mockApi.publicVenue.joinWaitlist.mockResolvedValue({
      statusToken: "tok-1",
      position: 3,
      estimatedWaitMinutes: 45,
    });

    render(<WaitlistJoinView {...DEFAULT_PROPS} onJoined={onJoined} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15551234567" } });
    fireEvent.click(screen.getByText(/Join Waitlist/i));

    await waitFor(() => {
      expect(onJoined).toHaveBeenCalledWith({
        statusToken: "tok-1",
        position: 3,
        estimatedWaitMinutes: 45,
      });
    });
    expect(mockApi.publicVenue.joinWaitlist).toHaveBeenCalledWith("test-venue", {
      venueId: "venue-1",
      partySize: 2,
      guestName: "Jane Doe",
      guestPhone: "+15551234567",
      locale: "en-US",
    });
  });

  it("submits optional walk-in guestEmail when valid and rejects invalid non-empty email", async () => {
    await localeRuntime.i18n.changeLanguage("fr-CA");
    const onJoined = vi.fn();
    mockApi.publicVenue.joinWaitlist.mockResolvedValue({
      statusToken: "tok-email",
      position: 1,
      estimatedWaitMinutes: 10,
    });

    render(<WaitlistJoinView {...DEFAULT_PROPS} onJoined={onJoined} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15551234567" } });
    fireEvent.change(screen.getByTestId("input-email-(optional)"), {
      target: { value: "bad-email" },
    });
    fireEvent.click(screen.getByText(/Join Waitlist/i));

    expect(screen.getByTestId("input-error")).toBeDefined();
    expect(document.activeElement).toBe(screen.getByTestId("input-email-(optional)"));
    expect(mockApi.publicVenue.joinWaitlist).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId("input-email-(optional)"), {
      target: { value: "jane@example.com" },
    });
    fireEvent.click(screen.getByText(/Join Waitlist/i));

    await waitFor(() => {
      expect(onJoined).toHaveBeenCalled();
    });
    expect(mockApi.publicVenue.joinWaitlist).toHaveBeenCalledWith("test-venue", {
      venueId: "venue-1",
      partySize: 2,
      guestName: "Jane Doe",
      guestPhone: "+15551234567",
      guestEmail: "jane@example.com",
      locale: "fr-CA",
    });
  });

  it("tells the guest what to do when staff have paused the list (#14447)", async () => {
    mockApi.publicVenue.joinWaitlist.mockRejectedValue(
      new ApiClientError(
        { type: "about:blank", title: "Conflict", status: 409, detail: "server wording" },
        "POST",
        "/public/v1/venues/test-venue/waitlist"
      )
    );

    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15551234567" } });
    fireEvent.click(screen.getByText(/Join Waitlist/i));

    expect(await screen.findByTestId("alert")).toHaveTextContent(
      "The waitlist is closed right now. Go back to choose another date or party size, or contact the venue."
    );
  });

  it("shows error alert on API failure", async () => {
    mockApi.publicVenue.joinWaitlist.mockRejectedValue(
      new ApiClientError(
        { type: "about:blank", title: "Server Error", status: 500, detail: "Server error" },
        "POST",
        "/public/v1/venues/test-venue/waitlist"
      )
    );

    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15551234567" } });
    fireEvent.click(screen.getByText(/Join Waitlist/i));

    await waitFor(() => {
      expect(screen.getByTestId("alert")).toBeDefined();
      expect(screen.getByText(enUS.guestApiError.serverError)).toBeDefined();
    });
    // Neither the server's 500 detail nor the raw request line reaches the guest.
    expect(screen.queryByText("Server error")).toBeNull();
    expect(screen.queryByText(/failed: 500/)).toBeNull();
  });

  it("shows loading state while submitting", async () => {
    let resolveJoin!: (value: unknown) => void;
    const pendingJoin = new Promise((r) => {
      resolveJoin = r;
    });
    mockApi.publicVenue.joinWaitlist.mockReturnValue(pendingJoin);

    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
    fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15551234567" } });
    fireEvent.click(screen.getByText(/Join Waitlist/i));

    await waitFor(() => {
      expect(screen.getByText(/Joining.../i)).toBeDefined();
    });

    await act(async () => {
      resolveJoin({ position: 1, estimatedWaitMinutes: 15 });
      await pendingJoin;
    });
  });

  describe("slot alert contact rule by SMS availability (#14089)", () => {
    const FUTURE_PROPS = { ...DEFAULT_PROPS, requestedDate: "2099-07-18", venueTimezone: "UTC" };

    function fillPhoneOnly() {
      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Alex Rivera" } });
      fireEvent.change(screen.getByTestId("input-phone-(optional)"), {
        target: { value: "+15551234567" },
      });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Notify me if a table opens" }));
    }

    it("blocks a phone-only submit and asks for an email when SMS is off", async () => {
      render(<WaitlistJoinView {...FUTURE_PROPS} />);
      expect(screen.getByText(/we can.t text yet/i)).toBeDefined();
      fillPhoneOnly();
      await waitFor(() => {
        expect(screen.getByText("Enter an email address so we can notify you.")).toBeDefined();
      });
      expect(mockApi.publicVenue.createSlotAlert).not.toHaveBeenCalled();
    });

    it("treats smsEnabled=true as phone-only allowed", async () => {
      mockApi.publicVenue.createSlotAlert.mockResolvedValueOnce({
        id: "a",
        date: "2099-07-18",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
        status: "WAITING",
        createdAt: "2026-12-20T00:00:00.000Z",
      });
      render(<WaitlistJoinView {...FUTURE_PROPS} smsEnabled />);
      fillPhoneOnly();
      await waitFor(() => {
        expect(mockApi.publicVenue.createSlotAlert).toHaveBeenCalled();
      });
    });
  });

  describe("future-date Notify Me slot alert flow (#12877)", () => {
    const FUTURE_PROPS = {
      ...DEFAULT_PROPS,
      requestedDate: "2099-07-18",
      venueTimezone: "UTC",
    };

    it("renders the time window picker through Rialto's Select, not a native browser select", () => {
      render(<WaitlistJoinView {...FUTURE_PROPS} />);
      expect(screen.getByTestId("select-wrapper")).toBeDefined();
    });

    it("renders 'Notify me if a table opens' with time window selector and never calls walk-in joinWaitlist", async () => {
      const onSlotAlertCreated = vi.fn();
      const created = {
        id: "alert-1",
        date: "2099-07-18",
        windowStartMin: 17 * 60,
        windowEndMin: 19 * 60,
        partySize: 2,
        status: "WAITING" as const,
        createdAt: "2026-12-20T00:00:00.000Z",
      };
      mockApi.publicVenue.createSlotAlert.mockResolvedValueOnce(created);

      render(<WaitlistJoinView {...FUTURE_PROPS} onSlotAlertCreated={onSlotAlertCreated} />);

      expect(screen.getByRole("heading", { name: "Notify me if a table opens" })).toBeDefined();
      expect(screen.queryByText("Join Waitlist")).toBeNull();

      fireEvent.change(screen.getByLabelText("Preferred time window"), {
        target: { value: "early" },
      });
      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Alex Rivera" } });
      fireEvent.change(screen.getByTestId("input-email"), {
        target: { value: "alex@example.com" },
      });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Notify me if a table opens" }));

      await waitFor(() => {
        expect(onSlotAlertCreated).toHaveBeenCalledWith(created);
      });
      expect(mockApi.publicVenue.createSlotAlert).toHaveBeenCalledWith("test-venue", {
        date: "2099-07-18",
        windowStartMin: 1020,
        windowEndMin: 1140,
        partySize: 2,
        guestName: "Alex Rivera",
        guestEmail: "alex@example.com",
        notificationConsentAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/),
        locale: "en-US",
      });
      expect(mockApi.publicVenue.joinWaitlist).not.toHaveBeenCalled();
    });

    it("blocks future-date submission with inline validation when notification consent is unchecked", () => {
      render(<WaitlistJoinView {...FUTURE_PROPS} />);

      const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
      expect(checkbox.checked).toBe(false);
      expect(screen.getByText(/does not guarantee a table/i)).toBeDefined();

      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Alex Rivera" } });
      fireEvent.change(screen.getByTestId("input-email"), {
        target: { value: "alex@example.com" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Notify me if a table opens" }));

      expect(screen.getByTestId("checkbox-error")).toBeDefined();
      expect(checkbox.getAttribute("aria-invalid")).toBe("true");
      expect(mockApi.publicVenue.createSlotAlert).not.toHaveBeenCalled();
    });

    it("renders a manage link on inline confirmation when manageToken is returned on 201", async () => {
      mockApi.publicVenue.createSlotAlert.mockResolvedValueOnce({
        id: "alert-mgr",
        date: "2099-07-18",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
        status: "WAITING",
        createdAt: "2026-12-20T00:00:00.000Z",
        manageToken: "mgr-tok-abc",
      });

      render(<WaitlistJoinView {...FUTURE_PROPS} />);
      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Alex Rivera" } });
      fireEvent.change(screen.getByTestId("input-email"), {
        target: { value: "alex@example.com" },
      });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Notify me if a table opens" }));

      const link = await screen.findByRole("link", { name: /manage or cancel request/i });
      expect(link.getAttribute("href")).toContain(
        "/slot-alerts/manage?venue=test-venue&token=mgr-tok-abc"
      );
    });

    it("allows submitting a future-date alert with phone only and shows inline confirmation if no callback", async () => {
      await localeRuntime.i18n.changeLanguage("fr-CA");
      mockApi.publicVenue.createSlotAlert.mockResolvedValueOnce({
        id: "alert-2",
        date: "2099-07-18",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
        status: "WAITING",
        createdAt: "2026-12-20T00:00:00.000Z",
      });

      render(<WaitlistJoinView {...FUTURE_PROPS} smsEnabled />);
      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Alex Rivera" } });
      fireEvent.change(screen.getByTestId("input-phone-(optional)"), {
        target: { value: "+15551234567" },
      });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Notify me if a table opens" }));

      await waitFor(() => {
        expect(screen.getByText("You're on the alert list")).toBeDefined();
      });
      expect(screen.queryByRole("link", { name: /manage or cancel request/i })).toBeNull();
      expect(mockApi.publicVenue.createSlotAlert).toHaveBeenCalledWith("test-venue", {
        date: "2099-07-18",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
        guestName: "Alex Rivera",
        guestPhone: "+15551234567",
        notificationConsentAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:\d{2})$/),
        locale: "fr-CA",
      });
    });

    it("requires at least email or phone before submitting a future-date alert", () => {
      render(<WaitlistJoinView {...FUTURE_PROPS} />);
      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Alex Rivera" } });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Notify me if a table opens" }));

      expect(screen.getByTestId("input-error")).toBeDefined();
      expect(mockApi.publicVenue.createSlotAlert).not.toHaveBeenCalled();
    });

    it("rejects a future-date alert email the server's guestEmail schema would also reject", () => {
      // Valid-looking to a naive "has an @ and a dot" regex, but a doubled dot in the
      // local part fails the server's z.email() check (#9996 class: the widget must
      // reject exactly what the API rejects, not let the guest submit and then fail).
      render(<WaitlistJoinView {...FUTURE_PROPS} />);
      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Alex Rivera" } });
      fireEvent.change(screen.getByTestId("input-email"), {
        target: { value: "a..b@example.com" },
      });
      fireEvent.click(screen.getByRole("checkbox"));
      fireEvent.click(screen.getByRole("button", { name: "Notify me if a table opens" }));

      expect(screen.getByTestId("input-error")).toBeDefined();
      expect(screen.getByTestId("input-email").getAttribute("aria-invalid")).toBe("true");
      expect(mockApi.publicVenue.createSlotAlert).not.toHaveBeenCalled();
    });

    it("ignores duplicate form submissions while walk-in joinWaitlist is in flight", async () => {
      let resolveJoin!: (value: {
        statusToken: string;
        position: number;
        estimatedWaitMinutes: number | null;
      }) => void;
      mockApi.publicVenue.joinWaitlist.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveJoin = resolve;
        })
      );
      const onJoined = vi.fn();
      const { container } = render(<WaitlistJoinView {...DEFAULT_PROPS} onJoined={onJoined} />);
      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Jane Doe" } });
      fireEvent.change(screen.getByTestId("input-phone"), { target: { value: "+15551234567" } });

      const form = container.querySelector("form")!;
      fireEvent.submit(form);
      fireEvent.submit(form);

      expect(mockApi.publicVenue.joinWaitlist).toHaveBeenCalledTimes(1);

      resolveJoin({ statusToken: "tok-1", position: 1, estimatedWaitMinutes: 20 });
      await waitFor(() => expect(onJoined).toHaveBeenCalledTimes(1));
    });

    it("ignores duplicate form submissions while future-date createSlotAlert is in flight", async () => {
      let resolveAlert!: (value: Record<string, unknown>) => void;
      mockApi.publicVenue.createSlotAlert.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveAlert = resolve;
        })
      );
      const onSlotAlertCreated = vi.fn();
      const { container } = render(
        <WaitlistJoinView {...FUTURE_PROPS} onSlotAlertCreated={onSlotAlertCreated} />
      );
      fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Alex Rivera" } });
      fireEvent.change(screen.getByTestId("input-email"), {
        target: { value: "alex@example.com" },
      });
      fireEvent.click(screen.getByRole("checkbox"));

      const form = container.querySelector("form")!;
      fireEvent.submit(form);
      fireEvent.submit(form);

      expect(mockApi.publicVenue.createSlotAlert).toHaveBeenCalledTimes(1);

      resolveAlert({
        id: "alert-1",
        date: "2099-07-18",
        windowStartMin: 1140,
        windowEndMin: 1260,
        partySize: 2,
        status: "WAITING",
        createdAt: "2026-12-20T00:00:00.000Z",
      });
      await waitFor(() => expect(onSlotAlertCreated).toHaveBeenCalledTimes(1));
    });
  });
});

describe("WaitlistJoinView alert windows (#14635)", () => {
  const PROPS = { ...DEFAULT_PROPS, requestedDate: "2099-07-18", venueTimezone: "UTC" };
  const windowSelect = () => screen.getByTestId("preferred-time-window") as HTMLSelectElement;
  const offered = () => [...windowSelect().options].map((o) => o.value);
  const openFor = (...windows: { from: number; to: number }[]) =>
    mockApi.availability.getOpenHours.mockResolvedValue([{ date: PROPS.requestedDate, windows }]);

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("offers only the daytime to a guest of a lunch-only venue, and asks for it", async () => {
    openFor({ from: 11 * 60, to: 15 * 60 });
    mockApi.publicVenue.createSlotAlert.mockReturnValue(new Promise(() => undefined));
    render(<WaitlistJoinView {...PROPS} />);
    await waitFor(() => expect(offered()).toEqual(["day"]));
    expect(windowSelect().value).toBe("day");
    expect(mockApi.availability.getOpenHours).toHaveBeenCalledWith("test-venue", {
      from: PROPS.requestedDate,
      to: PROPS.requestedDate,
    });

    fireEvent.change(screen.getByTestId("input-name"), { target: { value: "Ada" } });
    fireEvent.change(screen.getByTestId("input-email"), { target: { value: "ada@example.com" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.submit(windowSelect().closest("form")!);
    await waitFor(() =>
      expect(mockApi.publicVenue.createSlotAlert).toHaveBeenCalledWith(
        "test-venue",
        expect.objectContaining({ windowStartMin: 0, windowEndMin: 1020 })
      )
    );
  });

  it("offers brunch, dinner and the whole day where the venue serves both", async () => {
    openFor({ from: 10 * 60, to: 15 * 60 }, { from: 17 * 60, to: 22 * 60 });
    render(<WaitlistJoinView {...PROPS} />);
    await waitFor(() => expect(windowSelect().value).toBe("prime"));
    expect(offered()).toEqual(["day", "early", "prime", "late", "any", "allDay"]);
  });

  it.each([
    ["serves dinner past 11 PM", { from: 17 * 60, to: 26 * 60 }, ["early", "prime", "late", "any"]],
    ["closes at 11 PM", { from: 17 * 60, to: 23 * 60 }, ["early", "prime", "late", "any"], false],
    ["opens at 10 PM", { from: 22 * 60, to: 27 * 60 }, ["late"]],
    ["opens at 11 PM", { from: 23 * 60, to: 27 * 60 }, []],
  ])("offers any time that day where the venue %s", async (_name, hours, others, late = true) => {
    openFor(hours);
    render(<WaitlistJoinView {...PROPS} />);
    await waitFor(() => expect(offered()).toEqual(late ? [...others, "allDay"] : others));
  });

  it("keeps the widest choice when a guest picks before the hours arrive", async () => {
    let arrive: (days: unknown) => void = () => undefined;
    mockApi.availability.getOpenHours.mockReturnValue(new Promise((r) => (arrive = r)));
    render(<WaitlistJoinView {...PROPS} />);
    fireEvent.change(windowSelect(), { target: { value: "allDay" } });
    await waitFor(() => expect(mockApi.availability.getOpenHours).toHaveBeenCalled());
    arrive([{ date: PROPS.requestedDate, windows: [{ from: 17 * 60, to: 23 * 60 }] }]);
    await waitFor(() => expect(offered()).toEqual(["early", "prime", "late", "any"]));
    expect(windowSelect().value).toBe("any");
  });

  it("leaves out times after the venue closes", async () => {
    openFor({ from: 17 * 60, to: 21 * 60 });
    render(<WaitlistJoinView {...PROPS} />);
    await waitFor(() => expect(offered()).toEqual(["early", "prime", "any"]));
  });

  it("offers every window when the hours cannot be read, or the date has none", async () => {
    mockApi.availability.getOpenHours.mockResolvedValue([]);
    render(<WaitlistJoinView {...PROPS} />);
    await waitFor(() => expect(mockApi.availability.getOpenHours).toHaveBeenCalled());
    expect(offered()).toHaveLength(6);
    expect(windowSelect().value).toBe("prime");
  });

  it("does not ask for hours when joining tonight's list", () => {
    render(<WaitlistJoinView {...DEFAULT_PROPS} />);
    expect(mockApi.availability.getOpenHours).not.toHaveBeenCalled();
  });
});
