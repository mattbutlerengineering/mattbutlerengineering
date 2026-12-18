import { expect, test } from "vitest";
import { findImpact } from "../../agents/fabric/impact.mjs";
import { finishReview, planReview } from "../orchestrate.mjs";
import { instructionChanges, renderWorkLog } from "../refresh-acmm-evidence.mjs";
import { checkReviewEvidence } from "../../plugins/acmm/scripts/review-evidence.js";

const sha = "a".repeat(40);
const timestamp = "2026-12-17T12:00:00.000Z";

test("hospitality review loads both prompts and rejects a stale specialist response", () => {
  const plan = planReview({ pr: 42, sha, files: ["apps/hospitality/src/Booking.tsx"] });
  expect(plan.map(({ prompt }) => prompt)).toHaveLength(2);
  expect(plan.every(({ prompt }) => prompt.includes("acceptance criteria"))).toBe(true);
  expect(planReview({ pr: 42, sha, files: ["apps/marketing/src/App.tsx"] })).toEqual([]);
  const reviews = plan.map(({ role }) => ({ role, sha, findings: "No findings" }));
  expect(finishReview({ pr: 42, sha, reviews })?.reviews).toHaveLength(2);
  reviews[1].sha = "b".repeat(40);
  expect(finishReview({ pr: 42, sha, reviews })).toBeNull();
});

test("multi-agent evidence requires a trusted comment about the current head", () => {
  const evidence = `reviewer-verdict: pass (score 8, threshold 7) at ${sha}
acmm-multi-agent-v1: #42 ${sha} hospitality-regression-review hospitality-test-coverage-review`;
  const body = { author_association: "MEMBER", created_at: timestamp, body: evidence };
  const getEvidence = (head, comment) =>
    checkReviewEvidence(".", {
      now: Date.parse(timestamp),
      execFileSyncFn: (_, args) =>
        JSON.stringify(
          args[1] === "search/issues"
            ? { items: [{ number: 42 }] }
            : args[1].endsWith("/comments")
              ? [comment]
              : { head: { sha: head } }
        ),
    });
  expect(getEvidence(sha, body).passed).toBe(true);
  expect(getEvidence("b".repeat(40), body).passed).toBe(false);
  expect(getEvidence(sha, { ...body, author_association: "NONE" }).passed).toBe(false);
  const pilot = {
    ...body,
    body: `## ACMM two-agent pilot
${evidence.split("\n")[1]}

### hospitality-regression-review
Follow-up concern found.

### hospitality-test-coverage-review
One test gap found.`,
  };
  expect(getEvidence(sha, pilot).passed).toBe(true);
  expect(
    getEvidence(sha, {
      ...pilot,
      body: pilot.body.split("### hospitality-test-coverage-review")[0],
    }).passed
  ).toBe(false);
});

test("reverse dependency impact follows transitive edges and terminates on cycles", () => {
  const node = (source, ...targets) => ({
    source,
    dependencies: targets.map((resolved) => ({ resolved })),
  });
  const result = findImpact(
    [
      node("packages/ui/src/input.ts", "apps/hospitality/src/Form.tsx"),
      node("apps/hospitality/src/Form.tsx", "packages/ui/src/input.ts"),
      node("apps/hospitality/src/App.tsx", "apps/hospitality/src/Form.tsx"),
      node("apps/marketing/src/App.tsx"),
    ],
    ["packages/ui/src/input.ts"]
  );
  expect(result).toEqual({
    files: ["apps/hospitality/src/App.tsx", "apps/hospitality/src/Form.tsx"],
    workspaces: ["apps/hospitality"],
    unresolved: [],
  });
});

test("the instruction collector requires a source and records only instruction paths", () => {
  const run = (_, args) =>
    args[0] === "log"
      ? `${sha}\t${timestamp}\tdocs: teach a lesson (#42)\t#38\n${"b".repeat(40)}\t${timestamp}\tdocs: unrelated (#43)\t\n`
      : "AGENTS.md\ndocs/unrelated.md\n";
  expect(instructionChanges(run, timestamp)).toEqual([
    { pr: 42, timestamp, file: "AGENTS.md", source: "#38", commit: sha },
  ]);
});

test("the dashboard attributes actual counts to the successful collection time", () => {
  const workLog = renderWorkLog({
    timestamp,
    issueQueries: [{ label: "audit", query: "is:issue", count: 2 }],
    attempts: [{ issue_number: 42 }, { issue_number: 43 }],
    merged: [{ pr_number: 80 }, { pr_number: 80 }],
  });
  expect(workLog).toContain(`Last successful collection: ${timestamp}`);
  expect(workLog).toContain("Queued fix attempts · 2");
  expect(workLog).toContain("Merged queue PRs · 1");
});
