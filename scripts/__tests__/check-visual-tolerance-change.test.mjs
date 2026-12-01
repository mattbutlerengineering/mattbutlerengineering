import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyVisualToleranceChange } from "../check-visual-tolerance-change.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const CI_WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf8");

describe("classifyVisualToleranceChange", () => {
  it("fails when the enforced playwright config's tolerance changes with no baseline update", () => {
    const result = classifyVisualToleranceChange(["apps/rialto-web/playwright.config.ts"]);
    expect(result.pass).toBe(false);
    expect(result.reason).toMatch(/playwright\.config\.ts/);
  });

  it("passes when the same tolerance change also updates baseline snapshots", () => {
    const result = classifyVisualToleranceChange([
      "apps/rialto-web/playwright.config.ts",
      "apps/rialto-web/e2e/screenshots/hero-section-chromium-linux.png",
    ]);
    expect(result.pass).toBe(true);
  });

  it("passes when only baseline snapshots are updated (no tolerance surface touched)", () => {
    const result = classifyVisualToleranceChange([
      "apps/rialto-web/e2e/screenshots/hero-section-chromium-linux.png",
      "packages/rialto/src/test/visual/__screenshots__/button-primary-chromium-linux.png",
    ]);
    expect(result.pass).toBe(true);
  });

  it("passes on an unrelated diff that touches neither surface", () => {
    const result = classifyVisualToleranceChange([
      "packages/rialto/src/components/Button/Button.tsx",
      "docs/adr/ADR-030-example.md",
    ]);
    expect(result.pass).toBe(true);
  });

  it("passes on an empty diff", () => {
    const result = classifyVisualToleranceChange([]);
    expect(result.pass).toBe(true);
  });

  it("fails when the Storybook visual config's tolerance changes with no baseline update", () => {
    const result = classifyVisualToleranceChange(["packages/rialto/playwright.visual.config.ts"]);
    expect(result.pass).toBe(false);
    expect(result.reason).toMatch(/playwright\.visual\.config\.ts/);
  });

  it("fails when an e2e spec's threshold option changes with no baseline update", () => {
    const result = classifyVisualToleranceChange([
      {
        path: "apps/rialto-web/e2e/visual.spec.ts",
        patch: "-      maxDiffPixels: 674,\n+      maxDiffPixels: 50,\n",
      },
    ]);
    expect(result.pass).toBe(false);
  });

  it("passes when an e2e spec's threshold option changes AND baselines are updated", () => {
    const result = classifyVisualToleranceChange([
      {
        path: "apps/rialto-web/e2e/visual.spec.ts",
        patch: "-      maxDiffPixels: 674,\n+      maxDiffPixels: 50,\n",
      },
      "apps/rialto-web/e2e/screenshots/light-hero-chromium-linux.png",
    ]);
    expect(result.pass).toBe(true);
  });

  it("does not flag an ordinary e2e spec edit that never touches a threshold option", () => {
    // Avoids the false-positive that would block ~every e2e PR: only the
    // threshold-option keywords inside apps/rialto-web/e2e/** or
    // packages/rialto/** count, not any edit to those directories.
    const result = classifyVisualToleranceChange([
      {
        path: "apps/rialto-web/e2e/navigation.spec.ts",
        patch: "-  await page.click('a.old-selector');\n+  await page.getByRole('link').click();\n",
      },
    ]);
    expect(result.pass).toBe(true);
  });

  it("does not flag an ordinary rialto component edit with no threshold keywords", () => {
    const result = classifyVisualToleranceChange([
      {
        path: "packages/rialto/src/components/TapeChart/TapeChart.test.tsx",
        patch: "+  it('renders a deterministic UTC day header', () => {});\n",
      },
    ]);
    expect(result.pass).toBe(true);
  });

  // Regression test for #4716. usePointerActivation's `threshold` param is a
  // pointer-hover-distance value with nothing to do with visual regression —
  // it lives outside any real Playwright visual-config surface, so its
  // `threshold:` keyword must not trip this check.
  it("does not flag usePointerActivation's unrelated threshold parameter (#4716)", () => {
    const result = classifyVisualToleranceChange([
      {
        path: "packages/rialto/src/hooks/usePointerActivation.ts",
        patch:
          "-  threshold: number = DEFAULT_THRESHOLD\n" +
          "+  threshold: number = DEFAULT_THRESHOLD + 1\n",
      },
    ]);
    expect(result.pass).toBe(true);
  });

  // Regression test for #4711/#4496. #4496 ("fix(rialto-web): tighten
  // visual-regression tolerance to an absolute pixel budget") merged at
  // commit 4fc0b6adcc50905134448a168db6469e3f000a03 with `Visual Regression
  // (rialto-web)` red on its own head SHA. This is the VERIFIED actual
  // changed-file list from that commit (`git show --stat 4fc0b6ad`, recovered
  // from full repo history via `git fetch origin main --deepen`), not a
  // reconstruction: 4 files, no `*-snapshots/`/`screenshots/`/
  // `__screenshots__/` path among them, matching the issue's "+38/-1" size.
  it("fails on #4496's actual changed-file list (the regression this check exists to prevent)", () => {
    const pr4496ChangedFiles = [
      "apps/rialto-web/playwright.config.ts",
      "apps/rialto-web/src/pages/visual-test/DarkModeSection.tsx",
      "apps/rialto-web/src/pages/visual-test/TapeChartSections.tsx",
      "packages/rialto/src/components/TapeChart/TapeChart.test.tsx",
    ];
    const result = classifyVisualToleranceChange(pr4496ChangedFiles);
    expect(result.pass).toBe(false);
    expect(result.reason).toMatch(/playwright\.config\.ts/);
  });
});

