import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr (ws) and GHSA-2xrw-5p2q-h55j (js-yaml 4). */
describe("ws and js-yaml advisory floors (#15331, #15332)", () => {
  const lockfile = readFileSync(resolve(ROOT, "pnpm-lock.yaml"), "utf8");

  it.each([
    { name: "ws", major: 8, floor: [23, 2] },
    { name: "js-yaml", major: 4, floor: [3, 3] },
  ])("resolves no vulnerable $name in major $major", ({ name, major, floor }) => {
    const vulnerable = [...lockfile.matchAll(new RegExp(`^ {2}${name}@(\\S+):`, "gm"))]
      .map((match) => match[1])
      .filter((version) => {
        const [found, minor, patch] = version.split(".").map(Number);
        return found === major && (minor < floor[0] || (minor === floor[0] && patch < floor[1]));
      });
    expect(vulnerable).toEqual([]);
  });
});
