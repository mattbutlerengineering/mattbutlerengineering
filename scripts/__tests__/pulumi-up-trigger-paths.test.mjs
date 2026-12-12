// #10009: `pulumi-up.yml` has two arms that both fire for one push to `main`.
//
// Its `workflow_run` arm exists for a stated ordering reason, written in the
// workflow itself: "Run after static deploys so Service Binding targets exist
// before Pulumi tries to reference them." Its `push` arm exists for the
// infrastructure-only changes that `deploy-static.yml` never sees.
//
// Seven of the eleven entries in the `push` filter were ALSO in
// `deploy-static.yml`'s filter, so a push touching one of them fired both
// arms for the same commit: the `push` arm immediately, and the
// `workflow_run` arm one to five minutes later, when `Deploy Static Sites`
// finished. Measured 2026-12-12 over the newest 100 `pulumi-up.yml` runs,
// restricted to the 2.37 d where every push range is reconstructible from
// `ci.yml`'s own `main` push runs: 12 `push`-arm runs, of which 10 carried no
// file under the four paths this filter keeps, and all 10 of those had a
// `workflow_run` twin for the SAME head SHA. 31 billed runner-minutes.
//
// Five of the ten ran `pulumi up` to completion BEFORE `Deploy Static Sites`
// finished, which is the ordering the workflow's own comment forbids; the
// other five were cancelled mid-flight by their own twin arriving under
// `concurrency: cancel-in-progress: true`, after burning ~2 minutes each.
//
// Dropping the seven shared entries costs no coverage: every one of them is in
// `deploy-static.yml`'s `push` filter, so a push that touches one still fires
// `Deploy Static Sites`, whose completion still fires this workflow's
// `workflow_run` arm — once, and in the documented order. The `push` arm keeps
// exactly the paths that `deploy-static.yml` does not watch.
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

import { githubPathPatternToRegExp } from "../check-workflow-paths-coverage.mjs";

const read = (name) =>
  load(readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8"));

const pulumiUp = read("pulumi-up.yml");
const deployStatic = read("deploy-static.yml");

const pulumiPaths = pulumiUp.on.push.paths;
const staticPaths = deployStatic.on.push.paths;

const firesFor = (paths) => (path) =>
  paths.some((pattern) => githubPathPatternToRegExp(pattern).test(path));

const pulumiFires = firesFor(pulumiPaths);
const staticFires = firesFor(staticPaths);

describe("pulumi-up.yml push paths (#10009)", () => {
  it("keeps the infrastructure-only paths deploy-static.yml never watches", () => {
    for (const path of [
      ".github/workflows/pulumi-up.yml",
      "infrastructure/pulumi/index.ts",
      "infrastructure/worker/dep-graph.json",
      "apps/gen/src/components/SiteChrome.tsx",
    ]) {
      expect(pulumiFires(path), path).toBe(true);
      expect(staticFires(path), `${path} must stay outside deploy-static.yml`).toBe(false);
    }
  });

  it("no longer double-fires on a path deploy-static.yml already covers", () => {
    for (const path of [
      "packages/rialto/src/components/ChatPanel/ChatPanel.tsx",
      "packages/rialto-catalog/src/generated-schemas.ts",
      "packages/auth/src/index.ts",
      "packages/api-client/src/venues.ts",
      "packages/sentry/src/index.ts",
      "packages/site-nav/src/index.ts",
      "packages/types/src/schemas/venue.ts",
    ]) {
      expect(staticFires(path), `${path} must still fire Deploy Static Sites`).toBe(true);
      expect(pulumiFires(path), `${path} must reach Pulumi via workflow_run only`).toBe(false);
    }
  });

  it("shares no push path with deploy-static.yml at all", () => {
    const shared = pulumiPaths.filter((pattern) => staticPaths.includes(pattern));
    expect(shared).toEqual([]);
  });

  it("still reaches Pulumi for every shared path, through the workflow_run arm", () => {
    const workflowRun = pulumiUp.on.workflow_run;
    expect(workflowRun.workflows).toContain("Deploy Static Sites");
    expect(workflowRun.types).toEqual(["completed"]);
    expect(workflowRun.branches).toEqual(["main"]);
    expect(deployStatic.name).toBe("Deploy Static Sites");
  });
});
