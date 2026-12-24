/**
 * Shape guard for .github/workflows/apps-visual.yml — the VR floor for
 * marketing and hospitality (docs/features/ui-quality-loop breakdown M5).
 *
 * The properties pinned here are the ones whose absence nothing else would
 * notice: each spec named by full path (a glob fails silently — #3955), each
 * suite publishing to its OWN sticky comment, the Auth0 credential kept away
 * from Dependabot builds, `pipefail` on a piped gate, and the workflow staying
 * advisory rather than a CI Gate dependency.
 *
 * Text-level, like the other *-workflow tests here.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/apps-visual.yml"), "utf8");
const CI = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf8");

const APPS = ["marketing", "hospitality"];

/** A top-level job's block, up to the next job key at two-space indent. */
function job(name) {
  const match = WORKFLOW.match(
    new RegExp(`^ {2}${name}:\\n([\\s\\S]*?)(?=^ {2}[\\w-]+:\\n|(?![\\s\\S]))`, "m")
  );
  expect(match, `job ${name} is missing`).not.toBeNull();
  return match[1];
}

describe.each(APPS)("apps-visual.yml — %s", (app) => {
  it("runs the visual spec by full path through the app's visual config", () => {
    const block = job(`${app}-visual`);
    expect(block).toContain(`apps/${app}/playwright.visual.config.ts`);
    expect(block).toContain(`apps/${app}/e2e/visual.spec.ts`);
  });

  // Building rialto alone is what broke this workflow's hospitality job for
  // days: `@mbe/types` and `@mbe/api-client` resolve their runtime export
  // condition to `dist/`, so the webServer's `vite build` failed with
  // `Rolldown failed to resolve import "@mbe/types"` and the job's own
  // conclusion was the only place it showed (#7042). The whole dependency
  // closure is the property worth pinning, not one package in it.
  it("builds the app's whole workspace dependency closure before the suite", () => {
    expect(job(`${app}-visual`)).toContain(`pnpm build --filter '@mbe/${app}^...'`);
  });

  // Hospitality's webServer builds in place; marketing's builds its own frozen
  // bundle into dist/visual, so a separate `vite build` into dist is unread (#10532).
  it("runs no separate app `vite build` outside the config's webServer", () => {
    expect(job(`${app}-visual`)).not.toMatch(/^\s+run: .*exec vite build/m);
  });

  it("uploads <app>-visual-diffs and <app>-visual-report", () => {
    const block = job(`${app}-visual`);
    expect(block).toContain(`name: ${app}-visual-diffs`);
    expect(block).toContain(`name: ${app}-visual-report`);
  });

  // One publisher job for both suites (#10009 / #10180): two sub-20-second jobs
  // each paid GitHub's 1-minute billing floor, so a run where both apps changed
  // bought two minutes for ~18 seconds of work. Each suite still publishes to
  // its OWN sticky comment, which is what VISUAL_SUITE selects.
  it("publishes to its own sticky comment with VISUAL_SUITE set to the app", () => {
    const block = job("publish-visual");
    expect(block).toMatch(new RegExp(`VISUAL_SUITE:\\s*${app}\\s*$`, "m"));
    expect(block).toContain(`name: ${app}-visual-diffs`);
    expect(block).toContain(`name: ${app}-visual-report`);
    expect(block).toContain("node scripts/publish-visual-diffs.mjs");
    expect(block).toMatch(/declined=true/);
  });

  // Per suite, so one app's artifacts never land on the other's.
  it("keeps each suite's downloads in their own directories", () => {
    const block = job("publish-visual");
    expect(block).toContain(`path: visual-report-${app}`);
    expect(block).toContain(`path: visual-diffs-${app}`);
    expect(block).toContain(
      `REPORT_FILE: \${{ github.workspace }}/visual-report-${app}/report.json`
    );
    expect(block).toContain(`DIFF_ARTIFACT_DIR: \${{ github.workspace }}/visual-diffs-${app}`);
  });

  // A step `if:` with no status function implies success(), so without
  // `!cancelled()` the first suite's publisher failing would SKIP the second
  // suite's steps — a coupling the four jobs this replaced did not have. Same
  // form as ci.yml's merged `repo-checks` steps (#10012). The fork check keeps
  // the implied success() on purpose, so it cannot outlive a failed checkout.
  it("guards every per-suite step with !cancelled(), so one red suite cannot hide the other", () => {
    const block = job("publish-visual");
    const gates = block
      .split("\n")
      .filter(
        (line) => line.trimStart().startsWith("if:") && line.includes(`needs.${app}-visual.`)
      );
    expect(gates).toHaveLength(5);
    for (const gate of gates) expect(gate, gate.trim()).toContain("${{ !cancelled() &&");
  });

  // By count, not by presence: dropping the gate from one of the three diffs
  // steps would otherwise still pass on the other two.
  it("gates all three diffs steps on a dispatched PR and a non-skipped suite", () => {
    const block = job("publish-visual");
    const gate = `github.event_name == 'workflow_dispatch' && steps.fork-check.outputs.declined == 'false' && needs.${app}-visual.result != 'skipped'`;
    const hits = [...block.matchAll(new RegExp(gate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))];
    expect(hits).toHaveLength(3);
  });

  // Main-derived baselines (#9701), compared against the PR merge-base (#13169).
  it("fetches the merge-base baseline on PR dispatches only, before Playwright", () => {
    const block = job(`${app}-visual`);
    const idx = block.indexOf("- name: Fetch the main-derived baseline");
    expect(idx).toBeGreaterThan(-1);
    const step = block.slice(idx, block.indexOf("      - name:", idx + 1));
    expect(step).toContain("if: github.event_name != 'push'");
    expect(step).toContain(
      "git fetch -q --no-tags --depth=1000 origin main:refs/remotes/origin/main"
    );
    expect(step).toContain("MERGE_BASE=$(git merge-base origin/main HEAD)");
    expect(step).toContain(
      `node scripts/visual-baselines.mjs fetch --suite ${app} --dir apps/${app}/e2e/screenshots --base "$MERGE_BASE"`
    );
    expect(idx).toBeLessThan(block.indexOf("- name: Run visual regression tests"));
  });

  it("passes --update-snapshots=all on push only", () => {
    const block = job(`${app}-visual`);
    expect(block).toContain(
      "UPDATE_FLAG: ${{ github.event_name == 'push' && '--update-snapshots=all' || '' }}"
    );
    expect(block).toMatch(
      /playwright test --reporter=github,json \$\{UPDATE_FLAG:\+"\$UPDATE_FLAG"\} --config/
    );
  });

  it("uploads the captured baseline on push after the visual step", () => {
    const block = job(`${app}-visual`);
    const idx = block.indexOf("- name: Upload the captured baseline");
    expect(idx).toBeGreaterThan(-1);
    const step = block.slice(idx, block.indexOf("      - name:", idx + 1));
    expect(step).toContain("if: success() && github.event_name == 'push'");
    expect(step).toContain(`name: ${app}-visual-baseline`);
    expect(step).toContain(`path: apps/${app}/e2e/screenshots/*.png`);
    expect(step).toContain("if-no-files-found: error");
    expect(step).toContain("retention-days: 3");
    expect(idx).toBeGreaterThan(block.indexOf("- name: Run visual regression tests"));
  });

  it("publishes the baseline on push only, from steps gated on this suite's success", () => {
    const block = job("publish-visual");
    expect(block).toMatch(/permissions:\n\s+contents: write/);
    expect(block).toContain(`name: ${app}-visual-baseline`);
    expect(block).toContain(
      `node scripts/visual-baselines.mjs publish --suite ${app} --dir "$RUNNER_TEMP/baseline-${app}" --sha "$GITHUB_SHA"`
    );
    // Every baseline step carries both gates, because the job also runs for the
    // other suite and on pull requests.
    const gate = `github.event_name == 'push' && needs.${app}-visual.result == 'success'`;
    const baselineSteps = [
      ...block.matchAll(new RegExp(`^ {6}- name: .*${app} baseline.*$`, "gim")),
    ];
    expect(baselineSteps.length).toBe(2);
    expect([
      ...block.matchAll(new RegExp(gate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")),
    ]).toHaveLength(2);
  });

  it("opens every multi-line run block with set -o pipefail", () => {
    // GitHub's default shell is `bash -e` without pipefail (gotchas § CI): a
    // gate piped into anything reports the pipe's status. Every block opens
    // with it, so a pipe added later is covered before anyone thinks of it.
    const bodies = [`${app}-visual`, "publish-visual"].flatMap((name) =>
      [...job(name).matchAll(/run: \|\n\s*(\S[^\n]*)/g)].map((m) => m[1])
    );
    expect(bodies.length).toBeGreaterThan(0);
    for (const first of bodies) expect(first).toBe("set -o pipefail");
  });
});

describe("apps-visual.yml — triggers and gating", () => {
  it("path-filters on each app and on packages/rialto/src/**", () => {
    for (const path of ["apps/marketing/**", "apps/hospitality/**", "packages/rialto/src/**"]) {
      expect(WORKFLOW).toContain(`"${path}"`);
    }
  });

  it("watches scripts/visual-baselines.mjs on push", () => {
    const block = WORKFLOW.match(/^ {2}push:\n([\s\S]*?)(?=^ {2}# PR visual regression)/m)?.[1];
    expect(block).toContain('"scripts/visual-baselines.mjs"');
  });

  it("defers PR runs behind CI Gate via workflow_dispatch (no pull_request trigger, #13169)", () => {
    expect(WORKFLOW).not.toMatch(/^ {2}pull_request:/m);
    expect(WORKFLOW).toMatch(/^ {2}workflow_dispatch:/m);
    expect(WORKFLOW).toContain("pr_number:");
    expect(WORKFLOW).toContain("head_sha:");
  });

  // Review m3 / architecture re-entry 5: every fire pushes the ledger file's
  // audit columns to the `ui-quality/ledger` branch; the specs read only its
  // identity columns, which change only with routes.mjs / ledger.mjs.
  const TRIGGER_BLOCKS = [
    ["push", /^ {2}push:\n([\s\S]*?)(?=^ {2}# PR visual regression)/m],
    ["paths-filter shared", /^ {12}shared: &shared\n([\s\S]*?)(?=^ {12}marketing:)/m],
  ];

  it.each(TRIGGER_BLOCKS)(
    "%s filters on the ledger's identity sources, never the ledger file itself",
    (_name, pattern) => {
      const block = WORKFLOW.match(pattern)?.[1];
      expect(block).toBeDefined();
      expect(block).not.toContain("metrics/ui-quality-ledger.jsonl");
      for (const path of [
        "scripts/ui-quality/route-fixtures.json",
        "scripts/ui-quality/routes.mjs",
        "scripts/ui-quality/ledger.mjs",
      ]) {
        expect(block).toContain(path);
      }
    }
  );

  it("skips hospitality for Dependabot, which holds no E2E secrets", () => {
    expect(job("hospitality-visual")).toMatch(/github\.actor != 'dependabot\[bot\]'/);
  });

  it("hands hospitality the five E2E_* secrets", () => {
    const block = job("hospitality-visual");
    for (const name of [
      "E2E_AUTH0_DOMAIN",
      "E2E_AUTH0_CLIENT_ID",
      "E2E_AUTH0_AUDIENCE",
      "E2E_AUTH_EMAIL",
      "E2E_AUTH_PASSWORD",
    ]) {
      expect(block).toMatch(new RegExp(`${name}:\\s*\\$\\{\\{\\s*secrets\\.${name}\\s*\\}\\}`));
    }
  });

  // The billing floor is per JOB, not per minute of work: four sub-20-second
  // publisher jobs billed up to four minutes on one run. Measured over the 40
  // newest runs to 2026-12-19: 1.425 billed min/run across the four, 0.975 as
  // one job, 0.45 saved per run at 71.5 runs/day (#10180 row 167, parent #10009).
  it("has exactly one publisher job, covering both suites and both events", () => {
    const publishers = [...WORKFLOW.matchAll(/^ {2}(publish[\w-]*):$/gm)].map((m) => m[1]);
    expect(publishers).toEqual(["publish-visual"]);
    const block = job("publish-visual");
    expect(block).toContain("needs: [marketing-visual, hospitality-visual]");
    // always() at job level, or a failing suite skips the publisher and every
    // diff comment with it — the one gate no per-step assertion would catch.
    expect(block).toMatch(/if: >-\n\s+always\(\) &&/);
    for (const app of APPS) {
      expect(block).toMatch(new RegExp(`needs\\.${app}-visual\\.result != 'skipped'`));
      expect(block).toMatch(new RegExp(`needs\\.${app}-visual\\.result == 'success'`));
    }
  });

  it("stays advisory — no ci.yml job needs it", () => {
    expect(CI).not.toMatch(/apps-visual/);
  });
});
