import { describe, it, expect } from "vitest";
import { iconVocabulary, iconCategories, getIcon, getIconsByCategory } from "./icons";

describe("iconVocabulary", () => {
  it("exports a non-empty array of icon entries", () => {
    expect(iconVocabulary.length).toBeGreaterThan(0);
  });

  it("every entry has required fields", () => {
    for (const entry of iconVocabulary) {
      expect(entry.concept).toBeTruthy();
      expect(entry.label).toBeTruthy();
      expect(entry.icon).toBeDefined();
      expect(iconCategories).toContain(entry.category);
    }
  });

  it("has unique concept names", () => {
    const concepts = iconVocabulary.map((e) => e.concept);
    expect(new Set(concepts).size).toBe(concepts.length);
  });
});

describe("getIcon", () => {
  it("returns icon for known concept", () => {
    expect(getIcon("home")).toBeDefined();
    expect(getIcon("save")).toBeDefined();
  });

  it("returns undefined for unknown concept", () => {
    expect(getIcon("nonexistent-icon-xyz")).toBeUndefined();
  });
});

describe("getIconsByCategory", () => {
  it("returns entries for each category", () => {
    for (const cat of iconCategories) {
      const entries = getIconsByCategory(cat);
      expect(entries.length).toBeGreaterThan(0);
      for (const e of entries) {
        expect(e.category).toBe(cat);
      }
    }
  });

  it("returns empty array for non-matching category", () => {
    // @ts-expect-error - testing invalid category
    expect(getIconsByCategory("nonexistent")).toEqual([]);
  });
});

/** The 21 glyph concepts of the spike (docs/features/resource-identity/spike.md (c)), named for the picture. */
const IDENTITY_GLYPHS = [
  "office-building",
  "storefront",
  "folded-map",
  "panel-layout",
  "crossed-cutlery",
  "group-of-people",
  "clock-face",
  "sun",
  "alarm-clock",
  "calendar-heart",
  "closed-door",
  "scroll",
  "person",
  "ticket",
  "footprints",
  "hourglass",
  "coins",
  "armchair",
  "concierge-bell",
  "calendar-clock",
  "app-window",
] as const;

/** Rialto knows no hospitality words (the registry names the picture, the app names the resource). */
const HOSPITALITY_WORDS = [
  "venue",
  "floor",
  "plan",
  "section",
  "table",
  "service",
  "booking",
  "widget",
  "hours",
  "regular",
  "seasonal",
  "special",
  "closure",
  "guest",
  "reservation",
  "party",
  "deposit",
  "no-show",
  "walk-in",
  "waitlist",
  "availability",
];

describe("identity icon category", () => {
  it("holds exactly the 21 identity glyphs, each resolving to an icon", () => {
    const concepts = getIconsByCategory("identity").map((e) => e.concept);
    expect([...concepts].sort()).toEqual([...IDENTITY_GLYPHS].sort());
    for (const concept of IDENTITY_GLYPHS) expect(getIcon(concept)).toBeDefined();
  });

  it("uses a distinct icon component per glyph", () => {
    const icons = getIconsByCategory("identity").map((e) => e.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it("names no glyph for a hospitality term", () => {
    for (const concept of IDENTITY_GLYPHS) {
      for (const word of HOSPITALITY_WORDS) {
        expect(concept, `${concept} contains "${word}"`).not.toContain(word);
      }
    }
  });
});
