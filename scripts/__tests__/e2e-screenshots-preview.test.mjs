// #10009: `apps/hospitality/playwright.config.ts` is shared by two workflows,
// so HOW the app is served is per-workflow. BOTH now serve the production
// bundle; these cases pin that, and pin the two things that make it work.
//
// Serving the production bundle instead of the dev server cuts a cold
// navigation from 1898 ms to 1252 ms and its request count from 267 to 26
// (12 navigations each, measured on the repo's checkout). Every Playwright
// test gets a fresh context, so every `goto` pays that cost cold.
//
// This file first pinned the OPPOSITE for `e2e.yml`, on the premise that its
// runners build `@mbe/hospitality^...` — the CARET form, the app's
// dependencies and NOT the app — so "there is no `dist/` on those runners and
// preview would serve nothing". That premise was wrong: preview does not read
// a `dist/` someone else built, it runs `vite build` itself inside the
// webServer command, and the caret form supplies exactly the workspace
// closure that build resolves against (#7042). Measured on this checkout with
// only `pnpm build --filter '@mbe/hospitality^...'` done and `dist/` deleted,
// `pnpm exec vite build` succeeded in 1.53 s and wrote a complete `dist/`.
// So the caret form is sufficient, and the cases below pin it as REQUIRED for
// the opposite reason: e2e.yml must not build the app itself, because the
// webServer command has to be the thing that bakes in its VITE_* env.
import { readFileSync } from "node:fs";

import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

const ENV_KEY = "HOSPITALITY_E2E_PREVIEW";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const screenshots = load(read("../../.github/workflows/e2e-screenshots.yml"));
const e2e = load(read("../../.github/workflows/e2e.yml"));
const config = read("../../apps/hospitality/playwright.config.ts");

/** Every `env:` map in a workflow: workflow level, job level and step level. */
function envMaps(workflow) {
  const maps = [workflow.env ?? {}];
  for (const job of Object.values(workflow.jobs ?? {})) {
    maps.push(job.env ?? {});
    for (const step of job.steps ?? []) maps.push(step.env ?? {});
  }
  return maps;
}

const valuesFor = (workflow) =>
  envMaps(workflow)
    .filter((m) => ENV_KEY in m)
    .map((m) => String(m[ENV_KEY]));

const steps = (workflow) => Object.values(workflow.jobs ?? {}).flatMap((job) => job.steps ?? []);

describe("hospitality E2E web server by workflow (#10009)", () => {
  it("opts the no-backend screenshots job into the production bundle", () => {
    // Exactly `"1"`: the resolver treats every other value as the dev server,
    // so a `"true"` here would silently hand the minutes back.
    expect(valuesFor(screenshots)).toEqual(["1"]);
  });

  it("opts e2e.yml's real-backend shards into the production bundle", () => {
    // One value, from the single hospitality shard step. Exactly `"1"` for the
    // same reason as above: every other value silently keeps the dev server.
    expect(valuesFor(e2e)).toEqual(["1"]);
  });

  it("keeps the shards' API proxy working under preview", () => {
    // The shards run a REAL backend and the app calls it same-origin
    // (VITE_API_URL is the vite server itself), so the proxy is load-bearing
    // here in a way it is not for the no-backend screenshots job. vite
    // resolves `preview.proxy` from `server.proxy`
    // (`proxy: preview?.proxy ?? server.proxy`, vite 8.4.1), so defining it
    // under `server` alone covers both — but only while no `preview.proxy`
    // exists to shadow it.
    const vite = read("../../apps/hospitality/vite.config.ts");
    expect(vite).toMatch(/server:\s*\{[\s\S]*?proxy:/);
    expect(vite).not.toMatch(/preview:\s*\{[\s\S]*?proxy:/);
  });

  it("sets e2e.yml's opt-in on the same step that holds the VITE_* build env", () => {
    // Same requirement as the screenshots job: under preview the VITE_* values
    // are baked at BUILD time, and that build runs inside the webServer
    // command, so it only sees the env of the step that starts Playwright.
    const owner = steps(e2e).find((s) => ENV_KEY in (s.env ?? {}));
    expect(owner).toBeDefined();
    for (const key of ["VITE_AUTH_AUTHORITY", "VITE_AUTH_CLIENT_ID", "VITE_API_URL"]) {
      expect(Object.keys(owner.env), `missing ${key}`).toContain(key);
    }
  });

  it("names the variable the config actually reads", () => {
    // A rename on one side only would drop the whole saving with no test red:
    // the job would quietly keep the dev server.
    expect(config).toContain(`process.env.${ENV_KEY}`);
  });

  it("keeps e2e.yml building the app's dependencies and not the app", () => {
    // The caret form is what preview's own `vite build` resolves against, and
    // building the app HERE instead would bake the workflow-level env into a
    // bundle the webServer command then serves without rebuilding — the VITE_*
    // values live on the test step, so that bundle would have no auth config.
    const builds = steps(e2e)
      .map((s) => String(s.run ?? ""))
      .filter((r) => r.includes("@mbe/hospitality"));
    expect(builds.length).toBeGreaterThan(0);
    expect(builds.some((r) => r.includes("@mbe/hospitality^..."))).toBe(true);
    expect(builds.some((r) => /@mbe\/hospitality\.\.\./.test(r))).toBe(false);
  });

  it("keeps the screenshots job building workspace dependencies and tsc -b without a duplicate app vite build (#12753)", () => {
    // Preview's webServer command runs `vite build` with the test step's VITE_*
    // env, so building `@mbe/hospitality...` beforehand duplicates the Vite
    // bundle work. Building the caret closure (`@mbe/hospitality^...`) plus
    // `tsc -b` supplies workspace `dist/` exports and typechecks the app
    // without a throwaway `vite build`.
    const builds = steps(screenshots).map((s) => String(s.run ?? ""));
    expect(builds.some((r) => r.includes("@mbe/hospitality^..."))).toBe(true);
    expect(builds.some((r) => /@mbe\/hospitality\.\.\./.test(r))).toBe(false);
    expect(builds.some((r) => /pnpm --dir apps\/hospitality typecheck:build\b/.test(r))).toBe(true);
    const pkg = JSON.parse(read("../../apps/hospitality/package.json"));
    expect(pkg.scripts["typecheck:build"]).toBe("tsc -b");
  });

  it("sets the opt-in on the same step that holds the VITE_* build env", () => {
    // Under preview those values are baked at BUILD time, and the build runs
    // inside the webServer command. Put the flag on a different step and the
    // bundle would be built with no auth config, failing every test for a
    // reason that looks nothing like its cause.
    const owner = steps(screenshots).find((s) => ENV_KEY in (s.env ?? {}));
    expect(owner).toBeDefined();
    for (const key of ["VITE_AUTH_AUTHORITY", "VITE_AUTH_CLIENT_ID", "VITE_API_URL"]) {
      expect(Object.keys(owner.env), `missing ${key}`).toContain(key);
    }
  });
});
