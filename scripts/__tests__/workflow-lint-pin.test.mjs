import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { countIgnoreEntries } from "../lib/actionlint-ignore.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/workflow-lint.yml"), "utf8");
const CONFIG = readFileSync(resolve(ROOT, ".github/actionlint.yaml"), "utf8");

const PINNED_VERSION = "1.7.12";
// linux_amd64 tarball, from actionlint_1.7.12_checksums.txt on the release.
const PINNED_SHA256 = "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8";
/** Ratchet: the ignore list may only shrink. Lower this as findings are fixed. */
const MAX_IGNORE_ENTRIES = 19;

describe("workflow-lint.yml actionlint pin (ADR-064, #12089)", () => {
  it("pins an exact version and the tarball checksum", () => {
    expect(WORKFLOW.match(/ACTIONLINT_VERSION:\s*"([^"]+)"/)?.[1]).toBe(PINNED_VERSION);
    expect(WORKFLOW.match(/ACTIONLINT_SHA256:\s*"([^"]+)"/)?.[1]).toBe(PINNED_SHA256);
  });

  it("verifies the checksum before extracting, and asserts the installed version", () => {
    const sum = WORKFLOW.indexOf("sha256sum -c");
    const extract = WORKFLOW.indexOf("tar -xzf");
    expect(sum).toBeGreaterThan(-1);
    expect(extract).toBeGreaterThan(sum);
    expect(WORKFLOW).toContain('-version | head -n 1 | grep -Fx "$ACTIONLINT_VERSION"');
  });

  it("is path-filtered to workflow changes and never floats to latest", () => {
    expect(WORKFLOW).toMatch(/paths:\s*\n\s*- "\.github\/workflows\/\*\*"/);
    expect(WORKFLOW).not.toMatch(/releases\/latest/);
    expect(WORKFLOW).not.toMatch(/rhysd\/actionlint@/);
  });

  it("runs the linter with the committed config", () => {
    expect(WORKFLOW).toContain("-config-file .github/actionlint.yaml");
  });
});

describe("actionlint ignore-list ratchet", () => {
  it("counts single-quoted, unquoted and double-quoted entries, ignoring comments", () => {
    const yaml = [
      "paths:",
      "  a.yml:",
      "    ignore:",
      "      # burn-down: #1",
      '      - "SC2086"',
      "      - 'SC2129'",
      "      - SC2015",
      "  b.yml:",
      "    ignore:",
      '      - "SC1000"',
    ].join("\n");
    expect(countIgnoreEntries(yaml)).toBe(4);
  });

  it("does not grow past the committed count", () => {
    expect(countIgnoreEntries(CONFIG)).toBeLessThanOrEqual(MAX_IGNORE_ENTRIES);
  });

  it("gives every entry a burn-down comment", () => {
    const lines = CONFIG.split("\n");
    lines.forEach((line, i) => {
      if (/^\s+- \S/.test(line)) {
        expect(lines[i - 1]).toMatch(/^\s+# burn-down: #\d+$/);
      }
    });
  });
});
