import { describe, it, expect } from "vitest";
import { createElement, type ReactElement } from "react";
import { render } from "@testing-library/react";
import { getIcon } from "@mattbutlerengineering/rialto";
import { buildNavSections } from "../nav-sections.js";
import type { VenueReadiness } from "../hooks/useVenueReadiness.js";
import { hasUtilityIcon, UtilityIcon } from "./UtilityIcon.js";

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

/** Items `DashboardLayout` adds around `buildNavSections` (Sign Out in Account, the Tools group). */
const LAYOUT_ITEM_IDS = ["signout", "chat"] as const;

describe("UtilityIcon", () => {
  it("gives every nav item a mark: a resource chip, or an icon of its own (never the file fallback)", () => {
    const items = [OPERATIONAL, SETUP].flatMap((readiness) =>
      buildNavSections(readiness, true).flatMap((section) => section.items)
    );
    const bare = [
      ...items.filter((item) => item.resource === undefined).map((i) => i.id),
      ...LAYOUT_ITEM_IDS,
    ];
    expect(bare.length).toBeGreaterThan(5);
    for (const id of bare) expect(hasUtilityIcon(id), id).toBe(true);
  });

  it.each([
    ["chat", "message"],
    ["signout", "logout"],
    ["menus", "utensils"],
    ["terminology", "book-open"],
    ["admin", "shield-check"],
    ["action-toggle-theme", "theme"],
  ])("draws the %s item with the %s icon, not the file fallback", (navId, concept) => {
    const paths = (ui: ReactElement) => render(ui).container.querySelector("svg")?.innerHTML;
    const Expected = getIcon(concept);
    expect(Expected).toBeDefined();
    const drawn = paths(<UtilityIcon navId={navId} />);
    expect(drawn).toBe(paths(createElement(Expected!)));
    expect(drawn).not.toBe(paths(<UtilityIcon navId="no-such-item" />));
  });
});
