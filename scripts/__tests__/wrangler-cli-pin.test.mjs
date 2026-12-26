import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

const WORKFLOW_FILES = ["preview-deploy.yml", "deploy-static.yml"];

/**
 * The single Wrangler CLI version every workflow that deploys or manages a
 * Cloudflare Worker is allowed to run.
 *
 * Before the first pin, production ran a floating `npx wrangler@3` and preview
 * ran bare `npx wrangler` (a different major, silently). Same class as the
 * Pulumi CLI pin in `pulumi-cli-pin.test.mjs`: a tool version can change with
 * a zero-diff push (npm simply publishing a release) — pin explicitly, and
 * back it with a test that reads the real workflow files.
 *
 * #11590: 4.x, at least 4.163.0 (what the `cf` CLI requires of a project that
 * builds with Wrangler). It declares `engines.node >= 22.12.0`, so every job
 * that runs it must set Node up itself — the runner image's default Node is
 * not a contract.
 */
const PINNED_VERSION = "4.171.0";

const INVOCATION = /\bnpx\s+wrangler[@\s]/;

describe.each(WORKFLOW_FILES)("%s wrangler CLI pin", (file) => {
  const workflow = readFileSync(resolve(ROOT, ".github/workflows", file), "utf8");

  it("pins every wrangler invocation to the exact production version", () => {
    const invocations = [
      ...workflow.matchAll(/\bnpx\s+wrangler(@\S+)?\s+(deploy|delete|rollback)\b/g),
    ];
    expect(invocations.length).toBeGreaterThan(0);

    for (const [full, pin] of invocations) {
      expect(pin, `expected an exact pin in "${full}"`).toBe(`@${PINNED_VERSION}`);
    }
  });

  it("leaves no wrangler invocation unpinned or on a floating major", () => {
    // A bare `npx wrangler ...` (no `@version` at all) or a floating major
    // pin (`@3`, `@latest`) must never survive — both resolve to whatever
    // npm serves that day, which is exactly the drift this test exists to
    // prevent.
    const bareOrFloating = [
      ...workflow.matchAll(/\bnpx\s+wrangler(@3|@latest)?\s+(deploy|delete|rollback)\b/g),
    ].filter(([, pin]) => pin !== `@${PINNED_VERSION}`);

    expect(bareOrFloating.map(([full]) => full)).toEqual([]);
  });

  it("sets up Node from .nvmrc before wrangler in every job that runs it", () => {
    const jobs = Object.entries(loadWorkflow(file).jobs).filter(([, job]) =>
      INVOCATION.test(jobRunText(job))
    );
    expect(jobs.length).toBeGreaterThan(0);

    for (const [jobId, job] of jobs) {
      const setup = job.steps.findIndex((s) => s.uses?.startsWith("actions/setup-node@"));
      const first = job.steps.findIndex((s) => INVOCATION.test(s.run ?? ""));
      expect(setup, `${jobId} has no setup-node step`).toBeGreaterThan(-1);
      expect(setup, `${jobId} sets Node up after wrangler`).toBeLessThan(first);
      expect(job.steps[setup].with["node-version-file"], jobId).toBe(".nvmrc");
    }
  });
});

describe("wrangler pin version", () => {
  it("is a 4.x release at or above 4.163.0 (#11590)", () => {
    const [major, minor] = PINNED_VERSION.split(".").map(Number);
    expect(major).toBe(4);
    expect(minor).toBeGreaterThanOrEqual(163);
  });
});

describe("CLAUDE.md manual deploy command (#13757)", () => {
  const claudeMd = readFileSync(resolve(ROOT, "CLAUDE.md"), "utf8");

  it("pins the manual static-site deploy command to PINNED_VERSION", () => {
    expect(claudeMd).toContain(`pnpm dlx wrangler@${PINNED_VERSION} deploy`);
  });

  it("contains no floating @latest or @3 wrangler pin", () => {
    const floating = [...claudeMd.matchAll(/\bwrangler@(latest|3)\b/g)].map(([full]) => full);
    expect(floating).toEqual([]);
  });
});
