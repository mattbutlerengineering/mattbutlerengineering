/** The 5 operational task categories with per-task chat autonomy controls (#12056). */
export const AUTONOMY_TASK_TYPES = [
  "reservations",
  "availability",
  "menus",
  "guests",
  "settings",
] as const;

export type AutonomyTaskType = (typeof AUTONOMY_TASK_TYPES)[number];

/** Live v1 autonomy tiers (#12056). Default is `confirm`. */
export const AUTONOMY_LIVE_LEVELS = ["observe", "propose", "confirm"] as const;
export type AutonomyLiveLevel = (typeof AUTONOMY_LIVE_LEVELS)[number];

/** Full tier vocabulary including deferred `autonomous` (rejected 422 in v1). */
export const AUTONOMY_ALL_LEVELS = [...AUTONOMY_LIVE_LEVELS, "autonomous"] as const;

export type AutonomySettingsMap = Readonly<Record<AutonomyTaskType, AutonomyLiveLevel>>;

/**
 * Classification from every chat write tool to its autonomy category.
 * Exhaustiveness against GEN_WRITE_TOOL_NAMES is pinned by agent-autonomy-policy.test.ts.
 */
export const WRITE_TOOL_TASK_TYPE: Readonly<Record<string, AutonomyTaskType>> = {
  // Reservations, tables, waitlist, floor-plan seating
  create_reservation: "reservations",
  modify_reservation: "reservations",
  cancel_reservation: "reservations",
  seat_walk_in: "reservations",
  update_table_status: "reservations",
  seat_reservation: "reservations",
  mark_no_show: "reservations",
  approve_autopilot_move: "reservations",
  add_to_waitlist: "reservations",
  notify_waitlist_party: "reservations",
  seat_waitlist_party: "reservations",
  remove_from_waitlist: "reservations",
  activate_floor_plan: "reservations",
  // Availability, closures, schedules, pauses
  change_tonight_availability: "availability",
  end_tonight_change: "availability",
  undo_availability_change: "availability",
  close_dates: "availability",
  set_special_hours: "availability",
  reopen_closure: "availability",
  close_repeating_days: "availability",
  set_regular_hours: "availability",
  pause_online_booking: "availability",
  resume_online_booking: "availability",
  pause_tables: "availability",
  resume_tables: "availability",
  // Menus
  set_menu_item_availability: "menus",
  update_menu_item: "menus",
  create_menu: "menus",
  reorder_menu_sections: "menus",
  reorder_menu_items: "menus",
  // Guests
  add_guest: "guests",
  update_guest: "guests",
  add_guest_note: "guests",
  send_win_back: "guests",
  send_recovery_reply: "guests",
  // Venue settings & profile
  update_venue_settings: "settings",
  update_venue_profile: "settings",
};

/** High-risk irreversible or guest-facing tools that can never be autonomous. */
export const NEVER_AUTONOMOUS_TOOLS: ReadonlySet<string> = new Set([
  "cancel_reservation",
  "mark_no_show",
  "send_win_back",
  "close_dates",
  "close_repeating_days",
  "update_venue_settings",
  "update_venue_profile",
  "send_recovery_reply",
]);

export function defaultAutonomySettings(): AutonomySettingsMap {
  return {
    reservations: "confirm",
    availability: "confirm",
    menus: "confirm",
    guests: "confirm",
    settings: "confirm",
  };
}

function taskTypeForWriteTool(toolName: string): AutonomyTaskType | undefined {
  return (WRITE_TOOL_TASK_TYPE as Readonly<Record<string, AutonomyTaskType | undefined>>)[toolName];
}

/**
 * Fail-closed check: a write tool may only propose/execute via the confirmation gate when
 * its task category is set to `"confirm"`. Unknown tools fail closed.
 */
export function isWriteToolAllowed(toolName: string, settings?: AutonomySettingsMap): boolean {
  if (!settings) return true;
  const taskType = taskTypeForWriteTool(toolName);
  if (!taskType) return false;
  return settings[taskType] === "confirm";
}

/**
 * Prompt instructions for non-default autonomy tiers. Returns `[]` when every category
 * is `"confirm"`, adding zero tokens to the default chat request budget (#12056).
 */
export function autonomyPromptLines(settings?: AutonomySettingsMap): string[] {
  if (!settings) return [];
  const observe = AUTONOMY_TASK_TYPES.filter((t) => settings[t] === "observe");
  const propose = AUTONOMY_TASK_TYPES.filter((t) => settings[t] === "propose");
  const lines: string[] = [];
  if (observe.length > 0) {
    lines.push(
      `OVERRIDE — Autonomy policy: Observe only for ${observe.join(", ")}. When the user asks to make, cancel, modify, or apply a change in these categories, do not call a write tool or load_tools for that change. You may use read tools to name the exact record or change, or to answer the rest of the request. Then say in plain text that Observe mode blocks this change and staff must do it directly in the dashboard.`
    );
  }
  if (propose.length > 0) {
    lines.push(
      `OVERRIDE — Autonomy policy: Propose only for ${propose.join(", ")}. Write tools for these are intentionally disabled by policy (not missing): NEVER call one, and NEVER call load_tools for a change in these categories. You CANNOT make the change, so never say it is done. When the request already says what to change (such as pausing online booking tonight), DO NOT call any tool for that change (no load_tools, no list_tonight_changes). Only when you must look something up to name the exact change (such as which booking), use a read tool. This limit covers the blocked change only: still call the read tools the rest of the message needs. Reply in plain text that you have not made the change, and recommend that staff apply that exact change themselves.`
    );
  }
  return lines;
}
