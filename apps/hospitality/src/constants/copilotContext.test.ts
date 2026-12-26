import { describe, it, expect, vi } from "vitest";
import { buildChatStarters, chatRequestContext, describeChatAction } from "./copilotContext.js";

describe("chatRequestContext", () => {
  it("sends the selected venue and its time zone", () => {
    expect(chatRequestContext({ id: "venue-1", ianaTimezone: "America/Los_Angeles" })).toEqual({
      venueId: "venue-1",
      timeZone: "America/Los_Angeles",
    });
  });

  it("sends nothing when no venue is selected", () => {
    expect(chatRequestContext(null)).toEqual({});
  });

  it("sends the dashboard locale so reservation times come back in it (#10989)", () => {
    expect(chatRequestContext({ id: "venue-1", ianaTimezone: "America/Toronto" }, "fr-CA")).toEqual(
      { venueId: "venue-1", timeZone: "America/Toronto", locale: "fr-CA" }
    );
  });

  it("still sends the locale with no venue selected; the server ignores it there", () => {
    expect(chatRequestContext(null, "es-MX")).toEqual({ locale: "es-MX" });
  });

  it("drops a zone the runtime rejects, so the server never 400s the whole chat on it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(chatRequestContext({ id: "venue-1", ianaTimezone: "Bad/Zone" })).toEqual({
      venueId: "venue-1",
    });
    warn.mockRestore();
  });
});

describe("describeChatAction", () => {
  const t = (key: string) => `t:${key}`;
  const tableName = (id: string) => (id === "tbl-1" ? "Patio 2" : undefined);

  it("titles the action and shows the table's name, never its id", () => {
    const description = describeChatAction(
      {
        actionId: "a1",
        toolName: "seat_walk_in",
        toolInput: { partySize: 2, tableId: "tbl-1", guestName: "Lee" },
      },
      t,
      tableName
    );

    expect(description.title).toBe("t:chat.actions.seat_walk_in");
    expect(description.details).toEqual([
      { label: "t:chat.actions.fields.partySize", value: "2" },
      { label: "t:chat.actions.fields.tableId", value: "Patio 2" },
      { label: "t:chat.actions.fields.guestName", value: "Lee" },
    ]);
  });

  it("translates a table status and keeps an unresolvable table id visible", () => {
    const description = describeChatAction(
      {
        actionId: "a2",
        toolName: "update_table_status",
        toolInput: { table: "dsf", status: "READY", tableId: "unknown" },
      },
      t,
      tableName
    );

    expect(description.details).toEqual([
      { label: "t:chat.actions.fields.table", value: "dsf" },
      { label: "t:chat.actions.fields.status", value: "t:floorPlan.tableStatus.ready" },
      { label: "t:chat.actions.fields.tableId", value: "unknown" },
    ]);
  });
});

describe("describeChatAction fallbacks", () => {
  it("shows a raw name rather than a translation key for an unknown tool or field", () => {
    const description = describeChatAction(
      { actionId: "a3", toolName: "unknown_wait", toolInput: { quotedWait: 15 } },
      (key) => `t:${key}`,
      () => undefined
    );

    expect(description).toEqual({
      title: "unknown wait",
      details: [{ label: "quotedWait", value: "15" }],
    });
  });
});

