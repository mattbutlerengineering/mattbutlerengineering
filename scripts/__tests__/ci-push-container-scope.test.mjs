import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { getJob, getStep } from "../lib/workflow.mjs";
import { CI, runFilter as runCiFilter } from "./fixtures/ci-filter-step.mjs";

const FILTER_STEP = getStep(getJob(CI, "prepare"), "Check for code changes");
const runFilter = (options) => runCiFilter({ prefix: "ci-push-container-", ...options });

/**
 * `prepare`'s filter set `has_container_changes=true` for every
 * non-`pull_request` event, so `Container Checks` (hadolint + Trivy over the
 * Dockerfiles) ran on EVERY push to `main` while the `pull_request` arm has
 * always scoped it to the container inputs.
 *
 * Measured 2026-12-15 over the 700 newest `main` commits (8.85 d, 79.1
 * commits/day): only **37, i.e. 5.3%**, touch any path the scan reads. The job
 * executed in 11 of 11 sampled `main`-push runs at **1.45 billed min each**
 * = ~113 billed min/day, of which ~107 is spent re-scanning files that did not
 * change.
 *
 * Two things make narrowing it safe, and both are pinned here:
 *
 *   - the push arm and the `pull_request` arm must diff the SAME path list,
 *     declared once. The rialto scope above carries the same rule for the same
 *     reason: two copies drift, and a path missing from one arm is a gap;
 *   - the push computation must fail OPEN. An unusable before-SHA (a new
 *     branch's all-zeros, a force-push whose old tip is gone) or a failing
 *     `git diff` must run the scan, never skip it.
 *
 * Trivy's vulnerability DB is the one input that moves without the tree moving,
 * so the scan also serves as the repo's rescan for newly published CVEs against
 * unchanged Dockerfiles. That cadence survives the narrowing: over the same 700
 * commits the gap between container-scope commits is **median 3.3 h, p90 12.6 h,
 * max 29.4 h, with 1 of 36 gaps over 24 h** — at or inside the DB's own daily
 * refresh. A quiet week can still leave a gap, though, so a weekly `schedule`
 * arm rescans regardless of path filters (#12393); it runs ONLY the container
 * scan: every other scope output is false there, so no test, deploy or
 * migration job starts.
 */
