import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isKnownMarketingPath } from "../../infrastructure/worker/marketing-routes.js";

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
  it("only smoke-checks marketing pages the edge router serves (#9985)", () => {
    // #9985 made unknown marketing paths 404; a stale "/about" check then failed
    // every post-deploy run and auto-rollback reverted an unrelated commit (#10080).
    const marketingPaths = [
      ...WORKFLOW.matchAll(
        /smoke_check\s+"[^"]*"\s+"https:\/\/mattbutlerengineering\.com(\/[^"]*)?"/g
      ),
    ].map((m) => m[1] ?? "/");
    expect(marketingPaths.length).toBeGreaterThan(0);
    const unknown = marketingPaths.filter(
      (path) => !path.startsWith("/hospitality") && !isKnownMarketingPath(path)
    );
    expect(unknown).toEqual([]);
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
  const SMOKE_JOB = WORKFLOW.slice(
    WORKFLOW.indexOf("  smoke-test:"),
    WORKFLOW.indexOf("  api-surface-invariants:")
  );

  it("polls every endpoint the smoke job probes, with that endpoint's pattern", () => {
    const probed = [...SMOKE_JOB.matchAll(/smoke_check\s+"[^"]*"\s+"([^"]+)"\s+"([^"]+)"/g)].map(
      (m) => `${m[1]} ${m[2]}`
    );
    const polled = [...SMOKE_JOB.matchAll(/--url\s+"([^"]+)"\s+--expect\s+"([^"]+)"/g)].map(
      (m) => `${m[1]} ${m[2]}`
    );

    expect(probed.length).toBeGreaterThan(0);
    expect(probed.filter((entry) => !polled.includes(entry))).toEqual([]);
  });

  it("waits before probing, in both jobs that probe a single shot", () => {
    for (const [job, probeStep] of [
      [SMOKE_JOB, "- name: Smoke test deployed sites"],
      [
        WORKFLOW.slice(
          WORKFLOW.indexOf("  api-surface-invariants:"),
          WORKFLOW.indexOf("  playwright-smoke:")
        ),
        "- name: Probe deployed API surface",
      ],
    ]) {
      const wait = job.indexOf("- name: Wait for deploy propagation");
      expect(wait).toBeGreaterThan(-1);
      expect(job).toContain("scripts/wait-for-deploy-propagation.mjs");
      expect(wait).toBeLessThan(job.indexOf(probeStep));
    }
  });

  it("keeps the 30s cushion the blind sleep provided", () => {
    const budgets = [...WORKFLOW.matchAll(/--max-wait-secs\s+(\d+)/g)].map((m) => Number(m[1]));
    expect(budgets).toEqual([30, 30]);
  });
});
