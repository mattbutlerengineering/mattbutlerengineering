#!/usr/bin/env node

/**
 * Architecture fitness test: every visual regression Playwright config and spec
 * follows the deterministic best practices codified in
 * docs/adr/ADR-074-visual-regression-tests-follow-deterministic-best-practices.md.
 *
 * Config rules (`apps/<app>/playwright.visual.config.ts`,
 * `packages/<pkg>/playwright.visual.config.ts`):
 *   - config-explicit-threshold: `threshold` declared once as a finite literal.
 *   - config-absolute-budget: `maxDiffPixels` declared once as a finite literal,
 *     with zero `maxDiffPixelRatio`.
 *   - config-provenance: `// noise-floor:` and `// noise-floor-values:` lines
 *     present and matching live `threshold` and `maxDiffPixels`.
 *   - config-animations-disabled: `animations: "disabled"` declared.
 *   - config-caret-hide: `caret: "hide"` declared.
 *   - config-utc-timezone: `timezoneId: "UTC"` declared.
 *   - config-no-dev-server: `webServer.command` never runs `vite dev`,
 *     `storybook dev`, or `pnpm ... dev`.
 *
 * Spec rules (`apps/<app>/e2e/*visual*.spec.ts`,
 * `packages/<pkg>/src/test/visual/*.spec.ts`):
 *   - spec-no-callsite-tolerance: no `toHaveScreenshot(...)` call passes
 *     `threshold`, `maxDiffPixels`, or `maxDiffPixelRatio`.
 *   - spec-fonts-ready: awaits `document.fonts.ready`.
 *   - spec-reduced-motion: sets `reducedMotion: "reduce"`.
 *   - spec-frozen-fonts: specs under `apps/` serve frozen Google Fonts locally.
 *   - spec-fail-closed-api: specs under `apps/hospitality/` and
 *     `apps/marketing/` assert `unmockedApi` is empty.
 *
 * Repo rule:
 *   - no-tracked-baselines: no `*.png` tracked under `apps/<app>/e2e/screenshots/`
 *     or `packages/<pkg>/src/test/visual/__screenshots__/`.
 *
 * Existing gaps live in `scripts/visual-regression-allowlist.json` (ratchet:
 * unlisted gaps fail, stale entries also fail).
 *
 * Usage: node scripts/check-visual-regression.mjs
 * Exit code: 0 when every rule passes or is allowlisted, 1 otherwise
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyAllowlist } from "./check-dockerfile-hygiene.mjs";
import { runCheck } from "./lib/fitness-check.mjs";
import { readToleranceDirectives, stripComments } from "./visual-tolerance.mjs";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWLIST_PATH = "scripts/visual-regression-allowlist.json";

const PROVENANCE_RUN =
  /^\s*\/\/\s*noise-floor:\s*run\s+(\d+)\s+·\s+(\S+)\s+(\S+)\s+·\s+playwright\s+(\S+)\s*$/m;
const PROVENANCE_VALUES =
  /^\s*\/\/\s*noise-floor-values:\s*threshold=(\d[\d_]*(?:\.[\d_]+)?)\s+maxDiffPixels=(\d[\d_]*(?:\.[\d_]+)?)\s*$/m;

const DEV_SERVER_COMMAND =
  /\b(?:vite\s+dev|storybook\s+dev|pnpm(?:\s+(?:--filter\s+\S+|--dir\s+\S+))*\s+dev)\b/;

/** Pure checks for one `playwright.visual.config.ts` file. */
export function checkVisualConfig(file, content) {
  const findings = [];
  const push = (rule, identifier, message) => findings.push({ rule, file, identifier, message });

  const directives = readToleranceDirectives(content);
  const code = stripComments(content) ?? content;

  if (directives.occurrences.threshold !== 1 || !Number.isFinite(directives.threshold)) {
    push(
      "config-explicit-threshold",
      "threshold",
      "must declare `threshold` exactly once as a finite numeric literal"
    );
  }

  if (
    directives.occurrences.maxDiffPixels !== 1 ||
    !Number.isFinite(directives.maxDiffPixels) ||
    directives.occurrences.maxDiffPixelRatio !== 0
  ) {
    push(
      "config-absolute-budget",
      "maxDiffPixels",
      "must declare `maxDiffPixels` exactly once as a finite numeric literal and omit `maxDiffPixelRatio`"
    );
  }

  const runMatch = PROVENANCE_RUN.exec(content);
  const valuesMatch = PROVENANCE_VALUES.exec(content);
  if (!runMatch || !valuesMatch) {
    push(
      "config-provenance",
      "provenance",
      "missing `// noise-floor:` or `// noise-floor-values:` provenance comment lines"
    );
  } else {
    const declaredThreshold = Number(valuesMatch[1].replace(/_/g, ""));
    const declaredPixels = Number(valuesMatch[2].replace(/_/g, ""));
    if (directives.threshold !== declaredThreshold || directives.maxDiffPixels !== declaredPixels) {
      push(
        "config-provenance",
        "provenance",
        `provenance values (threshold=${declaredThreshold}, maxDiffPixels=${declaredPixels}) disagree with live directives (threshold=${directives.threshold}, maxDiffPixels=${directives.maxDiffPixels})`
      );
    }
  }

  if (!/\banimations\s*:\s*["']disabled["']/.test(code)) {
    push(
      "config-animations-disabled",
      "animations",
      'must set `animations: "disabled"` in `expect.toHaveScreenshot`'
    );
  }

  if (!/\bcaret\s*:\s*["']hide["']/.test(code)) {
    push("config-caret-hide", "caret", 'must set `caret: "hide"` in `expect.toHaveScreenshot`');
  }

  if (!/\btimezoneId\s*:\s*["']UTC["']/.test(code)) {
    push("config-utc-timezone", "timezoneId", 'must set `timezoneId: "UTC"`');
  }

  const webServerMatch = /\bwebServer\s*:\s*\{([\s\S]*?)\}/.exec(code);
  if (webServerMatch && DEV_SERVER_COMMAND.test(webServerMatch[1])) {
    push(
      "config-no-dev-server",
      "webServer",
      "`webServer.command` must serve built/static output, never a dev server"
    );
  }

  return findings;
}

/** Pure checks for one visual regression Playwright spec file. */
export function checkVisualSpec(file, content) {
  const findings = [];
  const push = (rule, identifier, message) => findings.push({ rule, file, identifier, message });
  const code = stripComments(content) ?? content;

  const callSites = [...code.matchAll(/toHaveScreenshot\s*\(([\s\S]*?)\)\s*;/g)];
  for (const [, args] of callSites) {
    if (/\b(?:threshold|maxDiffPixels|maxDiffPixelRatio)\s*:/.test(args)) {
      push(
        "spec-no-callsite-tolerance",
        "toHaveScreenshot",
        "must not pass `threshold`, `maxDiffPixels`, or `maxDiffPixelRatio` at a call site"
      );
      break;
    }
  }

  if (!/document\.fonts\.ready/.test(code) && !/\bprepareVisualScroll\s*\(/.test(code)) {
    push("spec-fonts-ready", "fonts-ready", "must await `document.fonts.ready` before capture");
  }

  if (!/\breducedMotion\s*:\s*["']reduce["']/.test(code)) {
    push("spec-reduced-motion", "reducedMotion", 'must emulate `reducedMotion: "reduce"`');
  }

  if (file.startsWith("apps/")) {
    if (!/\brouteFrozenFonts\b/.test(code) && !/fonts\.gstatic\.com/.test(code)) {
      push(
        "spec-frozen-fonts",
        "frozen-fonts",
        "must serve frozen local Google Fonts (`routeFrozenFonts` or `fonts.gstatic.com` route)"
      );
    }
  }

  if (file.startsWith("apps/hospitality/") || file.startsWith("apps/marketing/")) {
    if (!/expect\s*\(\s*unmockedApi\b[\s\S]*?\)\s*\.toEqual\s*\(\s*\[\s*\]\s*\)/.test(code)) {
      push(
        "spec-fail-closed-api",
        "unmockedApi",
        "must fail closed by asserting `expect(unmockedApi, ...).toEqual([])`"
      );
    }
  }

  return findings;
}

/** List tracked and non-ignored untracked files matching a pathspec pattern, relative to `root`. */
function listFiles(root, args) {
  const out = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", ...args],
    {
      cwd: root,
      encoding: "utf8",
    }
  );
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Pure rule check for tracked baseline PNG paths. */
export function checkTrackedBaselines(paths) {
  const isBaselinePng = (p) =>
    p.endsWith(".png") &&
    (/^apps\/[^/]+\/.*\/screenshots\//.test(p) ||
      /^packages\/[^/]+\/.*\/__screenshots__\//.test(p));
  return paths.filter(isBaselinePng).map((file) => ({
    rule: "no-tracked-baselines",
    file,
    identifier: file,
    message: "baseline PNG must not be tracked in Git (use scripts/visual-baselines.mjs)",
  }));
}

/** Reads the ratchet allowlist; an absent file means no tolerated gaps. */
export function loadAllowlist(root = DEFAULT_ROOT) {
  const path = join(root, ALLOWLIST_PATH);
  if (!existsSync(path)) return {};
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  const { _comment, ...rules } = parsed;
  return rules;
}

/** Full check over the repository tree, filtered through the ratchet allowlist. */
export function findVisualRegressionGaps(root = DEFAULT_ROOT) {
  const configs = listFiles(root, [
    "apps/**/playwright.visual.config.ts",
    "packages/**/playwright.visual.config.ts",
  ]);
  const specs = listFiles(root, [
    "apps/*/e2e/*visual*.spec.ts",
    "packages/*/src/test/visual/*.spec.ts",
  ]);
  const allPngs = listFiles(root, ["apps/**/*.png", "packages/**/*.png"]).filter((p) =>
    existsSync(join(root, p))
  );

  const configSet = new Set(configs);
  const specSet = new Set(
    specs.filter(
      (file) =>
        existsSync(join(root, file)) &&
        /\btoHaveScreenshot\s*\(/.test(readFileSync(join(root, file), "utf8"))
    )
  );

  const findings = [
    ...[...configSet]
      .sort()
      .filter((file) => existsSync(join(root, file)))
      .flatMap((file) => checkVisualConfig(file, readFileSync(join(root, file), "utf8"))),
    ...[...specSet]
      .sort()
      .filter((file) => existsSync(join(root, file)))
      .flatMap((file) => checkVisualSpec(file, readFileSync(join(root, file), "utf8"))),
    ...checkTrackedBaselines(allPngs),
  ];

  const allowlist = loadAllowlist(root);
  return applyAllowlist(findings, allowlist);
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-visual-regression.mjs");

if (isMain) {
  const { newViolations, staleEntries } = findVisualRegressionGaps();

  const findings = [
    ...newViolations.map((v) => ({ ...v, kind: "violation" })),
    ...staleEntries.map((s) => ({ ...s, kind: "stale" })),
  ];

  process.exit(
    runCheck({
      name: "visual regression best practices (ADR-074)",
      findings,
      formatFinding: (f) =>
        f.kind === "violation"
          ? `${f.file}: [${f.rule}] ${f.message}`
          : `${f.file}: [${f.rule}] allowlist entry "${f.identifier}" no longer matches a real gap — remove it`,
      passMessage:
        "PASS: All visual regression configs and specs satisfy ADR-074 or are allowlisted.",
      failMessage:
        "FAIL: visual regression check found ADR-074 violations.\n" +
        `Fix the config/spec, or remove stale entries from ${ALLOWLIST_PATH}.`,
    })
  );
}
