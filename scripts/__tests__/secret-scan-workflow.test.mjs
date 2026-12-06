import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

// #10847: gitleaks v8.28.0 exits 0 when its `git log` fails or the scanned range
// is empty, so the PR scan must prove the range exists and is readable itself.

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = readFileSync(join(repoRoot, ".github", "workflows", "secret-scan.yml"), "utf-8");

/** The text of each step, keyed by its `name:`. */
function stepsByName(text) {
  const parts = text.split(/\n {6}- (?=name:|uses:)/).slice(1);
  return Object.fromEntries(
    parts.map((part) => [/^name:\s*(.+)$/m.exec(part)?.[1]?.trim() ?? part.split("\n")[0], part])
  );
}

const steps = stepsByName(workflow);
const names = Object.keys(steps);
const scanStep = steps["Scan PR diff"];
const readStep = names.find((n) => /readable|range/i.test(n));

describe("secret-scan.yml fails closed on a bad scan range (#10847)", () => {
  it("pins gitleaks v8.28.0 and keeps a full-history checkout", () => {
    expect(workflow).toContain("gitleaks/releases/download/v8.28.0/gitleaks_8.28.0_linux_x64");
    expect(workflow).toMatch(/fetch-depth:\s*0/);
    expect(workflow).not.toMatch(/filter:\s*blob:none/);
  });

  it("requires BASE_SHA and a non-empty range in the PR scan step", () => {
    expect(scanStep).toBeDefined();
    expect(scanStep).toContain(': "${BASE_SHA:?');
    expect(scanStep).toMatch(/git rev-list --count "\$BASE_SHA\.\.HEAD"/);
    expect(scanStep).toMatch(/-eq 0|== *0/);
  });

  it("checks the range before gitleaks runs", () => {
    const guardAt = scanStep.indexOf("git rev-list --count");
    const gitleaksAt = scanStep.indexOf("gitleaks detect");
    expect(guardAt).toBeGreaterThan(-1);
    expect(gitleaksAt).toBeGreaterThan(guardAt);
  });

  it("has a pull_request-only step that reads the range under pipefail before the scan", () => {
    expect(readStep).toBeDefined();
    const step = steps[readStep];
    expect(step).toContain("github.event_name == 'pull_request'");
    expect(step).toContain("set -o pipefail");
    expect(step).toMatch(/git log -p -U0 "\$BASE_SHA\.\.HEAD" >\/dev\/null/);
    expect(names.indexOf(readStep)).toBeLessThan(names.indexOf("Scan PR diff"));
  });
});