describe("describeChatAction dates and times", () => {
  it("shows a booking's date and times as people read them, in the given locale", () => {
    const description = describeChatAction(
      {
        actionId: "a4",
        toolName: "create_reservation",
        toolInput: { date: "2026-10-30", startTime: "19:00", endTime: "20:30" },
      },
      (key) => `t:${key}`,
      () => undefined,
      "en-US"
    );

    expect(description.details.map((detail) => detail.value)).toEqual([
      "Friday, Oct 30",
      "7:00 PM",
      "8:30 PM",
    ]);
  });

  it("keeps a malformed date or time visible as sent: what is confirmed is what executes", () => {
    const description = describeChatAction(
      {
        actionId: "a5",
        toolName: "modify_reservation",
        toolInput: { date: "next Friday", startTime: "7pm" },
      },
      (key) => `t:${key}`,
      () => undefined,
      "en-US"
    );

    expect(description.details.map((detail) => detail.value)).toEqual(["next Friday", "7pm"]);
  });

  it("keeps an impossible calendar date as sent rather than rolling it over", () => {
    const description = describeChatAction(
      {
        actionId: "a6",
        toolName: "modify_reservation",
        toolInput: { date: "2026-13-45" },
      },
      (key) => `t:${key}`,
      () => undefined,
      "en-US"
    );
    const feb = describeChatAction(
      { actionId: "a7", toolName: "modify_reservation", toolInput: { date: "2026-02-31" } },
      (key) => `t:${key}`,
      () => undefined,
      "en-US"
    );

    expect(description.details.map((detail) => detail.value)).toEqual(["2026-13-45"]);
    expect(feb.details.map((detail) => detail.value)).toEqual(["2026-02-31"]);
  });
});

// #7918: the chat's Tonight availability changes, as the confirm bar shows them.
describe("describeChatAction Tonight availability", () => {
  const t = (key: string) => `t:${key}`;

  it("names the change type and shows its times in the given locale", () => {
    const description = describeChatAction(
      {
        actionId: "a8",
        toolName: "change_tonight_availability",
        toolInput: { change: "stop_window", from: "19:30", to: "20:00" },
      },
      t,
      () => undefined,
      "en-US"
    );

    expect(description).toEqual({
      title: "t:chat.actions.change_tonight_availability",
      details: [
        {
          label: "t:chat.actions.fields.change",
          value: "t:chat.actions.tonightChanges.stop_window",
        },
        { label: "t:chat.actions.fields.from", value: "7:30 PM" },
        { label: "t:chat.actions.fields.to", value: "8:00 PM" },
      ],
    });
  });

  it("shows a close-early time and a list of tables as people read them", () => {
    const closeEarly = describeChatAction(
      {
        actionId: "a9",
        toolName: "change_tonight_availability",
        toolInput: { change: "close_early", closeAt: "22:00" },
      },
      t,
      () => undefined,
      "en-US"
    );
    const block = describeChatAction(
      {
        actionId: "a10",
        toolName: "change_tonight_availability",
        toolInput: { change: "block_tables", tables: ["Patio 2", "12"] },
      },
      t,
      () => undefined,
      "en-US"
    );

    expect(closeEarly.details[1]).toEqual({
      label: "t:chat.actions.fields.closeAt",
      value: "10:00 PM",
    });
    expect(block.details[1]).toEqual({
      label: "t:chat.actions.fields.tables",
      value: "Patio 2, 12",
    });
  });

  it("titles ending a change and undoing one", () => {
    const end = describeChatAction(
      { actionId: "a11", toolName: "end_tonight_change", toolInput: { change: "pause_online" } },
      t,
      () => undefined
    );
    const undo = describeChatAction(
      {
        actionId: "a12",
        toolName: "undo_availability_change",
        toolInput: { summary: "Paused online booking tonight" },
      },
      t,
      () => undefined
    );

    expect(end.title).toBe("t:chat.actions.end_tonight_change");
    expect(end.details[0]!.value).toBe("t:chat.actions.tonightChanges.pause_online");
    expect(undo).toEqual({
      title: "t:chat.actions.undo_availability_change",
      details: [{ label: "t:chat.actions.fields.summary", value: "Paused online booking tonight" }],
    });
  });
});

