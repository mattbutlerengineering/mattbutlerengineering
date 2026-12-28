import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DateAvailability, Reservation, Table, TimeSlot } from "@mbe/types";
import { addDays, venueDate } from "../../utils/service-day.js";
import { EditReservationDrawer } from "./EditReservationDrawer.js";

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));

const getTimeSlots = vi.fn<(params: Record<string, unknown>) => Promise<TimeSlot[]>>();
const getDates = vi.fn<(params: Record<string, unknown>) => Promise<DateAvailability[]>>();
const api = { availability: { getTimeSlots, getDates } };
vi.mock("../../hooks/useApiClient.js", () => ({ useApiClient: () => api }));

vi.mock("../../hooks/useVenueFormat.js", async (importOriginal) => {
  const actual = await importOriginal<{
    useVenueFormat: (venue?: unknown) => Record<string, unknown>;
  }>();
  return {
    ...actual,
    useVenueFormat: (venue?: unknown) => ({
      ...actual.useVenueFormat(venue),
      timeZone: "UTC",
      formatLocalTime: (hhmm: string) => hhmm,
      formatLongDate: (iso: string) => `day ${iso}`,
    }),
  };
});

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const reservation = {
  id: "res-1",
  date: "2026-05-14",
  startTime: "2026-05-14T18:00:00.000Z",
  endTime: "2026-05-14T20:00:00.000Z",
  partySize: 4,
  status: "CONFIRMED",
  notes: null,
  guestName: "Jane Doe",
  guestId: null,
  occasion: null,
  seatingPreference: null,
  tableId: "table-1",
  venueId: "venue-1",
} as unknown as Reservation;

const makeTable = (id: string, name: string): Table =>
  ({ id, name, capacity: 4, minCovers: 1, isActive: true, venueId: "venue-1" }) as unknown as Table;
const tables = [makeTable("table-1", "Table 1"), makeTable("table-2", "Table 2")];
const free = (id: string, name: string) => ({
  id,
  name,
  capacity: 4,
  minCovers: 1,
  maxCovers: 4,
});

// 14th is the reservation's own date and fully booked in the engine's view (it counts the
// reservation itself); 15th open; 16th closed; 17th has no seatings; 18th open.
const DATES: DateAvailability[] = [
  { date: "2026-05-14", hasAvailability: false, slotCount: 0 },
  { date: "2026-05-15", hasAvailability: true, slotCount: 2 },
  { date: "2026-05-16", hasAvailability: false, slotCount: 0, closure: { message: "Closed" } },
  { date: "2026-05-17", hasAvailability: false, slotCount: 0 },
  { date: "2026-05-18", hasAvailability: true, slotCount: 2 },
];

const SLOTS_14 = [
  { time: "2026-05-14T17:00:00.000Z", available: true, tables: [free("table-2", "Table 2")] },
] as unknown as TimeSlot[];
// 15th offers 19:00 on Table 2 only, and nothing at 18:00.
const SLOTS_15 = [
  { time: "2026-05-15T19:00:00.000Z", available: true, tables: [free("table-2", "Table 2")] },
] as unknown as TimeSlot[];
// 18th offers 18:00, but only on Table 2.
const SLOTS_18 = [
  { time: "2026-05-18T18:00:00.000Z", available: true, tables: [free("table-2", "Table 2")] },
] as unknown as TimeSlot[];

function renderDrawer(onSave = vi.fn().mockResolvedValue(undefined)) {
  render(
    <EditReservationDrawer
      reservation={reservation}
      tables={tables}
      onSave={onSave}
      onClose={vi.fn()}
    />
  );
  return onSave;
}

const dateTrigger = () => screen.findByRole("combobox", { name: /^date$/i });

async function flushAsync() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function pickDate(label: string) {
  fireEvent.click(await dateTrigger());
  fireEvent.click(screen.getByRole("option", { name: label }));
  await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  await flushAsync();
}

