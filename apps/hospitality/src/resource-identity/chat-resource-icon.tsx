import type { ReactElement } from "react";
import type { ResourceId } from "./registry.js";
import { ResourceChip } from "./ResourceChip.js";

/** The resource each chat write tool with a proposal card changes. */
const TOOL_RESOURCES: Readonly<Record<string, ResourceId>> = {
  create_reservation: "reservation",
  update_table_status: "table",
  modify_reservation: "reservation",
  cancel_reservation: "reservation",
  seat_reservation: "reservation",
  mark_no_show: "reservation",
  seat_walk_in: "reservation",
  approve_autopilot_move: "table",
  add_to_waitlist: "waitlist",
  notify_waitlist_party: "waitlist",
  seat_waitlist_party: "waitlist",
  remove_from_waitlist: "waitlist",
  set_regular_hours: "regularHours",
  set_special_hours: "specialHours",
  close_dates: "closure",
  close_repeating_days: "closure",
  reopen_closure: "closure",
  change_tonight_availability: "availability",
  end_tonight_change: "availability",
  undo_availability_change: "availability",
  pause_online_booking: "bookingWidget",
  resume_online_booking: "bookingWidget",
  pause_tables: "table",
  resume_tables: "table",
};

/** The sticker on a chat proposal or resource card. */
export function chatResourceIcon({ toolName }: { toolName: string }): ReactElement | null {
  const resource = Object.hasOwn(TOOL_RESOURCES, toolName) ? TOOL_RESOURCES[toolName] : undefined;
  return resource ? <ResourceChip resource={resource} /> : null;
}
