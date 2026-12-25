import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = loadWorkflow("deploy-static.yml");

/**
 * Every static app this workflow builds and deploys.
 *
 * Enumerated explicitly rather than globbed. A glob fails silently in exactly
 * the direction that hides the bug: an app whose build step is missing is also
 * an app the glob never yields, so the gate would go green on the one case it
 * exists to catch. Adding an app here by hand is the point, not an oversight.
 */
const STATIC_APPS = ["marketing", "hospitality", "rialto-web"];

/**
 * Each static app needs `VITE_SENTRY_DSN` at build time and the three
 * `SENTRY_*` upload vars at post-build upload time (ADR-077).
 */

/**
 * Steps come from the parsed workflow (scripts/lib/workflow.mjs, #6393), so a
 * step's own `env:` travels with it regardless of key order and comments that
 * name the variables being asserted can never satisfy an assertion.
 */
const allSteps = () => Object.values(WORKFLOW.jobs).flatMap((job) => job.steps);

/** The step that builds `<app>` via Turbo (`pnpm build --filter @mbe/<app>`). */
function buildStepFor(app) {
  return allSteps().find((step) => step.run?.includes(`pnpm build --filter @mbe/${app}`)) ?? null;
}

/** The post-build step that uploads and deletes `<app>`'s source maps. */
function uploadStepFor(app) {
  return (
    allSteps().find((step) =>
      step.run?.includes(`scripts/upload-sentry-sourcemaps.mjs apps/${app}/dist`)
    ) ?? null
  );
}

/** Does this step actually *assign* `key` as a non-empty environment variable? */
function assignsEnv(step, key) {
  return String(step.env[key] ?? "") !== "";
}

describe("deploy-static.yml passes the Sentry env to every static app", () => {
  it("builds and uploads source maps for every app in STATIC_APPS", () => {
    const missingBuilds = STATIC_APPS.filter((app) => buildStepFor(app) === null);
    const missingUploads = STATIC_APPS.filter((app) => uploadStepFor(app) === null);
    expect(missingBuilds).toEqual([]);
    expect(missingUploads).toEqual([]);
  });

  it.each(STATIC_APPS)("passes VITE_SENTRY_DSN to the %s build and SENTRY_* to upload", (app) => {
    const buildStep = buildStepFor(app);
    const uploadStep = uploadStepFor(app);
    expect(buildStep).not.toBeNull();
    expect(uploadStep).not.toBeNull();

    expect(
      assignsEnv(buildStep, "VITE_SENTRY_DSN"),
      `${app} build step is missing VITE_SENTRY_DSN`
    ).toBe(true);
    for (const key of ["SENTRY_ORG", "SENTRY_PROJECT", "SENTRY_AUTH_TOKEN"]) {
      expect(assignsEnv(buildStep, key), `${app} build step should not carry ${key}`).toBe(false);
      expect(assignsEnv(uploadStep, key), `${app} upload step is missing ${key}`).toBe(true);
    }
  });
});

/**
 * The value `step` assigns to `key`, or null when it assigns none — so a test
 * can pin *which* secret or literal an app gets, not merely that it gets one.
 */
function envValue(step, key) {
  return key in step.env ? String(step.env[key]).trim() : null;
}

/**
 * Which Sentry project each static app reports to, and uploads source maps to.
 *
 * Presence alone is not enough: the presence checks above passed for months
 * while marketing and rialto-web inlined the hospitality project's DSN from the
 * shared `VITE_SENTRY_DSN` secret, so their errors were triaged under
 * `hospitality` and the `mattbutlerengineering` project (where
 * scripts/sentry-heartbeat-targets.mjs expects them) saw zero events
 * (maintenance:static-sentry-dsn-routing, alert #5941). One `SENTRY_PROJECT`
 * value also cannot be right for two different projects' source maps.
 *
 * The project slug is a literal, not a secret: a slug is not a credential, and
 * the org slug is already a literal in scripts/sentry-heartbeat.mjs.
 */