describe("EditReservationDrawer date field", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDates.mockResolvedValue(DATES);
    getTimeSlots.mockImplementation(async (params) =>
      params.date === "2026-05-15" ? SLOTS_15 : params.date === "2026-05-18" ? SLOTS_18 : SLOTS_14
    );
  });

  it("asks the existing dates route for the party size", async () => {
    renderDrawer();
    await waitFor(() =>
      expect(getDates).toHaveBeenCalledWith(
        expect.objectContaining({
          venueId: "venue-1",
          partySize: 4,
          excludeReservationId: "res-1",
        })
      )
    );
  });

  it("offers only valid dates and keeps the reservation's own date", async () => {
    renderDrawer();
    fireEvent.click(await dateTrigger());
    expect(screen.getByRole("option", { name: "day 2026-05-14" })).toBeDefined();
    expect(screen.getByRole("option", { name: "day 2026-05-15" })).toBeDefined();
    expect(screen.getByRole("option", { name: "day 2026-05-18" })).toBeDefined();
    expect(screen.queryByRole("option", { name: "day 2026-05-16" })).toBeNull();
    expect(screen.queryByRole("option", { name: "day 2026-05-17" })).toBeNull();
  });

  it("refetches slots for the chosen date", async () => {
    renderDrawer();
    await pickDate("day 2026-05-15");
    await waitFor(() =>
      expect(getTimeSlots).toHaveBeenLastCalledWith(
        expect.objectContaining({ date: "2026-05-15", partySize: 4 })
      )
    );
    await flushAsync();
  });

  it("clears a start time the new date does not offer, with an announced note, and focuses it on Save", async () => {
    renderDrawer();
    await pickDate("day 2026-05-15");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/no longer available on this date/i);
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("combobox", { name: /start time/i }))
    );
  });

  it("clears the current table on a new date where it is not free at the start", async () => {
    renderDrawer();
    await pickDate("day 2026-05-18");
    expect(await screen.findByText(/Table 1 is no longer available/i)).toBeDefined();
  });

  it("saves the chosen date", async () => {
    const onSave = renderDrawer();
    await pickDate("day 2026-05-15");
    fireEvent.click(await screen.findByRole("combobox", { name: /start time/i }));
    fireEvent.click(screen.getByRole("option", { name: "19:00" }));
    fireEvent.click(screen.getByRole("combobox", { name: /assign table/i }));
    fireEvent.click(screen.getByRole("option", { name: /Table 2/ }));
    fireEvent.change(screen.getByLabelText(/end time/i), { target: { value: "21:00" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0]?.[1]).toMatchObject({
      date: "2026-05-15",
      startTime: "2026-05-15T19:00:00.000Z",
      endTime: "2026-05-15T21:00:00.000Z",
      tableId: "table-2",
    });
  });

  it("keeps the selected date listed after a party-size change drops its availability", async () => {
    renderDrawer();
    await pickDate("day 2026-05-18");
    getDates.mockResolvedValue(DATES.filter((day) => day.date !== "2026-05-18"));
    fireEvent.change(screen.getByLabelText(/party size/i), { target: { value: "12" } });
    await waitFor(() =>
      expect(getDates).toHaveBeenLastCalledWith(expect.objectContaining({ partySize: 12 }))
    );
    await flushAsync();
    const trigger = await dateTrigger();
    await waitFor(() => expect(trigger.textContent).toContain("day 2026-05-18"));
    fireEvent.click(trigger);
    expect(screen.getByRole("option", { name: "day 2026-05-18" })).toBeDefined();
  });

  it("asks for venue-local today through today plus 59 days", async () => {
    renderDrawer();
    const today = venueDate(new Date(), "UTC");
    await waitFor(() =>
      expect(getDates).toHaveBeenCalledWith(
        expect.objectContaining({ startDate: today, endDate: addDays(today, 59) })
      )
    );
  });

  it("falls back to a plain date input when the engine can't answer", async () => {
    getDates.mockRejectedValue(new Error("boom"));
    renderDrawer();
    const input = (await screen.findByLabelText(/^date$/i)) as HTMLInputElement;
    expect(input.type).toBe("date");
    expect(input.value).toBe("2026-05-14");
    expect(screen.queryByRole("combobox", { name: /^date$/i })).toBeNull();
  });
});
