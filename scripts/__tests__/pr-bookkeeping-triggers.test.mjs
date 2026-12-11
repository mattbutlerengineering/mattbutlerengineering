import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

// #10011: per-PR bookkeeping workflows skip cheaply when their outcome cannot
// change. A job skipped by `if:` takes no runner.
const read = (name) =>
  readFileSync(fileURLToPath(new URL(`../../.github/workflows/${name}`, import.meta.url)), "utf-8");

describe("auto-merge.yml (Auto-Merge Policy)", () => {
  const src = read("auto-merge.yml");

  it("skips pull_request_target events for PRs without the auto-merge label", () => {
    expect(src).toMatch(
      /github\.event_name == 'pull_request_target' &&\s*contains\(github\.event\.pull_request\.labels\.\*\.name, 'auto-merge'\)/
    );
  });

  // The `check_suite` trigger was a third copy of signals the other triggers
  // already carry, and it is gone. Of `scripts/merge-guard.mjs`'s three
  // conditions, the two that can change for a PR carrying `auto-merge` are
  // `CI Gate` green on the PR's CURRENT head and a `tier:*` label — the review
  // verdict (#11232) never binds, because every `auto-merge` producer opens
  // from `automation/*`, which `isBookkeepingPr` excludes. Both keep a trigger
  // below: `workflow_run: [CI]` for a CI run not dispatched by GITHUB_TOKEN
  // (one that was fires no `workflow_run`, so ci.yml's `Re-evaluate
  // auto-merge` step dispatches this workflow instead, #11688), and
  // `pull_request_target` `labeled`/`synchronize` for every label and head
  // change. A check suite belonging to any other workflow moves neither, so
  // its evaluation could only repeat one already made.
  // Measured over 2026-12-10T08:16:34Z..19:17:32Z (193 `auto-merge.yml` runs):
  // 31 `check_suite` runs reached a runner, every one of them on a head SHA a
  // `workflow_run` run had already evaluated, none enabled auto-merge, and
  // each billed the one-minute minimum for 6-23s of work — 67.5 billed
  // min/day. `merge-queue.yml`'s cron is the slow backstop.
  it("drops the check_suite trigger", () => {
    expect(src).not.toMatch(/^\s*check_suite:/m);
    expect(src).not.toContain("github.event.check_suite");
  });

  it("keeps a trigger for each input merge-guard reads", () => {
    const doc = load(src);
    const on = doc.on ?? doc[true];
    expect(on.workflow_run).toEqual({ workflows: ["CI"], types: ["completed"] });
    expect(on.pull_request_target.types).toEqual(
      expect.arrayContaining(["labeled", "synchronize"])
    );
    expect(src).toContain("github.event.workflow_run.conclusion == 'success'");
  });
});

describe("merge-queue.yml", () => {
  const src = read("merge-queue.yml");

  it("skips PR events unless the PR carries has-pr or needs-review", () => {
    expect(src).toContain("github.event_name != 'pull_request_target'");
    expect(src).toContain("contains(github.event.pull_request.labels.*.name, 'has-pr')");
    expect(src).toContain("contains(github.event.pull_request.labels.*.name, 'needs-review')");
  });

  it("still runs on schedule and dispatch, and keeps every PR event type", () => {
    expect(src).toContain("types: [labeled, unlabeled, synchronize, opened, reopened]");
    expect(src).toContain("schedule:");
    expect(src).toContain("workflow_dispatch");
  });
});

describe("ai-attribution.yml", () => {
  it("skips when agent-authored is already on the PR", () => {
    expect(read("ai-attribution.yml")).toMatch(
      /if: \$\{\{ !contains\(github\.event\.pull_request\.labels\.\*\.name, 'agent-authored'\) \}\}/
    );
  });
});

describe("adr-check.yml", () => {
  // ci.yml's architecture-audit chains to `prepare` (gated on has_code), so an
  // ADR-only markdown PR gets no check-adr there; this workflow must cover it.
  const doc = load(read("adr-check.yml"));
  const on = doc.on ?? doc[true];

  it("triggers on PRs only for check-adr inputs, including docs/adr/**", () => {
    expect(on.pull_request.branches).toEqual(["main"]);
    expect(on.pull_request.paths).toEqual(
      expect.arrayContaining([
        "docs/adr/**",
        "tools/cli/src/check-adr.ts",
        "tools/cli/src/commands/adr*.ts",
      ])
    );
  });

  it("still audits every push to main", () => {
    expect(on.push.branches).toEqual(["main"]);
    expect(on.push.paths).toBeUndefined();
  });
});
