import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isKnownMarketingPath } from "../../infrastructure/worker/marketing-routes.js";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isKnownGenPath } from "../../infrastructure/worker/gen-routes.js";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isKnownRialtoPath } from "../../infrastructure/worker/rialto-routes.js";
// @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
import { isKnownHospitalityPath } from "../../infrastructure/worker/hospitality-routes.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/post-deploy-check.yml"), "utf8");

/**
 * Regression guard for the "Poll for deploy to land" step's poll budget and
 * trigger-scoping fix (#5124; see #5098, #5123, #5133, #5134, #5153 for the
 * duplicate chain). Parsed textually rather than with a YAML library, matching
 * the precedent in pulumi-cli-pin.test.mjs: these are plain scalars with no
 * anchors or flow mappings to get wrong.
 */
describe("post-deploy-check.yml 'Poll for deploy to land' step", () => {
  it("keeps the 12-minute poll budget (48 attempts x 15s)", () => {
    // Pins the numbers directly in the workflow, alongside
    // check-deploy-sha.test.mjs's "defaults to a budget of at least 12
    // minutes" test which pins the script's own default. Both must move
    // together -- see that test's comment for why 12 minutes was chosen.
    expect(WORKFLOW).toMatch(/MAX_ATTEMPTS:\s*48\b/);
    expect(WORKFLOW).toMatch(/SLEEP_SECS:\s*15\b/);
  });

  it("leaves smoke tests to the newer deploy's own check when one is already live (#15122)", () => {
    // Its failure would be blamed on, and could revert, the older commit.
    expect(WORKFLOW).toMatch(
      /- name: Run smoke tests\n\s+id: run-tests\n\s+if: steps\.poll-deploy\.outputs\.sha_confirmed != 'superseded'/
    );
  });

  it("scopes SHA confirmation to the trigger that can actually satisfy it", () => {
    // Widening MAX_ATTEMPTS/SLEEP_SECS further would not have fixed #5124 --
    // every occurrence was a "Deploy Services"/"Pulumi Deploy" trigger, and
    // the marketing homepage's build-id is only ever set by "Deploy Static
    // Sites". Losing this wiring silently reintroduces the flake even with an
    // unchanged (or larger) budget, so it is pinned as its own assertion.
    expect(WORKFLOW).toMatch(/TRIGGER_NAME:\s*\$\{\{\s*github\.event\.workflow_run\.name\s*\}\}/);
    expect(WORKFLOW).toMatch(/--trigger-name\s+"\$TRIGGER_NAME"/);
  });

  it("scopes the poll to a redeployed marketing site (#8720)", () => {
    expect(WORKFLOW).toMatch(/actions\/runs\/\$RUN_ID\/jobs/);
    expect(WORKFLOW).toMatch(/--marketing-deployed\s+"\$MARKETING_DEPLOYED"/);
    expect(WORKFLOW).toMatch(/actions:\s*read/);
  });
});

