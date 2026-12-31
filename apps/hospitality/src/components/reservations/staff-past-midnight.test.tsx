import type * as useReservationsModule from "../../hooks/useReservations.js";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Reservation, Table } from "@mbe/types";
import { NewReservationDialog } from "./NewReservationDialog.js";
import { EditReservationDrawer } from "../timeline/EditReservationDrawer.js";
import { DINNER_CONFIG } from "../../utils/dinner-config.fixture.js";
import { withTimeZone } from "../../test/with-time-zone.js";

// Device in New York, venue in Los Angeles; DINNER_CONFIG's service runs 17:00 to 02:00.
withTimeZone("America/New_York");

// These suites test the forms themselves; the Fill with chat toggle is for signed-in staff, so they
// render signed out (the chat has its own suite, NewReservationDialog.chat.test.tsx).
vi.mock("../../hooks/useReservations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof useReservationsModule>()),
  useReservations: () => ({ data: [] }),
}));
vi.mock("../../hooks/useGuestUsualTable.js", () => ({ useGuestUsualTable: () => null }));
vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null, signInSilent: vi.fn() }),
}));

vi.mock("../../contexts/venue-context-object.js", () => ({
  useOptionalVenue: () => ({
    selectedVenue: { ianaTimezone: "America/Los_Angeles", currencyCode: "USD" },
  }),
}));
const mockCheck = vi.fn((_args: unknown) => ({ phase: "idle", verdict: null }));
vi.mock("../../hooks/useStaffBookingCheck.js", () => ({
  useStaffBookingCheck: (args: unknown) => mockCheck(args),
}));
const LOADED_TONIGHT = {
  serviceDate: "2026-05-10",
  config: DINNER_CONFIG,
  blocks: [],
  waitlistClosed: false,
};
const mockTonight = vi.fn(() => LOADED_TONIGHT);
vi.mock("../../hooks/useStaffTonight.js", () => ({
  useStaffTonight: () => mockTonight(),
}));
vi.mock("../../hooks/useOpenTimes.js", () => ({
  useOpenTimes: () => ({ data: [], isLoading: false, error: null }),
}));
vi.mock("../../hooks/useGuestLookup.js", () => ({
  useGuestLookup: () => ({ rows: [], hasMore: false, isLoading: false, failed: false, query: "" }),
}));

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const TABLE = {
  id: "table-1",
  name: "Table 1",
  capacity: 4,
  minCovers: 1,
  maxCovers: null,
  isActive: true,
  status: "AVAILABLE",
} as unknown as Table;

function createWith(date: string, time: string) {
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  render(
    <NewReservationDialog
      tables={[TABLE]}
      venueId="venue-1"
      defaultDate={date}
      onConfirm={onConfirm}
      onClose={vi.fn()}
    />
  );
  fireEvent.change(screen.getByLabelText(/guest name/i), { target: { value: "Smith" } });
  fireEvent.change(screen.getByLabelText(/guest email/i), {
    target: { value: "smith@example.com" },
  });
  fireEvent.change(screen.getByLabelText(/^date/i), { target: { value: date } });
  fireEvent.change(screen.getByLabelText(/start time/i), { target: { value: time } });
  fireEvent.click(screen.getByRole("button", { name: "Create Reservation" }));
  return onConfirm;
}

describe("NewReservationDialog past-midnight seatings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTonight.mockReturnValue(LOADED_TONIGHT);
  });

  describe("date follows the service day once the config loads", () => {
    const LOADING = { serviceDate: null, config: null, blocks: [], waitlistClosed: false } as never;
    const tree = (followServiceDay: boolean) => (
      <NewReservationDialog
        tables={[TABLE]}
        venueId="venue-1"
        defaultDate="2026-05-15"
        followServiceDay={followServiceDay}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );
    const dateInput = () => screen.getByLabelText(/^date/i) as HTMLInputElement;
    const loaded = { ...LOADED_TONIGHT, serviceDate: "2026-05-14" };

    it("replaces the calendar-date prefill with the service day when it arrives", () => {
      mockTonight.mockReturnValue(LOADING);
      const { rerender } = render(tree(true));
      expect(dateInput().value).toBe("2026-05-15");
      mockTonight.mockReturnValue(loaded);
      rerender(tree(true));
      expect(dateInput().value).toBe("2026-05-14");
    });

    it("never overwrites a date the user edited", () => {
      mockTonight.mockReturnValue(LOADING);
      const { rerender } = render(tree(true));
      fireEvent.change(dateInput(), { target: { value: "2026-06-01" } });
      mockTonight.mockReturnValue(loaded);
      rerender(tree(true));
      expect(dateInput().value).toBe("2026-06-01");
    });

    it("leaves a date the URL named alone", () => {
      mockTonight.mockReturnValue(LOADING);
      const { rerender } = render(tree(false));
      mockTonight.mockReturnValue(loaded);
      rerender(tree(false));
      expect(dateInput().value).toBe("2026-05-15");
    });
  });

  it("books 00:30 on service day 2026-05-10 as 2026-05-11 00:30 local, date stays the service day", async () => {
    const onConfirm = createWith("2026-05-10", "00:30");
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
    const data = onConfirm.mock.calls[0]![0];
    expect(data.date).toBe("2026-05-10");
    expect(data.startTime).toBe("2026-05-11T07:30:00.000Z");
    expect(data.endTime).toBe("2026-05-11T08:45:00.000Z"); // 75 minutes for two
  });

  it("checks the live booking against the D+1 window it will send", () => {
    render(
      <NewReservationDialog
        tables={[TABLE]}
        venueId="venue-1"
        defaultDate="2026-05-10"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );
    fireEvent.change(screen.getByLabelText(/start time/i), { target: { value: "00:30" } });
    expect(mockCheck).toHaveBeenLastCalledWith(
      expect.objectContaining({
        window: { start: "2026-05-11T07:30:00.000Z", end: "2026-05-11T08:45:00.000Z" },
      })
    );
  });

  it("shows the calendar date it will book when it differs from the service day", () => {
    render(
      <NewReservationDialog
        tables={[TABLE]}
        venueId="venue-1"
        defaultDate="2026-05-10"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(screen.queryByTestId("calendar-date-hint")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/start time/i), { target: { value: "19:00" } });
    expect(screen.queryByTestId("calendar-date-hint")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/start time/i), { target: { value: "00:45" } });
    expect(screen.getByTestId("calendar-date-hint")).toHaveTextContent(/Mon.*May 11.*12:45/);
  });

  it("leaves an ordinary 19:00 booking on the picked calendar date", async () => {
    const onConfirm = createWith("2026-05-10", "19:00");
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
    const data = onConfirm.mock.calls[0]![0];
    expect(data.date).toBe("2026-05-10");
    expect(data.startTime).toBe("2026-05-11T02:00:00.000Z");
  });
});