describe("ci.yml scopes Container Checks on a push to main", () => {
  it("skips it for a push touching no container input", () => {
    const { outputs, status } = runFilter({ files: ["apps/hospitality/src/page.tsx"] });
    expect(status).toBe(0);
    expect(outputs.has_container_changes).toBe("false");
  });

  it("skips it for a docs-only push", () => {
    const { outputs, status } = runFilter({ files: ["docs/guide.md"] });
    expect(status).toBe(0);
    expect(outputs.has_container_changes).toBe("false");
  });

  it("runs it for a push touching any path the scan reads", () => {
    // The same list the pull_request arm diffs: the Dockerfiles themselves,
    // what the images copy at the root, the ignore and hadolint configs, and
    // this workflow (which defines the scan steps).
    for (const file of [
      "services/users/Dockerfile",
      "services/agent/Dockerfile.migrate",
      "services/users/.dockerignore",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "package.json",
      ".npmrc",
      "turbo.json",
      "patches/some-dep.patch",
      "services/users/package.json",
      "packages/types/src/index.ts",
      ".hadolint.yaml",
      ".github/workflows/ci.yml",
      // The build commands moved out of ci.yml into this script. Without it in
      // the list, a PR editing only the script would skip Container Checks and
      // land an unexercised change to the very job the script drives.
      "scripts/ci/build-service-images.sh",
    ]) {
      const { outputs, status } = runFilter({ files: [file] });
      expect(status, file).toBe(0);
      expect(outputs.has_container_changes, file).toBe("true");
    }
    // One bash run per path: past the 60s default when the whole suite is busy.
  }, 180_000);

  it("skips it for test-only or markdown-only changes inside services/ or packages/", () => {
    for (const file of [
      "services/users/src/routes/users.test.ts",
      "packages/types/README.md",
      "services/agent/docs/notes.md",
    ]) {
      const { outputs, status } = runFilter({ files: [file] });
      expect(status, file).toBe(0);
      expect(outputs.has_container_changes, file).toBe("false");
    }
  });

  it("leaves has_code and has_backend true on a push", () => {
    // Only the container scope narrows here. `has_code` stays hardcoded true
    // because main's backstop for tests that read markdown and docs/ depends
    // on it (#11743, closed on the Owner's decision), and `has_backend` is
    // what the Postgres service block and the deploy chain read.
    const { outputs } = runFilter({ files: ["apps/hospitality/src/page.tsx"] });
    expect(outputs.has_code).toBe("true");
    expect(outputs.has_backend).toBe("true");
  });

  it("declares the container path list exactly once", () => {
    // Two copies of the list drift: a path added to one arm and not the other
    // is a scan gap on that arm. The rialto scope is declared once for the
    // same reason.
    const declarations = FILTER_STEP.run.match(/^\s*CONTAINER_PATHS=\(/gm) ?? [];
    expect(declarations).toHaveLength(1);
    const uses = FILTER_STEP.run.match(/"\$\{CONTAINER_PATHS\[@\]\}"/g) ?? [];
    expect(uses.length).toBeGreaterThanOrEqual(2);
  });

  it("gates Container Checks on the output this scope computes", () => {
    // A rename of the output would leave the job ungated and silently restore
    // the 113 billed min/day.
    expect(getJob(CI, "containers").if).toContain(
      "needs.prepare.outputs.has_container_changes == 'true'"
    );
  });
});

describe("the container push scope fails open", () => {
  it("runs the scan when the before-SHA is all zeros", () => {
    const { outputs, status } = runFilter({
      files: ["apps/hospitality/src/page.tsx"],
      before: "0000000000000000000000000000000000000000",
    });
    expect(status).toBe(0);
    expect(outputs.has_container_changes).toBe("true");
  });

  it("runs the scan when the before-SHA is not a commit in this repo", () => {
    const { outputs, status } = runFilter({
      files: ["apps/hospitality/src/page.tsx"],
      before: "dead00dead00dead00dead00dead00dead00dead",
    });
    expect(status).toBe(0);
    expect(outputs.has_container_changes).toBe("true");
  });

  it("runs the scan when the before-SHA is empty", () => {
    const { outputs, status } = runFilter({
      files: ["apps/hospitality/src/page.tsx"],
      before: "",
    });
    expect(status).toBe(0);
    expect(outputs.has_container_changes).toBe("true");
  });

  it("runs the scan on merge_group and workflow_dispatch, which carry no range", () => {
    for (const event of ["merge_group", "workflow_dispatch"]) {
      const { outputs, status } = runFilter({
        files: ["apps/hospitality/src/page.tsx"],
        event,
        before: "",
      });
      expect(status, event).toBe(0);
      expect(outputs.has_container_changes, event).toBe("true");
    }
  });
});

describe("the weekly schedule arm rescans containers only (#12393)", () => {
  it("declares a schedule trigger with a cron", () => {
    expect(CI.on.schedule?.[0]?.cron).toMatch(/^\S+ \S+ \S+ \S+ \S+$/);
  });

  it("runs Container Checks on a schedule event whatever changed", () => {
    const { outputs, status } = runFilter({
      files: ["apps/hospitality/src/page.tsx"],
      event: "schedule",
      before: "",
    });
    expect(status).toBe(0);
    expect(outputs.has_container_changes).toBe("true");
  });

  it("starts no other scoped job on a schedule event", () => {
    const { outputs } = runFilter({
      files: ["apps/hospitality/src/page.tsx"],
      event: "schedule",
      before: "",
    });
    expect(outputs.has_code).toBe("false");
    expect(outputs.has_backend).toBe("false");
    expect(outputs.has_rialto).toBe("false");
  });
});

/**
 * `packages/` used to be scanned whole, so a PR touching only `packages/rialto`
 * (no service image copies it) ran the ~3.7 min `Container Checks` job anyway.
 * `turbo prune` builds each image from the closure of its service's `@mbe/*`
 * dependencies, so a package outside every service's closure cannot change an
 * image. Measured over the 200 newest `main` commits: 81 touched a container
 * input and 12 of those touched only packages outside the closure.
 *
 * The test derives the closure from the services' manifests, so a service that
 * starts depending on an excluded package turns it red instead of silently
 * dropping that package from the scan.
 */
describe("Container Checks scopes packages/ to the services' dependency closure", () => {
  const root = path.resolve(import.meta.dirname, "../..");
  const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const mbeDeps = (json) =>
    Object.keys({
      ...json.dependencies,
      ...json.devDependencies,
      ...json.peerDependencies,
      ...json.optionalDependencies,
    }).filter((name) => name.startsWith("@mbe/"));

  const dirByName = new Map();
  for (const dir of fs.readdirSync(path.join(root, "packages"))) {
    const manifest = path.join("packages", dir, "package.json");
    if (fs.existsSync(path.join(root, manifest))) dirByName.set(readJson(manifest).name, dir);
  }
  const closure = new Set();
  const visit = (name) => {
    if (closure.has(name) || !dirByName.has(name)) return;
    closure.add(name);
    mbeDeps(readJson(path.join("packages", dirByName.get(name), "package.json"))).forEach(visit);
  };
  for (const service of fs.readdirSync(path.join(root, "services"))) {
    const manifest = path.join("services", service, "package.json");
    if (fs.existsSync(path.join(root, manifest))) mbeDeps(readJson(manifest)).forEach(visit);
  }
  const inClosure = [...closure].map((name) => dirByName.get(name));
  const outside = [...dirByName.values()].filter((dir) => !inClosure.includes(dir));

  it("runs it for source in every package a service image builds", () => {
    expect(inClosure.length).toBeGreaterThan(0);
    for (const dir of inClosure) {
      const file = `packages/${dir}/src/index.ts`;
      const { outputs, status } = runFilter({ files: [file] });
      expect(status, file).toBe(0);
      expect(outputs.has_container_changes, file).toBe("true");
    }
  }, 180_000);

  it("skips it for source in a package no service image builds", () => {
    expect(outside).toContain("rialto");
    for (const dir of outside) {
      const file = `packages/${dir}/src/index.ts`;
      const { outputs, status } = runFilter({ files: [file] });
      expect(status, file).toBe(0);
      expect(outputs.has_container_changes, file).toBe("false");
    }
  }, 180_000);
});
