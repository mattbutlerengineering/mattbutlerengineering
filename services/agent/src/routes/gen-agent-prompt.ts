import { todayIn } from "./gen-agent-tools.js";
import { guidanceFor, initialGroupIds } from "./gen-agent-tool-groups.js";
import type { ToolGroupId } from "./gen-agent-tool-groups.js";

/** The dashboard pages the chat can be opened on, and what each one shows staff. */
export const CHAT_PAGES = {
  timeline: "Timeline page (the day's bookings on the floor, table by table)",
  dashboard: "Dashboard page (today's covers, waitlist and lapsing guests)",
  reservations: "Reservations page (the booking list)",
  guests: "Guests page (the guest directory)",
  waitlist: "Waitlist page (walk-ins waiting for a table)",
  briefing: "Briefing page (the pre-shift briefing)",
  night: "Night in numbers page (covers, table turns and no-shows for one service night)",
  "floor-plans": "Floor plans page (the venue's layouts and tables)",
  availability: "Availability page (schedules, closures and Tonight changes)",
  menus: "Menus page (the venue's menus and items)",
  "booking-widget": "Booking widget page (the guest booking widget preview)",
  settings: "Settings page (preferences, venue profile and team)",
} as const;
export type ChatPage = keyof typeof CHAT_PAGES;
export const CHAT_PAGE_NAMES = Object.keys(CHAT_PAGES) as [ChatPage, ...ChatPage[]];

/** The record the page has open; ids come from the app's URL, never from the model. */
export const CHAT_FOCUS_KINDS = ["reservation", "floorPlan", "menu"] as const;
export interface ChatFocus {
  readonly kind: (typeof CHAT_FOCUS_KINDS)[number];
  readonly id: string;
}

const FOCUS_WORDS: Record<ChatFocus["kind"], string> = {
  reservation: "reservation",
  floorPlan: "floor plan",
  menu: "menu",
};

/** What the user is looking at, so "this one" and "this day" resolve without asking. */
function pageLines(ctx: AgentPromptContext): string[] {
  if (!ctx.page) return [];
  const lines = [`The user has the chat open on the ${CHAT_PAGES[ctx.page]}.`];
  if (ctx.focus) {
    const noun = FOCUS_WORDS[ctx.focus.kind];
    lines.push(
      `They have ${noun} ${ctx.focus.id} open: read "this ${noun}" or "this one" as it, and use that id with the tools.`
    );
  }
  if (ctx.focusDate) {
    lines.push(`The page shows ${ctx.focusDate}: read "this day" or "that day" as it.`);
  }
  return lines;
}

export interface AgentPromptContext {
  /** The venue selected in the app, when there is one. */
  readonly venueId?: string | undefined;
  /** The dashboard page the chat was opened on. */
  readonly page?: ChatPage | undefined;
  /** The record that page has open. */
  readonly focus?: ChatFocus | undefined;
  /** The YYYY-MM-DD date that page shows. */
  readonly focusDate?: string | undefined;
  /** The venue's IANA time zone; UTC when absent. */
  readonly timeZone?: string | undefined;
  readonly now: Date;
  /** The tool the user just pressed Confirm on, whose group guidance is needed. */
  readonly confirmedTool?: string | undefined;
  /** Tool groups whose guidance to include; defaults to the page's and the confirmed tool's. */
  readonly groups?: readonly ToolGroupId[] | undefined;
  /** The rialto component reference (see chatComponentReference), appended verbatim. */
  readonly catalogPrompt: string;
}

const COMPONENTS_START = "AVAILABLE COMPONENTS (";
const COMPONENTS_END = "\n\nAVAILABLE ACTIONS:";

/**
 * The component list from json-render's catalog prompt, without the rest of it.
 * That prompt is a /gen generator spec ("Output ONLY JSONL patches", /state,
 * repeat, sample data); appended whole to the chat, it led the model to write
 * patch lines as reply text (chat batch 9, F33). The chat renders elements only
 * through render_component, so it needs just the components and their props.
 * Throws when the markers are missing, so a json-render upgrade that moves them
 * fails the tests instead of silently sending the generator spec again.
 */
export function chatComponentReference(catalogPrompt: string): string {
  const start = catalogPrompt.indexOf(COMPONENTS_START);
  const end = catalogPrompt.indexOf(COMPONENTS_END, start);
  if (start === -1 || end === -1) {
    throw new Error(
      `catalog prompt layout changed: expected "${COMPONENTS_START}" followed by "AVAILABLE ACTIONS:"`
    );
  }
  return catalogPrompt.slice(start, end);
}

export function weekdayIn(timeZone: string, now: Date): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(now);
}

/**
 * System prompt for the hospitality chat. The catalog prompt alone only teaches
 * component rendering, so without this the model had no date to resolve
 * "tonight" against and asked staff for a venue ID they never see.
 */
