import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getJob, jobRunText, listWorkflowFiles, loadWorkflow } from "../lib/workflow.mjs";

/**
 * ADR-079 (#13724): one CI writer for the `.turbo/cache` snapshot, a bounded
 * local cache, Turbo 2.11 `futureFlags`, and the cache for the
 * workflows that used to build cold.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFileSync(resolve(ROOT, path), "utf8");

const TURBO = JSON.parse(read("turbo.json"));
const CI = loadWorkflow("ci.yml");

const FUTURE_FLAGS = [
  "strictTaskEntrypointSelection",
  "affectedUsingTaskInputs",
  "githubActionsRemoteBaseRefFallback",
  "watchUsingTaskInputs",
  "pruneIncludesGlobalFiles",
  "errorsOnlyShowHash",
];

const turboSteps = (job) =>
  job.steps.filter((s) => String(s.with?.path ?? "").trim() === ".turbo/cache");

const allSteps = (name) => Object.values(loadWorkflow(name).jobs).flatMap((j) => j.steps ?? []);

describe("turbo.json", () => {
  it("bounds the local cache and keeps the per-checkout cacheDir (#3593)", () => {
    expect(TURBO.$schema).toBe("https://turborepo.dev/schema.json");
    expect(TURBO.cacheMaxAge).toBe("14d");
    expect(TURBO.cacheMaxSize).toBe("2GB");
    expect(TURBO.cacheDir).toBe(".turbo/cache");
  });

  it("enables six futureFlags and keeps filterUsingTasks off (#13839)", () => {
    const on = Object.fromEntries(FUTURE_FLAGS.map((f) => [f, true]));
    expect(TURBO.futureFlags).toEqual({ ...on, filterUsingTasks: false });
  });

  it("sets only keys the installed turbo's schema accepts", () => {
    const schema = JSON.parse(read("node_modules/turbo/schema.json"));
    const known = Object.keys(schema.definitions.FutureFlags.properties);
    expect(known).toEqual(expect.arrayContaining(FUTURE_FLAGS));
    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining(["cacheMaxAge", "cacheMaxSize", "futureFlags"])
    );
  });
});

describe("ci.yml cache roles", () => {
  it("prepare is the only job that saves .turbo/cache", () => {
    const steps = turboSteps(getJob(CI, "prepare"));
    expect(steps).toHaveLength(2);
    expect(steps[0].uses).toMatch(/^actions\/cache\/restore@[0-9a-f]{40}$/);
    expect(steps[1].uses).toMatch(/^actions\/cache\/save@[0-9a-f]{40}$/);

    const writers = Object.entries(CI.jobs)
      .filter(([, job]) =>
        turboSteps({ steps: job.steps ?? [] }).some((s) => !s.uses.includes("cache/restore@"))
      )
      .map(([id]) => id);
    expect(writers).toEqual(["prepare"]);
  });

  it.each(["static-checks", "build", "test"])("%s restores read-only", (id) => {
    const steps = turboSteps(getJob(CI, id));
    expect(steps).toHaveLength(1);
    expect(steps[0].uses).toMatch(/^actions\/cache\/restore@[0-9a-f]{40}$/);
  });

  it("prepare leaves db:generate to the turbo graph", () => {
    const run = jobRunText(getJob(CI, "prepare"));
    expect(run).not.toContain("db:generate");
    expect(TURBO.tasks.build.dependsOn).toContain("db:generate");
  });

  it("invokes coverage through `turbo run`", () => {
    // #13849 loops over matrix tasks; `test:coverage` is the rest leg's task.
    const run = jobRunText(getJob(CI, "test"));
    expect(run).toMatch(/pnpm turbo run "\$TASK" --concurrency=2 /);
    expect(run).not.toMatch(/pnpm turbo (?!run )/);
  });
});

describe("previously uncached workflows", () => {
  const WORKFLOWS = [
    "pulumi-preview.yml",
    "lighthouse.yml",
    "storybook.yml",
    "mutation-testing.yml",
    "visual-noise-floor.yml",
  ];
  const proxy = (steps) => steps.find((s) => s.uses?.startsWith("rharkor/caching-for-turbo@"));

  it.each(WORKFLOWS)("%s starts the proxy on ci.yml's pin before it builds", (name) => {
    const steps = allSteps(name);
    const cacheAt = steps.indexOf(proxy(steps));
    const buildAt = steps.findIndex((s) =>
      /pnpm (--dir \S+ )?(turbo run |run )?build/.test(s.run ?? "")
    );
    expect(cacheAt).toBeGreaterThan(-1);
    expect(buildAt).toBeGreaterThan(cacheAt);
    expect(proxy(steps).uses).toBe(proxy(getJob(CI, "build").steps).uses);
  });

  it.each(WORKFLOWS)("%s restores prepare's snapshot without ever saving it", (name) => {
    const restore = turboSteps({ steps: allSteps(name) });
    expect(restore).toHaveLength(1);
    expect(restore[0].uses).toMatch(/^actions\/cache\/restore@[0-9a-f]{40}$/);
    const [writer] = turboSteps(getJob(CI, "prepare"));
    expect(restore[0].with.key).toBe(writer.with.key);
    expect(restore[0].with["restore-keys"]).toBe(writer.with["restore-keys"]);
  });
});

describe("workflows that serve PRs (#14103, #14133)", () => {
  // ci.yml is excluded: its one save is main-only, pinned by ci-turbo-cache.test.mjs.
  // e2e-after-ci.yml dispatches these on the PR branch, so they serve PRs without a PR trigger.
  const DISPATCHED = [
    ...read(".github/workflows/e2e-after-ci.yml").matchAll(
      /(?:dispatch_workflow|gh workflow run) ([\w-]+\.yml)/g
    ),
  ].map((m) => m[1]);
  const PR_WORKFLOWS = listWorkflowFiles().filter((name) => {
    const { on } = loadWorkflow(name);
    const onPr = "pull_request" in on || "pull_request_target" in on;
    return name !== "ci.yml" && (onPr || DISPATCHED.includes(name));
  });

  it("finds the workflows that restore the snapshot on PRs", () => {
    expect(PR_WORKFLOWS).toEqual(
      expect.arrayContaining([
        "adr-check.yml",
        "apps-visual.yml",
        "e2e.yml",
        "preview-deploy.yml",
        "revert-watchdog.yml",
        "rialto-web-e2e.yml",
      ])
    );
  });

  it("none of them can save .turbo/cache", () => {
    const writers = PR_WORKFLOWS.filter((name) =>
      turboSteps({ steps: allSteps(name) }).some(
        (s) => !s.uses.startsWith("actions/cache/restore@")
      )
    );
    expect(writers).toEqual([]);
  });
});

describe("e2e.yml and docs", () => {
  it("does not build rialto separately ahead of the gen closure", () => {
    const runs = allSteps("e2e.yml").map((s) => (s.run ?? "").trim());
    const at = runs.indexOf("pnpm build --filter '@mbe/gen^...'");
    expect(at).toBeGreaterThan(0);
    expect(runs[at - 1]).not.toContain("@mattbutlerengineering/rialto");
  });

  it("documents the cache directory turbo actually uses", () => {
    const doc = read("docs/TURBO.md");
    expect(doc).toContain("rm -rf .turbo/cache");
    expect(doc).not.toContain("node_modules/.cache/turbo");
    expect(doc).toContain("actions/cache/restore");
  });
});