describe("post-deploy-check.yml smoke checks", () => {
  it("only smoke-checks known edge-routed pages (#9985, #13108)", () => {
    // #9985 made unknown marketing paths 404; a stale "/about" check then failed
    // every post-deploy run and auto-rollback reverted an unrelated commit (#10080).
    const marketingPaths = [
      ...WORKFLOW.matchAll(
        /smoke_check\s+"[^"]*"\s+"https:\/\/mattbutlerengineering\.com(\/[^"]*)?"/g
      ),
    ].map((m) => m[1] ?? "/");
    expect(marketingPaths.length).toBeGreaterThan(0);
    const unknown = marketingPaths.filter((path) => {
      if (path === "/hospitality" || path.startsWith("/hospitality/")) {
        return !isKnownHospitalityPath(path);
      }
      if (path === "/gen" || path.startsWith("/gen/")) return !isKnownGenPath(path);
      if (path === "/rialto" || path.startsWith("/rialto/")) return !isKnownRialtoPath(path);
      return !isKnownMarketingPath(path);
    });
    expect(unknown).toEqual([]);
  });

  it("smoke-checks /gen, /rialto, eat-sheet.com, and agent-api health (#13108)", () => {
    expect(WORKFLOW).toContain(
      'smoke_check "Gen App" "https://mattbutlerengineering.com/gen/" "<html"'
    );
    expect(WORKFLOW).toContain(
      'smoke_check "Rialto Web" "https://mattbutlerengineering.com/rialto/" "<html"'
    );
    expect(WORKFLOW).toContain('smoke_check "Eat Sheet Apex" "https://eat-sheet.com/" "<html"');
    expect(WORKFLOW).toContain(
      'smoke_check "Agent Health API" "https://api.mattbutlerengineering.com/api/gen/health" "status"'
    );
  });
});

/**
 * The two blind `sleep 30` steps became a bounded readiness poll
 * (scripts/wait-for-deploy-propagation.mjs). Two holes are possible and both
 * are silent: polling a url WITHOUT the pattern the probe will apply (a 200
 * with the wrong body then reads `healthy` here and `pattern-mismatch`
 * there, so the wait ends before the endpoint the probe accepts is up), and
 * a later edit dropping the wait so the probe runs with no cushion at all.
 */
describe("post-deploy-check.yml 'Wait for deploy propagation' step", () => {
  // Both single-shot probes live in the one `smoke-test` job (see the billing
  // guard at the bottom of this file), each keeping its own wait.
  const PROBE_JOB = WORKFLOW.slice(
    WORKFLOW.indexOf("  smoke-test:"),
    WORKFLOW.indexOf("  playwright-smoke:")
  );

  it("polls every endpoint the smoke job probes, with that endpoint's pattern", () => {
    const probed = [...PROBE_JOB.matchAll(/smoke_check\s+"[^"]*"\s+"([^"]+)"\s+"([^"]+)"/g)].map(
      (m) => `${m[1]} ${m[2]}`
    );
    const polled = [...PROBE_JOB.matchAll(/--url\s+"([^"]+)"\s+--expect\s+"([^"]+)"/g)].map(
      (m) => `${m[1]} ${m[2]}`
    );

    expect(probed.length).toBeGreaterThan(0);
    expect(probed.filter((entry) => !polled.includes(entry))).toEqual([]);
  });

  it("waits before probing, for both probes that fire a single shot", () => {
    expect(PROBE_JOB).toContain("scripts/wait-for-deploy-propagation.mjs");
    for (const [waitStep, probeStep] of [
      ["- name: Wait for deploy propagation", "- name: Smoke test deployed sites"],
      ["- name: Wait for API propagation", "- name: Probe deployed API surface"],
    ]) {
      const wait = PROBE_JOB.indexOf(waitStep);
      expect(wait).toBeGreaterThan(-1);
      expect(PROBE_JOB.indexOf(probeStep)).toBeGreaterThan(wait);
    }
  });

  it("keeps the 30s cushion the blind sleep provided", () => {
    const budgets = [...WORKFLOW.matchAll(/--max-wait-secs\s+(\d+)/g)].map((m) => Number(m[1]));
    expect(budgets).toEqual([30, 30]);
  });
});

/**
 * Billing guard (#10009, mbe-dev-speed). GitHub bills every job that reaches a
 * runner at a 1-minute floor, so two 13-second probe jobs cost two minutes and
 * one 26-second job costs one. `Post-Deploy Smoke Test` (14-17s) and
 * `API Surface Invariants` (9-17s) were separate jobs on a workflow that fires
 * after every deploy -- 625 billed runs in the 7.9 days to 2026-12-18 -- so the
 * split was ~79 billed minutes a day for nothing: their combined wall (18-36s,
 * mean 26.2s over 40 consecutive runs) never approaches the floor, and
 * `playwright-smoke` (51-80s) stays parallel, so merging them costs no wall.
 *
 * Merging them makes three protections implicit that separate jobs gave for
 * free, and each is pinned below: the API probe must still run when the smoke
 * probe has already failed the job, the invariant-breach issue must still be
 * filed only for an API-probe failure, and the job must still hold both jobs'
 * permissions and a timeout that covers both worst cases.
 */
describe("post-deploy-check.yml probe jobs pay one billing floor", () => {
  const PROBE_JOB = WORKFLOW.slice(
    WORKFLOW.indexOf("  smoke-test:"),
    WORKFLOW.indexOf("  playwright-smoke:")
  );

  it("runs both single-shot probes in one job", () => {
    expect(WORKFLOW).not.toMatch(/^ {2}api-surface-invariants:/m);
    expect(PROBE_JOB).toContain("- name: Smoke test deployed sites");
    expect(PROBE_JOB).toContain("- name: Probe deployed API surface");
  });

  it("keeps the job name scripts/rollback-smoke-test-gate.mjs keys on", () => {
    // That gate decides whether a failed Post-Deploy Check is genuine
    // regression evidence by matching this exact name and then reading the two
    // probe steps. Renaming the job sends every failure -- a transient
    // `gh pr comment` included -- down its "no poll step, so genuine" branch,
    // which is how #8435 opened false-positive revert #8429.
    expect(PROBE_JOB).toMatch(/^ {4}name: Post-Deploy Smoke Test$/m);
  });

  it("still probes the API surface after the smoke probe has failed the job", () => {
    // As separate jobs each probe ran whatever the other did. In one job a
    // step after a failed step is skipped by default, which would silently
    // drop the invariant probe on exactly the deploys most likely to have
    // broken it.
    const apiSteps = PROBE_JOB.slice(PROBE_JOB.indexOf("- name: Post results to PR"));
    for (const step of [
      "- name: Wait for API propagation",
      "- name: Probe deployed API surface",
      "- name: Summarize",
    ]) {
      const body = apiSteps.slice(apiSteps.indexOf(step));
      expect(apiSteps).toContain(step);
      expect(body.slice(0, body.indexOf("- name: ", 10))).toMatch(/if:\s*always\(\)/);
    }
  });

  it("files an invariant-breach issue only when the API probe itself failed", () => {
    // `if: failure()` would now also fire when only the smoke probe failed,
    // filing an "API surface invariant breach" issue for a marketing 404.
    const fileIssue = PROBE_JOB.slice(PROBE_JOB.indexOf("- name: File issue on invariant breach"));
    const condition = fileIssue.slice(0, fileIssue.indexOf("env:"));
    expect(condition).toMatch(/steps\.probe\.outcome\s*==\s*'failure'/);
    expect(condition).not.toMatch(/if:\s*failure\(\)\s*$/m);
  });

  it("keeps both merged jobs' permissions and a timeout covering both", () => {
    const header = PROBE_JOB.slice(0, PROBE_JOB.indexOf("steps:"));
    expect(header).toMatch(/pull-requests:\s*write/);
    expect(header).toMatch(/issues:\s*write/);
    // smoke-test budgets 5 minutes and api-surface-invariants budgets 27
    // (30s wait + 17 probes x 90s = ~25.5 min on a total outage).
    const timeout = Number(/timeout-minutes:\s*(\d+)/.exec(header)?.[1]);
    expect(timeout).toBeGreaterThanOrEqual(32);
  });
});
