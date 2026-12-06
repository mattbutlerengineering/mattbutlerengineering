import type { ReactElement } from "react";
import type { ResourceId } from "./registry.js";
import { ResourceChip } from "./ResourceChip.js";

/** The resource each chat write tool with a proposal card changes. */
const TOOL_RESOURCES: Readonly<Record<string, ResourceId>> = {
  create_reservation: "reservation",
  update_table_status: "table",
  add_to_waitlist: "waitlist",
  notify_waitlist_party: "waitlist",
  seat_waitlist_party: "waitlist",
  remove_from_waitlist: "waitlist",
};

/** The sticker on a chat proposal or resource card. */
export function chatResourceIcon({ toolName }: { toolName: string }): ReactElement | null {
  const resource = Object.hasOwn(TOOL_RESOURCES, toolName) ? TOOL_RESOURCES[toolName] : undefined;
  return resource ? <ResourceChip resource={resource} /> : null;
}
