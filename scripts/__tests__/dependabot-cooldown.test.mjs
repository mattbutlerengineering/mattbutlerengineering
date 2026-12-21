import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const config = load(readFileSync(new URL("../../.github/dependabot.yml", import.meta.url), "utf8"));

describe("dependabot cooldown", () => {
  it("sets at least a 7-day cooldown on every update ecosystem", () => {
    expect(Array.isArray(config.updates)).toBe(true);
    expect(config.updates.length).toBeGreaterThan(0);
    for (const entry of config.updates) {
      expect(
        entry.cooldown?.["default-days"],
        `${entry["package-ecosystem"]} missing cooldown.default-days >= 7`
      ).toBeGreaterThanOrEqual(7);
    }
  });
});
