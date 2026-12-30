import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { checkWorkflow } from "../check-action-pins.mjs";
import {
  decideParallelReview,
  formatVerdictComment,
  isGuardrailPath,
  parseModelVerdict,
} from "../parallel-pr-review.mjs";
import { parseVerdict } from "../reviewed-merge.mjs";
import { findReviewVerdict } from "../lib/merge-review-evidence.mjs";

const ROOT = join(import.meta.dirname, "..", "..");

const SHA = "a".repeat(40);
const OLD_SHA = "b".repeat(40);

const basePr = (over = {}) => ({
  number: 99,
  state: "open",
  draft: false,
  headSha: SHA,
  headRefName: "feat/issue-123-something",
  author: "mattbutlerengineering",
  labels: [],
  ...over,
});

describe("isGuardrailPath", () => {
  it.each([
    ".github/workflows/ci.yml",
    ".claude/hooks/post-edit.sh",
    "docs/routines/mbe-feature-drain.md",
    "scripts/reviewed-merge.mjs",
    "scripts/merge-guard.mjs",
    "scripts/parallel-pr-review.mjs",
    "scripts/lib/merge-review-evidence.mjs",
    "CLAUDE.md",
    "AGENTS.md",
    "docs/adr/ADR-036.md",
    "docs/design/foo.md",
    "docs/features/x/prd.md",
    "docs/features/x/architecture.md",
  ])("flags %s as a guardrail path", (file) => {
    expect(isGuardrailPath(file)).toBe(true);
  });

  it.each(["apps/hospitality/src/App.tsx", "services/reservations/src/routes/foo.ts", "README.md"])(
    "allows normal product path %s",
    (file) => {
      expect(isGuardrailPath(file)).toBe(false);
    }
  );
});

describe("decideParallelReview", () => {
  it("requests a full review for an open, non-draft, non-guardrail PR", () => {
    expect(
      decideParallelReview({
        pr: basePr(),
        files: ["apps/hospitality/src/App.tsx"],
        comments: [],
        fastPath: false,
      })
    ).toMatchObject({ action: "review" });
  });

  it("takes fast-path with zero LLM calls when fastPath is true and no guardrail files changed", () => {
    expect(
      decideParallelReview({
        pr: basePr(),
        files: ["README.md"],
        comments: [],
        fastPath: true,
      })
    ).toMatchObject({ action: "fast-path" });
  });

  it("skips guardrail paths even when fastPath is true", () => {
    const d = decideParallelReview({
      pr: basePr(),
      files: [".github/workflows/ci.yml"],
      comments: [],
      fastPath: true,
    });
    expect(d.action).toBe("skip");
    expect(d.reason).toMatch(/guardrail/i);
  });

  it("skips drafts, closed PRs, needs-review holds, and bot branches", () => {
    expect(
      decideParallelReview({
        pr: basePr({ draft: true }),
        files: ["a.ts"],
        comments: [],
        fastPath: false,
      }).action
    ).toBe("skip");
    expect(
      decideParallelReview({
        pr: basePr({ state: "closed" }),
        files: ["a.ts"],
        comments: [],
        fastPath: false,
      }).action
    ).toBe("skip");
    expect(
      decideParallelReview({
        pr: basePr({ labels: ["needs-review"] }),
        files: ["a.ts"],
        comments: [],
        fastPath: false,
      }).action
    ).toBe("skip");
    expect(
      decideParallelReview({
        pr: basePr({ headRefName: "changeset-release/main" }),
        files: ["package.json"],
        comments: [],
        fastPath: false,
      }).action
    ).toBe("skip");
  });

  it("skips when the current head SHA already has a trusted verdict, but reviews after a new push", () => {
    const existing = [
      {
        body: `reviewed-merge: ${SHA} PASS 8/10\n\nLooks good.`,
        user: { login: "github-actions[bot]" },
        author_association: "NONE",
        created_at: "2026-12-19T00:00:00Z",
      },
    ];
    expect(
      decideParallelReview({ pr: basePr(), files: ["a.ts"], comments: existing, fastPath: false })
        .action
    ).toBe("skip");

    const stale = [
      {
        body: `reviewed-merge: ${OLD_SHA} PASS 8/10`,
        user: { login: "github-actions[bot]" },
        author_association: "NONE",
        created_at: "2026-12-19T00:00:00Z",
      },
    ];
    expect(
      decideParallelReview({ pr: basePr(), files: ["a.ts"], comments: stale, fastPath: false })
        .action
    ).toBe("review");
  });
});

