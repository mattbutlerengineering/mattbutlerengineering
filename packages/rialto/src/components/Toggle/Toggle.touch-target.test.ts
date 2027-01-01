// @vitest-environment node
/** The label is what a finger hits: the track alone is 24px tall (#15613). */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const css = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "Toggle.module.css"),
  "utf-8"
);

describe("Toggle coarse-pointer touch target", () => {
  it("makes the label 44px tall for a finger, and only for a finger", () => {
    const coarse = /@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    expect(coarse).toMatch(/\.control\s*\{[^}]*min-block-size:\s*44px/);
    expect(css.replace(/@media[^{]*\{[\s\S]*?\n\}/g, "")).not.toMatch(/min-block-size/);
  });
});
