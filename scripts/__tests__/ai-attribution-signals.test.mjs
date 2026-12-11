import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matchesAgentBranch, hasClaudeTrailer } from "../lib/ai-attribution-signals.mjs";

const workflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/ai-attribution.yml", import.meta.url)),
  "utf-8"
);

describe("matchesAgentBranch (#11771 signal 2)", () => {
  it.each([
    "claude/jolly-shannon-0dbamw",
    "claude-fix-thing",
    "worktree-agent-a893c27f222d1324b",
    "fix/mbe-dev-speed-reviewed-merge-push-sweep",
    "fix/mbe-dev-speed-push-has-code",
    "automation/visual-baseline-regen/marketing",
    "metrics/daily-2026-12-11",
    "conductor/batch-1",
    "agent/foo",
    "agent-foo",
    "ai-fix/123",
    "ai-fix-123",
    "chore/dependabot-bump",
    "chore/acmm-daily-audit-2026-12-11",
  ])("matches %s", (branch) => {
    expect(matchesAgentBranch(branch)).toBe(true);
  });

  it.each(["feat/human-thing", "fix/typo", "main", "claudette", "", undefined])(
    "does not match %s",
    (branch) => {
      expect(matchesAgentBranch(branch)).toBe(false);
    }
  );
});

describe("hasClaudeTrailer (#11771 signal 3)", () => {
  it("fires on a Co-Authored-By: Claude commit message", () => {
    const msgs = [
      "fix: x\n\nCloses #1\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>",
    ];
    expect(hasClaudeTrailer(msgs)).toBe(true);
  });

  it("does not fire on human-only commits or empty input", () => {
    expect(hasClaudeTrailer(["fix: x\n\nCo-Authored-By: Matt <m@x.com>"])).toBe(false);
    expect(hasClaudeTrailer([])).toBe(false);
  });
});

describe("ai-attribution.yml wiring (#11771)", () => {
  it("decides once per PR: no synchronize trigger", () => {
    expect(workflow).toMatch(/types: \[opened, reopened\]/);
    expect(workflow).not.toMatch(/synchronize/);
  });

  it("reads PR commits from the API instead of an unresolvable origin/main range", () => {
    expect(workflow).not.toContain("origin/main..HEAD");
    expect(workflow).toMatch(/pulls\/\$\{process\.env\.PR_NUMBER\}\/commits/);
  });

  // A PR branch cut before the module landed does not contain it, so the job
  // must run the base branch's copy, not the PR head's (#11793 failed on this).
  it("checks out the base commit, not the PR head", () => {
    const checkout = workflow.slice(workflow.indexOf("- name: Checkout"));
    const step = checkout.slice(0, checkout.indexOf("- name:", 10));
    expect(step).toContain("github.event.pull_request.base.sha");
    expect(step).not.toContain("head.sha");
  });

  it("uses the shared signals module", () => {
    expect(workflow).toContain("scripts/lib/ai-attribution-signals.mjs");
  });
});
