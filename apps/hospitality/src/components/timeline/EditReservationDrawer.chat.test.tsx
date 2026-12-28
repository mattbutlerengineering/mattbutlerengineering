import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ChatStreamRequest } from "@mattbutlerengineering/rialto";
import type { Reservation, Table } from "@mbe/types";
import { EditReservationDrawer } from "./EditReservationDrawer.js";

const auth = { isAuthenticated: true, accessToken: "tok" };
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn() }));
// Slot narrowing has its own suite; here the engine has nothing to say, so the form stays free-entry.
const api = { availability: { getTimeSlots: vi.fn().mockResolvedValue([]) } };
vi.mock("../../hooks/useApiClient.js", () => ({ useApiClient: () => api }));

const streamNDJSON = vi.fn<(request: ChatStreamRequest) => AsyncIterable<unknown>>();
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: ChatStreamRequest) => streamNDJSON(request),
}));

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

const TABLE_DEFAULTS = {
  tableNumber: null,
  minCovers: 1,
  maxCovers: null,
  location: null,
  priority: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  status: "AVAILABLE",
  isActive: true,
  shapeMetadata: null,
  venueId: "venue-1",
  floorPlanId: null,
} as const;

const TABLES = [
  { id: "table-1", name: "Table 1", capacity: 4, ...TABLE_DEFAULTS },
  { id: "table-2", name: "Table 2", capacity: 6, ...TABLE_DEFAULTS },
] as unknown as Table[];

const RESERVATION = {
  id: "res-1",
  date: "2026-05-14",
  startTime: "2026-05-14T19:00:00.000Z",
  endTime: "2026-05-14T20:30:00.000Z",
  partySize: 4,
  status: "CONFIRMED",
  notes: "",
  guestName: "Jane Doe",
  guestId: null,
  occasion: null,
  seatingPreference: null,
  tableId: "table-1",
  venueId: "venue-1",
} as unknown as Reservation;

const onSave = vi.fn().mockResolvedValue(undefined);
const onClose = vi.fn();
const props = { reservation: RESERVATION, tables: TABLES, onSave, onClose };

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

function streamPatch(data: Record<string, string>, text = "Done.") {
  streamNDJSON.mockImplementation(async function* () {
    yield { type: "form_patch", patch: { form: "editReservation", data } };
    yield { type: "text", content: text };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAuthenticated = true;
  streamPatch({});
});

async function settleMount() {
  await waitFor(() => expect(api.availability.getTimeSlots).toHaveBeenCalled());
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("moving the start by chat (#14344)", () => {
  it("takes a start past the old end, and moves the end with it", async () => {
    streamPatch({ startTime: "21:00" });
    render(<EditReservationDrawer {...props} />);
    await settleMount();
    fireEvent.click(toggle());
    await sendToChat("move it to 9pm");
    await waitFor(() => expect(field("startTime").value).toBe("21:00"));
    expect(field("endTime").value).toBe("22:30");
  });
});

describe("EditReservationDrawer with the chat off", () => {
  it("keeps the default drawer size and offers no chat input", async () => {
    render(<EditReservationDrawer {...props} />);
    await settleMount();
    expect(document.querySelector("[data-rialto-drawer]")).toHaveAttribute(
      "data-rialto-drawer",
      "right-default"
    );
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
  });

  it("shows no Fill with chat button when signed out", async () => {
    auth.isAuthenticated = false;
    render(<EditReservationDrawer {...props} />);
    await settleMount();
    expect(screen.queryByRole("button", { name: /fill with chat/i })).toBeNull();
  });
});

describe("EditReservationDrawer with the chat on", () => {
  it("widens the drawer only while the chat is on", async () => {
    render(<EditReservationDrawer {...props} />);
    await settleMount();
    fireEvent.click(toggle());
    expect(document.querySelector("[data-rialto-drawer]")).toHaveAttribute(
      "data-rialto-drawer",
      "right-wide"
    );
    fireEvent.click(toggle());
    expect(document.querySelector("[data-rialto-drawer]")).toHaveAttribute(
      "data-rialto-drawer",
      "right-default"
    );
  });

  it("puts the chat beside the form in two columns only while the chat is on", async () => {
    render(<EditReservationDrawer {...props} />);
    await settleMount();
    const body = screen.getByTestId("edit-reservation-drawer");
    expect(body.className).not.toContain("twoColumn");
    fireEvent.click(toggle());
    expect(body.className).toContain("twoColumn");
    fireEvent.click(toggle());
    expect(body.className).not.toContain("twoColumn");
  });

  it("fills and marks a valid patch", async () => {
    streamPatch({ startTime: "20:00", endTime: "21:30", notes: "Nut allergy" });
    render(<EditReservationDrawer {...props} />);
    fireEvent.click(toggle());
    await sendToChat("move it to 8 and note a nut allergy");

    expect(await screen.findByText("Filled 3 fields")).toBeVisible();
    expect(field("startTime")).toHaveValue("20:00");
    expect(field("endTime")).toHaveValue("21:30");
    expect(document.querySelector<HTMLTextAreaElement>("textarea[name=notes]")).toHaveValue(
      "Nut allergy"
    );
    for (const label of ["Start Time", "End Time", "Notes"]) {
      expect(screen.getByRole("group", { name: `${label}, filled from chat` })).toBeVisible();
    }
  });

  it("rejects an end before the start, leaves it unmarked and says so", async () => {
    streamPatch({ endTime: "18:00" });
    render(<EditReservationDrawer {...props} />);
    fireEvent.click(toggle());
    await sendToChat("end it at 6 pm");

    expect(
      await screen.findByText(/18:00 is not after the 19:00 start; nothing was changed/)
    ).toBeVisible();
    expect(field("endTime")).toHaveValue("20:30");
    expect(screen.queryByRole("group", { name: /filled from chat/ })).toBeNull();
  });

  it("sends a hand edit with the next turn and judges the patch against it", async () => {
    streamPatch({ endTime: "20:30" });
    render(<EditReservationDrawer {...props} />);
    fireEvent.click(toggle());
    fireEvent.change(field("startTime"), { target: { value: "20:00" } });
    fireEvent.change(field("endTime"), { target: { value: "21:00" } });
    await sendToChat("end at 8:30");
    const body = streamNDJSON.mock.calls[0]![0].body as { draft: Record<string, string> };
    expect(body.draft.startTime).toBe("20:00");
    expect(await screen.findByText("Filled 1 field")).toBeVisible();
    expect(field("endTime")).toHaveValue("20:30");
  });

  it("never saves: only the form-fill turn leaves the drawer until Save is pressed", async () => {
    streamPatch({ notes: "Nut allergy" });
    render(<EditReservationDrawer {...props} />);
    fireEvent.click(toggle());
    await sendToChat("note a nut allergy");
    await screen.findByText("Filled 1 field");
    expect(streamNDJSON.mock.calls.map(([request]) => request.url)).toEqual(["/api/gen/form-fill"]);
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0]![1]).toMatchObject({ notes: "Nut allergy" });
  });

  it("closes the chat on Escape inside it, and the drawer only on the second", async () => {
    render(<EditReservationDrawer {...props} />);
    fireEvent.click(toggle());
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Chat input" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