const EXPECTED_SENTRY_ROUTING = {
  marketing: {
    VITE_SENTRY_DSN: "${{ secrets.VITE_SENTRY_DSN_MBE }}",
    SENTRY_PROJECT: "mattbutlerengineering",
  },
  "rialto-web": {
    VITE_SENTRY_DSN: "${{ secrets.VITE_SENTRY_DSN_MBE }}",
    SENTRY_PROJECT: "mattbutlerengineering",
  },
  hospitality: {
    VITE_SENTRY_DSN: "${{ secrets.VITE_SENTRY_DSN }}",
    SENTRY_PROJECT: "${{ secrets.SENTRY_PROJECT }}",
  },
};

describe("deploy-static.yml routes each static app to its own Sentry project", () => {
  it("pins routing for exactly the apps in STATIC_APPS", () => {
    expect(Object.keys(EXPECTED_SENTRY_ROUTING).sort()).toEqual([...STATIC_APPS].sort());
  });

  it.each(STATIC_APPS)("routes the %s build and upload to its expected DSN and project", (app) => {
    const buildStep = buildStepFor(app);
    const uploadStep = uploadStepFor(app);
    expect(buildStep).not.toBeNull();
    expect(uploadStep).not.toBeNull();

    const expected = EXPECTED_SENTRY_ROUTING[app];
    expect(envValue(buildStep, "VITE_SENTRY_DSN")).toBe(expected.VITE_SENTRY_DSN);
    expect(envValue(uploadStep, "SENTRY_PROJECT")).toBe(expected.SENTRY_PROJECT);
  });
});

/**
 * One deploy job's steps, scoped per job: a guard step in the marketing job does
 * nothing for the rialto-web build, and a whole-file search would pass on the
 * strength of the wrong job's step.
 */
function jobSteps(jobId) {
  return getJob(WORKFLOW, jobId)?.steps ?? null;
}

/**
 * Does this step run `require-deploy-secrets.mjs` against `secret`, with the
 * secret actually supplied in the step's env?
 */
function runsSecretGuard(step, secret) {
  const invokes = (step.run ?? "")
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .some((line) => {
      const tokens = line.trim().split(/\s+/);
      return tokens.includes("scripts/require-deploy-secrets.mjs") && tokens.includes(secret);
    });
  return invokes && envValue(step, secret) === `\${{ secrets.${secret} }}`;
}

/**
 * Apps whose build depends on a secret that does not exist until someone
 * creates it. An absent secret interpolates as "", which builds an SDK that
 * reports nothing with no error — the silent failure
 * maintenance:backend-observability-blackout was about. The guard makes that
 * deploy fail loudly instead.
 */
const SECRET_GUARDED_APPS = ["marketing", "rialto-web"];

describe("deploy-static.yml fails closed when VITE_SENTRY_DSN_MBE is absent", () => {
  it.each(SECRET_GUARDED_APPS)(
    "deploy-%s runs require-deploy-secrets.mjs ahead of its build",
    (app) => {
      const steps = jobSteps(`deploy-${app}`);
      expect(steps, `job deploy-${app} not found`).not.toBeNull();

      const guardIndex = steps.findIndex((step) => runsSecretGuard(step, "VITE_SENTRY_DSN_MBE"));
      const buildIndex = steps.findIndex((step) =>
        step.run?.includes(`pnpm build --filter @mbe/${app}`)
      );

      expect(guardIndex, `deploy-${app} has no VITE_SENTRY_DSN_MBE guard step`).not.toBe(-1);
      expect(buildIndex, `deploy-${app} has no build step`).not.toBe(-1);
      expect(guardIndex, `deploy-${app} guard runs after its build`).toBeLessThan(buildIndex);
    }
  );
});

