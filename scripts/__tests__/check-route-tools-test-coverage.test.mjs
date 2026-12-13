/**
 * Regression test for the gap `gen-form-fill-tools.ts` sat in before this
 * check existed: a `routes/*-tools.ts` file with no sibling `.test.ts` looks
 * identical to a covered one — no red test, no lint error — until a live
 * regression surfaces it. See scripts/check-route-tools-test-coverage.mjs.
 */

import { describe, it, expect } from "vitest";

import {
  findMissingToolTests,
  formatFinding,
  listRouteFiles,
} from "../check-route-tools-test-coverage.mjs";
import { root } from "../dep-graph-discovery.mjs";

describe("findMissingToolTests", () => {
  it("flags a *-tools.ts file with no sibling .test.ts", () => {
    expect(
      findMissingToolTests([
        "services/agent/src/routes/foo-tools.ts",
        "services/agent/src/routes/bar-tools.ts",
        "services/agent/src/routes/bar-tools.test.ts",
      ])
    ).toEqual(["services/agent/src/routes/foo-tools.ts"]);
  });

  it("passes cleanly when every *-tools.ts file has its test", () => {
    expect(
      findMissingToolTests([
        "services/agent/src/routes/foo-tools.ts",
        "services/agent/src/routes/foo-tools.test.ts",
      ])
    ).toEqual([]);
  });

  it("ignores files that aren't *-tools.ts, like plain routes or fixtures", () => {
    expect(
      findMissingToolTests([
        "services/agent/src/routes/gen-agent-pages.ts",
        "services/agent/src/routes/rls-route-sweep.fixtures.ts",
      ])
    ).toEqual([]);
  });

  it("does not require a test for the test file itself", () => {
    expect(findMissingToolTests(["services/agent/src/routes/foo-tools.test.ts"])).toEqual([]);
  });
});

describe("formatFinding", () => {
  it("names both the tool file and its missing sibling", () => {
    const message = formatFinding("services/agent/src/routes/foo-tools.ts");
    expect(message).toContain("services/agent/src/routes/foo-tools.ts");
    expect(message).toContain("services/agent/src/routes/foo-tools.test.ts");
  });
});

describe("this repository", () => {
  it("has a sibling .test.ts for every routes/*-tools.ts file", () => {
    expect(findMissingToolTests(listRouteFiles(root))).toEqual([]);
  });
});
