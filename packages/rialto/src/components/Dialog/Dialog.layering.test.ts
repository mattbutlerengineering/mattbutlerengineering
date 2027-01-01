import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The overlay ladder. A Dialog asked from a Drawer (a confirm over a dirty form) is rendered
 * beside it, not inside it, so the two share one stacking context and only the numbers decide
 * which one a click reaches. jsdom ignores these stylesheets, so the values are read from source.
 */
const COMPONENTS = path.join(__dirname, "..");

function zIndex(component: string, selector: string): number {
  const css = fs.readFileSync(path.join(COMPONENTS, component, `${component}.module.css`), "utf-8");
  const match = new RegExp(`\\.${selector}\\s*\\{[^}]*?z-index:\\s*(\\d+)`, "s").exec(css);
  if (!match?.[1]) throw new Error(`no z-index on .${selector} in ${component}`);
  return Number(match[1]);
}

describe("overlay layering", () => {
  const dialog = zIndex("Dialog", "overlay");

  it("stacks a Dialog above a Drawer's overlay and panel, so its buttons are reachable", () => {
    expect(dialog).toBeGreaterThan(zIndex("Drawer", "overlay"));
    expect(dialog).toBeGreaterThan(zIndex("Drawer", "panel"));
  });

  it("opens the command palette above a Dialog: its shortcut works while one is open", () => {
    expect(zIndex("CommandPalette", "overlay")).toBeGreaterThan(dialog);
  });

  it("paints a page Popover over a Drawer and under a Dialog", () => {
    const popover = zIndex("Popover", "panel");
    expect(popover).toBeGreaterThanOrEqual(zIndex("Drawer", "panel"));
    expect(popover).toBeLessThan(dialog);
  });

  it("keeps a Select menu above a Dialog and the palette, and a Toast above all of them", () => {
    const palette = zIndex("CommandPalette", "overlay");
    expect(zIndex("Select", "dropdown")).toBeGreaterThan(palette);
    expect(zIndex("Toast", "container")).toBeGreaterThan(zIndex("Select", "dropdown"));
  });

  it("keeps a Card still while it holds an open Dialog, so its lift can't trap the overlay", () => {
    const css = fs.readFileSync(path.join(COMPONENTS, "Card", "Card.module.css"), "utf-8");
    const lift = css.indexOf("translateY(-3px)");
    const still = css.search(
      /\.card:has\(\[data-rialto-dialog-overlay\]\),\s*\.flat:has\(\[data-rialto-dialog-overlay\]\)\s*\{[^}]*transform: none !important;[^}]*transition: none;/
    );
    // `!important` because a tilt card carries its transform inline.
    expect(still).toBeGreaterThan(lift);
  });
});
