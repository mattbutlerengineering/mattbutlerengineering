import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflowPath = join(root, ".github/workflows/langfuse-release-gate.yml");
const workflow = readFileSync(workflowPath, "utf-8");
const parsed = load(workflow);
const script = readFileSync(join(root, "scripts/langfuse-release-gate.mjs"), "utf-8");

describe("langfuse-release-gate.yml (#11917)", () => {
  it("fires per release (Deploy Services completing) or a manual dispatch", () => {
    expect(parsed.on.workflow_run.workflows).toEqual(["Deploy Services"]);
    expect(parsed.on.workflow_run.types).toEqual(["completed"]);
    expect(parsed.on.workflow_run.branches).toEqual(["main"]);
    expect(parsed.on).toHaveProperty("workflow_dispatch");
  });

  it("runs the shared release-gate script and has least-privilege permissions", () => {
    expect(workflow).toContain("node scripts/langfuse-release-gate.mjs");
    expect(parsed.permissions).toEqual({ contents: "read", issues: "write" });
  });

  it("pins every action by full commit sha", () => {
    for (const line of workflow.split("\n").filter((l) => l.includes("uses:"))) {
      expect(line).toMatch(/@[0-9a-f]{40}/);
    }
  });
});

describe("langfuse-release-gate.mjs (#11917)", () => {
  it("reuses langfuse-triage's dedup and issue-body logic rather than duplicating it", () => {
    expect(script).toMatch(/from ["']\.\/langfuse-triage\.mjs["']/);
    expect(script).toContain("selectBadTurns");
    expect(script).toContain("decideLangfuseDedup");
    expect(script).toContain("buildBadTurnIssue");
  });

  it("reuses the shared issue-filing CLI's real deps rather than a raw gh issue create", () => {
    expect(script).toMatch(/from ["']\.\/lib\/file-issue-cli\.mjs["']/);
    expect(script).toContain("createRealDeps");
    expect(script).not.toMatch(
      /execFileSync\(\s*["']gh["'],\s*\[\s*["']issue["'],\s*["']create["']/
    );
  });

  it("never fetches the chat endpoint (no /api/gen spend)", () => {
    expect(script).not.toMatch(/fetch\([^)]*\/api\/gen/);
  });

  it("caps issues filed per run", () => {
    expect(script).toMatch(/MAX_ISSUES_PER_RUN\s*=\s*3/);
  });
});
