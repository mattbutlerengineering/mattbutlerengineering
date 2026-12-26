import type { ReactElement } from "react";
import { StickerPeel } from "@mattbutlerengineering/rialto";
import type { ResourceId } from "./registry.js";
import { ResourceChip } from "./ResourceChip.js";

/** The resource each chat write tool with a proposal card changes, and each read tool with a resource card shows. */
const TOOL_RESOURCES: Readonly<Record<string, ResourceId>> = {
  create_reservation: "reservation",
  update_table_status: "table",
  modify_reservation: "reservation",
  cancel_reservation: "reservation",
  seat_reservation: "reservation",
  mark_no_show: "reservation",
  seat_walk_in: "reservation",
  approve_autopilot_move: "table",
  lookup_reservation: "reservation",
  list_today_reservations: "reservation",
  get_table_status: "table",
  add_guest: "guest",
  update_guest: "guest",
  add_guest_note: "guest",
  send_win_back: "guest",
  send_recovery_reply: "guest",
  search_guests: "guest",
  list_lapsing_guests: "guest",
  get_deposit_status: "deposit",
  add_to_waitlist: "waitlist",
  list_waitlist: "waitlist",
  notify_waitlist_party: "waitlist",
  seat_waitlist_party: "waitlist",
  remove_from_waitlist: "waitlist",
  set_regular_hours: "regularHours",
  set_special_hours: "specialHours",
  close_dates: "closure",
  close_repeating_days: "closure",
  reopen_closure: "closure",
  list_tonight_changes: "availability",
  change_tonight_availability: "availability",
  end_tonight_change: "availability",
  undo_availability_change: "availability",
  pause_online_booking: "bookingWidget",
  resume_online_booking: "bookingWidget",
  pause_tables: "table",
  resume_tables: "table",
  update_venue_settings: "venue",
  update_venue_profile: "venue",
  activate_floor_plan: "floorPlan",
  get_venue_settings: "venue",
  list_floor_plans: "floorPlan",
};

/** The sticker on a chat proposal or resource card. */
export function chatResourceIcon({ toolName }: { toolName: string }): ReactElement | null {
  const resource = Object.hasOwn(TOOL_RESOURCES, toolName) ? TOOL_RESOURCES[toolName] : undefined;
  return resource ? (
    <StickerPeel>
      <ResourceChip resource={resource} />
    </StickerPeel>
  ) : null;
}
