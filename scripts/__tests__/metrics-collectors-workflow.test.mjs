/**
 * Structural guard for .github/workflows/metrics-collectors.yml (#5528).
 *
 * The workflow originally ran two collectors that were only ever invoked
 * from a Claude Code Remote cloud session, which has neither production
 * egress nor the `gh` CLI. Actions runners have both. The booking-funnel
 * domain-metrics collector was retired in #5561 — it needed a production
 * venue id and auth token nobody would provision, so it never produced a
 * row. Only the review-burden collector remains, and that fix is only real
 * if the workflow keeps running it, keeps committing what it produces, and
 * keeps reporting honestly when it produces nothing — so those properties
 * are asserted here rather than left to a reader's memory, alongside an
 * explicit pin that the retired collector stays gone.
 *
 * Deliberately a text-level check on the real workflow file, matching the
 * house style (see auto-qa-tune-workflow.test.mjs, ci-node-matrix.test.mjs).
 */

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW_PATH = resolve(ROOT, ".github/workflows/metrics-collectors.yml");
const WORKFLOW = readFileSync(WORKFLOW_PATH, "utf8");

describe("metrics-collectors workflow triggers", () => {
  it("runs on a schedule — an on-demand-only workflow is the status quo it replaces", () => {
    expect(WORKFLOW).toMatch(/^on:/m);
    expect(WORKFLOW).toMatch(/schedule:/);
    expect(WORKFLOW).toMatch(/cron: "[^"]+"/);
  });

  it("also accepts workflow_dispatch, so a human can prove it runs without waiting a day", () => {
    expect(WORKFLOW).toMatch(/workflow_dispatch:/);
  });

  it("does not collide with an existing cron in the scheduled fleet", () => {
    const cronOf = (text) => [...text.matchAll(/cron: "([^"]+)"/g)].map((m) => m[1]);
    const ours = cronOf(WORKFLOW);
    expect(ours.length).toBeGreaterThan(0);

    const workflowsDir = join(ROOT, ".github", "workflows");
    const others = readdirSync(workflowsDir)
      .filter((f) => (f.endsWith(".yml") || f.endsWith(".yaml")) && f !== "metrics-collectors.yml")
      .flatMap((f) => cronOf(readFileSync(join(workflowsDir, f), "utf8")));

    for (const cron of ours) {
      expect(others, `${cron} is already taken by another workflow`).not.toContain(cron);
    }
  });
});

describe("metrics-collectors workflow runs the review-burden collector", () => {
  it("runs the review-burden collector", () => {
    expect(WORKFLOW).toMatch(/node scripts\/acmm\/review-burden-metrics\.js/);
  });

  it("gives the review-burden collector a token for the `gh` calls it shells out to", () => {
    expect(WORKFLOW).toMatch(/GH_TOKEN/);
    expect(WORKFLOW).toMatch(/pull-requests:\s*(read|write)/);
  });

  it("no longer runs or references the retired domain-metrics collector (#5561)", () => {
    // The collector needed a production venue id and auth token nobody would
    // provision, so it never produced a row and never could without a
    // human-supplied credential. Retired entirely rather than left disabled.
    expect(WORKFLOW).not.toMatch(/collect-domain-metrics\.mjs/);
    expect(WORKFLOW).not.toMatch(/DOMAIN_METRICS_VENUE_ID/);
    expect(WORKFLOW).not.toMatch(/DOMAIN_METRICS_API_BASE_URL/);
    expect(WORKFLOW).not.toMatch(/DOMAIN_METRICS_TOKEN/);
  });
});

