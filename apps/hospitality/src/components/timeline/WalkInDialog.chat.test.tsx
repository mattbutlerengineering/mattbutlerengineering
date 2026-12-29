import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ChatStreamRequest } from "@mattbutlerengineering/rialto";
import type { Guest, Table } from "@mbe/types";
import { openFormOffer } from "../form-chat/form-offer.js";
import { WalkInDialog } from "./WalkInDialog.js";

const ANA = { id: "g-ana", name: "Ana Garcia", visitCount: 12 } as unknown as Guest;

const auth = { isAuthenticated: true, accessToken: "tok" };
vi.mock("../../hooks/useGuestUsualTable.js", () => ({ useGuestUsualTable: () => null }));
vi.mock("@mbe/auth/react", () => ({ useAuth: () => auth }));
vi.mock("@mbe/sentry/react", () => ({ reportHandledError: vi.fn() }));

const streamNDJSON = vi.fn<(request: ChatStreamRequest) => AsyncIterable<unknown>>();
vi.mock("@mbe/api-client/streaming", () => ({
  streamNDJSON: (request: ChatStreamRequest) => streamNDJSON(request),
}));

// The only API surface the chat may touch while filling: one read.
const getGuest = vi.fn(async () => ANA);
vi.mock("../../hooks/useApiClient.js", () => ({
  useApiClient: () => ({ guests: { get: getGuest } }),
}));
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

window.HTMLElement.prototype.scrollIntoView = vi.fn();

const table = (id: string, name: string, capacity: number) =>
  ({
    id,
    name,
    capacity,
    minCovers: 1,
    maxCovers: capacity,
    isActive: true,
    status: "AVAILABLE",
    venueId: "venue-1",
  }) as unknown as Table;

// Nothing seats 8.
const TABLES = [table("t2", "Two top", 2), table("t4", "Table 4", 4), table("t6", "Round 6", 6)];

const onConfirm = vi.fn().mockResolvedValue(undefined);
const onClose = vi.fn();
const props = { tables: TABLES, venueId: "venue-1", onConfirm, onClose };

const toggle = () => screen.getByRole("button", { name: /fill with chat/i });
const seatNow = () => screen.getByRole("button", { name: "Seat now" });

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
    yield { type: "form_patch", patch: { form: "walkIn", data } };
    yield { type: "text", content: text };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.isAuthenticated = true;
  streamPatch({});
});

describe("WalkInDialog with the chat off", () => {
  it("renders no chat panel while the chat is off", () => {
    render(<WalkInDialog {...props} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
  });

  it("shows no Fill with chat button when signed out", () => {
    auth.isAuthenticated = false;
    render(<WalkInDialog {...props} />);
    expect(screen.queryByRole("button", { name: /fill with chat/i })).toBeNull();
  });
});

describe("WalkInDialog with the chat on", () => {
  it("shows the chat panel only while the chat is on", () => {
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    expect(screen.getByRole("textbox", { name: "Chat input" })).toBeInTheDocument();
    fireEvent.click(toggle());
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
  });

  it("scenario 3: party of 8 fills no table, then 'make it 6' returns a marked table and Seat now", async () => {
    streamPatch({ partySize: "8" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("party of 8, no name");

    expect(await screen.findByText("Filled 1 field")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "8" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("group", { name: "Party size, filled from chat" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing free for a party of 8/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /table/i })).toBeNull();
    expect(screen.queryByRole("group", { name: /^Table, filled from chat/ })).toBeNull();
    expect(seatNow()).toBeDisabled();

    streamPatch({ partySize: "6" });
    await sendToChat("make it 6");
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent("Round 6")
    );
    expect(screen.getByRole("group", { name: "Table, filled from chat" })).toBeInTheDocument();
    expect(seatNow()).toBeEnabled();
  });

  it("party of 12 fills the party size even though no preset button offers it (#11031-party-size)", async () => {
    streamPatch({ partySize: "12" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("party of 12");

    expect(await screen.findByText("Filled 1 field")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Party size, filled from chat" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing free for a party of 12/)).toBeInTheDocument();
    for (const size of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(screen.getByRole("button", { name: String(size) })).toHaveAttribute(
        "aria-pressed",
        "false"
      );
    }
  });

  it("rejects a party of zero, applying nothing", async () => {
    streamPatch({ partySize: "0" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("party of zero");
    expect(await screen.findByText(/positive whole number/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("group", { name: /filled from chat/ })).toBeNull();
  });

  it("rejects a table no free table matches, leaving the table as it was", async () => {
    streamPatch({ partySize: "4", tableId: "t2" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("four at the two top");
    expect(await screen.findByText(/not free for a party of 4/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2" })).toHaveAttribute("aria-pressed", "true");
  });

  it("fills a guest through the dialog's own pick, then Clear still works", async () => {
    streamPatch({ guestId: "g-ana", partySize: "4" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("four for Ana");
    await waitFor(() =>
      expect(document.querySelector<HTMLInputElement>('input[name="guestName"]')).toHaveValue(
        "Ana Garcia"
      )
    );
    expect(getGuest).toHaveBeenCalledWith("g-ana");
    // Party size, the guest, and the table the dialog re-picked for the new party.
    expect(await screen.findByText("Filled 3 fields")).toBeInTheDocument();
  });

  it("never saves: only reads leave the dialog until Seat now is pressed", async () => {
    streamPatch({ partySize: "4", guestId: "g-ana" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("four for Ana");
    await screen.findByText("Filled 3 fields");
    expect(streamNDJSON.mock.calls.map(([request]) => request.url)).toEqual(["/api/gen/form-fill"]);
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(seatNow());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0]![0]).toMatchObject({
      partySize: 4,
      tableId: "t4",
      guestId: "g-ana",
    });
  });

  it("closes the chat on Escape inside it, and the dialog only on the second", async () => {
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Chat input" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe("WalkInDialog opened from a chat form offer (#12620)", () => {
  it("applies the offered party size on open, marks it and seats nothing", async () => {
    openFormOffer({ id: "walkIn", data: { partySize: "6" } }, vi.fn());
    render(<WalkInDialog {...props} />);

    expect(await screen.findByText("Filled 2 fields")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "6" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("group", { name: "Party size, filled from chat" })).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(streamNDJSON).not.toHaveBeenCalled();
  });
});
