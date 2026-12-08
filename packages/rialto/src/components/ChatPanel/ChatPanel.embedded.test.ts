/**
 * Hosts embed ChatPanel in a short box that clips its overflow (22rem on the staff forms).
 * jsdom has no layout, so these pin the rules that keep it usable there.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dir = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(resolve(dir, "ChatPanel.module.css"), "utf8");

describe("ChatPanel in a short embedded box (#11468)", () => {
  it("caps the composer in rem as well, so a tall screen cannot let it swallow the log", () => {
    expect(css).toMatch(/\.composer::after\s*\{[^}]*max-block-size:\s*min\(30vh,\s*8rem\)/);
  });

  it("leaves room around the log for its focus ring, which a clipping host would cut", () => {
    expect(css).toMatch(/\.messages\s*\{[^}]*margin:\s*var\(--rialto-space-2xs\)/);
  });
});
