// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { chatActionDestination } from "./chatActionDestination.js";

describe("chatActionDestination", () => {
  it("opens the reservation a confirmed change touched on the timeline", () => {
    expect(chatActionDestination("modify_reservation", { reservationId: "res_1" })).toBe(
      "/timeline?selected=res_1"
    );
    expect(chatActionDestination("seat_reservation", { reservationId: "res_2" })).toBe(
      "/timeline?selected=res_2"
    );
    expect(chatActionDestination("mark_no_show", { reservationId: "res_3" })).toBe(
      "/timeline?selected=res_3"
    );
  });

  it("shows the day of a new reservation on the timeline", () => {
    expect(chatActionDestination("create_reservation", { date: "2026-12-05" })).toBe(
      "/timeline?date=2026-12-05"
    );
    expect(chatActionDestination("create_reservation", {})).toBe("/timeline");
  });

  it("keeps a cancelled reservation off the selection, since it leaves the timeline", () => {
    expect(chatActionDestination("cancel_reservation", { reservationId: "res_4" })).toBe(
      "/timeline"
    );
  });

  it("sends table and walk-in changes to the timeline", () => {
    expect(chatActionDestination("seat_walk_in", {})).toBe("/timeline");
    expect(chatActionDestination("update_table_status", {})).toBe("/timeline");
    expect(chatActionDestination("approve_autopilot_move", {})).toBe("/timeline");
  });

  it("sends each availability change to the view that shows it", () => {
    expect(chatActionDestination("close_dates", {})).toBe("/availability/closures");
    expect(chatActionDestination("reopen_closure", {})).toBe("/availability/closures");
    expect(chatActionDestination("close_repeating_days", {})).toBe("/availability/closures");
    expect(chatActionDestination("set_special_hours", {})).toBe("/availability/special-dates");
    expect(chatActionDestination("set_regular_hours", { service: "Dinner" })).toBe(
      "/availability/hours?service=Dinner"
    );
    expect(chatActionDestination("set_regular_hours", {})).toBe("/availability/hours");
    expect(chatActionDestination("change_tonight_availability", {})).toBe("/availability");
    expect(chatActionDestination("pause_online_booking", {})).toBe("/availability");
    expect(chatActionDestination("pause_tables", {})).toBe("/availability");
  });

  it("sends the other resources to their own pages", () => {
    expect(chatActionDestination("add_guest", {})).toBe("/guests");
    expect(chatActionDestination("send_win_back", {})).toBe("/guests");
    expect(chatActionDestination("send_recovery_reply", {})).toBe("/guests?tab=recovery");
    expect(chatActionDestination("add_to_waitlist", {})).toBe("/waitlist");
    expect(chatActionDestination("seat_waitlist_party", {})).toBe("/waitlist");
    expect(chatActionDestination("update_menu_item", {})).toBe("/menus");
    expect(chatActionDestination("create_menu", {})).toBe("/menus");
    expect(chatActionDestination("activate_floor_plan", {})).toBe("/availability/floor-plans");
    expect(chatActionDestination("update_venue_profile", {})).toBe("/settings?section=venue");
    // The largest party and the rest are booking rules; only the guest emails are in Settings.
    expect(chatActionDestination("update_venue_settings", { maxPartySize: 8 })).toBe(
      "/availability/booking-rules"
    );
    expect(chatActionDestination("update_venue_settings", { reminderEmailEnabled: false })).toBe(
      "/settings?section=messages"
    );
  });

  it("drops a value that could break out of the query string", () => {
    expect(chatActionDestination("set_regular_hours", { service: "Dinner&x=1" })).toBe(
      "/availability/hours?service=Dinner%26x%3D1"
    );
    expect(chatActionDestination("modify_reservation", { reservationId: "a b/../c" })).toBe(
      "/timeline"
    );
    expect(chatActionDestination("create_reservation", { date: "tomorrow" })).toBe("/timeline");
  });

  it("returns null for a tool it has no page for and for malformed input", () => {
    expect(chatActionDestination("render_component", {})).toBeNull();
    expect(chatActionDestination("not_a_tool", {})).toBeNull();
    expect(chatActionDestination("modify_reservation", null)).toBe("/timeline");
    expect(chatActionDestination("modify_reservation", "nope")).toBe("/timeline");
  });
});

describe("coverage of the agent's confirmable write tools", () => {
  // The agent service owns the list; read its source so a new write tool cannot ship without a
  // page here (the hospitality app does not depend on the service package).
  const source = readFileSync(
    fileURLToPath(new URL("../../../../services/agent/src/routes/gen-runner.ts", import.meta.url)),
    "utf8"
  );
  const block = /GEN_WRITE_TOOL_NAMES = \[([^\]]*)\] as const/.exec(source)?.[1] ?? "";
  const names = [...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!);

  it("finds the write tool list", () => {
    expect(names.length).toBeGreaterThan(30);
  });

  it.each(names)("%s lands on a page", (name) => {
    expect(chatActionDestination(name, {})).not.toBeNull();
  });
});
