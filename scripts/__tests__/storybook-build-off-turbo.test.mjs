// #13840 (follow-up from #13839): `storybook.yml` deploys Storybook to GitHub
// Pages on `main`. `turbo.json`'s `build-storybook` inputs only cover `src/**`
// and `.storybook/**`, missing vite config and tsconfig, so replaying through
// turbo could deploy a stale cached site. Pin that the workflow builds directly
// with `pnpm --dir packages/rialto run build-storybook`.
import { describe, expect, it } from "vitest";
import { getJob, getStep, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const BUILD_COMMAND = "pnpm --dir packages/rialto run build-storybook";
const storybook = loadWorkflow("storybook.yml");
const buildJob = getJob(storybook, "build");
const buildStep = getStep(buildJob, "Build Storybook");
const allSteps = Object.values(storybook.jobs).flatMap((job) => job.steps ?? []);

describe("storybook.yml builds off turbo (#13840)", () => {
  it("runs `pnpm --dir packages/rialto run build-storybook` in the Build Storybook step", () => {
    expect(buildStep).not.toBeNull();
    expect(buildStep.run.trim()).toBe(BUILD_COMMAND);
  });

  it("never invokes turbo for build-storybook in the build job", () => {
    expect(jobRunText(buildJob)).not.toMatch(/\bturbo\b[^\n]*build-storybook/);
  });

  it("contains the direct build-storybook command in storybook.yml", () => {
    const runs = allSteps.map((step) => (step.run ?? "").trim());
    expect(runs).toContain(BUILD_COMMAND);
  });
});
