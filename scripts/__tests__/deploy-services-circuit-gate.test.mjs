// The circuit-breaker read used to be its own runner job (`circuit-check`) that
// sat strictly ahead of `Wait for CI`. Its work is a 3-10s read of one file, but
// on a runner-capped account the acquisition cost a median 82s (mean 260s, p90
// 1216s) across the 22 newest deploy-services runs -- all of it before the wait
// could start. Folding it into `ci-gate` removes one runner acquisition from
// every deploy's critical path and one queued job from the pool.
//
// These tests pin the fold AND the gate it must not weaken: the same file on the
// same ref, read inside `ci-gate`, fail-closed, with `deploy` and `blocked`
// still keying on the result.
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const wf = load(
  readFileSync(new URL("../../.github/workflows/deploy-services.yml", import.meta.url), "utf8")
);
const ciGate = wf.jobs["ci-gate"];
const stateStep = (ciGate?.steps ?? []).find((s) => s.id === "circuit");
const stateCheckout = (ciGate?.steps ?? []).find((s) => s.with?.ref === "circuit-breaker-state");

describe("deploy-services.yml circuit-breaker gate (folded into ci-gate)", () => {
  it("spends no separate runner job on the breaker read", () => {
    const names = Object.values(wf.jobs).map((j) => j.name);
    expect(names).not.toContain("Circuit Breaker Check");
  });

  it("reads the state inside the Wait for CI job", () => {
    expect(ciGate.name).toBe("Wait for CI");
    expect(stateCheckout).toBeDefined();
    expect(stateCheckout.with["sparse-checkout"]).toContain(".github/circuit-breaker-state");
    expect(stateStep).toBeDefined();
    expect(stateStep.run).toContain(".github/circuit-breaker-state");
    expect(stateStep.run).toContain("jq -r '.state // \"closed\"'");
  });

  it("fails closed: the read is never continue-on-error", () => {
    expect(stateStep["continue-on-error"]).toBeUndefined();
  });

  it("exposes the verdict as a job output so later jobs can gate on it", () => {
    expect(ciGate.outputs.blocked).toBe("${{ steps.circuit.outputs.blocked }}");
  });

  it("skips the 30-minute wait when the breaker is open", () => {
    const waitStep = ciGate.steps.find((s) => s.name === "Wait for CI workflow");
    expect(waitStep.if).toBe("steps.circuit.outputs.blocked != 'true'");
  });

  it("never deploys while the breaker is open", () => {
    expect(wf.jobs.deploy.needs).toEqual(["ci-gate"]);
    expect(wf.jobs.deploy.if).toBe("needs.ci-gate.outputs.blocked != 'true'");
  });

  it("still reports the blocked state", () => {
    expect(wf.jobs.blocked.needs).toEqual(["ci-gate"]);
    expect(wf.jobs.blocked.if).toBe("needs.ci-gate.outputs.blocked == 'true'");
  });
});