// #7927: guest actions, as the confirm bar shows them.
describe("describeChatAction guest actions", () => {
  const t = (key: string) => `t:${key}`;

  it.each(["add_guest", "update_guest", "add_guest_note", "send_win_back"])(
    "titles %s",
    (toolName) => {
      expect(
        describeChatAction({ actionId: "d", toolName, toolInput: {} }, t, () => undefined).title
      ).toBe(`t:chat.actions.${toolName}`);
    }
  );

  it("labels each guest field and lists tags as text", () => {
    const update = describeChatAction(
      {
        actionId: "d1",
        toolName: "update_guest",
        toolInput: {
          guest: "Ana Lopez",
          addTags: ["vip", "patio"],
          dietaryRestrictions: ["vegan"],
        },
      },
      t,
      () => undefined
    );

    expect(update.details).toEqual([
      { label: "t:chat.actions.fields.guest", value: "Ana Lopez" },
      { label: "t:chat.actions.fields.addTags", value: "vip, patio" },
      { label: "t:chat.actions.fields.dietaryRestrictions", value: "vegan" },
    ]);
  });
});

// #7926: waitlist actions, as the confirm bar shows them.
describe("describeChatAction waitlist actions", () => {
  const t = (key: string) => `t:${key}`;

  it.each([
    "add_to_waitlist",
    "notify_waitlist_party",
    "seat_waitlist_party",
    "remove_from_waitlist",
  ])("titles %s", (toolName) => {
    expect(
      describeChatAction({ actionId: "c", toolName, toolInput: {} }, t, () => undefined).title
    ).toBe(`t:chat.actions.${toolName}`);
  });

  it("labels the guest's phone number", () => {
    const add = describeChatAction(
      {
        actionId: "c1",
        toolName: "add_to_waitlist",
        toolInput: { guestName: "Park", partySize: 3, guestPhone: "+15555550199" },
      },
      t,
      () => undefined
    );

    expect(add.details[2]).toEqual({
      label: "t:chat.actions.fields.guestPhone",
      value: "+15555550199",
    });
  });
});

// #9479: pauses and venue settings, as the confirm bar shows them.
describe("describeChatAction pauses and settings", () => {
  const t = (key: string) => `t:${key}`;
  const describeIn = (toolName: string, toolInput: Record<string, unknown>) =>
    describeChatAction({ actionId: "c", toolName, toolInput }, t, () => undefined, "en-US");

  it.each([
    "pause_online_booking",
    "resume_online_booking",
    "pause_tables",
    "resume_tables",
    "update_venue_settings",
    "update_venue_profile",
  ])("titles %s", (toolName) => {
    expect(describeIn(toolName, {}).title).toBe(`t:chat.actions.${toolName}`);
  });

  it("words a pause with no end, its message, and the tables", () => {
    expect(
      describeIn("pause_tables", { tables: ["Patio 1", "Patio 2"], until: "until reopened" })
        .details
    ).toEqual([
      { label: "t:chat.actions.fields.tables", value: "Patio 1, Patio 2" },
      { label: "t:chat.actions.fields.until", value: "t:chat.actions.untilReopened" },
    ]);
    expect(
      describeIn("pause_online_booking", { until: "2026-12-05", message: "Back soon" }).details
    ).toEqual([
      { label: "t:chat.actions.fields.until", value: "Saturday, Dec 5" },
      { label: "t:chat.actions.fields.message", value: "Back soon" },
    ]);
  });

  it("words settings: labels, yes or no, and a cleared value", () => {
    expect(
      describeIn("update_venue_settings", {
        maxPartySize: 8,
        requirePhone: true,
        phone: null,
        reminderEmailEnabled: false,
      }).details
    ).toEqual([
      { label: "t:chat.actions.fields.maxPartySize", value: "8" },
      { label: "t:chat.actions.fields.requirePhone", value: "t:chat.actions.yesNo.yes" },
      { label: "t:chat.actions.fields.phone", value: "t:chat.actions.cleared" },
      { label: "t:chat.actions.fields.reminderEmailEnabled", value: "t:chat.actions.yesNo.no" },
    ]);
  });

  it("labels profile fields", () => {
    const { details } = describeIn("update_venue_profile", {
      name: "Sorrel Kitchen",
      type: "casual",
      cuisines: ["Italian", "Pizza"],
      website: "https://sorrel.example",
      description: "Wood-fired",
    });

    expect(details.map((d) => d.label)).toEqual([
      "t:chat.actions.fields.name",
      "t:chat.actions.fields.type",
      "t:chat.actions.fields.cuisines",
      "t:chat.actions.fields.website",
      "t:chat.actions.fields.description",
    ]);
    expect(details[2]!.value).toBe("Italian, Pizza");
  });
});

