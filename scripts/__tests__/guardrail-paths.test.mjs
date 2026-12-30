import { describe, expect, it } from "vitest";
import { decideReviewedMerge } from "../reviewed-merge.mjs";
import { changedPaths, isGuardrailPath } from "../lib/guardrail-paths.mjs";

describe("changedPaths (#15032)", () => {
  it("names both sides of a rename", () => {
    const paths = changedPaths(
      [
        { filename: "docs/x.md", previous_filename: ".claude/rules/x.md" },
        { filename: "README.md" },
      ],
      2
    );
    expect(paths).toEqual(["docs/x.md", ".claude/rules/x.md", "README.md"]);
    expect(paths.some(isGuardrailPath)).toBe(true);
  });

  it.each([
    ["GitHub cut the list short", 2],
    ["the pull request gives no count", undefined],
  ])("is null when %s, and the merge job skips that pull request", (_case, count) => {
    const files = changedPaths([{ filename: "README.md" }], count);
    expect(files).toBeNull();
    const pr = { state: "open", draft: false, labels: ["reviewed"], files };
    expect(decideReviewedMerge({ pr, comments: [], ownerLogin: "acme", ciGate: null })).toEqual({
      action: "skip",
      reason: "GitHub did not list every changed file",
    });
  });
});
