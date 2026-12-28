import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Reservation, Table, TimeSlot } from "@mbe/types";
import { EditReservationDrawer } from "./EditReservationDrawer.js";

vi.mock("@mbe/auth/react", () => ({
  useAuth: () => ({ isAuthenticated: false, accessToken: null }),
}));

const getTimeSlots = vi.fn<(params: Record<string, unknown>) => Promise<TimeSlot[]>>();
const api = { availability: { getTimeSlots } };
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

// 18:00 is absent: the engine no longer offers the reservation's own time.
const SLOTS = [
  { time: "2026-05-14T17:00:00.000Z", available: true, tables: [free("table-2", "Table 2")] },
  { time: "2026-05-14T17:30:00.000Z", available: false, tables: [] },
  { time: "2026-05-14T18:30:00.000Z", available: true, tables: [free("table-2", "Table 2")] },
] as unknown as TimeSlot[];

function renderDrawer(over: Partial<Reservation> = {}) {
  return render(
    <EditReservationDrawer
      reservation={{ ...reservation, ...over }}
      tables={tables}
      onSave={vi.fn().mockResolvedValue(undefined)}
      onClose={vi.fn()}
    />
  );
}

async function openStartTime() {
  const trigger = await screen.findByRole("combobox", { name: /start time/i });
  fireEvent.click(trigger);
}

describe("EditReservationDrawer valid-only inputs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getTimeSlots.mockResolvedValue(SLOTS);
  });

  it("asks the availability engine for the reservation's date and party size", async () => {
    renderDrawer();
    await waitFor(() =>
      expect(getTimeSlots).toHaveBeenCalledWith(
        expect.objectContaining({ venueId: "venue-1", date: "2026-05-14", partySize: 4 })
      )
    );
  });

  it("asks for the slots as if this booking had moved (#14525)", async () => {
    renderDrawer();
    await waitFor(() =>
      expect(getTimeSlots).toHaveBeenCalledWith(
        expect.objectContaining({ excludeReservationId: "res-1" })
      )
    );
  });

  it("keeps a table that is too small for this party at a new start (#14525)", async () => {
    // The engine never lists table 1 for six, so its silence does not mean the table is taken.
    renderDrawer({ partySize: 6 });
    await openStartTime();
    fireEvent.click(screen.getByRole("option", { name: "18:30" }));
    expect(screen.queryByText(/no longer available at this time/i)).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: /assign table/i }));
    expect(screen.getByRole("option", { name: /Table 1/ })).toBeDefined();
  });

  it("offers only slots the engine lists, not an unavailable one", async () => {
    renderDrawer();
    await openStartTime();
    expect(screen.getByRole("option", { name: "17:00" })).toBeDefined();
    expect(screen.getByRole("option", { name: "18:30" })).toBeDefined();
    expect(screen.queryByRole("option", { name: "17:30" })).toBeNull();
  });

  it("keeps the reservation's current start selectable", async () => {
    renderDrawer();
    await openStartTime();
    expect(screen.getByRole("option", { name: "18:00" })).toBeDefined();
  });

  it("narrows tables to those free at the chosen start and notes a cleared table", async () => {
    renderDrawer();
    await openStartTime();
    fireEvent.click(screen.getByRole("option", { name: "18:30" }));
    // Table 1 is not free at 18:30, so it is cleared with a visible note.
    expect(await screen.findByText(/no longer available at this time/i)).toBeDefined();
    fireEvent.click(screen.getByRole("combobox", { name: /assign table/i }));
    expect(screen.getByRole("option", { name: /Table 2/ })).toBeDefined();
    expect(screen.queryByRole("option", { name: /Table 1/ })).toBeNull();
  });

  it("keeps the current table selectable while the start is unchanged", async () => {
    renderDrawer();
    await openStartTime();
    fireEvent.click(screen.getByRole("option", { name: "17:00" }));
    await openStartTime();
    fireEvent.click(screen.getByRole("option", { name: "18:00" }));
    fireEvent.click(screen.getByRole("combobox", { name: /assign table/i }));
    expect(screen.getByRole("option", { name: /Table 1/ })).toBeDefined();
  });

  it("refetches slots for a new party size", async () => {
    renderDrawer();
    await waitFor(() => expect(getTimeSlots).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText(/party size/i), { target: { value: "6" } });
    await waitFor(() =>
      expect(getTimeSlots).toHaveBeenLastCalledWith(expect.objectContaining({ partySize: 6 }))
    );
  });

  it("falls back to free time entry when the engine can't answer", async () => {
    getTimeSlots.mockRejectedValue(new Error("boom"));
    renderDrawer();
    expect(await screen.findByLabelText(/start time/i)).toBeDefined();
    await waitFor(() => expect(getTimeSlots).toHaveBeenCalled());
    expect(screen.queryByRole("combobox", { name: /start time/i })).toBeNull();
  });

  it("offers no slot-derived options while the party size is cleared", async () => {
    renderDrawer();
    await openStartTime();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.change(screen.getByLabelText(/party size/i), { target: { value: "" } });
    await waitFor(() => expect(screen.queryByRole("combobox", { name: /start time/i })).toBeNull());
    expect(screen.getByLabelText(/start time/i)).toBeDefined();
  });

  it("announces a cleared table and focuses it when Save is blocked", async () => {
    renderDrawer();
    await openStartTime();
    fireEvent.click(screen.getByRole("option", { name: "18:30" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/no longer available at this time/i);
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("combobox", { name: /assign table/i }))
    );
  });
});
