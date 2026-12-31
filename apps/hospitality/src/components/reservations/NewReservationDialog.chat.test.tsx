import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ChatStreamRequest } from "@mattbutlerengineering/rialto";
import type { Guest, Table } from "@mbe/types";
import { NewReservationDialog } from "./NewReservationDialog.js";
import { openFormOffer, takeFormOffer } from "../form-chat/form-offer.js";
import { GARCIA_GUESTS } from "./new-reservation-chat.fixture.js";

const ANA = {
  id: "g-ana",
  venueId: "venue-1",
  name: "Ana Garcia",
  email: "ana@example.com",
  phone: "5550142",
  notes: null,
  visitCount: 12,
  noShowCount: 0,
  riskScore: "standard",
  lifetimeSpend: "0.00",
  lastVisit: null,
  tags: [],
  dietaryRestrictions: [],
  communicationPreference: "both",
  staffNotes: [],
  createdAt: "2025-01-01T00:00:00.000Z",
  updatedAt: "2026-04-01T00:00:00.000Z",
} as unknown as Guest;

const auth = { isAuthenticated: true, accessToken: "tok" };
vi.mock("../../hooks/useReservations.js", () => ({ useReservations: () => ({ data: [] }) }));
vi.mock("../../hooks/useGuestUsualTable.js", () => ({ useGuestUsualTable: () => null }));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn() }));

const streamNDJSON = vi.fn<(request: ChatStreamRequest) => AsyncIterable<unknown>>();
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: ChatStreamRequest) => streamNDJSON(request),
}));

// The only API surface the chat may touch while filling: two reads. Anything else is undefined
// and would throw, so a write cannot happen by accident.
const getGuest = vi.fn(async () => ANA);
const getTimeSlots = vi.fn(async () => [
  { time: "2026-12-04T19:00:00.000Z", available: true },
  { time: "2026-12-04T19:30:00.000Z", available: true },
  { time: "2026-12-04T20:00:00.000Z", available: true },
]);
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ guests: { get: getGuest }, availability: { getTimeSlots } }),
}));

vi.mock("../../hooks/useVenueFormat.js", async (importOriginal) => {
  const actual = await importOriginal<{
    useVenueFormat: (venue?: unknown) => Record<string, unknown>;
  }>();
  return {
    ...actual,
    useVenueFormat: (venue?: unknown) => ({ ...actual.useVenueFormat(venue), timeZone: "UTC" }),
  };
});

vi.mock("../../hooks/useGuestLookup.js", () => ({
  useGuestLookup: () => ({
    rows: [],
    hasMore: false,
    isLoading: false,
    failed: false,
    query: "",
    stale: false,
  }),
}));
vi.mock("../../hooks/useStaffBookingCheck.js", () => ({
  useStaffBookingCheck: () => ({ phase: "idle", verdict: null }),
}));
vi.mock("../../hooks/useOpenTimes.js", () => ({
  useOpenTimes: () => ({ data: [], isLoading: false, error: null }),
}));
vi.mock("../../hooks/useStaffTonight.js", () => ({
  useStaffTonight: () => ({ serviceDate: null, rules: [], waitlistClosed: false }),
}));

window.HTMLElement.prototype.scrollIntoView = vi.fn();

function makeTable(overrides: Partial<Table>): Table {
  return {
    id: "table-1",
    name: "Table 1",
    tableNumber: "1",
    capacity: 2,
    minCovers: 1,
    maxCovers: null,
    location: null,
    isActive: true,
    priority: 1,
    status: "AVAILABLE",
    venueId: "venue-1",
    floorPlanId: null,
    shapeMetadata: null,
    createdAt: "2026-01-15T00:00:00Z",
    updatedAt: "2026-01-15T00:00:00Z",
    ...overrides,
  };
}

const TABLES = [
  makeTable({ id: "table-1", name: "Table 1", capacity: 2 }),
  makeTable({ id: "table-2", name: "Table 2", capacity: 4 }),
  makeTable({ id: "table-4", name: "Window 6", capacity: 8 }),
];

const PATCH = {
  type: "form_patch",
  patch: {
    form: "newReservation",
    data: {
      partySize: "6",
      date: "2026-12-04",
      startTime: "19:30",
      guestId: "g-ana",
      tableId: "table-4",
    },
  },
};

const onConfirm = vi.fn().mockResolvedValue(undefined);
const props = {
  tables: TABLES,
  venueId: "venue-1",
  defaultDate: "2026-04-10",
  onConfirm,
  onClose: vi.fn(),
};

