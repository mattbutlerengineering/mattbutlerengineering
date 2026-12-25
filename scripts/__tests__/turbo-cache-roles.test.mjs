import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";
import { getJob, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

/**
 * ADR-079 (#13724): one CI writer for the `.turbo/cache` snapshot, a bounded
 * local cache, Turbo 2.11 `futureFlags`, and a shared cache action for the
 * workflows that used to build cold.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFileSync(resolve(ROOT, path), "utf8");

const TURBO = JSON.parse(read("turbo.json"));
const CI = loadWorkflow("ci.yml");
const ACTION_PATH = ".github/actions/setup-turbo-cache/action.yml";
const USES_ACTION = "./.github/actions/setup-turbo-cache";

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
    expect(steps).toHaveLength(1);
    expect(steps[0].uses).toMatch(/^actions\/cache@[0-9a-f]{40}$/);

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
    const run = jobRunText(getJob(CI, "test"));
    expect(run).toMatch(/pnpm turbo run test:coverage /);
    expect(run).not.toMatch(/pnpm turbo (?!run )/);
  });
});

describe("setup-turbo-cache composite action", () => {
  const steps = () => loadYaml(read(ACTION_PATH)).runs.steps;

  it("starts the remote cache proxy on the same pin ci.yml uses", () => {
    const proxy = (list) => list.find((s) => s.uses?.startsWith("rharkor/caching-for-turbo@"));
    expect(proxy(steps()).uses).toMatch(/@[0-9a-f]{40}$/);
    expect(proxy(steps()).uses).toBe(proxy(getJob(CI, "build").steps).uses);
  });

  it("restores prepare's snapshot without ever saving it", () => {
    const restore = turboSteps({ steps: steps() });
    expect(restore).toHaveLength(1);
    expect(restore[0].uses).toMatch(/^actions\/cache\/restore@[0-9a-f]{40}$/);
    const [writer] = turboSteps(getJob(CI, "prepare"));
    expect(restore[0].with.key).toBe(writer.with.key);
    expect(restore[0].with["restore-keys"]).toBe(writer.with["restore-keys"]);
  });
});

describe("previously uncached workflows", () => {
  it.each([
    "pulumi-preview.yml",
    "lighthouse.yml",
    "storybook.yml",
    "mutation-testing.yml",
    "visual-noise-floor.yml",
  ])("%s uses the shared cache action before it builds", (name) => {
    const steps = allSteps(name);
    const cacheAt = steps.findIndex((s) => s.uses === USES_ACTION);
    const buildAt = steps.findIndex((s) =>
      /pnpm (--dir \S+ )?(turbo run |run )?build/.test(s.run ?? "")
    );
    expect(cacheAt).toBeGreaterThan(-1);
    expect(buildAt).toBeGreaterThan(cacheAt);
  });

  it("storybook.yml builds the deployed site off turbo", () => {
    const runs = allSteps("storybook.yml").map((s) => (s.run ?? "").trim());
    expect(runs).toContain("pnpm --dir packages/rialto run build-storybook");
  });

  // App outputs are shipped or audited, and their turbo inputs do
  // not yet cover every source file (index.html, public/**), so a replay could
  // serve a stale bundle. Only the dependency closure goes through the cache.
  it.each([
    ["pulumi-preview.yml", "pnpm build --filter '@mbe/gen^...'", "pnpm --dir apps/gen build"],
    [
      "lighthouse.yml",
      "pnpm build --filter='${{ matrix.app.pkg }}^...'",
      "pnpm --dir apps/${{ matrix.app.dir }} build",
    ],
  ])("%s replays only the closure and builds the shipped output itself", (name, deps, own) => {
    const runs = allSteps(name).map((s) => (s.run ?? "").trim());
    expect(runs).toContain(deps);
    expect(runs.indexOf(own)).toBeGreaterThan(runs.indexOf(deps));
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
    expect(doc).toContain("setup-turbo-cache");
  });
});
