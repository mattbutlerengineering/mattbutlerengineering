import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The suggestion list is portaled to <body> with position: fixed, so it competes with rialto's
 * Dialog and Drawer at the root. Those z-index values are literals in rialto, above every
 * --rialto-z-* tier, so a token here would put the list behind the dialog that hosts the field.
 */
const zOf = (path: string, selector: string): number => {
  const css = readFileSync(resolve(process.cwd(), path), "utf8");
  const rule = new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  return Number(/z-index:\s*(\d+)/.exec(rule)?.[1]);
};

describe("GuestLookup suggestion list stacking", () => {
  const listbox = zOf("src/components/crm/GuestLookup.module.css", ".listbox");

  it("sits at or above rialto's Dialog overlay", () => {
    const dialog = zOf("../../packages/rialto/src/components/Dialog/Dialog.module.css", ".overlay");
    expect(listbox).toBeGreaterThanOrEqual(dialog);
  });

  it("sits above rialto's Drawer panel", () => {
    const drawer = zOf("../../packages/rialto/src/components/Drawer/Drawer.module.css", ".panel");
    expect(listbox).toBeGreaterThan(drawer);
  });
});