describe("ci.yml wiring — visual-tolerance step of static-checks (#4711, #10010, #10012)", () => {
  it("defines a step that runs check-visual-tolerance-change.mjs", () => {
    expect(CI_WORKFLOW).toContain("scripts/check-visual-tolerance-change.mjs");
  });

  it("CI Gate's needs: list depends on the static-checks job, which runs the visual-tolerance step", () => {
    const ciGateIndex = CI_WORKFLOW.indexOf("ci-gate:");
    expect(ciGateIndex).toBeGreaterThan(-1);
    const needsBlock = CI_WORKFLOW.slice(ciGateIndex, ciGateIndex + 700);
    expect(needsBlock).toMatch(/static-checks/);
  });

  it("CI Gate's gate-check step fails the gate on a visual-tolerance step failure", () => {
    const gateCheckIndex = CI_WORKFLOW.indexOf("- name: Check required job results");
    expect(gateCheckIndex).toBeGreaterThan(-1);
    const gateCheckBlock = CI_WORKFLOW.slice(gateCheckIndex, gateCheckIndex + 2500);
    // The step hands the whole `needs` context (which includes
    // static-checks, asserted above) to the fail-closed module.
    expect(gateCheckBlock).toMatch(/NEEDS_JSON:\s*\$\{\{\s*toJSON\(needs\)\s*\}\}/);
    expect(gateCheckBlock).toMatch(/node scripts\/ci-gate-required-results\.mjs/);
  });
});

/**
 * `static-checks` checks out with `filter: blob:none` (#10009), so the obvious
 * next move on this script is to make its `git diff --name-only` blob-free.
 * Both ways of doing that MOVE THIS GATE'S VERDICT, in the weakening direction,
 * on the very input the gate exists for (#4496: tolerance tightened, baselines
 * not regenerated). This block drives real git over that input so the next
 * attempt is caught by a test rather than by a reviewer.
 *
 * The mechanism, for `git mv a/screenshots/x.png docs/x.png` plus a tolerance
 * edit:
 *
 *   bare            M playwright.config.ts, R100 a/screenshots/x.png -> docs/x.png
 *                   `--name-only` collapses the pair to the DESTINATION, which
 *                   is not decision-relevant -> no baseline updated -> FAIL.
 *   --no-renames    the pair becomes A docs/x.png + D a/screenshots/x.png, and
 *                   the deleted SOURCE is a snapshot path -> baselinesUpdated
 *                   -> PASS.
 *   -- <pathspec>   a pathspec bounds rename candidates to its own adds and
 *                   deletes, so the pair cannot form at all and the SOURCE is
 *                   listed as a deletion -> PASS. Filtering the OUTPUT would be
 *                   neutral; suppressing the PAIRING is not.
 *
 * So this script keeps rename detection and pays a bounded lazy refetch. See
 * the comment on `gitDiffNames()` for the cost measurement.
 */
