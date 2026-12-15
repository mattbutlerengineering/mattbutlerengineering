/**
 * Guard for #12088: docs/adr/README.md and the ADR files agree (row per file,
 * file per row, unique numbers, known statuses, existing supersession
 * targets). Pre-existing gaps are tolerated only via the ratchet allowlist
 * (ADR-064).
 */

import { describe, it, expect } from "vitest";
import { checkAdrIndex, findAdrIndexGaps } from "../check-adr-index.mjs";
import { applyAllowlist } from "../check-dockerfile-hygiene.mjs";

const row = (n, status = "active", file = `ADR-${n}-thing.md`) =>
  `| [ADR-${n}](${file}) | Title ${n} | ${status} | 2026-12-14 |`;
const readme = (...rows) =>
  [
    "# ADRs",
    "| ADR | Title | Status | Date |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    "## Statuses",
  ].join("\n");

describe("checkAdrIndex", () => {
  it("passes a consistent index", () => {
    const findings = checkAdrIndex({
      files: ["ADR-001-thing.md", "ADR-002-thing.md"],
      readme: readme(row("001"), row("002", "superseded (by ADR-001)")),
    });
    expect(findings).toEqual([]);
  });

  it("flags an ADR file with no README row (a)", () => {
    const findings = checkAdrIndex({
      files: ["ADR-001-thing.md", "ADR-002-thing.md"],
      readme: readme(row("001")),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "missing-row",
      file: "docs/adr/ADR-002-thing.md",
    });
  });

  it("flags a README row naming a missing file (b)", () => {
    const findings = checkAdrIndex({
      files: ["ADR-001-thing.md"],
      readme: readme(row("001"), row("002")),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "missing-file",
      file: "docs/adr/README.md",
      identifier: "ADR-002-thing.md",
    });
  });

  it("flags duplicated ADR numbers (c)", () => {
    const findings = checkAdrIndex({
      files: ["ADR-001-thing.md", "ADR-001-other.md"],
      readme: readme(row("001"), row("001", "active", "ADR-001-other.md")),
    });
    expect(findings.map((f) => f.rule)).toEqual(["duplicate-number"]);
    expect(findings[0].identifier).toBe("ADR-001");
  });

  it("flags an unknown status (d)", () => {
    const findings = checkAdrIndex({
      files: ["ADR-001-thing.md"],
      readme: readme(row("001", "maybe")),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "invalid-status",
      file: "docs/adr/README.md",
      identifier: "ADR-001-thing.md",
    });
  });

  it("accepts proposed and deprecated statuses", () => {
    const findings = checkAdrIndex({
      files: ["ADR-001-thing.md", "ADR-002-thing.md"],
      readme: readme(row("001", "proposed"), row("002", "deprecated")),
    });
    expect(findings).toEqual([]);
  });

  it("accepts provisional and amended (by ...) statuses, checking amend targets", () => {
    const ok = checkAdrIndex({
      files: ["ADR-001-thing.md", "ADR-002-thing.md", "ADR-003-thing.md"],
      readme: readme(
        row("001", "amended (by ADR-002, ADR-003)"),
        row("002", "provisional"),
        row("003")
      ),
    });
    expect(ok).toEqual([]);
    const bad = checkAdrIndex({
      files: ["ADR-001-thing.md"],
      readme: readme(row("001", "amended (by ADR-009)")),
    });
    expect(bad.map((f) => f.rule)).toEqual(["superseded-target-missing"]);
  });

  it("flags a superseded-by target that does not exist (e)", () => {
    const findings = checkAdrIndex({
      files: ["ADR-001-thing.md"],
      readme: readme(row("001", "superseded (by ADR-009)")),
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: "superseded-target-missing",
      identifier: "ADR-001-thing.md",
    });
    expect(findings[0].message).toContain("ADR-009");
  });
});

describe("ratchet allowlist", () => {
  const findings = checkAdrIndex({
    files: ["ADR-002-thing.md"],
    readme: readme(),
  });

  it("tolerates an allowlisted finding", () => {
    const allowlist = { "missing-row": { "docs/adr/ADR-002-thing.md": ["ADR-002-thing.md"] } };
    const { newViolations, staleEntries } = applyAllowlist(findings, allowlist);
    expect(newViolations).toEqual([]);
    expect(staleEntries).toEqual([]);
  });

  it("fails a new violation in an already-allowlisted file", () => {
    const more = checkAdrIndex({
      files: ["ADR-002-thing.md"],
      readme: readme(row("002", "maybe")),
    });
    const allowlist = { "invalid-status": { "docs/adr/README.md": ["ADR-999-gone.md"] } };
    expect(applyAllowlist(more, allowlist).newViolations).toHaveLength(1);
  });

  it("fails a stale allowlist entry", () => {
    const allowlist = { "missing-row": { "docs/adr/ADR-777-x.md": ["ADR-777-x.md"] } };
    expect(applyAllowlist([], allowlist).staleEntries).toHaveLength(1);
  });
});

describe("real tree", () => {
  it("has no violations beyond the allowlist and no stale entries", () => {
    const { newViolations, staleEntries } = findAdrIndexGaps();
    expect(newViolations).toEqual([]);
    expect(staleEntries).toEqual([]);
  });
});
