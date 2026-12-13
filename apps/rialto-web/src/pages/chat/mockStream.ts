import type { ChatStreamFn } from "@mattbutlerengineering/rialto";

/**
 * Scripted NDJSON replies so the Chat & Agent demos run with no backend.
 * It speaks the same wire format as the host agent endpoint; see the Chat Panel page.
 */

const MAKE_RESERVATION = "make_reservation";

/** How long the demo server says a save can be undone. */
const UNDO_WINDOW_MS = 5 * 60_000;

function lastUserText(body: Record<string, unknown>): string {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i] as { role?: unknown; content?: unknown };
    if (message.role === "user" && typeof message.content === "string") return message.content;
  }
  return "";
}

const BOOKING_FIELDS = [
  { field: "guestName", kind: "text", label: "Guest", value: "Avery Chen" },
  { field: "partySize", kind: "partySize", label: "Party size", value: 4 },
  { field: "date", kind: "date", label: "Date", value: "2026-12-18" },
  { field: "time", kind: "time", label: "Time", value: "19:00" },
] as const;

const COVERS_FIELDS = [
  { field: "covers", kind: "number", label: "Covers booked", value: 112 },
  { field: "capacity", kind: "number", label: "Capacity", value: 140 },
  { field: "waitlist", kind: "number", label: "On waitlist", value: 6 },
] as const;

export const mockStream: ChatStreamFn = async function* mockStream(request) {
  const body = (request.body ?? {}) as Record<string, unknown>;

  if (body.actionConfirm) {
    yield { type: "tool_status", tool: MAKE_RESERVATION, status: "running" };
    yield {
      type: "tool_status",
      tool: MAKE_RESERVATION,
      status: "complete",
      undoableUntil: new Date(Date.now() + UNDO_WINDOW_MS).toISOString(),
    };
    yield { type: "text", content: "Booked. Avery Chen, party of 4, Friday at 7:00 PM." };
    return;
  }

  const text = lastUserText(body).toLowerCase();

  if (/\b(screen|this|open)\b/.test(text)) {
    yield {
      type: "text",
      content:
        typeof body.reservationId === "string"
          ? `I can see Reservation #${body.reservationId}, Friday at 7:00 PM.`
          : "I cannot see your screen. Tell me which reservation you mean.",
    };
    return;
  }

  if (/\b(book|reserve|table)\b/.test(text)) {
    yield { type: "text", content: "I drafted this booking. Check it, then confirm." };
    yield {
      type: "action_request",
      actionId: "demo-1",
      toolName: MAKE_RESERVATION,
      toolInput: { guestName: "Avery Chen", partySize: 4, date: "2026-12-18", time: "19:00" },
      fields: BOOKING_FIELDS,
    };
    return;
  }

  if (/\b(cover|covers|tonight|busy|capacity)\b/.test(text)) {
    yield { type: "tool_status", tool: "get_covers", status: "running" };
    yield { type: "tool_status", tool: "get_covers", status: "complete" };
    yield {
      type: "resource_card",
      cardId: "demo-covers",
      toolName: "get_covers",
      title: "Tonight's covers",
      fields: COVERS_FIELDS,
    };
    yield { type: "text", content: "You are at 80% of capacity with six parties waiting." };
    return;
  }

  yield {
    type: "text",
    content:
      "I can book tables, look up covers and guests, and draft changes for you to confirm. Try a starter below.",
  };
};
