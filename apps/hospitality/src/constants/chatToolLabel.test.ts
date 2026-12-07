// @vitest-environment node
import { describe, expect, it } from "vitest";
import { chatToolLabelKey } from "./chatToolLabel.js";

describe("chatToolLabelKey", () => {
  it.each([
    ["list_today_reservations", "chat.tools.reservations"],
    ["lookup_reservation", "chat.tools.reservations"],
    ["check_availability", "chat.tools.availability"],
    ["list_open_slots", "chat.tools.availability"],
    ["check_booking_time", "chat.tools.availability"],
    ["explain_availability", "chat.tools.availability"],
    ["list_tonight_changes", "chat.tools.availability"],
    ["search_guests", "chat.tools.guests"],
    ["list_lapsing_guests", "chat.tools.guests"],
    ["get_table_status", "chat.tools.tables"],
    ["list_floor_plans", "chat.tools.tables"],
    ["list_waitlist", "chat.tools.waitlist"],
    ["get_menu", "chat.tools.menu"],
    ["list_menus", "chat.tools.menu"],
  ])("names what the read tool %s is looking at", (tool, key) => {
    expect(chatToolLabelKey(tool)).toBe(key);
  });

  it.each([
    "create_reservation",
    "seat_walk_in",
    "update_table_status",
    "add_to_waitlist",
    "cancel_reservation",
    "set_menu_item_availability",
    "pause_online_booking",
    "undo_availability_change",
  ])("says a change is being prepared for the write tool %s", (tool) => {
    expect(chatToolLabelKey(tool)).toBe("chat.tools.preparing");
  });

  it("says the answer is being put on screen for render_component", () => {
    expect(chatToolLabelKey("render_component")).toBe("chat.tools.showing");
  });

  it("falls back to a general lookup line for a tool it has no topic for", () => {
    expect(chatToolLabelKey("get_briefing")).toBe("chat.tools.lookup");
    expect(chatToolLabelKey("some_future_tool")).toBe("chat.tools.lookup");
  });
});
