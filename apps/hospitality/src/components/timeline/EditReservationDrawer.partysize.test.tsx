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

const makeTable = (id: string, name: string, capacity: number): Table =>
  ({
    id,
    name,
    capacity,
    minCovers: 1,
    maxCovers: null,
    isActive: true,
    venueId: "venue-1",
  }) as Table;
const tables = [
  makeTable("table-1", "Table 1", 4),
  makeTable("table-2", "Table 2", 4),
  makeTable("table-3", "Table 3", 8),
];

const free = (id: string, name: string) => ({ id, name, capacity: 4, minCovers: 1, maxCovers: 4 });

// 18:00 is absent (the reservation's own booking); 17:00 carries bounds, 18:30 does not.
const SLOTS = [
  {
    time: "2026-05-14T17:00:00.000Z",
    available: true,
    tables: [free("table-2", "Table 2"), free("table-3", "Table 3")],
    partySizes: { min: 2, max: 3 },
  },
  { time: "2026-05-14T18:30:00.000Z", available: true, tables: [free("table-2", "Table 2")] },
] as unknown as TimeSlot[];

function renderDrawer() {
  return render(
    <EditReservationDrawer
      reservation={reservation}
      tables={tables}
      onSave={vi.fn().mockResolvedValue(undefined)}
      onClose={vi.fn()}
    />
  );
}

const note = () => screen.getByTestId("party-size-note");
const sizeInput = () => screen.getByLabelText(/party size/i) as HTMLInputElement;

async function typeSize(value: string) {
  await waitFor(() => expect(getTimeSlots).toHaveBeenCalled());
  fireEvent.change(sizeInput(), { target: { value } });
  await waitFor(() =>
    expect(getTimeSlots).toHaveBeenLastCalledWith(expect.objectContaining({ partySize: +value }))
  );
}

describe("EditReservationDrawer party-size warnings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getTimeSlots.mockResolvedValue(SLOTS);
  });

  it("says nothing about the reservation's own size on its own table", async () => {
    renderDrawer();
    await waitFor(() => expect(getTimeSlots).toHaveBeenCalled());
    expect(note().textContent).toBe("");
  });

  it("warns, in a live region, when the size is over the chosen table, and keeps the size", async () => {
    renderDrawer();
    await typeSize("6");
    await waitFor(() => expect(note().textContent).toMatch(/Table 1 seats 1 to 4 guests/));
    expect(note().getAttribute("role")).toBe("status");
    expect(sizeInput().value).toBe("6");
  });

  it("shows the same note beside the field, without marking it invalid or blocking", async () => {
    renderDrawer();
    await typeSize("6");
    expect(await screen.findAllByText(/Table 1 seats 1 to 4 guests/)).toHaveLength(2);
    expect(sizeInput().getAttribute("aria-invalid")).not.toBe("true");
  });

  it("re-evaluates when the table changes, without changing the size", async () => {
    renderDrawer();
    await typeSize("6");
    await waitFor(() => expect(note().textContent).toMatch(/Table 1 seats/));
    fireEvent.click(screen.getByRole("combobox", { name: /assign table/i }));
    fireEvent.click(screen.getByRole("option", { name: /Table 3/ }));
    await waitFor(() => expect(note().textContent).toBe(""));
    expect(sizeInput().value).toBe("6");
  });

  it("warns when the size is outside the chosen time's bounds", async () => {
    renderDrawer();
    await waitFor(() => expect(getTimeSlots).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("combobox", { name: /start time/i }));
    fireEvent.click(screen.getByRole("option", { name: "17:00" }));
    await waitFor(() =>
      expect(note().textContent).toMatch(/Outside what is open for this time \(2 to 3 guests\)/)
    );
    expect(sizeInput().value).toBe("4");
  });

  it("does not warn about the time when the slot carries no bounds", async () => {
    renderDrawer();
    await waitFor(() => expect(getTimeSlots).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("combobox", { name: /start time/i }));
    fireEvent.click(screen.getByRole("option", { name: "18:30" }));
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: /start time/i })).toBeDefined()
    );
    expect(note().textContent).not.toMatch(/open for this time/);
  });

  it("gives no warning at all when the engine can't answer", async () => {
    getTimeSlots.mockRejectedValue(new Error("boom"));
    renderDrawer();
    await waitFor(() => expect(getTimeSlots).toHaveBeenCalled());
    fireEvent.change(sizeInput(), { target: { value: "6" } });
    await waitFor(() => expect(getTimeSlots).toHaveBeenCalledTimes(2));
    expect(note().textContent).toBe("");
  });
});
