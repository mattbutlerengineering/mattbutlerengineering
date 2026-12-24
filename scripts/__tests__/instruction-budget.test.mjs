import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUDGET_BYTES,
  SUBTREE_CLAUDE_BUDGET_BYTES,
  alwaysLoadedRules,
  hasPathsFrontmatter,
  subtreeClaudeFiles,
} from "../check-instruction-budget.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

/**
 * Root CLAUDE.md and every `.claude/rules/*.md` without `paths:` frontmatter
 * load into every Claude Code session before any work starts. gotchas.md grew
 * 19 KB -> 113 KB in under three months because fix PRs appended incident
 * narratives to it; it was compressed back to ~20 KB with domain sections moved
 * to path-scoped siblings. These ceilings stop that from silently recurring.
 *
 * Limits live in scripts/check-instruction-budget.mjs. Raising a ceiling is
 * allowed, but it should be a deliberate diff to that file, not a side effect of an unrelated fix. Prefer compressing an entry or
 * moving it to a path-scoped sibling.
 */
describe("always-loaded instruction budget", () => {
  it("every unscoped rules file has an explicit budget", () => {
    // A new always-loaded rules file must be budgeted on purpose, or given
    // `paths:` frontmatter so it loads only when matching files are read.
    const unbudgeted = alwaysLoadedRules(ROOT).filter((rel) => !(rel in BUDGET_BYTES));
    expect(unbudgeted).toEqual([]);
  });

  it.each(Object.entries(BUDGET_BYTES))("%s stays within %i bytes", (rel, limit) => {
    const size = Buffer.byteLength(readFileSync(resolve(ROOT, rel), "utf8"));
    expect(size).toBeLessThanOrEqual(limit);
  });

  // The queue profile is read whole by every implement-queue session, so it
  // must stay under the pre-bash read guard (#11005).
  it("budgets the implement-queue profile below the 15 KB read guard", () => {
    expect(BUDGET_BYTES[".claude/implement-queue.md"]).toBeLessThan(15_000);
  });

  it("recognises path-scoped rules files", () => {
    expect(hasPathsFrontmatter('---\npaths:\n  - "a/**"\n---\n# x')).toBe(true);
    expect(hasPathsFrontmatter("# Known gotchas\n\npaths: not frontmatter")).toBe(false);
  });

  it("keeps AGENTS.md within its byte budget", () => {
    expect(BUDGET_BYTES["AGENTS.md"]).toBe(12_000);
    const size = Buffer.byteLength(readFileSync(resolve(ROOT, "AGENTS.md"), "utf8"));
    expect(size).toBeLessThanOrEqual(BUDGET_BYTES["AGENTS.md"]);
  });

  it("keeps every tracked subtree CLAUDE.md within the subtree budget", () => {
    const files = subtreeClaudeFiles(ROOT);
    expect(files.length).toBeGreaterThan(0);
    expect(files).not.toContain("CLAUDE.md");
    const over = files
      .map((rel) => ({
        rel,
        size: Buffer.byteLength(readFileSync(resolve(ROOT, rel), "utf8")),
      }))
      .filter(({ size }) => size > SUBTREE_CLAUDE_BUDGET_BYTES);
    expect(over).toEqual([]);
  });
});