const field = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const toggle = () => screen.getByRole("button", { name: /fill with chat/i });

async function sendToChat(text: string) {
  const before = streamNDJSON.mock.calls.length;
  fireEvent.change(screen.getByRole("textbox", { name: "Chat input" }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(streamNDJSON.mock.calls.length).toBe(before + 1));
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAuthenticated = true;
  streamNDJSON.mockImplementation(async function* () {
    yield PATCH;
    yield { type: "text", content: "Filled." };
  });
});

describe("NewReservationDialog with the chat off", () => {
  it("renders no chat panel while the chat is off", () => {
    render(<NewReservationDialog {...props} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
  });

  it("shows no Fill with chat button when signed out", () => {
    auth.isAuthenticated = false;
    render(<NewReservationDialog {...props} />);
    expect(screen.queryByRole("button", { name: /fill with chat/i })).toBeNull();
  });
});

describe("NewReservationDialog with the chat on", () => {
  it("shows the chat panel only while the chat is on", () => {
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    expect(screen.getByRole("textbox", { name: "Chat input" })).toBeInTheDocument();
    fireEvent.click(toggle());
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
  });

  it("fills party size, date, time, guest and table from one patch, each marked", async () => {
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("6 for the Garcias Friday at 7:30, window");

    expect(await screen.findByText("Filled 5 fields")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "6" })).toHaveAttribute("aria-pressed", "true");
    expect(field("date")).toHaveValue("2026-12-04");
    expect(field("startTime")).toHaveValue("19:30");
    expect(field("guestName")).toHaveValue("Ana Garcia");
    expect(field("guestEmail")).toHaveValue("ana@example.com");
    expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent("Window 6");

    for (const label of ["Party Size", "Date", "Start Time", "Guest Name", "Table"]) {
      expect(screen.getByRole("group", { name: `${label}, filled from chat` })).toHaveAttribute(
        "data-filled-from-chat"
      );
    }
  });

  it("looks the open slots up for the patched date and party before filling the time", async () => {
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("go");
    await screen.findByText("Filled 5 fields");
    expect(getTimeSlots).toHaveBeenCalledWith({
      venueId: "venue-1",
      date: "2026-12-04",
      partySize: 6,
    });
    expect(getGuest).toHaveBeenCalledWith("g-ana");
  });

  it("leaves the time empty when it is not an open slot, and says why", async () => {
    streamNDJSON.mockImplementation(async function* () {
      yield {
        type: "form_patch",
        patch: { form: "newReservation", data: { date: "2026-12-04", startTime: "03:00" } },
      };
    });
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("3 am");
    expect(await screen.findByText(/No open slot at 3:00/)).toBeInTheDocument();
    expect(field("startTime")).toHaveValue("");
    expect(field("date")).toHaveValue("2026-04-10");
  });

  it("Review moves focus to the first filled field", async () => {
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("go");
    await screen.findByText("Filled 5 fields");
    fireEvent.click(screen.getByRole("button", { name: "Review the fields filled from chat" }));
    const first = document.querySelector<HTMLElement>("[data-filled-from-chat]");
    expect(first).not.toBeNull();
    expect(first).toHaveFocus();
  });

  it("never saves: only reads leave the dialog until Save is pressed", async () => {
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("go");
    await screen.findByText("Filled 5 fields");

    // The model turn goes to the form-fill route; the lookups are GET-only reads.
    expect(streamNDJSON.mock.calls.map(([request]) => request.url)).toEqual(["/api/gen/form-fill"]);
    expect(getGuest).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Create Reservation" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]![0]).toMatchObject({
      partySize: 6,
      tableId: "table-4",
      date: "2026-12-04",
      guestId: "g-ana",
      guestName: "Ana Garcia",
    });
  });

  it("keeps Clear working after the chat picked a guest", async () => {
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("go");
    await screen.findByText("Filled 5 fields");
    const clear = within(screen.getByRole("dialog")).getAllByRole("button", { name: /clear/i })[0];
    fireEvent.click(clear!);
    expect(field("guestEmail")).toHaveValue("");
  });
});

