import { describe, it, expect } from "vitest";
import { shortcutKeys } from "./shortcuts.js";

describe("shortcutKeys", () => {
  it("returns the known shortcut's display tokens for mac and non-mac", () => {
    expect(shortcutKeys("templates", true)).toEqual(["⌥", "⇧", "T"]);
    expect(shortcutKeys("templates", false)).toEqual(["Alt", "Shift", "T"]);
  });

  it("throws for an id not in the shortcut table", () => {
    expect(() => shortcutKeys("not-a-real-shortcut")).toThrow(
      "Unknown shortcut: not-a-real-shortcut"
    );
  });
});