// #7928: menu actions, as the confirm bar shows them.
describe("describeChatAction menu actions", () => {
  const t = (key: string) => `t:${key}`;

  it.each([
    "set_menu_item_availability",
    "update_menu_item",
    "create_menu",
    "reorder_menu_sections",
    "reorder_menu_items",
  ])("titles %s", (toolName) => {
    expect(
      describeChatAction({ actionId: "c", toolName, toolInput: {} }, t, () => undefined).title
    ).toBe(`t:chat.actions.${toolName}`);
  });

  it("shows a new section or item order as a list under its label (#9478)", () => {
    const { details } = describeChatAction(
      {
        actionId: "c2",
        toolName: "reorder_menu_sections",
        toolInput: { menu: "Dinner", sections: ["Desserts", "Starters"] },
      },
      t,
      () => undefined
    );

    expect(details).toEqual([
      { label: "t:chat.actions.fields.menu", value: "Dinner" },
      { label: "t:chat.actions.fields.sections", value: "Desserts, Starters" },
    ]);
  });

  it("shows the availability in words and labels the item's fields", () => {
    const { details } = describeChatAction(
      {
        actionId: "c1",
        toolName: "set_menu_item_availability",
        toolInput: { menu: "Dinner", item: "Soup", section: "Starters", availability: "sold_out" },
      },
      t,
      () => undefined
    );

    expect(details).toEqual([
      { label: "t:chat.actions.fields.menu", value: "Dinner" },
      { label: "t:chat.actions.fields.item", value: "Soup" },
      { label: "t:chat.actions.fields.section", value: "Starters" },
      {
        label: "t:chat.actions.fields.availability",
        value: "t:chat.actions.menuAvailability.sold_out",
      },
    ]);
  });

  it("labels a new price and description", () => {
    const { details } = describeChatAction(
      {
        actionId: "c2",
        toolName: "update_menu_item",
        toolInput: { price: "16.50", description: "Seasonal" },
      },
      t,
      () => undefined
    );

    expect(details).toEqual([
      { label: "t:chat.actions.fields.price", value: "16.50" },
      { label: "t:chat.actions.fields.description", value: "Seasonal" },
    ]);
  });
});

