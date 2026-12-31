import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { buildNavSections, type NavItem } from "../nav-sections.js";
import type { VenueReadiness } from "../hooks/useVenueReadiness.js";
import { NavMark, navMarkOf } from "./nav-mark.js";
import { CONCEPT_IDS, isStickerId } from "./registry.js";

/**
 * The sidebar check ADR-071 and ADR-072 name (#12474): every nav item is a concept (a sticker) or a
 * control (a line glyph), and a concept never renders `UtilityIcon`.
 */

const OPERATIONAL: VenueReadiness = {
  status: "operational",
  completedSteps: ["onboarding", "operating-hours", "floor-plan"],
  nextStep: null,
  progress: 100,
};
const SETUP: VenueReadiness = {
  status: "setup",
  completedSteps: ["onboarding"],
  nextStep: "operating-hours",
  progress: 33,
};

/** What `DashboardLayout` adds around `buildNavSections`: Sign Out (a control) and the chat panel (a concept). */
const LAYOUT_ITEMS: readonly NavItem[] = [
  { id: "signout", label: "Sign Out", action: { type: "signout" } },
  { id: "chat-panel", label: "Chat panel", action: { type: "chat" } },
];

const CONTROL_NAV_IDS: readonly string[] = ["signout"];

const sidebarItems = (): readonly NavItem[] => [
  ...[OPERATIONAL, SETUP].flatMap((readiness) =>
    [true, false].flatMap((admin) =>
      buildNavSections(readiness, admin, undefined, { events: { newCount: 1 } }).flatMap(
        (section) => section.items
      )
    )
  ),
  ...LAYOUT_ITEMS,
];

describe("every sidebar item wears a sticker (concept) or a line glyph (control)", () => {
  it("covers the 12 concepts that had no sticker", () => {
    const ids = new Set(sidebarItems().map((item) => item.id));
    for (const id of [
      "home",
      "briefing",
      "timeline",
      "host",
      "night",
      "menus",
      "events",
      "chat",
      "profile",
      "settings",
      "terminology",
      "admin",
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
  });

  it("gives each item exactly one kind of mark, concepts a sticker and never UtilityIcon", () => {
    for (const item of sidebarItems()) {
      const { container, unmount } = render(<NavMark navId={item.id} resource={item.resource} />);
      const stickers = container.querySelectorAll("svg[data-resource]");
      const glyphs = container.querySelectorAll("svg[data-utility-icon]");
      if (CONTROL_NAV_IDS.includes(item.id)) {
        expect(glyphs, item.id).toHaveLength(1);
        expect(stickers, item.id).toHaveLength(0);
      } else {
        expect(stickers, item.id).toHaveLength(1);
        expect(glyphs, `${item.id} is a concept and must not render UtilityIcon`).toHaveLength(0);
        expect(isStickerId(stickers[0]?.getAttribute("data-resource") ?? "")).toBe(true);
      }
      unmount();
    }
  });

  it("uses a resource's own sticker for a resource item and a concept sticker for the rest", () => {
    expect(navMarkOf("reservations", "reservation")).toEqual({
      kind: "sticker",
      id: "reservation",
    });
    expect(navMarkOf("home")).toEqual({ kind: "sticker", id: "dashboard" });
    expect(navMarkOf("admin")).toEqual({ kind: "sticker", id: "users" });
    expect(navMarkOf("signout")).toEqual({ kind: "control", glyph: "signout" });
  });

  it("fails closed: an unknown item gets no mark, never the file fallback", () => {
    expect(navMarkOf("no-such-item")).toBeNull();
    const { container } = render(<NavMark navId="no-such-item" />);
    expect(container.firstChild).toBeNull();
  });

  it("maps every concept id from a nav item", () => {
    const used = new Set(
      sidebarItems().flatMap((item) => {
        const mark = navMarkOf(item.id, item.resource);
        return mark?.kind === "sticker" ? [mark.id] : [];
      })
    );
    for (const concept of CONCEPT_IDS) expect(used.has(concept), concept).toBe(true);
  });
});
