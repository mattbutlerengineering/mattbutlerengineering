import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ChatStreamRequest } from "@mattbutlerengineering/rialto";
import type { Guest, Table } from "@mbe/types";
import { WalkInDialog } from "./WalkInDialog.js";

const here = dirname(fileURLToPath(import.meta.url));

const ANA = { id: "g-ana", name: "Ana Garcia", visitCount: 12 } as unknown as Guest;

const auth = { isAuthenticated: true, accessToken: "tok" };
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
  it("renders today's single-column dialog: no modifier class, today's width rule", () => {
    render(<WalkInDialog {...props} />);
    expect(screen.getByRole("dialog").className).toBe("dialog");
    const css = readFileSync(join(here, "WalkInDialog.module.css"), "utf8");
    expect(/\.dialog \{[^}]*\}/.exec(css)?.[0]).toContain("max-inline-size: 28rem;");
    expect(screen.queryByRole("textbox", { name: "Chat input" })).toBeNull();
  });

  it("shows no Fill with chat button when signed out", () => {
    auth.isAuthenticated = false;
    render(<WalkInDialog {...props} />);
    expect(screen.queryByRole("button", { name: /fill with chat/i })).toBeNull();
  });
});

describe("WalkInDialog with the chat on", () => {
  it("widens into two columns only while the chat is on", () => {
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    expect(screen.getByRole("dialog").className).toContain("dialogWithChat");
    const css = readFileSync(join(here, "WalkInDialog.module.css"), "utf8");
    expect(css).toMatch(/\.dialogWithChat \{[^}]*grid-template-columns/);
    fireEvent.click(toggle());
    expect(screen.getByRole("dialog").className).toBe("dialog");
  });

  it("scenario 3: party of 8 fills no table, then 'make it 6' returns a marked table and Seat now", async () => {
    streamPatch({ partySize: "8" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("party of 8, no name");

    expect(await screen.findByText("Filled 1 field")).toBeVisible();
    expect(screen.getByRole("button", { name: "8" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("group", { name: "Party size, filled from chat" })).toBeVisible();
    expect(screen.getByText(/Nothing free for a party of 8/)).toBeVisible();
    expect(screen.queryByRole("combobox", { name: /table/i })).toBeNull();
    expect(screen.queryByRole("group", { name: /^Table, filled from chat/ })).toBeNull();
    expect(seatNow()).toBeDisabled();

    streamPatch({ partySize: "6" });
    await sendToChat("make it 6");
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: /table/i })).toHaveTextContent("Round 6")
    );
    expect(screen.getByRole("group", { name: "Table, filled from chat" })).toBeVisible();
    expect(seatNow()).toBeEnabled();
  });

  it("party of 12 fills nothing and the chat says walk-ins hold at most 8", async () => {
    streamPatch({ partySize: "12" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("party of 12");
    expect(await screen.findByText(/Walk-ins hold at most 8/)).toBeVisible();
    expect(screen.getByRole("button", { name: "2" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("group", { name: /filled from chat/ })).toBeNull();
  });

  it("rejects a table no free table matches, leaving the table as it was", async () => {
    streamPatch({ partySize: "4", tableId: "t2" });
    render(<WalkInDialog {...props} />);
    fireEvent.click(toggle());
    await sendToChat("four at the two top");
    expect(await screen.findByText(/not free for a party of 4/)).toBeVisible();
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
    expect(await screen.findByText("Filled 3 fields")).toBeVisible();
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