// #7929: closures, special hours and reopening, as the confirm bar shows them.
describe("describeChatAction closure actions", () => {
  const t = (key: string) => `t:${key}`;
  const describeIn = (toolName: string, toolInput: Record<string, unknown>) =>
    describeChatAction({ actionId: "z", toolName, toolInput }, t, () => undefined, "en-US");

  it("shows the dates of a closure as people read them", () => {
    const { title, details } = describeIn("close_dates", {
      scope: "service",
      service: "Dinner",
      date: "2026-12-24",
      endDate: "2026-12-26",
    });

    expect(title).toBe("t:chat.actions.close_dates");
    expect(details).toEqual([
      { label: "t:chat.actions.fields.scope", value: "t:chat.actions.scopes.service" },
      { label: "t:chat.actions.fields.service", value: "Dinner" },
      { label: "t:chat.actions.fields.date", value: "Thursday, Dec 24" },
      { label: "t:chat.actions.fields.endDate", value: "Saturday, Dec 26" },
    ]);
  });

  // #9477: a repeating closure and a regular-hours change state exactly what changes.
  it("states a repeating closure's weekdays and span", () => {
    const { title, details } = describeIn("close_repeating_days", {
      scope: "whole_venue",
      weekdays: ["Monday", "Friday"],
      from: "2027-01-05",
      to: "2027-01-26",
    });

    expect(title).toBe("t:chat.actions.close_repeating_days");
    expect(details).toEqual([
      { label: "t:chat.actions.fields.scope", value: "t:chat.actions.scopes.whole_venue" },
      { label: "t:chat.actions.fields.weekdays", value: "Monday, Friday" },
      { label: "t:chat.actions.fields.from", value: "Tuesday, Jan 5" },
      { label: "t:chat.actions.fields.to", value: "Tuesday, Jan 26" },
    ]);
  });

  it("states a regular-hours change as the service, days and times", () => {
    const { title, details } = describeIn("set_regular_hours", {
      service: "Dinner",
      weekdays: ["Saturday"],
      opensAt: "17:00",
      lastSeating: "21:30",
      closesAt: "23:00",
    });

    expect(title).toBe("t:chat.actions.set_regular_hours");
    expect(details.map((d) => d.label)).toEqual([
      "t:chat.actions.fields.service",
      "t:chat.actions.fields.weekdays",
      "t:chat.actions.fields.opensAt",
      "t:chat.actions.fields.lastSeating",
      "t:chat.actions.fields.closesAt",
    ]);
    expect(details[2]!.value).toMatch(/5:00/);
  });

  it("states a whole-venue close on the confirm bar", () => {
    const { details } = describeIn("close_dates", { scope: "whole_venue", date: "2026-12-24" });

    expect(details[0]).toEqual({
      label: "t:chat.actions.fields.scope",
      value: "t:chat.actions.scopes.whole_venue",
    });
  });

  it("shows a reopened closure's full span, scope and an open end in words", () => {
    const { details } = describeIn("reopen_closure", {
      from: "2026-12-24",
      to: "2026-12-26",
      scope: "whole_venue",
      tellCancelledGuests: true,
    });
    const open = describeIn("reopen_closure", {
      from: "2026-12-24",
      to: "until reopened",
      scope: "whole_venue",
      tellCancelledGuests: true,
    });

    expect(details.slice(0, 3)).toEqual([
      { label: "t:chat.actions.fields.from", value: "Thursday, Dec 24" },
      { label: "t:chat.actions.fields.to", value: "Saturday, Dec 26" },
      { label: "t:chat.actions.fields.scope", value: "t:chat.actions.scopes.whole_venue" },
    ]);
    expect(open.details[1]?.value).toBe("t:chat.actions.untilReopened");
  });

  it("does not show the reopen's readAs token, and leaves it in the input that is confirmed", () => {
    const action = {
      actionId: "c",
      toolName: "reopen_closure",
      toolInput: {
        from: "2026-12-24",
        to: "2026-12-26",
        scope: "whole_venue",
        tellCancelledGuests: false,
        readAs: "3fa9c1d27b04e8a6",
      },
    };

    const { details } = describeChatAction(
      action,
      (key) => `t:${key}`,
      () => undefined
    );

    expect(details.map((d) => d.label)).not.toContain("readAs");
    expect(JSON.stringify(details)).not.toContain("3fa9c1d27b04e8a6");
    // The server executes exactly what was confirmed: the bar hides the token, never drops it.
    expect(action.toolInput.readAs).toBe("3fa9c1d27b04e8a6");
  });

  it("shows special hours as clock times", () => {
    const { title, details } = describeIn("set_special_hours", {
      date: "2026-12-24",
      service: "Dinner",
      opensAt: "17:00",
      lastSeating: "21:00",
      closesAt: "23:00",
    });

    expect(title).toBe("t:chat.actions.set_special_hours");
    expect(details.slice(2)).toEqual([
      { label: "t:chat.actions.fields.opensAt", value: "5:00 PM" },
      { label: "t:chat.actions.fields.lastSeating", value: "9:00 PM" },
      { label: "t:chat.actions.fields.closesAt", value: "11:00 PM" },
    ]);
  });

  it("words whether cancelled guests are told, not true or false", () => {
    const told = describeIn("reopen_closure", { date: "2026-12-24", tellCancelledGuests: true });
    const silent = describeIn("reopen_closure", { date: "2026-12-24", tellCancelledGuests: false });

    expect(told.title).toBe("t:chat.actions.reopen_closure");
    expect(told.details[1]).toEqual({
      label: "t:chat.actions.fields.tellCancelledGuests",
      value: "t:chat.actions.yesNo.yes",
    });
    expect(silent.details[1]?.value).toBe("t:chat.actions.yesNo.no");
  });
});