describe("the changed-file listing must keep rename detection (#10009)", () => {
  const PATHSPEC = [
    ":(glob)apps/rialto-web/playwright.config.*",
    ":(glob)packages/rialto/playwright.visual.config.*",
    "apps/rialto-web/e2e/",
    "packages/rialto/src/test/visual/",
    ":(glob)**/screenshots/**",
    ":(glob)**/__screenshots__/**",
    ":(glob)**/*-snapshots/**",
  ];

  /** A repo whose single PR commit tightens tolerance and moves a baseline out. */
  function renameOutOfSnapshotDir() {
    const repo = mkdtempSync(resolve(tmpdir(), "vis-tol-rename-"));
    // Isolated config: this probe asserts GIT'S DEFAULT rename detection, and a
    // developer (or a future runner image) with `diff.renames=false` in a global
    // config would otherwise redden it for a reason unrelated to the code.
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: repo,
        encoding: "utf8",
        env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
      });
    git("init", "--quiet", "--initial-branch=main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    mkdirSync(resolve(repo, "a/screenshots"), { recursive: true });
    mkdirSync(resolve(repo, "apps/rialto-web"), { recursive: true });
    mkdirSync(resolve(repo, "docs"), { recursive: true });
    writeFileSync(resolve(repo, "a/screenshots/x.png"), "a-baseline-payload\n".repeat(64));
    writeFileSync(resolve(repo, "apps/rialto-web/playwright.config.ts"), "export default {};\n");
    git("add", "-A");
    git("commit", "--quiet", "-m", "base");
    const base = git("rev-parse", "HEAD").trim();
    git("mv", "a/screenshots/x.png", "docs/x.png");
    writeFileSync(
      resolve(repo, "apps/rialto-web/playwright.config.ts"),
      "export default { expect: { toHaveScreenshot: { maxDiffPixels: 1 } } };\n"
    );
    git("add", "-A");
    git("commit", "--quiet", "-m", "tighten tolerance and move the baseline out");
    const names = (...extra) =>
      git("diff", "--name-only", `${base}...HEAD`, ...extra)
        .split("\n")
        .filter(Boolean);
    return { repo, names };
  }

  it("keeps the FAIL that --no-renames and a pathspec each turn into a PASS", () => {
    const { repo, names } = renameOutOfSnapshotDir();
    try {
      // The shipped form: the rename collapses to its destination, which is not
      // a snapshot path, so the tolerance change stands unaccompanied.
      const shipped = names();
      expect(shipped).toContain("docs/x.png");
      expect(shipped).not.toContain("a/screenshots/x.png");
      expect(classifyVisualToleranceChange(shipped).pass).toBe(false);

      // --no-renames: the deleted source reappears and satisfies baselinesUpdated.
      const noRenames = names("--no-renames");
      expect(noRenames).toContain("a/screenshots/x.png");
      expect(classifyVisualToleranceChange(noRenames).pass).toBe(true);

      // A pathspec: the pair cannot form, so the source is listed as a deletion.
      const pathspec = names("--", ...PATHSPEC);
      expect(pathspec).toContain("a/screenshots/x.png");
      expect(classifyVisualToleranceChange(pathspec).pass).toBe(true);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("runs the listing git actually runs, with no rename-suppressing flag", () => {
    // Forcing function: the two flags above are what a speed change would reach
    // for, and the test above is only load-bearing while this one holds. Read
    // the function BODY, not the file: the comment above it names both flags in
    // prose, and a scan of the whole file would be satisfied by that prose
    // alone -- the mistake that would make this assertion vacuous.
    const source = readFileSync(resolve(ROOT, "scripts/check-visual-tolerance-change.mjs"), "utf8");
    const start = source.indexOf("function gitDiffNames() {");
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf("\n}", start));
    expect(body).toContain('["diff", "--name-only", "origin/main...HEAD"]');
    expect(body).not.toContain("--no-renames");
    expect(body).not.toContain(":(glob)");
    // ...and the body really is the spawn, not an empty slice.
    expect(body).toContain("execFileSync");
  });
});
