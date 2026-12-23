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

const CHANGE_FIELDS = [
  { field: "guestName", kind: "text", label: "Guest", value: "Avery Chen" },
  { field: "partySize", kind: "partySize", label: "Party size", value: 6, previous: 4 },
  { field: "date", kind: "date", label: "Date", value: "2026-12-18" },
  { field: "time", kind: "time", label: "Time", value: "20:00", previous: "19:00" },
] as const;

const BOOKING_DEFAULTS = {
  guestName: "Avery Chen",
  partySize: 4,
  date: "2026-12-18",
  time: "19:00",
} as const;

const CHANGE_DEFAULTS = {
  guestName: "Avery Chen",
  partySize: 6,
  date: "2026-12-18",
  time: "20:00",
} as const;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function weekdayOf(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  );
}

function clockOf(hhmm: string): string {
  const match = /^(\d{2}):(\d{2})/.exec(hhmm);
  if (!match) return hhmm;
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(1970, 0, 1, Number(match[1]), Number(match[2]))));
}

/** Confirmation copy from the values Confirm actually sent, not the original draft. */
function confirmationReply(actionId: unknown, toolInput: unknown): string {
  const isChange = actionId === "demo-2";
  const defaults = isChange ? CHANGE_DEFAULTS : BOOKING_DEFAULTS;
  const input = { ...defaults, ...asRecord(toolInput) };
  const guest = String(input.guestName ?? defaults.guestName);
  const party = Number(input.partySize);
  const partySize = Number.isFinite(party) ? party : defaults.partySize;
  const date = String(input.date ?? defaults.date);
  const time = String(input.time ?? defaults.time);
  const lead = isChange ? "Changed." : "Booked.";
  return `${lead} ${guest}, party of ${partySize}, ${weekdayOf(date)} at ${clockOf(time)}.`;
}

const GUEST_SOURCES = [
  { id: "res-42", label: "Reservation for Avery Chen", href: "/reservations/42" },
  { id: "note-7", label: "Guest note from Avery Chen" },
] as const;

const PLAN_TOOLS = ["find_bookings", "move_bookings", "notify_guests"] as const;

const PLAN_STEPS = [
  { id: "find", label: "Find tonight's 7:00 PM bookings" },
  { id: "move", label: "Move them to 8:00 PM" },
  { id: "notify", label: "Tell the three guests by text" },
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
    const confirmed = body.actionConfirm as { actionId?: unknown; toolInput?: unknown };
    yield {
      type: "text",
      content: confirmationReply(confirmed.actionId, confirmed.toolInput),
    };
    yield { type: "suggestions", items: ["Email Avery the details", "Hold table 12 for them"] };
    return;
  }

  const text = lastUserText(body).toLowerCase();

  if (/\bwaitlist\b/.test(text)) {
    yield { type: "text", content: "Six parties are waiting. The longest has waited 25 minutes." };
    return;
  }

  if (/go ahead with the plan/.test(text)) {
    for (const tool of PLAN_TOOLS) {
      yield { type: "tool_status", tool, status: "running" };
      yield { type: "tool_status", tool, status: "complete" };
    }
    yield { type: "text", content: "Done. Three bookings moved to 8:00 PM and the guests told." };
    return;
  }

  if (/cancel the plan/.test(text)) {
    yield { type: "text", content: "Plan cancelled. Nothing was changed." };
    return;
  }

  if (/\bmove\b/.test(text)) {
    yield { type: "text", content: "Here is what I would do. Check the steps, then proceed." };
    yield { type: "plan", planId: "demo-plan", steps: PLAN_STEPS };
    return;
  }

  if (/\b(change|update)\b/.test(text)) {
    yield { type: "text", content: "I drafted the change. The old values are struck through." };
    yield {
      type: "action_request",
      actionId: "demo-2",
      toolName: MAKE_RESERVATION,
      toolInput: { guestName: "Avery Chen", partySize: 6, date: "2026-12-18", time: "20:00" },
      fields: CHANGE_FIELDS,
    };
    return;
  }

  if (/\b(ask me|clarify)\b/.test(text)) {
    yield { type: "text", content: "One thing before I book." };
    yield {
      type: "question",
      id: "service",
      prompt: "Which service is this for?",
      options: [
        { value: "lunch", label: "Lunch" },
        { value: "dinner", label: "Dinner" },
      ],
      allowOther: true,
    };
    return;
  }

  if (/\b(who is avery|sources?|cite)\b/.test(text)) {
    yield {
      type: "text",
      content:
        "Avery Chen is booked for four on Friday at 7:00 PM.[^1] Avery is allergic to nuts.[^2]",
    };
    yield { type: "sources", sources: GUEST_SOURCES };
    return;
  }

  if (/^(lunch|dinner)$/.test(text.trim())) {
    yield { type: "text", content: `Got it, ${text.trim()}. Ask me to book when you are ready.` };
    return;
  }

  if (/\b(book|reserve)\b/.test(text)) {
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

  if (/\bscreen\b/.test(text)) {
    yield {
      type: "text",
      content:
        typeof body.reservationId === "string"
          ? `I can see Reservation #${body.reservationId}, Friday at 7:00 PM.`
          : "I cannot see your screen. Tell me which reservation you mean.",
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
    yield {
      type: "suggestions",
      items: ["Book a table for 4 tonight at 7", "Who is on the waitlist?"],
    };
    return;
  }

  yield {
    type: "text",
    content:
      "I can book tables, look up covers and guests, and draft changes for you to confirm. Try a starter below.",
  };
};
