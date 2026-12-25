import { describe, it, expect } from "vitest";
import {
  CHAT_PAGES,
  chatPageContext,
  chatSuggestionKeys,
  chatWelcomeKeys,
} from "./chatPageContext.js";

describe("chatPageContext", () => {
  it("names the dashboard page the chat is open on", () => {
    expect(chatPageContext("/availability", "")).toEqual({ page: "availability" });
    expect(chatPageContext("/hospitality/guests", "")).toEqual({ page: "guests" });
    expect(chatPageContext("/host", "")).toEqual({ page: "host" });
    expect(chatPageContext("/hospitality/host", "")).toEqual({ page: "host" });
  });

  it("treats the dashboard root as the timeline", () => {
    expect(chatPageContext("/", "")).toEqual({ page: "timeline" });
  });

  it("sends the timeline's selected reservation and day", () => {
    expect(chatPageContext("/timeline", "?date=2026-10-30&selected=res-42")).toEqual({
      page: "timeline",
      focus: { kind: "reservation", id: "res-42" },
      focusDate: "2026-10-30",
    });
  });

  it("sends the open floor plan and menu from the path", () => {
    expect(chatPageContext("/availability/floor-plans/fp_1", "")).toEqual({
      page: "floor-plans",
      focus: { kind: "floorPlan", id: "fp_1" },
    });
    expect(chatPageContext("/menus/menu-9", "")).toEqual({
      page: "menus",
      focus: { kind: "menu", id: "menu-9" },
    });
  });

  it("sends the day the reservations and briefing pages show", () => {
    expect(chatPageContext("/briefing", "?date=2026-11-01")).toEqual({
      page: "briefing",
      focusDate: "2026-11-01",
    });
  });

  it("sends the night the night-in-numbers page shows", () => {
    expect(chatPageContext("/night", "?date=2026-11-06")).toEqual({
      page: "night",
      focusDate: "2026-11-06",
    });
  });

  it("leaves out pages the agent doesn't know and values that don't fit", () => {
    expect(chatPageContext("/chat", "")).toEqual({});
    expect(chatPageContext("/admin", "")).toEqual({});
    expect(chatPageContext("/timeline", "?date=tomorrow&selected=a%20b")).toEqual({
      page: "timeline",
    });
  });
});

describe("chatSuggestionKeys", () => {
  it("offers Tonight changes on the Availability page", () => {
    expect(chatSuggestionKeys("availability")).toContain("chat.suggestions.stopOnline");
  });

  it.each(["host", "timeline", "reservations", "guests", "menus", "floor-plans", "briefing"])(
    "offers 3-4 contextually relevant quick-action chips on %s instead of generic starters",
    (page) => {
      const keys = chatSuggestionKeys(page);
      expect(keys.length).toBeGreaterThanOrEqual(3);
      expect(keys.length).toBeLessThanOrEqual(4);
      expect(keys).not.toEqual(chatSuggestionKeys(undefined));
    }
  );

  it("offers the general questions elsewhere", () => {
    expect(chatSuggestionKeys(undefined)).toEqual([
      "chat.suggestions.tonight",
      "chat.suggestions.openTables",
      "chat.suggestions.availability",
      "chat.suggestions.walkIn",
    ]);
  });
});

describe("chatWelcomeKeys (#13674)", () => {
  it("returns page-specific welcome keys for every CHAT_PAGES entry", () => {
    const fallback = chatWelcomeKeys(undefined);
    for (const page of CHAT_PAGES) {
      const keys = chatWelcomeKeys(page);
      expect(keys, page).not.toEqual(fallback);
      expect(keys.title, page).toMatch(/^chat\.welcomePages\./);
      expect(keys.description, page).toMatch(/^chat\.welcomePages\./);
    }
  });

  it("falls back to the general hospitality welcome when page context is missing or unknown", () => {
    expect(chatWelcomeKeys(undefined)).toEqual({
      title: "chat.welcome.title",
      description: "chat.welcome.description",
    });
    expect(chatWelcomeKeys("not-a-real-page")).toEqual({
      title: "chat.welcome.title",
      description: "chat.welcome.description",
    });
  });
});
