// The circuit-breaker read used to be its own runner job (`circuit-check`) in
// deploy-static.yml, sitting strictly ahead of `detect-changes` and so ahead of
// every static deploy. Its work is a 3-6s read of one file, but on a
// runner-capped account the acquisition cost a median 57s (mean 79s, p90 150s)
// across the 21 of the 30 newest completed runs that carry the job -- and
// deploy-static ran 323 times in the 7 days to 2026-11-28, so it is also ~226
// queued jobs a week in a pool that is 91% queue at p90.
//
// Folding it into `detect-changes`, which already checks out the repository,
// removes that runner acquisition from every static deploy's critical path.
//
// These tests pin the fold AND the gate it must not weaken: the same file on
// the same ref, read inside `detect-changes`, fail-closed, with all three
// deploy jobs and `blocked` still keying on the result. Mirrors
// deploy-services-circuit-gate.test.mjs (#10378).
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const wf = load(
  readFileSync(new URL("../../.github/workflows/deploy-static.yml", import.meta.url), "utf8")
);
const detect = wf.jobs["detect-changes"];
const steps = detect?.steps ?? [];
const stateStep = steps.find((s) => s.id === "circuit");
const stateCheckout = steps.find((s) => s.with?.ref === "circuit-breaker-state");

const DEPLOY_JOBS = ["deploy-marketing", "deploy-hospitality", "deploy-rialto-web"];

describe("deploy-static.yml circuit-breaker gate (folded into detect-changes)", () => {
  it("spends no separate runner job on the breaker read", () => {
    const names = Object.values(wf.jobs).map((j) => j.name);
    expect(names).not.toContain("Circuit Breaker Check");
    expect(wf.jobs["circuit-check"]).toBeUndefined();
  });

  it("reads the state inside the Detect Changes job", () => {
    expect(detect.name).toBe("Detect Changes");
    expect(stateCheckout).toBeDefined();
    expect(stateCheckout.with["sparse-checkout"]).toContain(".github/circuit-breaker-state");
    expect(stateCheckout.with["sparse-checkout-cone-mode"]).toBe(false);
    expect(stateStep).toBeDefined();
    expect(stateStep.run).toContain(".github/circuit-breaker-state");
    expect(stateStep.run).toContain("jq -r '.state // \"closed\"'");
  });

  // Without `path:` the second checkout wipes the main one, and `detect-changes`
  // needs the main checkout for dorny/paths-filter.
  it("keeps the breaker checkout out of the main checkout's way", () => {
    expect(stateCheckout.with.path).toBeTruthy();
    expect(stateStep.run).toContain(stateCheckout.with.path);
    const mainCheckout = steps.find((s) => s.uses?.startsWith("actions/checkout") && !s.with?.ref);
    expect(mainCheckout).toBeDefined();
    expect(mainCheckout.with?.path).toBeUndefined();
  });

  it("fails closed: the read is never continue-on-error", () => {
    expect(stateStep["continue-on-error"]).toBeUndefined();
    expect(detect["continue-on-error"]).toBeUndefined();
  });

  it("exposes the verdict as a job output so later jobs can gate on it", () => {
    expect(detect.outputs.blocked).toBe("${{ steps.circuit.outputs.blocked }}");
  });

  it("never deploys any app while the breaker is open", () => {
    for (const name of DEPLOY_JOBS) {
      const job = wf.jobs[name];
      expect(job, name).toBeDefined();
      expect(job.if, name).toContain("needs.detect-changes.outputs.blocked != 'true'");
    }
  });

  it("still deploys only the apps that changed", () => {
    const filters = {
      "deploy-marketing": "marketing",
      "deploy-hospitality": "hospitality",
      "deploy-rialto-web": "rialto-web",
    };
    for (const [name, app] of Object.entries(filters)) {
      expect(wf.jobs[name].if, name).toContain(`needs.detect-changes.outputs.${app} == 'true'`);
    }
  });

  it("still reports the blocked state", () => {
    expect(wf.jobs.blocked.needs).toEqual(["detect-changes"]);
    expect(wf.jobs.blocked.if).toBe("needs.detect-changes.outputs.blocked == 'true'");
  });
});
