import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const yml = readFileSync(new URL("../../.github/dependabot.yml", import.meta.url), "utf8");

describe("dependabot framer-motion 15 ignore (#11312)", () => {
  it("keeps framer-motion >=15 out of the production-deps group", () => {
    expect(yml).toMatch(/dependency-name: "framer-motion"\s*\n\s*versions: \[">=15\.0\.0"\]/);
  });
});