describe("the demo: 6 for the Garcias Friday at 7, window", () => {
  const QUESTION = `Ana (${GARCIA_GUESTS[0].visitCount} visits) or Luis (${GARCIA_GUESTS[1].visitCount})?`;

  it("asks which Garcia first and fills no guest field, then fills the form after Ana", async () => {
    streamNDJSON.mockImplementationOnce(async function* () {
      yield {
        type: "form_patch",
        patch: {
          form: "newReservation",
          data: {
            partySize: "6",
            date: "2026-12-04",
            startTime: "19:00",
            seatingPreference: "window",
          },
        },
      };
      yield { type: "text", content: QUESTION };
    });
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("6 for the Garcias Friday at 7, window");

    expect(await screen.findByText("Ana (12 visits) or Luis (3)?")).toBeInTheDocument();
    expect(field("guestName")).toHaveValue("");
    expect(screen.queryByRole("group", { name: /guest name, filled from chat/i })).toBeNull();
    expect(getGuest).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "6" })).toHaveAttribute("aria-pressed", "true");

    streamNDJSON.mockImplementationOnce(async function* () {
      yield {
        type: "form_patch",
        patch: { form: "newReservation", data: { guestId: "g-ana", tableId: "table-4" } },
      };
    });
    await sendToChat("Ana");
    await waitFor(() => expect(field("guestName")).toHaveValue("Ana Garcia"));
    for (const label of ["Party Size", "Date", "Start Time", "Guest Name", "Table"]) {
      expect(screen.getByRole("group", { name: `${label}, filled from chat` })).toBeInTheDocument();
    }
    expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent("Window 6");
  });

  it("sends a hand-typed party of 7 with 'make it 8 pm', and the reply leaves it alone", async () => {
    streamNDJSON.mockImplementationOnce(async function* () {
      yield { type: "form_patch", patch: { form: "newReservation", data: { startTime: "20:00" } } };
    });
    render(<NewReservationDialog {...props} />);
    fireEvent.click(toggle());
    fireEvent.click(screen.getByRole("button", { name: "7" }));
    await sendToChat("make it 8 pm");

    const body = streamNDJSON.mock.calls[0]![0].body as { draft: Record<string, string> };
    expect(body.draft.partySize).toBe("7");
    expect(await screen.findByText("Filled 1 field")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "7" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("group", { name: "Party Size, filled from chat" })).toBeNull();
    expect(field("startTime")).toHaveValue("20:00");
  });
});

describe("NewReservationDialog opened from a chat form offer (#12620)", () => {
  const offer = (data: Record<string, string>, id = "newReservation") =>
    openFormOffer({ id, data }, vi.fn());

  it("applies the offered patch on open, marks the fields it set and writes nothing", async () => {
    offer({ partySize: "4", date: "2026-12-04", startTime: "19:30", guestId: "g-ana" });
    render(<NewReservationDialog {...props} />);

    expect(await screen.findByText("Filled 5 fields")).toBeInTheDocument();
    expect(field("date")).toHaveValue("2026-12-04");
    expect(field("startTime")).toHaveValue("19:30");
    expect(field("guestName")).toHaveValue("Ana Garcia");
    expect(screen.getByRole("button", { name: "4" })).toHaveAttribute("aria-pressed", "true");
    for (const label of ["Party Size", "Date", "Start Time", "Guest Name"]) {
      expect(screen.getByRole("group", { name: `${label}, filled from chat` })).toHaveAttribute(
        "data-filled-from-chat"
      );
    }
    expect(onConfirm).not.toHaveBeenCalled();
    expect(streamNDJSON).not.toHaveBeenCalled();
  });

  it("shows a typed guest name from the offer in the guest-name combobox", async () => {
    offer({ guestName: "Lee", partySize: "4", date: "2026-12-04", startTime: "19:30" });
    render(<NewReservationDialog {...props} />);

    expect(await screen.findByText(/Filled \d+ fields/)).toBeInTheDocument();
    expect(field("guestName")).toHaveValue("Lee");
    expect(field("date")).toHaveValue("2026-12-04");
  });

  it("lists what did not fit in plain words and leaves the form as it was", async () => {
    offer({ startTime: "late", date: "2026-12-04" });
    render(<NewReservationDialog {...props} />);

    const note = await screen.findByText(/That doesn't fit this form \(Time: The time must be/);
    expect(note).toHaveAttribute("role", "status");
    expect(field("date")).toHaveValue("2026-04-10");
  });

  it("ignores a patch that was offered for a different form", async () => {
    offer({ partySize: "4" }, "walkIn");
    render(<NewReservationDialog {...props} />);
    await screen.findByRole("dialog");
    expect(screen.queryByText(/Filled \d+ field/)).toBeNull();
    expect(takeFormOffer("walkIn")).toEqual({ partySize: "4" });
  });
});
