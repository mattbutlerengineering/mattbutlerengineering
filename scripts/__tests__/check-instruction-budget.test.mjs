import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  BUDGET_BYTES,
  SUBTREE_CLAUDE_BUDGET_BYTES,
  findBudgetViolations,
  subtreeClaudeFiles,
} from "../check-instruction-budget.mjs";

/** A throwaway git repo holding root instruction files of the given sizes. */
function fixture({ claude, agents = 100, gotchas, profile = 100, extraRule, subtreeClaude }) {
  const root = mkdtempSync(join(tmpdir(), "instr-budget-"));
  mkdirSync(join(root, ".claude/rules"), { recursive: true });
  writeFileSync(join(root, "CLAUDE.md"), "x".repeat(claude));
  writeFileSync(join(root, "AGENTS.md"), "x".repeat(agents));
  writeFileSync(join(root, ".claude/rules/gotchas.md"), "x".repeat(gotchas));
  writeFileSync(join(root, ".claude/implement-queue.md"), "x".repeat(profile));
  if (extraRule) writeFileSync(join(root, ".claude/rules/extra.md"), "# always loaded\n");
  if (subtreeClaude) {
    for (const [rel, size] of Object.entries(subtreeClaude)) {
      mkdirSync(join(root, rel, ".."), { recursive: true });
      writeFileSync(join(root, rel), "x".repeat(size));
    }
  }
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  return root;
}

describe("findBudgetViolations (docs-lane instruction budget, #8396)", () => {
  it("budgets CLAUDE.md, AGENTS.md, gotchas.md and the implement-queue profile", () => {
    expect(BUDGET_BYTES).toEqual({
      "CLAUDE.md": 9_000,
      "AGENTS.md": 12_000,
      ".claude/rules/gotchas.md": 8_000,
      ".claude/implement-queue.md": 14_999,
    });
    expect(SUBTREE_CLAUDE_BUDGET_BYTES).toBe(8_000);
  });

  it("fails when AGENTS.md is one byte over", () => {
    const root = fixture({ claude: 100, agents: 12_001, gotchas: 100 });
    expect(findBudgetViolations(root)).toEqual([expect.stringContaining("AGENTS.md")]);
  });

  it("passes when subtree CLAUDE.md files are at budget and lists them without root", () => {
    const root = fixture({
      claude: 100,
      gotchas: 100,
      subtreeClaude: {
        "packages/foo/CLAUDE.md": SUBTREE_CLAUDE_BUDGET_BYTES,
        "services/bar/CLAUDE.md": 500,
      },
    });
    expect(subtreeClaudeFiles(root)).toEqual(["packages/foo/CLAUDE.md", "services/bar/CLAUDE.md"]);
    expect(findBudgetViolations(root)).toEqual([]);
  });

  it("fails when a subtree CLAUDE.md file is one byte over", () => {
    const root = fixture({
      claude: 100,
      gotchas: 100,
      subtreeClaude: { "packages/foo/CLAUDE.md": SUBTREE_CLAUDE_BUDGET_BYTES + 1 },
    });
    expect(findBudgetViolations(root)).toEqual([expect.stringContaining("packages/foo/CLAUDE.md")]);
  });

  it("fails when the implement-queue profile reaches 15,000 bytes (#11005)", () => {
    const root = fixture({ claude: 100, gotchas: 100, profile: 15_000 });
    expect(findBudgetViolations(root)).toEqual([
      expect.stringContaining(".claude/implement-queue.md"),
    ]);
  });

  it("passes when both files are within budget", () => {
    const root = fixture({ claude: 9_000, gotchas: 8_000 });
    expect(findBudgetViolations(root)).toEqual([]);
  });

  it("fails when gotchas.md is one byte over", () => {
    const root = fixture({ claude: 100, gotchas: 8_001 });
    expect(findBudgetViolations(root)).toEqual([
      expect.stringContaining(".claude/rules/gotchas.md"),
    ]);
  });

  it("fails when CLAUDE.md is one byte over", () => {
    const root = fixture({ claude: 9_001, gotchas: 100 });
    expect(findBudgetViolations(root)).toEqual([expect.stringContaining("CLAUDE.md")]);
  });

  it("fails on an always-loaded rules file with no budget", () => {
    const root = fixture({ claude: 100, gotchas: 100, extraRule: true });
    expect(findBudgetViolations(root)).toEqual([expect.stringContaining(".claude/rules/extra.md")]);
  });

  it("fails closed when a budgeted file is missing", () => {
    const root = fixture({ claude: 100, gotchas: 100 });
    execFileSync("git", ["rm", "-q", "-f", "CLAUDE.md"], { cwd: root });
    expect(findBudgetViolations(root)).toEqual([expect.stringContaining("CLAUDE.md")]);
  });
});