// The rows go to the orphan metrics-data branch by direct push
// (scripts/metrics-data.mjs): no PR, no CI run, and no fixed automation
// branch to reset and drop an unmerged row.
describe("metrics-collectors workflow persists what it collected", () => {
  const job = getJob(loadWorkflow(WORKFLOW_PATH), "collect");
  const at = (re) => job.steps.findIndex((s) => re.test(s.run ?? ""));

  it("checks out metrics-data before the first collector writes", () => {
    const pullAt = at(/node scripts\/metrics-data\.mjs pull/);
    expect(pullAt).toBeGreaterThan(-1);
    expect(pullAt).toBeLessThan(at(/node scripts\/acmm\/review-burden-metrics\.js/));
  });

  it("pushes to metrics-data after the self-checks, and opens no PR", () => {
    const pushAt = at(/node scripts\/metrics-data\.mjs push -m /);
    // The last step re-raises a Search Console failure after the push (#11740).
    expect(pushAt).toBe(job.steps.length - 2);
    expect(pushAt).toBeGreaterThan(at(/node scripts\/metrics-freshness\.mjs/));
    expect(WORKFLOW).not.toMatch(/peter-evans\/create-pull-request/);
    expect(WORKFLOW).not.toMatch(/gh workflow run ci\.yml/);
    expect(WORKFLOW).not.toMatch(/metrics\/domain-metrics\.jsonl/);
  });
});

