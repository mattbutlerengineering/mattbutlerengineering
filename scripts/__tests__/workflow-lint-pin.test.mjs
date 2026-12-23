import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { countIgnoreEntries } from "../lib/actionlint-ignore.mjs";
import { countZizmorIgnoreEntries } from "../lib/zizmor-ignore.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/workflow-lint.yml"), "utf8");
const CONFIG = readFileSync(resolve(ROOT, ".github/actionlint.yaml"), "utf8");

const PINNED_VERSION = "1.7.12";
// linux_amd64 tarball, from actionlint_1.7.12_checksums.txt on the release.
const PINNED_SHA256 = "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8";
/** Ratchet: the ignore list may only shrink. Lower this as findings are fixed. */
const MAX_IGNORE_ENTRIES = 0;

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

  it("runs on every PR to main (no path filter) and never floats to latest", () => {
    const trigger = WORKFLOW.slice(WORKFLOW.indexOf("\non:"), WORKFLOW.indexOf("\nconcurrency:"));
    expect(trigger).toContain("branches: [main]");
    expect(trigger).not.toMatch(/paths(-ignore)?:/);
    expect(WORKFLOW).not.toMatch(/releases\/latest/);
    expect(WORKFLOW).not.toMatch(/rhysd\/actionlint@/);
  });

  it("supports workflow_dispatch with per-branch concurrency so bot PRs report actionlint (#13167)", () => {
    const trigger = WORKFLOW.slice(WORKFLOW.indexOf("\non:"), WORKFLOW.indexOf("\nconcurrency:"));
    expect(trigger).toContain("workflow_dispatch:");
    const concurrency = WORKFLOW.slice(
      WORKFLOW.indexOf("\nconcurrency:"),
      WORKFLOW.indexOf("\npermissions:")
    );
    expect(concurrency).toContain("github.event.pull_request.number");
    expect(concurrency).toContain("github.ref_name");
  });

  it("runs the linter with the committed config", () => {
    expect(WORKFLOW).toContain("-config-file .github/actionlint.yaml");
  });
});

const ZIZMOR_CONFIG = readFileSync(resolve(ROOT, ".github/zizmor.yml"), "utf8");
const ZIZMOR_VERSION = "1.33.1";
// zizmor-x86_64-unknown-linux-gnu.tar.gz, matching the release asset digest.
const ZIZMOR_SHA256 = "3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43";
/** Ratchet: the zizmor allowlist (rule plus workflow file) may only shrink. */
const MAX_ZIZMOR_IGNORE_ENTRIES = 63;

describe("workflow-lint.yml zizmor pin (ADR-064, #12412)", () => {
  it("pins an exact version and the tarball checksum", () => {
    expect(WORKFLOW.match(/ZIZMOR_VERSION:\s*"([^"]+)"/)?.[1]).toBe(ZIZMOR_VERSION);
    expect(WORKFLOW.match(/ZIZMOR_SHA256:\s*"([^"]+)"/)?.[1]).toBe(ZIZMOR_SHA256);
  });

  it("verifies the checksum before extracting, and asserts the installed version", () => {
    const sum = WORKFLOW.indexOf("sha256sum -c", WORKFLOW.indexOf("Install pinned zizmor"));
    const extract = WORKFLOW.indexOf("tar -xzf", WORKFLOW.indexOf("Install pinned zizmor"));
    expect(sum).toBeGreaterThan(-1);
    expect(extract).toBeGreaterThan(sum);
    expect(WORKFLOW).toContain('--version | grep -Fx "zizmor $ZIZMOR_VERSION"');
  });

  it("never floats to latest and runs offline with the committed config", () => {
    expect(WORKFLOW).not.toMatch(/zizmorcore\/zizmor\/releases\/latest/);
    expect(WORKFLOW).not.toMatch(/zizmorcore\/zizmor-action/);
    expect(WORKFLOW).toContain("--offline --no-progress --config .github/zizmor.yml");
  });

  it("runs inside the single required actionlint job with !cancelled() isolation (#12819)", () => {
    expect(WORKFLOW).toMatch(/^ {2}actionlint:\n {4}name: actionlint/m);
    expect(WORKFLOW).not.toMatch(/^ {2}zizmor:/m);
    expect(WORKFLOW.match(/uses:\s*actions\/checkout@/g)).toHaveLength(1);
    expect(WORKFLOW).toContain(
      "if: ${{ !cancelled() && steps.install-actionlint.outcome == 'success' }}"
    );
    expect(WORKFLOW).toContain("if: ${{ !cancelled() }}");
    expect(WORKFLOW).toContain(
      "if: ${{ !cancelled() && steps.install-zizmor.outcome == 'success' }}"
    );
  });
});

describe("zizmor allowlist ratchet", () => {
  it("counts quoted, line:col and multi-rule entries, ignoring comments", () => {
    const yaml = [
      "rules:",
      "  artipacked:",
      "    ignore:",
      "      # burn-down: #1",
      "      - a.yml",
      '      - "b.yml"',
      "      - c.yml:12:3",
      "  adhoc-packages:",
      "    ignore:",
      "      - 'd.yml'",
      "  unpinned-uses:",
      "    config:",
      "      policies: {}",
    ].join("\n");
    expect(countZizmorIgnoreEntries(yaml)).toBe(4);
  });

  it("does not grow past the committed count", () => {
    expect(countZizmorIgnoreEntries(ZIZMOR_CONFIG)).toBeLessThanOrEqual(MAX_ZIZMOR_IGNORE_ENTRIES);
  });

  it("gives every entry a burn-down comment", () => {
    const lines = ZIZMOR_CONFIG.split("\n");
    lines.forEach((line, i) => {
      if (/^\s+- \S/.test(line)) {
        expect(lines[i - 1]).toMatch(/^\s+# burn-down: #\d+$/);
      }
    });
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
