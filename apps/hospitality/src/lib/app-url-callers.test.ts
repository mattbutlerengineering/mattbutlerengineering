import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

/**
 * `${window.location.origin}/path` drops the `/hospitality` basename on
 * mattbutlerengineering.com, so the link 404s (#14285, the menu QR code).
 * Build in-app URLs with `appUrl()` instead.
 */
describe("in-app URLs", () => {
  it("are never built from window.location.origin by hand", () => {
    const offenders = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((path) => /\.tsx?$/.test(path) && !/\.(test|stories)\.tsx?$/.test(path))
      .filter((path) =>
        readFileSync(join(SRC, path), "utf8").includes("${window.location.origin}")
      );

    expect(offenders).toEqual([]);
  });
});
