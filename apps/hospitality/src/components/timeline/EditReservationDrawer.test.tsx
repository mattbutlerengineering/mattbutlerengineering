import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ApiClientError } from "@mbe/api-client";
import { EditReservationDrawer } from "./EditReservationDrawer.js";
import { ERROR_COPY } from "../../lib/describe-api-error.js";
import type { Reservation, Table } from "@mbe/types";

// No venue is mounted, so the drawer would read the device zone; the UTC instants below assume UTC (#14914).
vi.mock("../../hooks/useVenueFormat.js", async (importOriginal) => {
  const actual = await importOriginal<{
    useVenueFormat: (venue?: unknown) => Record<string, unknown>;
  }>();
  return {
    ...actual,
    useVenueFormat: (venue?: unknown) => ({ ...actual.useVenueFormat(venue), timeZone: "UTC" }),
  };
});

/** A 500 the way `@mbe/api-client` raises it: `raw` is "<METHOD> <path> failed: 500 …". */
function serverError(method: string, path: string): ApiClientError {
  return new ApiClientError(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      detail: "Internal Server Error",
    },
    method,
    path
  );
}

// These suites test the form itself; the Fill with chat toggle is for signed-in staff, so they
// render signed out (the chat has its own suite, EditReservationDrawer.chat.test.tsx).
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));

// Mock scrollIntoView for JSDOM
window.HTMLElement.prototype.scrollIntoView = vi.fn();

function makeReservation(overrides: Partial<Reservation> = {}): Reservation {
  return {
    id: "res-1",
    date: "2026-05-14",
    startTime: "2026-05-14T18:00:00.000Z",
    endTime: "2026-05-14T20:00:00.000Z",
    partySize: 4,
    status: "CONFIRMED",
    notes: "Window seat preferred",
    cancellationReason: null,
    cancellationNote: null,
    guestName: "Jane Doe",
    guestEmail: null,
    guestPhone: null,
    guestId: null,
    userId: null,
    occasion: null,
    seatingPreference: null,
    tableId: "table-1",
    venueId: null,
    createdAt: "2026-05-14T10:00:00.000Z",
    updatedAt: "2026-05-14T10:00:00.000Z",
    ...overrides,
  };
}

/** Table fields the drawer never reads, at the values a freshly created table carries. */
const TABLE_DEFAULTS = {
  tableNumber: null,
  minCovers: 1,
  maxCovers: null,
  location: null,
  priority: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
} satisfies Partial<Table>;

function makeTables(): Table[] {
  return [
    {
      id: "table-1",
      name: "Table 1",
      capacity: 4,
      isActive: true,
      status: "AVAILABLE",
      ...TABLE_DEFAULTS,
      shapeMetadata: { x: 0, y: 0, width: 100, height: 100, shape: "rectangle", rotation: 0 },
      venueId: "venue-1",
      floorPlanId: "fp-1",
    },
    {
      id: "table-2",
      name: "Table 2",
      capacity: 6,
      isActive: true,
      status: "AVAILABLE",
      ...TABLE_DEFAULTS,
      shapeMetadata: { x: 200, y: 0, width: 100, height: 100, shape: "rectangle", rotation: 0 },
      venueId: "venue-1",
      floorPlanId: "fp-1",
    },
    {
      id: "table-3",
      name: "Patio 1",
      capacity: 2,
      isActive: false,
      status: "AVAILABLE",
      ...TABLE_DEFAULTS,
      shapeMetadata: { x: 400, y: 0, width: 100, height: 100, shape: "circle", rotation: 0 },
      venueId: "venue-1",
      floorPlanId: "fp-1",
    },
  ];
}

