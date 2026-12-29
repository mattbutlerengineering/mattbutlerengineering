import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestDrawer } from "./GuestDrawer.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";
import enUS from "../../i18n/catalogs/en-US.json";
import type { Guest, Reservation } from "@mbe/types";
import type {
  AlertProps,
  ButtonProps,
  CheckboxProps,
  DrawerProps,
  InputProps,
  StackProps,
  TagProps,
  TextProps,
  TextAreaProps,
} from "@mattbutlerengineering/rialto";
import type { GuestCardProps } from "./GuestCard.js";

// These suites test the form itself; the Fill with chat toggle is for signed-in staff, so they
// render signed out (the chat has its own suite, GuestDrawer.chat.test.tsx).
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));

const mockToast = vi.fn();

vi.mock("@mattbutlerengineering/rialto", () => ({
  Alert: ({ children }: AlertProps) => <div data-testid="alert">{children}</div>,
  Button: ({ children, onClick, disabled }: ButtonProps) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
  Checkbox: ({ label, checked, onCheckedChange }: CheckboxProps) => (
    <label>
      <input
        type="checkbox"
        aria-label={typeof label === "string" ? label : undefined}
        checked={checked ?? false}
        onChange={(e) => onCheckedChange?.(e.target.checked)}
      />
      {label}
    </label>
  ),
  Divider: () => <hr />,
  Drawer: ({ children, open, footer }: DrawerProps) =>
    open ? (
      <div data-testid="drawer">
        {children}
        {footer}
      </div>
    ) : null,
  Input: (props: InputProps) => {
    const id =
      (typeof props.label === "string" ? props.label : "").replace(/\s+/g, "-").toLowerCase() ||
      "input";
    return (
      <div>
        {props.label && <label htmlFor={id}>{props.label}</label>}
        <input
          id={id}
          type={props.type}
          value={(props.value as string) ?? ""}
          onChange={props.onChange}
          onKeyDown={props.onKeyDown}
          placeholder={props.placeholder}
        />
        {props.error && props.hint && <span data-testid={`input-error-${id}`}>{props.hint}</span>}
      </div>
    );
  },
  Stack: ({ children }: StackProps) => <div>{children}</div>,
  Tag: ({ children }: TagProps) => <span data-testid="tag">{children}</span>,
  Text: ({ children }: TextProps) => <span>{children}</span>,
  TextArea: (props: TextAreaProps) => (
    <textarea data-testid="textarea" value={props.value} onChange={(e) => props.onChange?.(e)} />
  ),
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("../crm/GuestCard.js", () => ({
  GuestCard: ({ guestId }: GuestCardProps) => (
    <div data-testid="guest-card" data-guest-id={guestId} />
  ),
}));

/** A global-chat offer keeps the drawer in edit mode, after a save too. */
const formOffer = vi.hoisted(() => ({ keepsEditing: false }));
vi.mock("../form-chat/useFormOffer.js", () => ({
  useFormOffer: () => (formOffer.keepsEditing ? "Filled from chat" : undefined),
}));

function makeGuest(overrides: Partial<Guest> = {}): Guest {
  return {
    id: "g1",
    name: "John Doe",
    email: "john@example.com",
    phone: "+15551234",
    visitCount: 5,
    notes: null,
    tags: [],
    dietaryRestrictions: [],
    lastVisit: null,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    venueId: "venue-1",
    lifetimeSpend: null,
    noShowCount: 0,
    riskScore: "standard",
    communicationPreference: "both",
    staffNotes: [],
    ...overrides,
  };
}

describe("GuestDrawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockToast.mockClear();
  });

  it("renders nothing when guest is null", () => {
    render(
      <GuestDrawer
        guest={null}
        open={false}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    expect(screen.queryByTestId("drawer")).toBeNull();
  });

  it("renders drawer when open and guest provided", () => {
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    expect(screen.getByTestId("drawer")).toBeDefined();
  });

  it("shows Close and Edit Guest buttons in view mode", () => {
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    expect(screen.getByText("Close")).toBeDefined();
    expect(screen.getByText("Edit Guest")).toBeDefined();
  });

  it("calls onClose when Close is clicked", () => {
    const onClose = vi.fn();
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={onClose}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Close"));
    expect(onClose).toHaveBeenCalled();
  });

  it("switches to edit mode when Edit Guest is clicked", async () => {
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
  });

  it("takes the phone placeholder from the locale catalog, not a hardcoded US example", async () => {
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    expect(screen.getByLabelText("Phone").getAttribute("placeholder")).toBe(
      enUS.crm.drawer.phonePlaceholder
    );
  });

  it("calls onSave with guest data when Save is clicked", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith("g1", expect.any(Object));
    });
  });

  it("sends null for an emptied field, keeps the other contact, and omits untouched fields", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <GuestDrawer
        guest={makeGuest({ notes: "VIP" })}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const body = onSave.mock.calls[0]![1];
    expect(body.email).toBeNull();
    expect(body.phone).toBeUndefined();
    expect(body.notes).toBeUndefined();
  });

  it("leaves alone what a colleague changed while the edit was open (#14342)", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const drawer = (guest: Guest) => (
      <GuestDrawer
        guest={guest}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    const { rerender } = render(drawer(makeGuest()));
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+15559999" } });
    rerender(
      drawer(
        makeGuest({
          name: "Jon Doe",
          notes: "By the door",
          tags: ["VIP"],
          dietaryRestrictions: ["nut"],
        })
      )
    );
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    const sent = Object.entries(onSave.mock.calls[0]![1]).filter(([, v]) => v !== undefined);
    expect(Object.fromEntries(sent)).toEqual({ phone: "+15559999" });
  });

  it("sends an edit that puts back what the save before it changed (#14342)", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    formOffer.keepsEditing = true;
    try {
      render(
        <GuestDrawer
          guest={makeGuest()}
          open={true}
          onClose={vi.fn()}
          onSave={onSave}
          guestReservations={[]}
          isLoadingHistory={false}
        />
      );
      const phone = await screen.findByLabelText("Phone");
      fireEvent.change(phone, { target: { value: "+15559999" } });
      fireEvent.click(screen.getByText("Save"));
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByText("Save")).toBeEnabled());
      fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+15551234" } });
      fireEvent.click(screen.getByText("Save"));
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
      expect(onSave.mock.calls[1]![1].phone).toBe("+15551234");
    } finally {
      formOffer.keepsEditing = false;
    }
  });

  it("blocks Save and shows a message instead of clearing both email and phone", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(screen.getByText(enUS.crm.drawer.contactRequired)).toBeInTheDocument()
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it("sends null for notes the user emptied", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <GuestDrawer
        guest={makeGuest({ notes: "VIP" })}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    fireEvent.change(screen.getByTestId("textarea"), { target: { value: "" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]![1].notes).toBeNull();
  });

  it("shows success toast after save", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
    });
  });

  it("shows the house sentence when save fails — never the error's debug message", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("Network error"));
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(screen.getByText(ERROR_COPY.unknown.detail)).toBeDefined());
    expect(screen.queryByText("Network error")).toBeNull();
    expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "success" }));
  });

  it("rejects a phone with no digits, matching the Add Guest dialog's rule", async () => {
    const user = userEvent.setup();
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    const phoneInput = screen.getByLabelText("Phone");
    await user.clear(phoneInput);
    await user.type(phoneInput, "-------");
    expect(screen.getByTestId("input-error-phone")).toBeDefined();
    expect(screen.getByText("Save")).toBeDisabled();
  });

  it("disables Save when name is cleared", async () => {
    const user = userEvent.setup();
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    const nameInput = screen.getByLabelText("Name");
    await user.clear(nameInput);
    expect(screen.getByText("Save")).toBeDisabled();
  });

  it("shows tags input in edit mode", async () => {
    render(
      <GuestDrawer
        guest={makeGuest({ tags: ["vip"] })}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    expect(screen.getByPlaceholderText(/add tag/i)).toBeDefined();
  });

  it("does not add a half-composed tag when Enter confirms an IME candidate (#11584)", async () => {
    render(
      <GuestDrawer
        guest={makeGuest({ tags: ["vip"] })}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    const tagInput = screen.getByPlaceholderText(/add tag/i);
    fireEvent.change(tagInput, { target: { value: "ベジ" } });
    fireEvent.keyDown(tagInput, { key: "Enter", isComposing: true });
    expect(tagInput).toHaveValue("ベジ");
    fireEvent.keyDown(tagInput, { key: "Enter" });
    expect(tagInput).toHaveValue("");
  });

  it("saves a tag that was typed but not entered", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <GuestDrawer
        guest={makeGuest({ tags: ["vip"] })}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    fireEvent.change(await screen.findByPlaceholderText(/add tag/i), {
      target: { value: "nut allergy" },
    });
    fireEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0]![1].tags).toEqual(["vip", "nut allergy"]);
  });

  it("lets staff remove a restriction that is not a standard option (#14814)", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <GuestDrawer
        guest={makeGuest({ dietaryRestrictions: ["vegan", "sesame allergy"] })}
        open={true}
        onClose={vi.fn()}
        onSave={onSave}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    await userEvent.click(screen.getByText("Edit Guest"));

    const sesame = screen.getByRole("checkbox", { name: "sesame allergy" });
    expect(sesame).toBeChecked();
    await userEvent.click(sesame);
    // Still offered, so a slip can be undone before saving.
    expect(screen.getByRole("checkbox", { name: "sesame allergy" })).not.toBeChecked();
    await userEvent.click(screen.getByText("Save"));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![1].dietaryRestrictions).toEqual(["vegan"]);
  });

  it("shows dietary restriction checkboxes in edit mode", async () => {
    render(
      <GuestDrawer
        guest={makeGuest({ dietaryRestrictions: ["vegetarian"] })}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );
    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByText("Save")).toBeDefined());
    expect(screen.getByLabelText(/vegetarian/i)).toBeDefined();
  });

  it("shows reservation history when provided", () => {
    const reservations: Reservation[] = [
      {
        id: "r1",
        date: "2026-01-15",
        startTime: "19:00",
        endTime: "21:00",
        partySize: 4,
        status: "COMPLETED",
        venueId: "venue-1",
        guestName: "John Doe",
        guestEmail: null,
        guestPhone: null,
        notes: null,
        occasion: null,
        tableId: "table-1",
        cancellationReason: null,
        cancellationNote: null,
        userId: null,
        seatingPreference: null,
        guestId: "g1",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ];
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={reservations}
        isLoadingHistory={false}
      />
    );
    expect(screen.getByText("Recent Reservations")).toBeDefined();
  });

  it("marks cancelled and no-show bookings in recent reservations, with readable dates", () => {
    const booking = (id: string, date: string, status: Reservation["status"]) =>
      ({ id, date, status, partySize: 2 }) as Reservation;
    render(
      <GuestDrawer
        guest={makeGuest()}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[
          booking("r1", "2026-12-20", "CANCELLED"),
          booking("r2", "2026-12-10", "NO_SHOW"),
          booking("r3", "2026-11-05", "COMPLETED"),
        ]}
        isLoadingHistory={false}
      />
    );
    expect(screen.getByText("Dec 20, 2026 · 2 guests · Cancelled")).toBeDefined();
    expect(screen.getByText("Dec 10, 2026 · 2 guests · No Show")).toBeDefined();
    expect(screen.getByText("Nov 5, 2026 · 2 guests")).toBeDefined();
  });

  it("re-seeds edit fields from the latest guest row when entering edit mode", async () => {
    const { rerender } = render(
      <GuestDrawer
        guest={makeGuest({ name: "Original Name", notes: "old note" })}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );

    rerender(
      <GuestDrawer
        guest={makeGuest({ name: "Updated Name", notes: "fresh note" })}
        open={true}
        onClose={vi.fn()}
        onSave={vi.fn()}
        guestReservations={[]}
        isLoadingHistory={false}
      />
    );

    fireEvent.click(screen.getByText("Edit Guest"));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Updated Name"));
    expect(screen.getByTestId("textarea")).toHaveValue("fresh note");
  });
});
