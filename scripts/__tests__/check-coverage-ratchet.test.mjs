import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { THRESHOLD_FILES, evaluateRatchet, flattenThresholds } from "../check-coverage-ratchet.mjs";
import { REPO_AUDIT_CHECKS } from "../run-repo-audit.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PATH = ".coverage-thresholds.json";

const base = {
  global: { lines: 60, branches: 50 },
  packages: { "agent-core": { lines: 80, branches: 70 } },
  note: "ignored text",
};

function run(head, { baseJson = base, waivers = [] } = {}) {
  return evaluateRatchet({
    files: [{ path: PATH, base: baseJson, head }],
    waivers,
  });
}

describe("flattenThresholds", () => {
  it("keeps numeric leaves under dotted keys and drops text", () => {
    expect(flattenThresholds(base)).toEqual({
      "global.lines": 60,
      "global.branches": 50,
      "packages.agent-core.lines": 80,
      "packages.agent-core.branches": 70,
    });
  });
});

describe("evaluateRatchet", () => {
  it("passes when equal", () => {
    expect(run(base)).toEqual([]);
  });

  it("passes when a value rises", () => {
    expect(run({ ...base, global: { lines: 65, branches: 50 } })).toEqual([]);
  });

  it("passes when a package override is added", () => {
    const head = {
      ...base,
      packages: { ...base.packages, auth: { lines: 70, branches: 60 } },
    };
    expect(run(head)).toEqual([]);
  });

  it("fails when a value drops without a waiver", () => {
    const violations = run({ ...base, global: { lines: 59, branches: 50 } });
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("global.lines");
    expect(violations[0]).toContain("60");
    expect(violations[0]).toContain("59");
  });

  it("fails when a package override is removed without a waiver", () => {
    const violations = run({ ...base, packages: {} });
    expect(violations.join("\n")).toContain("packages.agent-core.lines");
    expect(violations.join("\n")).toContain("removed");
  });

  it("passes a drop covered by a matching waiver", () => {
    const waivers = [{ path: PATH, key: "global.lines", value: 58, issue: "#1" }];
    expect(run({ ...base, global: { lines: 58, branches: 50 } }, { waivers })).toEqual([]);
  });

  it("fails a drop below the waived value", () => {
    const waivers = [{ path: PATH, key: "global.lines", value: 58, issue: "#1" }];
    expect(run({ ...base, global: { lines: 57, branches: 50 } }, { waivers })).toHaveLength(1);
  });

  it("passes a removal covered by a null-value waiver", () => {
    const waivers = [
      { path: PATH, key: "packages.agent-core.lines", value: null, issue: "#1" },
      { path: PATH, key: "packages.agent-core.branches", value: null, issue: "#1" },
    ];
    expect(run({ ...base, packages: {} }, { waivers })).toEqual([]);
  });

  it("does not apply a waiver for a different path", () => {
    const waivers = [{ path: "other.json", key: "global.lines", value: 58, issue: "#1" }];
    expect(run({ ...base, global: { lines: 58, branches: 50 } }, { waivers })).toHaveLength(1);
  });

  it("skips a file the base lacks (new file case)", () => {
    expect(run(base, { baseJson: null })).toEqual([]);
  });

  it("fails when the head deletes a file the base has", () => {
    expect(run(null).length).toBeGreaterThan(0);
  });
});

describe("wiring", () => {
  it("checks both threshold files", () => {
    expect(THRESHOLD_FILES).toEqual([
      ".coverage-thresholds.json",
      "apps/hospitality/.coverage-thresholds.json",
    ]);
  });

  it("is part of repo-audit", () => {
    expect(REPO_AUDIT_CHECKS.map((c) => c.name)).toContain("check-coverage-ratchet");
  });

  it("is exposed as a package script", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
    expect(pkg.scripts["check:coverage-ratchet"]).toBe("node scripts/check-coverage-ratchet.mjs");
  });

  it("ships an empty waiver list", () => {
    const waivers = JSON.parse(
      readFileSync(join(ROOT, "scripts", "coverage-ratchet-waivers.json"), "utf-8")
    );
    expect(waivers).toEqual([]);
  });

  it("links ADR-061 from the thresholds note", () => {
    const file = JSON.parse(readFileSync(join(ROOT, PATH), "utf-8"));
    expect(file.note).toContain("ADR-061");
  });
});
