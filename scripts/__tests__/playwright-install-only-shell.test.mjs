import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

/**
 * `playwright install chromium` downloads BOTH full Chrome for Testing and
 * `chromium_headless_shell`, even though default headless Playwright launches
 * only the headless shell. In `Visual Regression (hospitality)` (job
 * 155394673280), downloading and unpacking unused full Chrome added 3.53 s to
 * the 17 s browser install step.
 *
 * Passing `--only-shell` installs only `chromium_headless_shell` (same browser
 * version/revision, same ffmpeg, and — when paired with `--with-deps` — the
 * exact same `chromium` OS dependency group including all font packages).
 *
 * This test pins `--only-shell` across all default headless visual gates,
 * visual noise-floor capture workflows, and Rialto Web functional E2E, while
 * preserving the `--with-deps` font split and verifying that every Playwright
 * config these workflows drive stays on default headless Chromium.
 *
 * Refs #12747.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const SHELL_ONLY_SITES = [
  {
    workflow: "apps-visual.yml",
    job: "marketing-visual",
    step: "Install Playwright browsers",
    withDeps: true,
  },
  {
    workflow: "apps-visual.yml",
    job: "hospitality-visual",
    step: "Install Playwright browsers",
    withDeps: true,
  },
  {
    workflow: "rialto-visual.yml",
    job: "visual",
    step: "Install Playwright browsers",
    withDeps: true,
  },
  {
    workflow: "rialto-web-e2e.yml",
    job: "visual",
    step: "Install Playwright browsers",
    withDeps: true,
  },
  {
    workflow: "rialto-web-e2e.yml",
    job: "functional",
    step: "Install Playwright browsers",
    withDeps: false,
  },
  {
    workflow: "visual-noise-floor.yml",
    job: "capture",
    step: "Install Playwright browsers",
    withDeps: true,
  },
  {
    workflow: "rialto-visual-noise-floor.yml",
    job: "capture",
    step: "Install Playwright browsers",
    withDeps: true,
  },
];

const MANAGED_WORKFLOWS = [...new Set(SHELL_ONLY_SITES.map((s) => s.workflow))];

const DRIVEN_CONFIGS = [
  "apps/marketing/playwright.config.ts",
  "apps/marketing/playwright.visual.config.ts",
  "apps/marketing/playwright.noise-floor.config.ts",
  "apps/hospitality/playwright.config.ts",
  "apps/hospitality/playwright.visual.config.ts",
  "apps/hospitality/playwright.noise-floor.config.ts",
  "packages/rialto/playwright.visual.config.ts",
  "packages/rialto/playwright.noise-floor.config.ts",
  "apps/rialto-web/playwright.config.ts",
  "apps/rialto-web/playwright.csp.config.ts",
  "apps/rialto-web/playwright.noise-floor.config.ts",
];

const codeLines = (script) =>
  (script ?? "")
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");

const stepRun = ({ workflow, job, step }) =>
  codeLines(getStep(getJob(loadWorkflow(workflow), job), step)?.run ?? "");

describe("Playwright visual gates and rialto-web E2E use --only-shell (#12747)", () => {
  describe.each(SHELL_ONLY_SITES)("$workflow / $job", (site) => {
    it("installs chromium with --only-shell and without --no-shell", () => {
      const run = stepRun(site);
      expect(run).toMatch(/playwright install\b[^\n]*--only-shell\b[^\n]*\bchromium\b/);
      expect(run).not.toMatch(/--no-shell\b/);
    });

    it(
      site.withDeps
        ? "preserves --with-deps so visual baselines keep their apt fonts"
        : "keeps --with-deps omitted on the font-free functional suite",
      () => {
        const run = stepRun(site);
        if (site.withDeps) {
          expect(run).toMatch(/playwright install\b[^\n]*--with-deps\b/);
        } else {
          expect(run).not.toMatch(/--with-deps\b/);
        }
      }
    );
  });

  it("covers every playwright install step across the visual and rialto-web workflows", () => {
    const actual = [];
    for (const file of MANAGED_WORKFLOWS) {
      const wf = loadWorkflow(file);
      for (const [jobId, job] of Object.entries(wf.jobs)) {
        for (const step of job.steps) {
          if (/\bplaywright install\b/.test(codeLines(step.run))) {
            actual.push(`${file}::${jobId}::${step.name}`);
          }
        }
      }
    }
    const expected = SHELL_ONLY_SITES.map((s) => `${s.workflow}::${s.job}::${s.step}`);
    expect(actual.sort()).toEqual(expected.sort());
  });

  it.each(DRIVEN_CONFIGS)(
    "%s stays on default headless Chromium (no headed mode or browser channel requiring full Chrome)",
    (configPath) => {
      const source = readFileSync(resolve(ROOT, configPath), "utf8");
      const code = source
        .split("\n")
        .filter((line) => !/^\s*\/\//.test(line))
        .join("\n");
      expect(code).not.toMatch(/\bheadless\s*:\s*false\b/);
      expect(code).not.toMatch(/\bchannel\s*:/);
    }
  );
});