// #7930: the floor plan switch, as the confirm bar shows it.
describe("describeChatAction floor plan actions", () => {
  const t = (key: string) => `t:${key}`;

  it("titles the switch and labels the plan", () => {
    const { title, details } = describeChatAction(
      { actionId: "c", toolName: "activate_floor_plan", toolInput: { floorPlan: "Patio" } },
      t,
      () => undefined
    );

    expect(title).toBe("t:chat.actions.activate_floor_plan");
    expect(details).toEqual([{ label: "t:chat.actions.fields.floorPlan", value: "Patio" }]);
  });
});

// #9493: approving an Autopilot move shows who and where, never the move's id.
describe("describeChatAction autopilot approval", () => {
  const t = (key: string) => `t:${key}`;

  it("titles the move and shows its party and table, hiding the id", () => {
    const approve = describeChatAction(
      {
        actionId: "c1",
        toolName: "approve_autopilot_move",
        toolInput: { moveId: "reseat:r1>t2", party: "Ana", to: "Two-top" },
      },
      t,
      () => undefined
    );

    expect(approve.title).toBe("t:chat.actions.approve_autopilot_move");
    expect(approve.details).toEqual([
      { label: "t:chat.actions.fields.party", value: "Ana" },
      { label: "t:chat.actions.fields.to", value: "Two-top" },
    ]);
  });
});

// #7925: the timeline actions, as the confirm bar shows them.
describe("describeChatAction timeline actions", () => {
  const t = (key: string) => `t:${key}`;

  it("titles seating and no-shows", () => {
    const seat = describeChatAction(
      {
        actionId: "b1",
        toolName: "seat_reservation",
        toolInput: { reservationId: "r1", table: "Bar" },
      },
      t,
      () => undefined
    );
    const noShow = describeChatAction(
      { actionId: "b2", toolName: "mark_no_show", toolInput: { reservationId: "r1" } },
      t,
      () => undefined
    );

    expect(seat.title).toBe("t:chat.actions.seat_reservation");
    expect(seat.details[1]).toEqual({ label: "t:chat.actions.fields.table", value: "Bar" });
    expect(noShow.title).toBe("t:chat.actions.mark_no_show");
  });

  it("shows a cancellation's reason in words, and its note", () => {
    const cancel = describeChatAction(
      {
        actionId: "b3",
        toolName: "cancel_reservation",
        toolInput: { reservationId: "r1", reason: "guest_cancelled", note: "Called at 5" },
      },
      t,
      () => undefined
    );

    expect(cancel.details.slice(1)).toEqual([
      { label: "t:chat.actions.fields.reason", value: "t:timeline.cancel.reasons.guestCancelled" },
      { label: "t:chat.actions.fields.note", value: "Called at 5" },
    ]);
  });
});