describe("metrics-collectors workflow self-check is not decorative", () => {
  it("runs the freshness check", () => {
    expect(WORKFLOW).toMatch(/node scripts\/metrics-freshness\.mjs/);
  });

  it("runs the freshness check AFTER the collector, so it grades this run", () => {
    const burdenAt = WORKFLOW.indexOf("node scripts/acmm/review-burden-metrics.js");
    const freshnessAt = WORKFLOW.indexOf("node scripts/metrics-freshness.mjs");

    expect(freshnessAt).toBeGreaterThan(burdenAt);
  });

  it("sets pipefail on every run block that pipes, or the exit code is lost", () => {
    // GitHub's default shell is `bash -e` with NO pipefail, so
    // `node check.mjs | tee out` exits with tee's status — always 0 — and a
    // failing gate goes green. Any run: block containing a pipe must opt in.
    const runBlocks = WORKFLOW.split(/^\s+- name: /m).filter((block) =>
      /\|\s*(tee|grep|head|jq)\b/.test(block)
    );
    expect(runBlocks.length, "expected at least one piping run block to guard").toBeGreaterThan(0);
    for (const block of runBlocks) {
      expect(block, `piping block without pipefail:\n${block.slice(0, 200)}`).toMatch(
        /set -o pipefail/
      );
    }
  });

  it("never swallows an exit code with `|| true` or continue-on-error", () => {
    expect(WORKFLOW).not.toMatch(/\|\|\s*true/);
    // Sanctioned exceptions: best-effort collector steps (#5921, #6466),
    // isolated so a failure can't skip the PR flow — the freshness self-check
    // that follows them reports the failure instead.
    const sanctioned = [
      "Collect queue telemetry from merged agent PRs",
      "Reconcile queue telemetry",
      "Collect queueEfficiency sensor row",
      "Collect AI issue feedback",
      "Collect SDLC speed sensor row",
      // Re-raised by the last step so the run still ends red (#11740).
      "Collect Search Console performance",
    ];
    const swallowing = getJob(loadWorkflow(WORKFLOW_PATH), "collect")
      .steps.filter((s) => s["continue-on-error"] === true)
      .map((s) => s.name);
    expect(swallowing.sort()).toEqual([...sanctioned].sort());
  });

  it("acts on a non-zero freshness verdict instead of only printing it", () => {
    // Printing a verdict nobody reads is the decorative-gate failure mode.
    // The verdict has to reach a durable, deduped issue.
    expect(WORKFLOW).toMatch(/scripts\/lib\/file-issue-cli\.mjs/);
    expect(WORKFLOW).toMatch(/--dedupe-key/);
  });

  it("evaluates Search Console regressions and updates one SEO issue", () => {
    const steps = getJob(loadWorkflow(WORKFLOW_PATH), "collect").steps;
    const step = steps.find(
      (item) => item.name === "Detect Search Console week-over-week regression"
    );
    expect(step).toBeDefined();
    expect(step.if).toBe("steps.gsc.outcome == 'success'");
    expect(step.run).toContain("scripts/search-console-regression.mjs");
    expect(step.run).toContain('--dedupe-key "search-console-week-over-week"');
    expect(step.run).toContain('--comment-body-file "$body"');
    expect(step.run).toContain("--search-label seo");
    expect(steps.find((item) => item.name === "Metrics freshness self-check").env).toHaveProperty(
      "GSC_SERVICE_ACCOUNT_JSON",
      "${{ secrets.GSC_SERVICE_ACCOUNT_JSON }}"
    );
  });

  it("files the staleness issue WITHOUT the `ready` label", () => {
    // The most likely cause is a missing production secret only a human can
    // supply (#5527). A `ready` label would feed an unfixable issue to
    // implement-queue, where an agent burns a budget failing to fix it.
    //
    // Anchored on the label's END (closing quote or end-of-word), not just its
    // start: the looser /--label "?ready"?/ this replaced also matched
    // `--label "ready-for-human"`, which is a DIFFERENT label and the correct
    // one for the human-blocked issue. A guard that cannot tell `ready` from
    // `ready-for-human` either blocks the right label or waves through the
    // wrong one.
    const issueStep = WORKFLOW.slice(WORKFLOW.indexOf("file-issue-cli.mjs"));
    expect(issueStep).not.toMatch(/--label\s+"?ready"(?!-)|--label\s+ready(?![-\w])/);
    expect(issueStep).toMatch(/--label/);
  });

  it("files the actionable finding under its own dedupe key", () => {
    // The `metrics-collection-unconfigured` key existed for the
    // permanently-blocked domain-metrics credential (#5561); now that the
    // collector is retired, only the actionable key remains and dedupe keys
    // stay unique across every issue this workflow files.
    expect(WORKFLOW).toMatch(/--dedupe-key "metrics-collection-stale"/);
    expect(WORKFLOW).not.toMatch(/--dedupe-key "metrics-collection-unconfigured"/);

    const keys = [...WORKFLOW.matchAll(/--dedupe-key "([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("asks the check for machine-readable output so it CAN route", () => {
    // The partition only exists if the workflow reads it. A bare
    // `metrics-freshness.mjs` invocation cannot tell failures apart from
    // human-blocked findings from a collector whose credential is absent.
    expect(WORKFLOW).toMatch(/metrics-freshness\.mjs --json/);
    expect(WORKFLOW).toMatch(/\.failures \| length/);
  });

  it("files no human-blocked agent-spend issue — uninstrumented passes by design (#5627)", () => {
    // #3585 was decided as local-only spend recording (`--adapter claude-cli`),
    // so CI having no writer is the design, not a pending human call. The old
    // `agent-spend-uninstrumented` issue refiled #5627 with nothing to fix;
    // only the actionable `stalled`/`undeterminable` issue remains.
    expect(WORKFLOW).not.toMatch(/agent-spend-uninstrumented/);
    expect(WORKFLOW).toMatch(/--dedupe-key "agent-spend-telemetry-broken"/);
  });

  it("asks the agent-spend check for machine-readable output", () => {
    expect(WORKFLOW).toMatch(/agent-spend-telemetry\.mjs --json/);
  });

  it("gives every filed issue a distinct --contains probe", () => {
    // `fileIssue()` dedupes on the `--contains` substring as well as the key.
    // Two issues whose probes overlap dedupe into each other regardless of
    // how distinct their keys are.
    const probes = [...WORKFLOW.matchAll(/--contains "([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(probes).size).toBe(probes.length);
    for (const a of probes) {
      for (const b of probes) {
        if (a !== b) expect(a.includes(b)).toBe(false);
      }
    }
  });
});

describe("metrics-collectors workflow collects queue telemetry (#5921)", () => {
  it("runs the GitHub-derived queue-telemetry collector before the push step", () => {
    const run = WORKFLOW.indexOf("node scripts/collect-queue-telemetry-from-github.mjs");
    const pr = WORKFLOW.indexOf("node scripts/metrics-data.mjs push");
    expect(run).toBeGreaterThan(-1);
    expect(run).toBeLessThan(pr);
  });

  it("isolates the collector step's failure so the review-burden push still runs", () => {
    const step = WORKFLOW.match(
      /- name: Collect queue telemetry from merged agent PRs\n((?:(?! {6}- name:).*\n)+)/
    )?.[1];
    expect(step).toBeDefined();
    expect(step).toMatch(/^\s+continue-on-error: true$/m);
  });

  it("reconciles the rows it just appended, between the collector and the push step (#6931)", () => {
    const job = getJob(loadWorkflow(WORKFLOW_PATH), "collect");
    const at = (re) => job.steps.findIndex((s) => re.test(s.run ?? ""));
    const reconcileAt = at(/node scripts\/reconcile-queue-telemetry\.mjs/);
    expect(reconcileAt).toBeGreaterThan(-1);
    expect(reconcileAt).toBeGreaterThan(at(/collect-queue-telemetry-from-github\.mjs/));
    expect(reconcileAt).toBeLessThan(
      job.steps.findIndex((s) => s.name === "Push metrics to metrics-data")
    );
    // queueEfficiency must read the reconciled sink, not yesterday's.
    expect(reconcileAt).toBeLessThan(at(/record-queue-efficiency\.mjs/));
  });

  it("gives the reconcile step GITHUB_TOKEN and isolates its failure (#6931)", () => {
    const step = getStep(
      getJob(loadWorkflow(WORKFLOW_PATH), "collect"),
      "Reconcile queue telemetry"
    );
    expect(step.env.GH_TOKEN).toBe("${{ secrets.GITHUB_TOKEN }}");
    expect(step["continue-on-error"]).toBe(true);
  });
});

// #6466 — queueEfficiency and ai-issue-feedback were collected only by cloud
// routines whose tokens GitHub refuses, so the self-check read stale files.
// The workflow has a working GITHUB_TOKEN; it must run both collectors itself.
describe("metrics-collectors workflow runs the credential-blocked collectors (#6466)", () => {
  const workflow = loadWorkflow(WORKFLOW_PATH);
  const job = getJob(workflow, "collect");
  const indexOfStep = (re) => job.steps.findIndex((s) => re.test(s.run ?? ""));

  it.each([
    ["queueEfficiency", /node scripts\/record-queue-efficiency\.mjs/],
    ["ai-issue-feedback", /node scripts\/collect-ai-issue-feedback\.mjs/],
  ])("runs the %s collector before the freshness self-check", (_name, re) => {
    const at = indexOfStep(re);
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(indexOfStep(/metrics-freshness\.mjs/));
    expect(job.steps[at].env.GH_TOKEN).toBe("${{ secrets.GITHUB_TOKEN }}");
  });

  it("installs and builds gh-client first (the collectors import @mbe/gh-client)", () => {
    const setupAt = job.steps.findIndex((s) => s.uses === "./.github/actions/setup-workspace");
    const buildAt = indexOfStep(/pnpm build --filter @mbe\/gh-client/);
    expect(setupAt).toBeGreaterThan(-1);
    expect(buildAt).toBeGreaterThan(setupAt);
    expect(buildAt).toBeLessThan(indexOfStep(/record-queue-efficiency/));
  });

  it("grants the scopes the collectors' queries need", () => {
    expect(workflow.permissions.issues).toBeDefined();
    expect(workflow.permissions["pull-requests"]).toBeDefined();
    expect(workflow.permissions.contents).toBe("write");
    // No PR, so no CI dispatch: actions:write is no longer needed.
    expect(workflow.permissions.actions).toBeUndefined();
  });
});

describe("metrics-collectors workflow isolates a Search Console failure (#11740)", () => {
  const job = getJob(loadWorkflow(WORKFLOW_PATH), "collect");
  const idx = (name) => job.steps.findIndex((s) => s.name === name);

  it("lets the other metrics be checked and pushed, then fails the run", () => {
    const gsc = getStep(job, "Collect Search Console performance");
    expect(gsc.id).toBe("gsc");
    expect(gsc["continue-on-error"]).toBe(true);
    const last = job.steps[job.steps.length - 1];
    expect(job.steps.length - 1).toBeGreaterThan(idx("Push metrics to metrics-data"));
    expect(last.if).toMatch(/steps\.gsc\.outcome\s*==\s*'failure'/);
    expect(last.run).toMatch(/exit 1/);
  });
});
