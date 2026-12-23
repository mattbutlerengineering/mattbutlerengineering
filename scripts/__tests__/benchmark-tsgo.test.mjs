import { describe, expect, it } from "vitest";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  discoverTypecheckTargets,
  extractTypecheckProjects,
  formatBenchmarkMarkdown,
} from "../benchmark-tsgo.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("extractTypecheckProjects (#13266)", () => {
  it("parses bare tsc, -p, --project, and run-typecheck.mjs scripts", () => {
    expect(extractTypecheckProjects("tsc --noEmit")).toEqual(["tsconfig.json"]);
    expect(extractTypecheckProjects("tsc --noEmit -p tsconfig.test.json")).toEqual([
      "tsconfig.test.json",
    ]);
    expect(extractTypecheckProjects("tsc --noEmit --project tsconfig.eval.json")).toEqual([
      "tsconfig.eval.json",
    ]);
    expect(
      extractTypecheckProjects(
        "NODE_OPTIONS=--max-old-space-size=8192 node ../../scripts/run-typecheck.mjs tsconfig.json tsconfig.node.json tsconfig.e2e.json"
      )
    ).toEqual(["tsconfig.json", "tsconfig.node.json", "tsconfig.e2e.json"]);
  });
});

describe("discoverTypecheckTargets (#13266)", () => {
  it("discovers workspace packages with typecheck scripts", () => {
    const targets = discoverTypecheckTargets(ROOT);
    expect(targets.length).toBeGreaterThanOrEqual(25);
    const hosp = targets.find((t) => t.name === "@mbe/hospitality");
    const res = targets.find((t) => t.name === "@mbe/reservations-service");
    expect(hosp?.projects).toHaveLength(2);
    expect(res?.projects).toEqual(["tsconfig.json"]);
  });
});

describe("formatBenchmarkMarkdown (#13266)", () => {
  it("renders package rows, speedup ratio, mismatch count, and Go/No-Go line", () => {
    const md = formatBenchmarkMarkdown({
      tsgoVersion: "7.0.0-dev.20260707.2",
      packages: [{ name: "@mbe/hospitality", tscMs: 27389, tscCode: 0, tsgoMs: 4937, tsgoCode: 0 }],
      sumTscMs: 27389,
      sumTsgoMs: 4937,
      speedup: 5.55,
      mismatches: [],
    });
    expect(md).toContain("@mbe/hospitality");
    expect(md).toContain("5.55x");
    expect(md).toContain("Mismatches: **0/1**");
    expect(md).toContain("GO (staged local adoption)");
  });
});