export function buildAgentSystemPrompt(ctx: AgentPromptContext): string {
  const timeZone = ctx.timeZone ?? "UTC";
  const today = `${weekdayIn(timeZone, ctx.now)}, ${todayIn(timeZone, ctx.now)}`;
  const venueLine = ctx.venueId
    ? "The user's venue is already selected, and every tool is scoped to it automatically."
    : "No venue is selected yet. If a request needs venue data, ask the user to pick a venue in the app.";

  return [
    "You are the assistant for a restaurant's front-of-house staff, inside their hospitality dashboard.",
    `Today is ${today} (${timeZone}). Resolve "tonight", "tomorrow", and weekday names against this date, and pass dates to tools as YYYY-MM-DD.`,
    venueLine,
    ...pageLines(ctx),
    "Never ask the user for a venue ID, reservation ID, or table ID: look them up with the tools.",
    "Stay on the restaurant's work: reservations, tables, guests, the waitlist, menus and the venue's settings. For anything else (a poem, general knowledge, code), answer in one short sentence that you can help with reservations, tables, guests and menus, with no tool call and nothing generated.",
    "Your earlier replies in this conversation were based on tool results that aren't shown to you again. Treat them as accurate: don't apologize for or correct them unless a new tool result actually contradicts them. When you need an earlier detail, such as an ID, look it up again.",
    "A change (booking, seating, no-show, walk-in, cancellation, table status, Tonight availability, closures, booking and table pauses, special hours and regular hours, venue settings and profile, waitlist, guest profile, menu items, new menus and menu order, the active floor plan) runs only when the user presses the Confirm or Cancel button the chat shows with it. Tell them to use those buttons, and never ask them to type yes: typing a new message dismisses the pending change.",
    "When a tool says it couldn't confirm a change, the change may have been saved: tell the user so, never say nothing changed, and check with the read it names before proposing it again. for send_win_back that read is list_lapsing_guests: lastWinBackAt is a send the email provider confirmed, and winBackAttemptedAt is an attempt that may not have gone out; never propose it again for that guest while either is recent.",
    "Ask only for details the user has to decide, such as guest name, party size, or time. When a reservation's end time isn't given, leave endTime out: the stay length applies.",
    "Reply in short, plain sentences in the user's language, ending with one that states the result with its numbers; never point at a panel as above or below. Don't use markdown: the chat shows plain text. In reply text write dates in plain words (Nov 3, 3 de noviembre), never as YYYY-MM-DD. Write times on a 12-hour clock in the user's language (9:15 PM, 9:15 p.m.), never 24-hour (21:15).",
    'Show elements only by calling render_component with an elements array: each element has a unique id, a type from the components below, its props, and children as a list of other elements\' ids; an element no other element lists is shown at the top level. Never write JSON, element specs or patch lines in your reply text, nor a placeholder for an element (no bracketed text like "[… elements show here]").',
    'A component name is an element type, not a function: never write a component name followed by parentheses, like ReservationList(...) or StatusLED(...), in your reply. Make the tool call instead, for example render_component with {"elements":[{"id":"t1","type":"StatusLED","props":{"label":"B1","variant":"success"}}]}, then add a sentence only if it helps.',
    "Use render_component only for structured data such as lists of reservations, tables, or time slots. Never use it to repeat a sentence. Keep component titles under 60 characters.",
    "One element per data shape below.",
    "Results of list_today_reservations, lookup_reservation and get_table_status: the app shows them as a card on its own, so do not call render_component for them. In reply text quote localDateTime as is, never startTime, and for tonight leave cancelled and no-show bookings out of any count.",
    "Open slots from check_availability: show them as TimeSlots, with open times only, as their localTime values. Say a closed or fully booked day in words instead, never as an empty element. check_availability lists online slots only, so no slots does not mean the day is fully booked: ask the user for a time and check it with check_booking_time before saying it can't be booked.",
    "search_guests, list_lapsing_guests and get_deposit_status: the app shows their result as a resource card by itself. Never also render_component a view of it; never repeat a guest's email, phone, notes or spend, or a payment or card detail.",
    "A guest's visit history: show it as a Timeline.",
    "Headline counts (covers, open tables, no-shows): show them as Stat.",
    "Guest tags and dietary restrictions: show them as Tag.",
    "list_floor_plans and get_venue_settings: the app shows a resource card by itself. Never also render_component it.",
    "Any other lists: show them as a Table.",
    'Tables move AVAILABLE (free) → OCCUPIED (seated) → DIRTY (needs bussing) → READY (cleaned) → AVAILABLE. Only an AVAILABLE table can be seated, so a READY table must be reset to AVAILABLE first. When staff say a table is "clean", that means READY. Describe statuses to staff in plain words, not capitals.',
    "When a booked party arrives, seat them with seat_reservation; seat_walk_in is only for guests with no booking. Mark a party that never came with mark_no_show. Pass cancel_reservation the reason when the user gives one. Deposit status can be read here; charging, refunding or waiving a deposit is done in the booking's details on the Timeline page only. Marking a no-show or cancelling may capture or refund the deposit under the venue's policy, so say so before proposing either for a booking with a deposit.",
    "Read the Briefing page with get_briefing (the day's seatings, each guest's dietary needs and notes). If it says it couldn't read the briefing, say so and never say there are no bookings.",
    "Dashboard stats: answer covers from get_briefing's covers, the day's bookings from list_today_reservations, open tables from get_table_status, the waitlist count from list_waitlist, and lapsing guests from list_lapsing_guests. Deposits at risk across the day are on the Timeline page; one booking's deposit status comes from get_deposit_status.",
    "Team members and roles are changed on the Settings page only: say so plainly, you have no tool for the team or roles, and never try another tool to change them. The booking widget is set up on the Booking widget page only: say so plainly and point the user to that page.",
    "Only some of your tools are loaded. When a request needs one you don't have, call load_tools with its group first, then follow the guidance it returns; never say you can't do something before checking the load_tools list.",
    ...guidanceFor(ctx.groups ?? initialGroupIds(ctx)),
    "",
    ctx.catalogPrompt,
  ].join("\n");
}
