/**
 * Guard for #12091: infrastructure/resource-allowlist.json can only shrink.
 * Each section's entry count is pinned in infrastructure/resource-allowlist-count.json.
 */

import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkResourceAllowlistRatchet } from "../check-resource-allowlist-ratchet.mjs";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "check-resource-allowlist-ratchet.mjs"
);

const entry = (name) => ({ name, reason: "managed elsewhere" });

describe("checkResourceAllowlistRatchet", () => {
  it("passes when every section matches its pinned count and has reasons", () => {
    const allowlist = { workers: [entry("a")], dns_records: [] };
    expect(checkResourceAllowlistRatchet(allowlist, { workers: 1, dns_records: 0 })).toEqual([]);
  });

  it("flags a section with more entries than the count file", () => {
    const findings = checkResourceAllowlistRatchet(
      { workers: [entry("a"), entry("b")] },
      { workers: 1 }
    );
    expect(findings.map((f) => f.rule)).toEqual(["count-exceeded"]);
  });

  it("flags a count file higher than reality", () => {
    const findings = checkResourceAllowlistRatchet({ workers: [entry("a")] }, { workers: 2 });
    expect(findings.map((f) => f.rule)).toEqual(["count-stale"]);
  });

  it("flags an entry without a non-empty reason", () => {
    const findings = checkResourceAllowlistRatchet(
      { workers: [{ name: "a" }, { name: "b", reason: "  " }] },
      { workers: 2 }
    );
    expect(findings.map((f) => f.rule)).toEqual(["missing-reason", "missing-reason"]);
  });

  it("treats a section absent from the count file as pinned at zero", () => {
    const findings = checkResourceAllowlistRatchet({ workers: [entry("a")] }, {});
    expect(findings.map((f) => f.rule)).toEqual(["count-exceeded"]);
  });

  it("flags a count-file section the allowlist no longer has only when its count is above zero", () => {
    expect(checkResourceAllowlistRatchet({}, { workers: 0 })).toEqual([]);
    expect(checkResourceAllowlistRatchet({}, { workers: 1 }).map((f) => f.rule)).toEqual([
      "count-stale",
    ]);
  });
});

describe("CLI", () => {
  const dirs = [];
  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
  });

  function run(allowlist, counts) {
    const root = mkdtempSync(join(tmpdir(), "resource-ratchet-"));
    dirs.push(root);
    mkdirSync(join(root, "infrastructure"), { recursive: true });
    writeFileSync(
      join(root, "infrastructure", "resource-allowlist.json"),
      JSON.stringify(allowlist)
    );
    writeFileSync(
      join(root, "infrastructure", "resource-allowlist-count.json"),
      JSON.stringify(counts)
    );
    try {
      execFileSync("node", [SCRIPT, "--root", root], { encoding: "utf-8", stdio: "pipe" });
      return 0;
    } catch (error) {
      return error.status;
    }
  }

  it("exits 0 on a clean tree", () => {
    expect(run({ workers: [entry("a")] }, { workers: 1 })).toBe(0);
  });

  it("exits 1 when an entry is added without raising the count", () => {
    expect(run({ workers: [entry("a"), entry("b")] }, { workers: 1 })).toBe(1);
  });
});
