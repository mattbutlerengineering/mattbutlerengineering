// #10009: `apps/hospitality/playwright.config.ts` is shared by two workflows
// with opposite build guarantees, so HOW the app is served is per-workflow.
//
// `e2e-screenshots.yml` builds `@mbe/hospitality...` (the DOTTED form, which
// includes the app) and runs the whole suite on one runner. Serving the
// production bundle instead of the dev server cuts a cold navigation from
// 1898 ms to 1252 ms and its request count from 267 to 26 (12 navigations
// each, measured on the repo's checkout), and the job is ~925 navigations.
//
// `e2e.yml` builds `@mbe/hospitality^...` — the CARET form: the app's
// dependencies and NOT the app. There is no `dist/` on those runners, so
// flipping them to preview would serve nothing and fail the REQUIRED
// `Hospitality E2E` status. These cases pin that asymmetry.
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

  it("leaves e2e.yml's real-backend shards on the dev server", () => {
    // Not "sets it to 0" — it must set nothing, so the config's default is
    // what those shards get and there is one place to change.
    expect(valuesFor(e2e)).toEqual([]);
  });

  it("names the variable the config actually reads", () => {
    // A rename on one side only would drop the whole saving with no test red:
    // the job would quietly keep the dev server.
    expect(config).toContain(`process.env.${ENV_KEY}`);
  });

  it("keeps e2e.yml building the app's dependencies and not the app", () => {
    // The premise of the asymmetry. If a later edit made e2e.yml build the app
    // itself, this case should be revisited deliberately rather than silently
    // leaving those shards slower than they need to be.
    const builds = steps(e2e)
      .map((s) => String(s.run ?? ""))
      .filter((r) => r.includes("@mbe/hospitality"));
    expect(builds.length).toBeGreaterThan(0);
    expect(builds.some((r) => r.includes("@mbe/hospitality^..."))).toBe(true);
    expect(builds.some((r) => /@mbe\/hospitality\.\.\./.test(r))).toBe(false);
  });

  it("keeps the screenshots job building the app itself", () => {
    // Preview serves `dist/`. The webServer command rebuilds it to bake this
    // step's VITE_* env, but that build needs the workspace closure's `dist/`
    // exports to resolve (#7042), which this step provides.
    const builds = steps(screenshots).map((s) => String(s.run ?? ""));
    expect(builds.some((r) => /pnpm build --filter @mbe\/hospitality\.\.\./.test(r))).toBe(true);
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