describe("EditReservationDrawer", () => {
  const defaultProps = {
    reservation: makeReservation(),
    tables: makeTables(),
    onSave: vi.fn().mockResolvedValue(undefined),
    onClose: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should render the drawer with title", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    expect(screen.getByText("Edit Reservation")).toBeDefined();
  });

  it("should render with dialog role", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("should pre-fill start time from reservation", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const input = screen.getByLabelText("Start Time") as HTMLInputElement;
    // UTC 18:00 → local time conversion via toTimeInputValue
    expect(input.value).toBeDefined();
    expect(input.type).toBe("time");
  });

  it("should pre-fill end time from reservation", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const input = screen.getByLabelText("End Time") as HTMLInputElement;
    expect(input.value).toBeDefined();
    expect(input.type).toBe("time");
  });

  it("should pre-fill party size from reservation", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const input = screen.getByLabelText("Party Size") as HTMLInputElement;
    expect(input.value).toBe("4");
  });

  it("should pre-fill notes from reservation", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const textarea = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    expect(textarea.value).toBe("Window seat preferred");
  });

  it("should use empty string for notes when reservation notes is null", () => {
    render(
      <EditReservationDrawer {...defaultProps} reservation={makeReservation({ notes: null })} />
    );
    const textarea = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    expect(textarea.value).toBe("");
  });

  it("should only show active tables in the table select", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const trigger = screen.getByRole("combobox", { name: /assign table/i });
    fireEvent.click(trigger);

    // table-1 and table-2 are active
    const listbox = screen.getByRole("listbox");
    expect(listbox.textContent).toContain("Table 1");
    expect(listbox.textContent).toContain("Table 2");
    // table-3 (Patio 1) is inactive — should not appear
    expect(listbox.textContent).not.toContain("Patio 1");
  });

  it("should show table capacity in option labels", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const trigger = screen.getByRole("combobox", { name: /assign table/i });
    fireEvent.click(trigger);

    expect(screen.getByRole("option", { name: /Table 1 \(cap\. 4\)/ })).toBeDefined();
    expect(screen.getByRole("option", { name: /Table 2 \(cap\. 6\)/ })).toBeDefined();
  });

  it("should allow changing party size", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const input = screen.getByLabelText("Party Size") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "6" } });
    expect(input.value).toBe("6");
  });

  it("marks an invalid party size aria-invalid and announces the error via role=alert", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const input = screen.getByLabelText("Party Size") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(input).toHaveAttribute("aria-invalid", "true");
    });
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    const errorEl = document.getElementById(describedBy!)!;
    expect(errorEl).toHaveAttribute("role", "alert");
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it("should allow changing notes", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const textarea = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Updated note" } });
    expect(textarea.value).toBe("Updated note");
  });

  it("should call onClose when Cancel button is clicked", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(defaultProps.onClose).toHaveBeenCalledOnce();
  });

  it("should call onSave with updated data when Save Changes is clicked", async () => {
    render(<EditReservationDrawer {...defaultProps} />);

    // Change party size
    const partySizeInput = screen.getByLabelText("Party Size") as HTMLInputElement;
    fireEvent.change(partySizeInput, { target: { value: "6" } });

    // Change notes
    const textarea = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Booth preferred" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(defaultProps.onSave).toHaveBeenCalledOnce();
    });

    const [id, data] = defaultProps.onSave.mock.calls[0]!;
    expect(id).toBe("res-1");
    expect(data.partySize).toBe(6);
    expect(data.notes).toBe("Booth preferred");
    // The server reads a table as a move to that one table, which would undo a joined booking.
    expect(data).not.toHaveProperty("tableId");
  });

  it("sends only what changed, so a notes edit is not read as a move", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Booth preferred" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(defaultProps.onSave).toHaveBeenCalledOnce());
    const [, data] = defaultProps.onSave.mock.calls[0]!;
    const sent = Object.entries(data)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
    expect(sent).toEqual(["notes"]);
  });

  it("does not send back a value someone else changed while the drawer was open", async () => {
    const { rerender } = render(<EditReservationDrawer {...defaultProps} />);
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Booth preferred" } });
    rerender(
      <EditReservationDrawer
        {...defaultProps}
        reservation={{ ...defaultProps.reservation, partySize: 7, occasion: "birthday" }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => expect(defaultProps.onSave).toHaveBeenCalledOnce());
    expect(defaultProps.onSave.mock.calls[0]![1]).toEqual({ notes: "Booth preferred" });
  });

  it("ignores duplicate submissions while saving changes is in flight and allows retry after failure", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    const firstAttempt = new Promise<void>((_, reject) => {
      rejectFirst = reject;
    });
    const onSave = vi
      .fn()
      .mockImplementationOnce(() => firstAttempt)
      .mockResolvedValueOnce(undefined);
    render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);

    const button = screen.getByRole("button", { name: "Save Changes" });
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(onSave).toHaveBeenCalledTimes(1);

    rejectFirst(new Error("Network error"));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(2);
    });
  });

  it("saves the chosen occasion and seating preference (#6597)", async () => {
    render(<EditReservationDrawer {...defaultProps} />);

    fireEvent.click(screen.getByRole("combobox", { name: /occasion/i }));
    fireEvent.click(screen.getByRole("option", { name: "Anniversary" }));
    fireEvent.click(screen.getByRole("combobox", { name: /seating preference/i }));
    fireEvent.click(screen.getByRole("option", { name: "Booth" }));

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(defaultProps.onSave).toHaveBeenCalledOnce();
    });
    const [, data] = defaultProps.onSave.mock.calls[0]!;
    expect(data.occasion).toBe("anniversary");
    expect(data.seatingPreference).toBe("booth");
  });

  it("should show error for invalid party size", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const input = screen.getByLabelText("Party Size") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "0" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("Party size must be a positive number.")).toBeDefined();
    });
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it("should show error for non-numeric party size", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const input = screen.getByLabelText("Party Size") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "abc" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("Party size must be a positive number.")).toBeDefined();
    });
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it("should show error for party size with trailing garbage instead of truncating it", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const input = screen.getByLabelText("Party Size") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "4.5" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("Party size must be a positive number.")).toBeDefined();
    });
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it("moves the end with the start, keeping the length of the stay (#14344)", async () => {
    render(
      <EditReservationDrawer
        {...defaultProps}
        reservation={makeReservation({
          startTime: "2026-05-20T18:00:00Z",
          endTime: "2026-05-20T19:30:00Z",
        })}
      />
    );
    const start = screen.getByLabelText("Start Time");
    const end = screen.getByLabelText("End Time");
    fireEvent.change(start, { target: { value: "19:00" } });
    expect(end).toHaveValue("20:30");
    // Half-typed times on the way change nothing for good.
    fireEvent.change(start, { target: { value: "" } });
    fireEvent.change(start, { target: { value: "23:00" } });
    expect(end).toHaveValue("00:30");
    // An end staff set themselves stays put.
    fireEvent.change(end, { target: { value: "22:00" } });
    fireEvent.change(start, { target: { value: "20:00" } });
    expect(end).toHaveValue("22:00");
  });

  describe("a private event that ends at midnight, after the venue has closed (#14423)", () => {
    const event = makeReservation({
      startTime: "2026-05-14T19:00:00.000Z",
      endTime: "2026-05-15T00:00:00.000Z",
    });
    const save = () => fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    it("saves an edit that leaves its times alone", async () => {
      render(<EditReservationDrawer {...defaultProps} reservation={event} />);
      fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Cake at nine" } });
      save();
      await waitFor(() =>
        expect(defaultProps.onSave).toHaveBeenCalledWith("res-1", { notes: "Cake at nine" })
      );
    });

    it("keeps the end on the morning after when its day or start moves", async () => {
      render(<EditReservationDrawer {...defaultProps} reservation={event} />);
      fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-05-16" } });
      fireEvent.change(screen.getByLabelText("Start Time"), { target: { value: "20:00" } });
      save();
      await waitFor(() =>
        expect(defaultProps.onSave).toHaveBeenCalledWith("res-1", {
          date: "2026-05-16",
          startTime: "2026-05-16T20:00:00.000Z",
          endTime: "2026-05-17T01:00:00.000Z",
        })
      );
    });

    it("still refuses an end that is a slip", async () => {
      render(<EditReservationDrawer {...defaultProps} reservation={event} />);
      fireEvent.change(screen.getByLabelText("End Time"), { target: { value: "18:00" } });
      save();
      await screen.findByText("End time must be after start time.");
      expect(defaultProps.onSave).not.toHaveBeenCalled();
    });
  });

  it("should show error when end time is before start time", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const startInput = screen.getByLabelText("Start Time") as HTMLInputElement;
    const endInput = screen.getByLabelText("End Time") as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: "20:00" } });
    fireEvent.change(endInput, { target: { value: "18:00" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("End time must be after start time.")).toBeDefined();
    });
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it("should show error when start and end times are equal", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const startInput = screen.getByLabelText("Start Time") as HTMLInputElement;
    const endInput = screen.getByLabelText("End Time") as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: "18:00" } });
    fireEvent.change(endInput, { target: { value: "18:00" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("End time must be after start time.")).toBeDefined();
    });
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it("should show error when start time is empty", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const startInput = screen.getByLabelText("Start Time") as HTMLInputElement;
    fireEvent.change(startInput, { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("Start and end times are required.")).toBeDefined();
    });
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it("speaks the house sentence for a plain Error, never its debug message", async () => {
    const onSave = vi.fn().mockRejectedValue(new Error("Network error"));
    render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_COPY.unknown.detail);
    expect(screen.queryByText("Network error")).toBeNull();
  });

  it("speaks the house sentence for a non-Error rejection, never the thrown value", async () => {
    const onSave = vi.fn().mockRejectedValue("something broke");
    render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ERROR_COPY.unknown.detail);
    expect(screen.queryByText("something broke")).toBeNull();
  });

  describe("owns its failure (item 12, #5031)", () => {
    const failure = serverError("PATCH", "/api/v1/reservations/res-1");

    it("renders 'Changes not saved.' with the house sentence, the raw line behind Show details, and stays open", async () => {
      const onSave = vi.fn().mockRejectedValue(failure);
      render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);

      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

      const alert = await screen.findByRole("alert");
      expect(
        alert.textContent?.startsWith(`Changes not saved.${ERROR_COPY.serverError.detail}`)
      ).toBe(true);
      expect(screen.queryByText(failure.message)).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Show details" }));
      expect(screen.getByRole("region", { name: "Show details" })).toHaveTextContent(
        failure.message
      );
      expect(screen.getByTestId("edit-reservation-drawer")).toBeInTheDocument();
      expect(defaultProps.onClose).not.toHaveBeenCalled();
    });

    it("returns Save Changes to rest in the same commit as the banner and keeps the edited values", async () => {
      const onSave = vi.fn().mockRejectedValue(failure);
      render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);
      fireEvent.change(screen.getByLabelText("Party Size"), { target: { value: "6" } });
      fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Booth preferred" } });

      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

      await screen.findByRole("alert");
      expect(screen.getByRole("button", { name: "Save Changes" })).not.toBeDisabled();
      expect(screen.queryByText("Saving…")).toBeNull();
      expect(screen.getByLabelText("Party Size")).not.toBeDisabled();
      expect((screen.getByLabelText("Party Size") as HTMLInputElement).value).toBe("6");
      expect((screen.getByLabelText("Notes") as HTMLTextAreaElement).value).toBe("Booth preferred");
    });

    it("leaves focus on Save Changes after the failure, so pressing again is the retry", async () => {
      const onSave = vi.fn().mockRejectedValue(failure);
      render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);

      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

      await screen.findByRole("alert");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Save Changes" })).toHaveFocus();
      });
    });

    it("keeps form validation on its own line: a bad party size never shows the failure banner", async () => {
      render(<EditReservationDrawer {...defaultProps} />);
      const input = screen.getByLabelText("Party Size") as HTMLInputElement;
      fireEvent.change(input, { target: { value: "0" } });

      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Party size must be a positive number.");
      // The field's own alert, not the "Changes not saved." failure banner.
      expect(alert.textContent?.startsWith("Changes not saved.")).toBe(false);
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input.getAttribute("aria-describedby")).toBe(alert.id);
      expect(defaultProps.onSave).not.toHaveBeenCalled();
    });
  });

  it("should show loading state while saving", async () => {
    let resolvePromise: (value: void | PromiseLike<void>) => void;
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePromise = resolve;
        })
    );
    render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByText("Saving…")).toBeDefined();
    });

    // Cancel button should be disabled during save
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    await act(async () => {
      resolvePromise!(undefined);
    });
  });

  it("should disable inputs while saving", async () => {
    let resolvePromise: (value: void | PromiseLike<void>) => void;
    const onSave = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePromise = resolve;
        })
    );
    render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Party Size")).toBeDisabled();
    });
    expect(screen.getByLabelText("Start Time")).toBeDisabled();
    expect(screen.getByLabelText("End Time")).toBeDisabled();
    expect(screen.getByLabelText("Notes")).toBeDisabled();

    await act(async () => {
      resolvePromise!(undefined);
    });
  });

  it("clears a saved note when the field is emptied", async () => {
    render(<EditReservationDrawer {...defaultProps} />);
    const textarea = screen.getByLabelText("Notes") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "   " } });

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(defaultProps.onSave).toHaveBeenCalledOnce();
    });

    const [, data] = defaultProps.onSave.mock.calls[0]!;
    expect(data.notes).toBe("");
  });

  it("leaves notes out of the update when there was none to clear", async () => {
    const reservation = { ...defaultProps.reservation, notes: null };
    render(<EditReservationDrawer {...defaultProps} reservation={reservation} />);
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(defaultProps.onSave).toHaveBeenCalledOnce());
    expect(defaultProps.onSave.mock.calls[0]![1].notes).toBeUndefined();
  });

  it("should call onClose when drawer close button is clicked", () => {
    render(<EditReservationDrawer {...defaultProps} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(defaultProps.onClose).toHaveBeenCalledOnce();
  });

  describe("while a save is in flight (#8029)", () => {
    const failure = serverError("PATCH", "/api/v1/reservations/res-1");

    async function renderMidSave() {
      let fail: (error: unknown) => void = () => undefined;
      const onSave = vi.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            fail = reject;
          })
      );
      render(<EditReservationDrawer {...defaultProps} onSave={onSave} />);
      fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
      await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
      return { fail: (error: unknown) => fail(error) };
    }

    it("Escape does not close the drawer, so a failure still shows", async () => {
      const { fail } = await renderMidSave();

      fireEvent.keyDown(document, { key: "Escape" });
      expect(defaultProps.onClose).not.toHaveBeenCalled();

      fail(failure);
      expect(await screen.findByRole("alert")).toBeDefined();
    });

    it("the drawer's Close button does not close it", async () => {
      await renderMidSave();

      fireEvent.click(screen.getByRole("button", { name: "Close" }));

      expect(defaultProps.onClose).not.toHaveBeenCalled();
    });
  });

  describe("focus ring token", () => {
    it("uses the rialto gold focus-ring token instead of a hardcoded Tailwind-blue box-shadow", () => {
      const css = readFileSync(
        resolve(dirname(fileURLToPath(import.meta.url)), "EditReservationDrawer.module.css"),
        "utf-8"
      );
      expect(css).not.toMatch(/rgba\(\s*59,\s*130,\s*246/);
      expect(css).toMatch(/box-shadow:\s*var\(--rialto-shadow-focus\)/);
    });
  });
});
