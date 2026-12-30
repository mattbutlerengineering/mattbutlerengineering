import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => readFileSync(resolve(ROOT, rel), "utf8");
const GUARD = "scripts/merge-guard.mjs check";

// #10168: every direct merge path asks merge-guard before it merges.
// Each entry: file, and the markers of EVERY merge command in it. Every
// marker occurrence needs a guard occurrence after the previous marker
// occurrence and before it, so deleting any one guard fails.
const SITES = [
  {
    file: ".github/workflows/merge-queue.yml",
    markers: ["-X PUT", 'gh pr merge "$PR_NUMBER" --auto --squash --match-head-commit "$SHA"'],
  },
  { file: ".claude/skills/ship-pr/SKILL.md", markers: ["gh pr merge <N> --auto"] },
  { file: ".claude/skills/ci-monitor/SKILL.md", markers: ["gh pr merge <PR_NUMBER>"] },
  {
    file: ".claude/implement-queue.md",
    markers: ["gh pr merge <N> --auto --squash --delete-branch --match-head-commit"],
  },
  {
    file: "docs/routines/mbe-feature-drain.md",
    markers: ["Merge with REST", "squash-merge through REST"],
  },
  { file: "docs/routines/mbe-prune.md", markers: ["Merge with REST", "squash-merge through REST"] },
];

function occurrences(text, needle) {
  const found = [];
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) found.push(i);
  return found;
}

/** Merge-marker offsets that have no guard between the previous marker and themselves. */
function unguardedMerges(text, markers) {
  const merges = markers.flatMap((m) => occurrences(text, m)).sort((a, b) => a - b);
  const guards = occurrences(text, GUARD);
  return merges.filter((at, i) => {
    const prev = i === 0 ? -1 : merges[i - 1];
    return !guards.some((g) => g > prev && g < at);
  });
}

describe("merge-guard call sites", () => {
  it.each(SITES)("$file guards every merge command", ({ file, markers }) => {
    const text = read(file);
    expect(markers.flatMap((m) => occurrences(text, m)).length).toBeGreaterThan(0);
    expect(unguardedMerges(text, markers)).toEqual([]);
  });

  it("detects a merge with its guard removed", () => {
    const text = `${GUARD} --pr 1\nMERGE\n\nMERGE\n`;
    expect(unguardedMerges(text, ["MERGE"])).toHaveLength(1);
  });

  // #11232: the guard refuses an agent PR with no verdict, so every path that
  // reviews must post one BEFORE it calls the guard, or it deadlocks.
  it.each([
    ".claude/implement-queue.md",
    ".claude/skills/ship-pr/SKILL.md",
    ".claude/skills/ci-monitor/SKILL.md",
    "docs/routines/mbe-daily-issue.md",
    "docs/routines/mbe-feature-drain.md",
    "docs/routines/mbe-prune.md",
  ])("%s posts a verdict before the guard", (file) => {
    const text = read(file);
    const verdictAt = text.indexOf("reviewer-verdict");
    expect(verdictAt).toBeGreaterThan(-1);
    expect(verdictAt).toBeLessThan(text.lastIndexOf(GUARD));
  });

  // A `PASS fast-path` hand-off carries no review, so the guard classifies the
  // diff itself. This job installs nothing (it holds the PAT), so the guard
  // loads the classifier source, which needs the repo's Node (type stripping).
  it("the workflow sets up the repo's Node before the guard runs", () => {
    const wf = read(".github/workflows/merge-queue.yml");
    const setup = wf.indexOf("uses: actions/setup-node@");
    const guarded = wf.indexOf("merge-guard.mjs check");
    expect(setup).toBeGreaterThan(-1);
    expect(guarded).toBeGreaterThan(-1);
    expect(setup).toBeLessThan(guarded);
    expect(wf).toMatch(/node-version-file: \.nvmrc/);
  });

  it("the workflow passes the head SHA to the guard and grants statuses: read", () => {
    const wf = read(".github/workflows/merge-queue.yml");
    expect(wf).toMatch(
      /node scripts\/merge-guard\.mjs check --pr "\$pr" --sha "\$SHA" --arm-auto-merge/
    );
    expect(wf).toMatch(
      /node scripts\/merge-guard\.mjs check --pr "\$PR_NUMBER" --sha "\$SHA" --arm-auto-merge/
    );
    expect(wf).toMatch(/node scripts\/merge-guard\.mjs check --pr "\$pr" --sha "\$sha"; then/); // merges directly, never arm-only
    expect(wf).toMatch(/^permissions:[\s\S]*?^ {2}statuses: read$/m);
    expect(wf).toMatch(/GH_REPO: \$\{\{ github\.repository \}\}/);
  });
});
