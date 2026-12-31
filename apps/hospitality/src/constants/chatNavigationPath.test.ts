// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { CHAT_PAGES, chatPageContext, type ChatFocus } from "./chatPageContext.js";
import { takeFormOffer } from "../components/form-chat/form-offer.js";
import { chatNavigationPath, openChatNavigation } from "./chatNavigationPath.js";

describe("chatNavigationPath (#12619)", () => {
  it("opens a day on the timeline", () => {
    expect(chatNavigationPath({ page: "timeline", focusDate: "2026-12-18" })).toBe(
      "/timeline?date=2026-12-18"
    );
  });

  it("selects a reservation on the timeline", () => {
    expect(
      chatNavigationPath({ page: "timeline", focus: { kind: "reservation", id: "res_1" } })
    ).toBe("/timeline?selected=res_1");
  });

  it("opens the dated pages on their day and drops a malformed date", () => {
    expect(chatNavigationPath({ page: "briefing", focusDate: "2026-12-18" })).toBe(
      "/briefing?date=2026-12-18"
    );
    expect(chatNavigationPath({ page: "night", focusDate: "Friday" })).toBe("/night");
  });

  it("ignores a date on a page that does not show a day", () => {
    expect(chatNavigationPath({ page: "guests", focusDate: "2026-12-18" })).toBe("/guests");
  });

  it("opens a menu by id and refuses an unsafe id", () => {
    expect(chatNavigationPath({ page: "menus", focus: { kind: "menu", id: "m1" } })).toBe(
      "/menus/m1"
    );
    expect(chatNavigationPath({ page: "menus", focus: { kind: "menu", id: "../x" } })).toBe(
      "/menus"
    );
  });

  it("sends availability and floor plans to their views", () => {
    expect(chatNavigationPath({ page: "availability" })).toBe("/availability");
    expect(chatNavigationPath({ page: "floor-plans" })).toBe("/availability/floor-plans");
  });

  it("opens a floor plan by id and refuses an unsafe id", () => {
    expect(
      chatNavigationPath({ page: "floor-plans", focus: { kind: "floorPlan", id: "fp1" } })
    ).toBe("/availability/floor-plans/fp1");
    expect(
      chatNavigationPath({ page: "floor-plans", focus: { kind: "floorPlan", id: "../x" } })
    ).toBe("/availability/floor-plans");
  });

  it("opens a section of Settings, and Settings itself for a name it does not know (#15391)", () => {
    const at = (id: string) => chatNavigationPath({ page: "settings", focus: { kind: "tab", id } });
    expect(at("venue")).toBe("/settings?section=venue");
    expect(at("billing")).toBe("/settings");
    expect(chatNavigationPath({ page: "settings" })).toBe("/settings");
  });

  it("returns null for a page the app does not know", () => {
    expect(chatNavigationPath({ page: "billing" })).toBeNull();
  });

  it("builds a path for every page the agent can name", () => {
    for (const page of CHAT_PAGES) {
      expect(chatNavigationPath({ page })).toMatch(/^\//);
    }
  });

  it("round-trips every id-bearing focus through chatPageContext, the inverse reader", () => {
    const cases: ReadonlyArray<{ page: string; focus: ChatFocus }> = [
      { page: "timeline", focus: { kind: "reservation", id: "res_1" } },
      { page: "floor-plans", focus: { kind: "floorPlan", id: "fp1" } },
      { page: "menus", focus: { kind: "menu", id: "m1" } },
    ];
    for (const { page, focus } of cases) {
      const path = chatNavigationPath({ page, focus });
      const [pathname = "", search = ""] = (path ?? "").split("?");
      expect(chatPageContext(pathname, search).focus).toEqual(focus);
    }
  });
});

describe("openChatNavigation (#12620)", () => {
  it("opens a registered form prefilled instead of the bare page", () => {
    const navigate = vi.fn();
    openChatNavigation(
      { page: "reservations", form: { id: "newReservation", data: { guestName: "Lee" } } },
      navigate
    );
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/reservations?new=true");
    expect(takeFormOffer("newReservation")).toEqual({ guestName: "Lee" });
  });

  it("opens editReservation and guest forms prefilled with focus", () => {
    const navigate = vi.fn();
    openChatNavigation(
      {
        page: "timeline",
        focus: { kind: "reservation", id: "res_9" },
        focusDate: "2026-12-18",
        form: { id: "editReservation", data: { startTime: "20:00" } },
      },
      navigate
    );
    expect(navigate).toHaveBeenCalledWith("/timeline?date=2026-12-18&selected=res_9&edit=true");
    expect(takeFormOffer("editReservation")).toEqual({ startTime: "20:00" });

    navigate.mockClear();
    openChatNavigation(
      {
        page: "guests",
        focus: { kind: "guest", id: "g_7" },
        form: { id: "guest", data: { notes: "VIP" } },
      },
      navigate
    );
    expect(navigate).toHaveBeenCalledWith("/guests?guest=g_7");
    expect(takeFormOffer("guest")).toEqual({ notes: "VIP" });
  });

  it("falls back to the page when the form is not registered", () => {
    const navigate = vi.fn();
    openChatNavigation(
      { page: "availability", form: { id: "bookingRules", data: { daysAhead: "14" } } },
      navigate
    );
    expect(navigate).toHaveBeenCalledWith("/availability");
  });

  it("does nothing for an unknown page", () => {
    const navigate = vi.fn();
    openChatNavigation({ page: "billing" }, navigate);
    expect(navigate).not.toHaveBeenCalled();
  });
});