function reservation(): Reservation {
  return {
    id: "res-1",
    date: "2026-05-10",
    startTime: "2026-05-11T07:30:00.000Z",
    endTime: "2026-05-11T09:00:00.000Z",
    partySize: 4,
    status: "CONFIRMED",
    notes: null,
    guestName: "Jane Doe",
    tableId: "table-1",
    venueId: "venue-1",
    guestId: null,
  } as unknown as Reservation;
}

function renderDrawer(res: Reservation) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(
    <EditReservationDrawer
      reservation={res}
      tables={[TABLE]}
      config={DINNER_CONFIG}
      onSave={onSave}
      onClose={vi.fn()}
    />
  );
  return onSave;
}

describe("EditReservationDrawer past-midnight seatings", () => {
  /** An 18:00 to 18:30 PDT booking whose times are then typed as `start` to `end`. */
  function renderRetimed(start: string, end: string) {
    const onSave = renderDrawer({
      ...reservation(),
      startTime: "2026-05-11T01:00:00.000Z",
      endTime: "2026-05-11T01:30:00.000Z",
    });
    fireEvent.change(screen.getByLabelText(/start time/i), { target: { value: start } });
    fireEvent.change(screen.getByLabelText(/end time/i), { target: { value: end } });
    return onSave;
  }

  it.each([
    // The end follows, so the stay keeps its length (#14344).
    ["start", /start time/i, "23:30", "2026-05-11T06:30:00.000Z", "2026-05-11T08:00:00.000Z"],
    ["end", /end time/i, "01:00", "2026-05-11T06:00:00.000Z", "2026-05-11T08:00:00.000Z"],
  ])("sends both times when only the %s changes", async (_, label, value, startTime, endTime) => {
    const onSave = renderDrawer({
      ...reservation(),
      startTime: "2026-05-11T06:00:00.000Z", // 23:00 PDT May 10
      endTime: "2026-05-11T07:30:00.000Z", // 00:30 PDT May 11
    });
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onSave.mock.calls[0]![1]).toMatchObject({ startTime, endTime });
  });

  it("saves a 00:30 to 02:00 seating on calendar day 2026-05-11", async () => {
    const onSave = renderRetimed("00:30", "02:00");
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const payload = onSave.mock.calls[0]![1];
    expect(payload.startTime).toBe("2026-05-11T07:30:00.000Z");
    expect(payload.endTime).toBe("2026-05-11T09:00:00.000Z");
  });

  it("keeps an ordinary evening seating on the service day", async () => {
    const onSave = renderRetimed("19:00", "21:00");
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    const payload = onSave.mock.calls[0]![1];
    expect(payload.startTime).toBe("2026-05-11T02:00:00.000Z");
    expect(payload.endTime).toBe("2026-05-11T04:00:00.000Z");
  });

  it("saves a seating that starts before midnight and ends after it, with no false order error", async () => {
    const onSave = renderRetimed("23:00", "00:30");
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(screen.queryByText("End time must be after start time.")).not.toBeInTheDocument();
    const payload = onSave.mock.calls[0]![1];
    expect(payload.startTime).toBe("2026-05-11T06:00:00.000Z");
    expect(payload.endTime).toBe("2026-05-11T07:30:00.000Z");
  });

  it("saves a seating ending exactly at the venue's closing minute, with no false order error", async () => {
    const onSave = renderRetimed("19:00", "02:00");
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(screen.queryByText("End time must be after start time.")).not.toBeInTheDocument();
    const payload = onSave.mock.calls[0]![1];
    expect(payload.startTime).toBe("2026-05-11T02:00:00.000Z");
    expect(payload.endTime).toBe("2026-05-11T09:00:00.000Z");
  });
});
