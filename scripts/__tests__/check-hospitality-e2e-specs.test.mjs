import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AUTO_DISCOVERED_SPECS,
  e2eSourceFiles,
  findHospitalityE2eFindings,
  formatFinding,
} from "../check-hospitality-e2e-specs.mjs";

/**
 * The two protections this check carries used to live inside
 * `@mbe/hospitality`'s vitest suite, which is why every Playwright spec was an
 * input to a 452-second task (#10180). Moving them is only safe if they still
 * FAIL on the same inputs, so these cases assert the failures, not just a pass
 * on the real tree.
 */

/** A throwaway repo root holding just `apps/hospitality/e2e`. */
function fixtureRoot(files) {
  const root = mkdtempSync(join(tmpdir(), "hosp-e2e-check-"));
  const dir = join(root, "apps/hospitality/e2e");
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

/** Every auto-discovered spec present, with harmless contents. */
const presentSpecs = () =>
  Object.fromEntries(AUTO_DISCOVERED_SPECS.map((spec) => [spec, "export const ok = true;\n"]));

describe("check-hospitality-e2e-specs", () => {
  it("passes on the real repo tree", () => {
    expect(findHospitalityE2eFindings().findings).toEqual([]);
  });

  /**
   * `AUTO_DISCOVERED_SPECS` lives in two places: this script owns the
   * existence check, `e2e/workflow-coverage.test.ts` owns the `testIgnore` and
   * bare-`test:e2e` cases for the same specs. Nothing else compares them, so a
   * spec added to the test file alone would get a `testIgnore` guard and no
   * existence guard — green while the file is missing, which is the state the
   * existence case was written to catch. Equality here is the pin.
   */
  it("agrees with e2e/workflow-coverage.test.ts's AUTO_DISCOVERED_SPECS", () => {
    const source = readFileSync(
      new URL("../../apps/hospitality/e2e/workflow-coverage.test.ts", import.meta.url),
      "utf8"
    );
    const literal = source.match(/AUTO_DISCOVERED_SPECS = \[([^\]]*)\]/);
    expect(literal, "workflow-coverage.test.ts must declare the list as an array literal").not.toBe(
      null
    );
    const declared = [...literal[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(declared).toEqual(AUTO_DISCOVERED_SPECS);
  });

  it("fails when an E2E source takes today from the UTC day", () => {
    const root = fixtureRoot({
      ...presentSpecs(),
      "api-mocks.ts": "const today = new Date().toISOString().slice(0, 10);\n",
    });
    try {
      const { findings } = findHospitalityE2eFindings(root);
      expect(findings.map((f) => f.file)).toEqual(["apps/hospitality/e2e/api-mocks.ts"]);
      expect(formatFinding(findings[0])).toContain("new Date().toISOString().slice(0, 10)");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails when a Playwright spec takes today from the UTC day", () => {
    const root = fixtureRoot({
      ...presentSpecs(),
      "availability-walk.spec.ts": "const d = toDateString(new Date());\n",
    });
    try {
      const { findings } = findHospitalityE2eFindings(root);
      expect(findings.map((f) => f.file)).toEqual([
        "apps/hospitality/e2e/availability-walk.spec.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails when an auto-discovered spec has gone missing", () => {
    const [missing, ...rest] = AUTO_DISCOVERED_SPECS;
    const root = fixtureRoot(
      Object.fromEntries(rest.map((spec) => [spec, "export const ok = true;\n"]))
    );
    try {
      const { findings } = findHospitalityE2eFindings(root);
      expect(findings).toHaveLength(1);
      expect(findings[0].file).toBe(`apps/hospitality/e2e/${missing}`);
      expect(formatFinding(findings[0])).toContain("no longer exists");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("skips .test.ts files and Playwright's .auth storage state", () => {
    const root = fixtureRoot({
      ...presentSpecs(),
      "mid-month-clock.test.ts": "const d = new Date().toISOString().slice(0, 10);\n",
      ".auth/user.ts": "const d = new Date().toISOString().slice(0, 10);\n",
    });
    try {
      expect(findHospitalityE2eFindings(root).findings).toEqual([]);
      const swept = e2eSourceFiles(join(root, "apps/hospitality/e2e"));
      expect(swept.some((f) => f.includes(".auth"))).toBe(false);
      expect(swept.some((f) => f.endsWith(".test.ts"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
