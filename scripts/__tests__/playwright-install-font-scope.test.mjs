import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { globSync } from "node:fs";
import { getJob, getStep, loadWorkflow } from "../lib/workflow.mjs";

/**
 * `playwright install --with-deps chromium` does two unrelated things. The
 * browser download is what a suite cannot run without. The `--with-deps` half
 * runs `apt-get` and, measured in this repo's own CI over the 28 newest
 * `ci.yml` runs carrying the storybook job, adds 10.6 s at the median (mean
 * 14.1 s) while installing exactly two groups:
 *
 *   NEW:      fonts-freefont-ttf fonts-ipafont-gothic fonts-tlwg-loma-otf
 *             fonts-unifont fonts-wqy-zenhei xfonts-cyrillic xfonts-encodings
 *             xfonts-scalable xfonts-utils          <- nine FONT packages
 *   UPGRADED: libasound2-data libasound2t64 libdrm-* libgbm1 libgl1-mesa-dri
 *             libglx-mesa0 mesa-libgallium          <- already on the image
 *
 * Fonts change how text RASTERISES. That is load-bearing for a suite that
 * compares screenshots against a baseline, and worth nothing to a suite that
 * asserts behaviour. So the flag's cost is only justified where pixels are
 * compared, and this test pins that split in BOTH directions: a suite with no
 * pixel assertion must not pay for the fonts, and a suite that compares pixels
 * must keep them.
 *
 * Nothing is skipped either way. A shared library that really is missing fails
 * the test run, loudly and diagnosably, rather than being papered over.
 *
 * Refs #10009.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PIXEL_ASSERTION = /toHaveScreenshot|toMatchSnapshot/;

/** Sites whose suite compares no pixels: the fonts buy them nothing. */
const FONT_FREE = [
  { workflow: "post-deploy-check.yml", job: "playwright-smoke", step: "Install Playwright" },
  { workflow: "rialto-web-e2e.yml", job: "functional", step: "Install Playwright browsers" },
];

/**
 * `e2e.yml`'s three installs go through `scripts/playwright-install-with-retry.sh`
 * rather than a literal `playwright install` line, so they cannot be read as a
 * workflow step the way the lists above are. They are font-free for the same
 * reason, and the premise is pinned by app below: each of the three suites
 * `testIgnore`s every spec of its own that compares a pixel.
 */
const E2E_FONT_FREE_APPS = ["hospitality", "marketing", "gen"];

/**
 * Sites that compare pixels, or capture the pixels others are compared against:
 * stripping the fonts here would move baselines.
 */
const FONT_DEPENDENT = [
  { workflow: "rialto-web-e2e.yml", job: "visual", step: "Install Playwright browsers" },
  { workflow: "apps-visual.yml", job: "hospitality-visual", step: "Install Playwright browsers" },
  { workflow: "apps-visual.yml", job: "marketing-visual", step: "Install Playwright browsers" },
  {
    workflow: "e2e-screenshots.yml",
    job: "screenshots",
    step: "Install Playwright browsers and build hospitality and dependencies",
  },
  { workflow: "rialto-visual.yml", job: "visual", step: "Install Playwright browsers" },
  { workflow: "visual-noise-floor.yml", job: "capture", step: "Install Playwright browsers" },
  {
    workflow: "rialto-visual-noise-floor.yml",
    job: "capture",
    step: "Install Playwright browsers",
  },
];

const stepRun = ({ workflow, job, step }) =>
  getStep(getJob(loadWorkflow(workflow), job), step).run ?? "";

describe("Playwright's apt fonts are installed only where pixels are compared", () => {
  describe.each(FONT_FREE)("$workflow / $job pays no font tax", (site) => {
    it("installs chromium without --with-deps", () => {
      const run = stepRun(site);
      expect(run).toMatch(/playwright install(?!.*--with-deps).*\bchromium\b/);
      expect(run).not.toMatch(/--with-deps/);
    });

    it("still installs the browser the suite cannot run without", () => {
      expect(stepRun(site)).toMatch(/playwright install\b/);
    });
  });

  describe.each(FONT_DEPENDENT)("$workflow / $job keeps its fonts", (site) => {
    it("still installs the OS deps, because its baselines rasterise text", () => {
      expect(stepRun(site)).toMatch(/--with-deps/);
    });
  });
});

/**
 * Default headless Playwright launches the headless shell, so the full Chrome
 * that `playwright install chromium` also fetches is never used (#12747). These
 * sites install the shell only; fonts (`--with-deps`) are untouched.
 */
