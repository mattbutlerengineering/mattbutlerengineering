import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");

// #10168: every direct merge path asks merge-guard before it merges.
// Each entry: file, and the merge command that must be preceded by the guard.
const SITES = [
  { file: ".github/workflows/reviewed-merge.yml", merge: "-X PUT" },
  { file: ".claude/skills/ship-pr/SKILL.md", merge: "gh pr merge <N> --auto" },
  { file: ".claude/skills/ci-monitor/SKILL.md", merge: "gh pr merge <PR_NUMBER>" },
  { file: ".claude/implement-queue.md", merge: "gh pr merge <N> --auto" },
  { file: "docs/routines/mbe-daily-issue.md", merge: "gh api -X PUT" },
  { file: "docs/routines/mbe-feature-drain.md", merge: "Merge with REST" },
  { file: "docs/routines/mbe-prune.md", merge: "Merge with REST" },
];

describe("merge-guard call sites", () => {
  it.each(SITES)("$file runs merge-guard before its merge command", ({ file, merge }) => {
    const text = read(file);
    const guardAt = text.indexOf("scripts/merge-guard.mjs check");
    const mergeAt = text.indexOf(merge);
    expect(guardAt, "guard present").toBeGreaterThanOrEqual(0);
    expect(mergeAt, "merge command present").toBeGreaterThanOrEqual(0);
    expect(guardAt).toBeLessThan(mergeAt);
  });

  it("every merge-guard.mjs reference in workflows is a check call", () => {
    const wf = read(".github/workflows/reviewed-merge.yml");
    expect(wf).toMatch(/node scripts\/merge-guard\.mjs check --pr "\$pr" --sha "\$sha"/);
  });
});