describe("parseModelVerdict", () => {
  it("parses a JSON code fence with pass and score >= 7", () => {
    const raw =
      'Notes here.\n```json\n{"decision":"pass","score":9,"summary":"All checks met."}\n```';
    expect(parseModelVerdict(raw)).toEqual({
      ok: true,
      decision: "pass",
      score: 9,
      summary: "All checks met.",
    });
  });

  it("forces decision to flag when score < 7 even if model wrote pass", () => {
    const raw = '{"decision":"pass","score":6,"summary":"Missing edge case."}';
    expect(parseModelVerdict(raw)).toEqual({
      ok: true,
      decision: "flag",
      score: 6,
      summary: "Missing edge case.",
    });
  });

  it("fails closed to flag on malformed or empty output", () => {
    expect(parseModelVerdict("not json at all")).toMatchObject({ ok: false, decision: "flag" });
    expect(parseModelVerdict("")).toMatchObject({ ok: false, decision: "flag" });
  });
});

describe("formatVerdictComment", () => {
  it("formats a PASS comment that both reviewed-merge and merge-guard accept, ending with the automation marker", () => {
    const body = formatVerdictComment({
      headSha: SHA,
      verdict: { decision: "pass", score: 8, summary: "Clean diff." },
    });
    expect(parseVerdict(body)).toEqual({ sha: SHA, score: 8, fastPath: false });
    expect(
      findReviewVerdict(
        [
          {
            body,
            user: { login: "github-actions[bot]" },
            author_association: "NONE",
            created_at: "2026-12-19T00:00:00Z",
          },
        ],
        SHA
      )
    ).toBe("pass");
    expect(body.trimEnd().endsWith("<!-- mbe-automation -->")).toBe(true);
  });

  it("formats a fast-path comment accepted by reviewed-merge", () => {
    const body = formatVerdictComment({ headSha: SHA, verdict: { fastPath: true } });
    expect(parseVerdict(body)).toEqual({ sha: SHA, score: null, fastPath: true });
    expect(body.trimEnd().endsWith("<!-- mbe-automation -->")).toBe(true);
  });

  it("formats a FLAG comment recognized as flag by merge-guard and rejected by reviewed-merge", () => {
    const body = formatVerdictComment({
      headSha: SHA,
      verdict: { decision: "flag", score: 5, summary: "Missing null guard." },
    });
    expect(parseVerdict(body)).toBeNull();
    expect(
      findReviewVerdict(
        [
          {
            body,
            user: { login: "github-actions[bot]" },
            author_association: "NONE",
            created_at: "2026-12-19T00:00:00Z",
          },
        ],
        SHA
      )
    ).toBe("flag");
    expect(body.trimEnd().endsWith("<!-- mbe-automation -->")).toBe(true);
  });
});

describe("parallel-pr-review.yml security and hygiene pins", () => {
  const wf = readFileSync(join(ROOT, ".github", "workflows", "parallel-pr-review.yml"), "utf8");

  it("pins every external action to a commit SHA", () => {
    expect(checkWorkflow("parallel-pr-review.yml", wf).errors).toEqual([]);
  });

  it("checks out the base branch, not the pull request's own files (#15032)", () => {
    const checkouts = load(wf).jobs.review.steps.filter((s) =>
      s.uses?.startsWith("actions/checkout@")
    );
    expect(checkouts.map((s) => s.with.ref)).toEqual(["${{ github.event.pull_request.base.ref }}"]);
  });

  it("never uses pull_request_target and gates on same-repo trusted authors", () => {
    expect(wf).not.toMatch(/pull_request_target/);
    expect(wf).toContain("github.event.pull_request.head.repo.full_name == github.repository");
    expect(wf).toContain(`contains(fromJSON('["OWNER","MEMBER","COLLABORATOR"]'),`);
    expect(wf).toContain("!github.event.pull_request.draft");
  });

  it("keeps contents read-only, bounds runtime, and cancels superseded runs per PR", () => {
    expect(wf).toMatch(/^\s*contents:\s*read$/m);
    expect(wf).not.toMatch(/contents:\s*write/);
    expect(wf).not.toMatch(/write-all/);
    expect(wf).toMatch(/timeout-minutes:\s*\d+/);
    expect(wf).toContain("cancel-in-progress: true");
  });

  it("checks git status --porcelain before posting so a mutating reviewer fails closed", () => {
    expect(wf).toContain("git status --porcelain");
  });

  it("checks for an agent credential before invoking claude-code-action (#3585 keyless CI)", () => {
    expect(wf).toContain("steps.auth.outputs.has_key == 'true'");
    expect(wf).toContain(
      'if [ -n "${ANTHROPIC_API_KEY:-}" ] || [ -n "${CLAUDE_CODE_OAUTH_TOKEN:-}" ]; then'
    );
  });
});