describe("buildChatStarters (#13631)", () => {
  const t = (key: string, opts?: Record<string, unknown>) =>
    opts ? `${key}:${JSON.stringify(opts)}` : key;

  it("hydrates descriptions from live venue signals when available", () => {
    const starters = buildChatStarters(
      [
        "chat.suggestions.tonight",
        "chat.suggestions.waitlistNext",
        "chat.suggestions.guestsVips",
        "chat.suggestions.openTables",
      ],
      {
        coversCount: 64,
        reservationCount: 18,
        waitlistCount: 3,
        vipArrivalsCount: 2,
        activeTableCount: 14,
        totalSeats: 56,
      },
      t
    );

    expect(starters).toHaveLength(4);
    expect(starters[0]?.label).toBe("chat.starterLabels.tonight");
    expect(starters[0]?.description).toContain('"covers":64');
    expect(starters[0]?.prompt).toBe("chat.suggestions.tonight");
    expect(starters[0]?.icon).toBeTruthy();
    expect(starters[1]?.description).toContain('"count":3');
    expect(starters[2]?.description).toContain('"count":2');
    expect(starters[3]?.description).toContain('"tables":14');
  });

  it("falls back cleanly to static descriptions when live signals are unavailable", () => {
    const starters = buildChatStarters(
      ["chat.suggestions.tonight", "chat.suggestions.waitlistNext"],
      {},
      t
    );

    expect(starters[0]?.description).toBe("chat.starterDescriptions.tonight");
    expect(starters[1]?.description).toBe("chat.starterDescriptions.waitlistNext");
  });
});

describe("describeChatAction blast-radius impact (#13632)", () => {
  const t = (key: string) => `t:${key}`;

  it("tags send_win_back and notify_waitlist_party as external guest-facing actions", () => {
    expect(
      describeChatAction(
        { actionId: "a1", toolName: "send_win_back", toolInput: {} },
        t,
        () => undefined
      ).impact
    ).toEqual({
      level: "external",
      label: "t:chat.impact.sendWinBack",
    });

    expect(
      describeChatAction(
        { actionId: "a2", toolName: "notify_waitlist_party", toolInput: {} },
        t,
        () => undefined
      ).impact
    ).toEqual({
      level: "external",
      label: "t:chat.impact.notifyWaitlist",
    });
  });

  it("tags cancel_reservation as external only when tellCancelledGuests is true", () => {
    expect(
      describeChatAction(
        {
          actionId: "a3",
          toolName: "cancel_reservation",
          toolInput: { tellCancelledGuests: true },
        },
        t,
        () => undefined
      ).impact
    ).toEqual({
      level: "external",
      label: "t:chat.impact.cancelNotifiesGuests",
    });

    expect(
      describeChatAction(
        {
          actionId: "a4",
          toolName: "cancel_reservation",
          toolInput: { tellCancelledGuests: false },
        },
        t,
        () => undefined
      ).impact
    ).toBeUndefined();
  });
});

describe("describeChatAction recovery reply (#13894)", () => {
  const t = (key: string) => `t:${key}`;

  it("titles send_recovery_reply and labels its fields with Yes/No for refundDeposit", () => {
    const withRefund = describeChatAction(
      {
        actionId: "rec1",
        toolName: "send_recovery_reply",
        toolInput: {
          recoveryCaseId: "case_1",
          replyText: "We refunded your deposit.",
          refundDeposit: true,
        },
      },
      t,
      () => undefined
    );
    const withoutRefund = describeChatAction(
      {
        actionId: "rec2",
        toolName: "send_recovery_reply",
        toolInput: {
          recoveryCaseId: "case_1",
          replyText: "Sorry for the delay.",
          refundDeposit: false,
        },
      },
      t,
      () => undefined
    );

    expect(withRefund.title).toBe("t:chat.actions.send_recovery_reply");
    expect(withRefund.details).toEqual([
      { label: "t:chat.actions.fields.recoveryCaseId", value: "case_1" },
      { label: "t:chat.actions.fields.replyText", value: "We refunded your deposit." },
      { label: "t:chat.actions.fields.refundDeposit", value: "t:chat.actions.yesNo.yes" },
    ]);
    expect(withoutRefund.details[2]).toEqual({
      label: "t:chat.actions.fields.refundDeposit",
      value: "t:chat.actions.yesNo.no",
    });
  });
});
