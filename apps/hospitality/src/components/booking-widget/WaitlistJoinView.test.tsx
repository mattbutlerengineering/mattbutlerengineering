/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { GUEST_NAME_MAX_LENGTH, GUEST_PHONE_MAX_LENGTH } from "@mbe/types";
import { WaitlistJoinView } from "./WaitlistJoinView.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";
import enUS from "../../i18n/catalogs/en-US.json";

vi.mock("@mattbutlerengineering/rialto", () => ({
  Button: ({ children, disabled, ...props }: any) => (
    <button disabled={disabled} {...props}>
      {children}
    </button>
  ),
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
    joinWaitlist: vi.fn(),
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
  beforeEach(() => {
    vi.resetAllMocks();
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
    const btn = screen.getByText(/Join Waitlist/i) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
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
    });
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
      expect(screen.getByText(ERROR_COPY.serverError.detail)).toBeDefined();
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

    resolveJoin({ position: 1, estimatedWaitMinutes: 15 });
  });
});
