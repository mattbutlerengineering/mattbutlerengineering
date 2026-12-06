import type { ReactElement } from "react";
import type { ResourceId } from "./registry.js";
import { ResourceChip } from "./ResourceChip.js";

/** The resource each chat write tool with a proposal card changes. */
const TOOL_RESOURCES: Readonly<Record<string, ResourceId>> = {
  create_reservation: "reservation",
  update_table_status: "table",
  add_guest: "guest",
  update_guest: "guest",
  add_guest_note: "guest",
  send_win_back: "guest",
  add_to_waitlist: "waitlist",
  notify_waitlist_party: "waitlist",
  seat_waitlist_party: "waitlist",
  remove_from_waitlist: "waitlist",
  set_regular_hours: "regularHours",
  set_special_hours: "specialHours",
  close_dates: "closure",
  close_repeating_days: "closure",
  reopen_closure: "closure",
};

/** The sticker on a chat proposal or resource card. */
export function chatResourceIcon({ toolName }: { toolName: string }): ReactElement | null {
  const resource = Object.hasOwn(TOOL_RESOURCES, toolName) ? TOOL_RESOURCES[toolName] : undefined;
  return resource ? <ResourceChip resource={resource} /> : null;
}