/**
 * The SENTRY_* variables sentryVitePlugin reads at build time.
 *
 * Setting them on the workflow step (asserted above) is not enough. Each build
 * runs `pnpm build` -> `turbo run build`, and turbo 2 runs in strict env mode:
 * a variable reaches the task's process only if turbo.json allowlists it. The
 * build task allowlisted `VITE_*` and `PUBLIC_*` only, so the DSN arrived and
 * these three were stripped, `disable: !process.env.SENTRY_AUTH_TOKEN` was
 * true, and the plugin ran as a no-op on every deploy: no debug IDs, no upload,
 * `.map` files shipped (maintenance:static-sourcemaps-confirm, E1-E4).
 *
 * `passThroughEnv`, not `env`: these change a side effect (the upload), not the
 * bytes in dist/, and `env` would fold the auth token into the task hash.
 */
const SENTRY_PLUGIN_ENV = ["SENTRY_AUTH_TOKEN", "SENTRY_ORG", "SENTRY_PROJECT"];

describe("turbo.json keeps Sentry upload credentials out of the build task (ADR-077)", () => {
  const turbo = JSON.parse(readFileSync(resolve(ROOT, "turbo.json"), "utf8"));
  const build = turbo.tasks?.build ?? {};

  it.each(SENTRY_PLUGIN_ENV)("does not pass %s through to the build task", (key) => {
    const reachable = [...(build.passThroughEnv ?? []), ...(turbo.globalPassThroughEnv ?? [])];
    expect(reachable, `${key} should not reach turbo run build`).not.toContain(key);
  });

  it.each(SENTRY_PLUGIN_ENV)("keeps %s out of the build task hash", (key) => {
    const hashed = [...(build.env ?? []), ...(turbo.globalEnv ?? [])];
    expect(hashed).not.toContain(key);
  });
});

/**
 * The secrets sentryVitePlugin needs to upload, per app, checked for presence
 * before the build.
 *
 * An empty SENTRY_AUTH_TOKEN disables the plugin outright, and
 * verify-sentry-sourcemaps.mjs catches that (no debug IDs). An empty org or
 * project does not: canUploadSourceMaps() and createRelease() in
 * @sentry/bundler-plugins only `logger.warn` and return, never reaching
 * `errorHandler`, while debug-ID injection and `filesToDeleteAfterUpload` still
 * run. The dist then passes the post-build guard and deploys with nothing
 * uploaded (maintenance:static-sourcemaps-confirm, Review). Hospitality's
 * project slug comes from a secret; the other two apps use a literal, so only
 * hospitality guards SENTRY_PROJECT.
 */
const UPLOAD_SECRETS = {
  marketing: ["SENTRY_AUTH_TOKEN", "SENTRY_ORG"],
  "rialto-web": ["SENTRY_AUTH_TOKEN", "SENTRY_ORG"],
  hospitality: ["SENTRY_AUTH_TOKEN", "SENTRY_ORG", "SENTRY_PROJECT"],
};

describe("deploy-static.yml fails closed when a Sentry upload secret is absent", () => {
  it("covers exactly the apps in STATIC_APPS", () => {
    expect(Object.keys(UPLOAD_SECRETS).sort()).toEqual([...STATIC_APPS].sort());
  });

  it.each(STATIC_APPS)("deploy-%s presence-checks its upload secrets ahead of its build", (app) => {
    const steps = jobSteps(`deploy-${app}`);
    expect(steps, `job deploy-${app} not found`).not.toBeNull();

    const buildIndex = steps.findIndex((step) =>
      step.run?.includes(`pnpm build --filter @mbe/${app}`)
    );
    expect(buildIndex, `deploy-${app} has no build step`).not.toBe(-1);

    const unguarded = UPLOAD_SECRETS[app].filter((secret) => {
      const guardIndex = steps.findIndex((step) => runsSecretGuard(step, secret));
      return guardIndex === -1 || guardIndex > buildIndex;
    });
    expect(unguarded, `deploy-${app} does not require: ${unguarded.join(", ")}`).toEqual([]);
  });
});
