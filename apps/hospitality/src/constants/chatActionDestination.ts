import { settingsPath } from "../components/settings/settings-sections.js";
import { availabilityPath } from "../components/availability/availability-address.js";

/**
 * The page that shows what a confirmed chat action just changed (#10895). The chat runs the
 * write; this says where the user should land to see it. Pure, and built only from the tool's
 * name and the input the user confirmed. The agent's tools name guests, menus and floor plans
 * rather than giving ids, so those resources land on their list page; a reservation id or a
 * calendar date, when the input has one, narrows the Timeline to it.
 *
 * Paths are router paths (the app's basename is added by the router). `null` means the tool has no
 * page of its own, so the chat stays where it is.
 */

const RECORD_ID = /^[\w-]{1,64}$/;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

function field(input: unknown, key: string): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

function withParams(path: string, params: Readonly<Record<string, string | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, value);
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

const TIMELINE = "/timeline";

/** A reservation the user can still see on the timeline, selected when its id is a real id. */
function reservationOnTimeline(input: unknown): string {
  const id = field(input, "reservationId");
  return withParams(TIMELINE, { selected: id && RECORD_ID.test(id) ? id : undefined });
}

function newReservationDay(input: unknown): string {
  const date = field(input, "date");
  return withParams(TIMELINE, { date: date && CALENDAR_DATE.test(date) ? date : undefined });
}

type Destination = (input: unknown) => string;

const to =
  (path: string): Destination =>
  () =>
    path;

const hub = to(availabilityPath({ view: "hub" }));
const closures = to(availabilityPath({ view: "closures" }));
const guests = to("/guests");
const waitlist = to("/waitlist");
const menus = to("/menus");

function regularHours(input: unknown): string {
  const service = field(input, "service");
  return availabilityPath({ view: "hours", ...(service ? { service } : {}) });
}

/** Guest emails are in Settings; everything else this tool changes is a booking rule. */
function venueSettings(input: unknown): string {
  const named = typeof input === "object" && input !== null ? Object.keys(input) : [];
  const onlyEmails = named.length > 0 && named.every((key) => key.endsWith("EmailEnabled"));
  return onlyEmails ? settingsPath("messages") : availabilityPath({ view: "bookingRules" });
}

const DESTINATIONS: Readonly<Record<string, Destination>> = {
  // Reservations and the floor. create_reservation and seat_walk_in are no longer offered to the
  // model (offer_form opens their forms, #12621); they stay only so a Confirm on a proposal made
  // before that change still lands on the right page.
  create_reservation: newReservationDay,
  modify_reservation: reservationOnTimeline,
  seat_reservation: reservationOnTimeline,
  mark_no_show: reservationOnTimeline,
  // A cancelled reservation leaves the timeline, so there is nothing to select.
  cancel_reservation: to(TIMELINE),
  seat_walk_in: to(TIMELINE),
  update_table_status: to(TIMELINE),
  approve_autopilot_move: to(TIMELINE),
  // Availability
  change_tonight_availability: hub,
  end_tonight_change: hub,
  undo_availability_change: hub,
  pause_online_booking: hub,
  resume_online_booking: hub,
  pause_tables: hub,
  resume_tables: hub,
  close_dates: closures,
  reopen_closure: closures,
  close_repeating_days: closures,
  set_special_hours: to(availabilityPath({ view: "specialDates" })),
  set_regular_hours: regularHours,
  activate_floor_plan: to(availabilityPath({ view: "floorPlans" })),
  // Guests, waitlist, menus, venue
  add_guest: guests,
  update_guest: guests,
  add_guest_note: guests,
  send_win_back: guests,
  send_recovery_reply: to("/guests?tab=recovery"),
  add_to_waitlist: waitlist,
  notify_waitlist_party: waitlist,
  seat_waitlist_party: waitlist,
  remove_from_waitlist: waitlist,
  set_menu_item_availability: menus,
  update_menu_item: menus,
  create_menu: menus,
  reorder_menu_sections: menus,
  reorder_menu_items: menus,
  update_venue_settings: venueSettings,
  update_venue_profile: to(settingsPath("venue")),
};

export function chatActionDestination(toolName: string, toolInput: unknown): string | null {
  return Object.hasOwn(DESTINATIONS, toolName) ? DESTINATIONS[toolName]!(toolInput) : null;
}
