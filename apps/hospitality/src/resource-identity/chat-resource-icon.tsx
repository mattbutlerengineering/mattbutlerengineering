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
};

/** The sticker on a chat proposal or resource card. */
export function chatResourceIcon({ toolName }: { toolName: string }): ReactElement | null {
  const resource = Object.hasOwn(TOOL_RESOURCES, toolName) ? TOOL_RESOURCES[toolName] : undefined;
  return resource ? <ResourceChip resource={resource} /> : null;
}
