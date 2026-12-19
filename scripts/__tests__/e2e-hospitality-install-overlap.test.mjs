import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

/**
 * The Playwright browser download needs neither backend, so it runs after
 * `Start backend services` and overlaps their boot rather than preceding it
 * (#12722). Every readiness gate and the Auth0 preflight must still come after
 * the install and before the tests.
 */
const steps = getJob(loadWorkflow("e2e.yml"), "hospitality-e2e").steps;
const indexOf = (name) => {
  const index = steps.findIndex((step) => step.name === name);
  if (index === -1) throw new Error(`step not found: ${name}`);
  return index;
};

describe("e2e.yml hospitality shards overlap browser install with service startup", () => {
  it("installs the browser after the services are started", () => {
    expect(indexOf("Install Playwright")).toBeGreaterThan(indexOf("Start backend services"));
  });

  it("keeps the bounded retry script", () => {
    expect(steps[indexOf("Install Playwright")].run).toBe(
      "bash scripts/playwright-install-with-retry.sh"
    );
  });

  it("still gates on Redis, backend health and the Auth0 preflight before the tests", () => {
    const tests = indexOf("Run E2E tests");
    for (const gate of ["Wait for Redis", "Wait for backend health", "Auth0 seed-user preflight"]) {
      expect(indexOf(gate)).toBeGreaterThan(indexOf("Start backend services"));
      expect(indexOf(gate)).toBeLessThan(tests);
    }
    expect(indexOf("Install Playwright")).toBeLessThan(tests);
  });
});