const SHELL_ONLY = [
  { workflow: "apps-visual.yml", job: "hospitality-visual", step: "Install Playwright browsers" },
  { workflow: "apps-visual.yml", job: "marketing-visual", step: "Install Playwright browsers" },
  { workflow: "rialto-web-e2e.yml", job: "visual", step: "Install Playwright browsers" },
  { workflow: "rialto-web-e2e.yml", job: "functional", step: "Install Playwright browsers" },
];

describe("default-headless Playwright jobs install the headless shell only (#12747)", () => {
  describe.each(SHELL_ONLY)("$workflow / $job", (site) => {
    it("passes --only-shell", () => {
      expect(stepRun(site)).toMatch(/playwright install\b.*--only-shell\b.*\bchromium\b/);
    });
  });

  it.each(["hospitality", "marketing", "rialto-web"])(
    "apps/%s visual/e2e configs never ask for full Chrome",
    (app) => {
      const files = globSync(`apps/${app}/playwright*.config.ts`, { cwd: ROOT }).filter(
        (f) => !f.includes("ui-quality")
      );
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) {
        const src = readFileSync(resolve(ROOT, f), "utf8");
        expect(src).not.toMatch(/channel\s*:/);
        expect(src).not.toMatch(/headless\s*:\s*false/);
      }
    }
  );
});

describe("the font-free premise holds in the suites themselves", () => {
  it("only visual.spec.ts compares pixels in apps/rialto-web/e2e", () => {
    const specs = globSync("apps/rialto-web/e2e/*.spec.ts", { cwd: ROOT });
    expect(specs.length).toBeGreaterThan(5);
    const withPixels = specs
      .filter((f) => PIXEL_ASSERTION.test(readFileSync(resolve(ROOT, f), "utf8")))
      .map((f) => f.split("/").pop());
    expect(withPixels).toEqual(["visual.spec.ts"]);
  });

  it("the functional job excludes the one spec that does", () => {
    const run = getStep(
      getJob(loadWorkflow("rialto-web-e2e.yml"), "functional"),
      "Run functional e2e tests"
    ).run;
    expect(run).toMatch(/visual\.spec\.ts/);
  });

  /**
   * The carve-out for `e2e.yml` is only sound while its three suites compare no
   * pixels, and each of the three keeps its own pixel specs out through
   * `testIgnore` (hospitality: `visual.spec.ts` + `chat-visual.spec.ts`;
   * marketing: `visual.spec.ts`; gen: has none). So the guard is per app: every
   * spec that asserts a pixel must be named in that app's `testIgnore`. Add a
   * pixel assertion to a spec the suite still collects and this fails, which is
   * the signal to put the fonts back rather than to widen the ignore list.
   */
  it.each(E2E_FONT_FREE_APPS)(
    "apps/%s keeps every pixel-comparing spec out of the suite e2e.yml runs",
    (app) => {
      const config = readFileSync(resolve(ROOT, `apps/${app}/playwright.config.ts`), "utf8");
      const specs = globSync(`apps/${app}/e2e/**/*.{spec,test}.{ts,tsx}`, { cwd: ROOT });
      expect(specs.length).toBeGreaterThan(0);
      const withPixels = specs
        .filter((f) => PIXEL_ASSERTION.test(readFileSync(resolve(ROOT, f), "utf8")))
        .map((f) => f.split("/").pop());
      for (const spec of withPixels) {
        expect(config).toMatch(new RegExp(`testIgnore[\\s\\S]*"\\*\\*/${spec}"`));
      }
    }
  );

  it("the e2e.yml install script downloads the browser without the apt fonts", () => {
    const script = readFileSync(resolve(ROOT, "scripts/playwright-install-with-retry.sh"), "utf8");
    const code = script
      .split("\n")
      .filter((line) => !/^\s*#/.test(line))
      .join("\n");
    expect(code).toMatch(/playwright install chromium/);
    expect(code).not.toMatch(/install-deps/);
    expect(code).not.toMatch(/--with-deps/);
  });

  it("the post-deploy smoke suite compares no pixels at all", () => {
    const specs = globSync("tests/smoke/*.spec.ts", { cwd: ROOT });
    expect(specs.length).toBeGreaterThan(0);
    for (const f of specs) {
      expect(readFileSync(resolve(ROOT, f), "utf8")).not.toMatch(PIXEL_ASSERTION);
    }
  });
});
