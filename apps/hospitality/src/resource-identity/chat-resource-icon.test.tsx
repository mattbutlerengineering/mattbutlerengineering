import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { chatResourceIcon } from "./chat-resource-icon.js";

const action = (toolName: string) => ({ actionId: "a1", toolName, toolInput: {} });

describe("chatResourceIcon", () => {
  it.each([
    ["create_reservation", "reservation"],
    ["update_table_status", "table"],
    ["modify_reservation", "reservation"],
    ["cancel_reservation", "reservation"],
    ["seat_reservation", "reservation"],
    ["mark_no_show", "reservation"],
    ["seat_walk_in", "reservation"],
    ["approve_autopilot_move", "table"],
    ["lookup_reservation", "reservation"],
    ["list_today_reservations", "reservation"],
    ["get_table_status", "table"],
    ["add_guest", "guest"],
    ["update_guest", "guest"],
    ["add_guest_note", "guest"],
    ["send_win_back", "guest"],
    ["send_recovery_reply", "guest"],
    ["search_guests", "guest"],
    ["list_lapsing_guests", "guest"],
    ["get_deposit_status", "deposit"],
    ["add_to_waitlist", "waitlist"],
    ["list_waitlist", "waitlist"],
    ["notify_waitlist_party", "waitlist"],
    ["seat_waitlist_party", "waitlist"],
    ["remove_from_waitlist", "waitlist"],
    ["set_regular_hours", "regularHours"],
    ["set_special_hours", "specialHours"],
    ["close_dates", "closure"],
    ["close_repeating_days", "closure"],
    ["reopen_closure", "closure"],
    ["list_tonight_changes", "availability"],
    ["change_tonight_availability", "availability"],
    ["end_tonight_change", "availability"],
    ["undo_availability_change", "availability"],
    ["pause_online_booking", "bookingWidget"],
    ["resume_online_booking", "bookingWidget"],
    ["pause_tables", "table"],
    ["resume_tables", "table"],
    ["update_venue_settings", "venue"],
    ["update_venue_profile", "venue"],
    ["activate_floor_plan", "floorPlan"],
    ["get_venue_settings", "venue"],
    ["list_floor_plans", "floorPlan"],
  ])("draws the %s card with the %s sticker", (toolName, resource) => {
    const { container } = render(<>{chatResourceIcon(action(toolName))}</>);
    expect(container.querySelector("svg")).toHaveAttribute("data-resource", resource);
  });

  it("draws nothing for a tool with no resource", () => {
    expect(chatResourceIcon(action("constructor"))).toBeNull();
  });
});

describe("chatResourceIcon motion", () => {
  it("peels the sticker onto the card (#11273)", () => {
    const { container } = render(<>{chatResourceIcon(action("create_reservation"))}</>);
    const peel = container.firstElementChild;
    expect(peel).toHaveAttribute("data-play", "true");
    expect(peel?.querySelector("svg")).not.toBeNull();
  });
});
