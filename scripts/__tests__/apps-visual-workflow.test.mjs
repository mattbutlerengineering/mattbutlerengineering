/**
 * Shape guard for .github/workflows/apps-visual.yml — the VR floor for
 * marketing and hospitality (docs/features/ui-quality-loop breakdown M5).
 *
 * The properties pinned here are the ones whose absence nothing else would
 * notice: each spec named by full path (a glob fails silently — #3955), each
 * suite publishing to its OWN sticky comment, the Auth0 credential kept away
 * from Dependabot builds, `pipefail` on a piped gate, and the workflow staying
 * advisory rather than a CI Gate dependency.
 *
 * Text-level, like the other *-workflow tests here.
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");
const WORKFLOW = readFileSync(resolve(ROOT, ".github/workflows/apps-visual.yml"), "utf8");
const CI = readFileSync(resolve(ROOT, ".github/workflows/ci.yml"), "utf8");

const APPS = ["marketing", "hospitality"];

/** A top-level job's block, up to the next job key at two-space indent. */
function job(name) {
  const match = WORKFLOW.match(
    new RegExp(`^ {2}${name}:\\n([\\s\\S]*?)(?=^ {2}[\\w-]+:\\n|(?![\\s\\S]))`, "m")
  );
  expect(match, `job ${name} is missing`).not.toBeNull();
  return match[1];
}

describe.each(APPS)("apps-visual.yml — %s", (app) => {
  it("runs the visual spec by full path through the app's visual config", () => {
    const block = job(`${app}-visual`);
    expect(block).toContain(`apps/${app}/playwright.visual.config.ts`);
    expect(block).toContain(`apps/${app}/e2e/visual.spec.ts`);
  });

  // Building rialto alone is what broke this workflow's hospitality job for
  // days: `@mbe/types` and `@mbe/api-client` resolve their runtime export
  // condition to `dist/`, so the webServer's `vite build` failed with
  // `Rolldown failed to resolve import "@mbe/types"` and the job's own
  // conclusion was the only place it showed (#7042). The whole dependency
  // closure is the property worth pinning, not one package in it.
  it("builds the app's whole workspace dependency closure before the suite", () => {
    expect(job(`${app}-visual`)).toContain(`pnpm build --filter '@mbe/${app}^...'`);
  });

  // Hospitality's webServer builds in place; marketing's builds its own frozen
  // bundle into dist/visual, so a separate `vite build` into dist is unread (#10532).
  it("runs no separate app `vite build` outside the config's webServer", () => {
    expect(job(`${app}-visual`)).not.toMatch(/^\s+run: .*exec vite build/m);
  });

  it("uploads <app>-visual-diffs and <app>-visual-report", () => {
    const block = job(`${app}-visual`);
    expect(block).toContain(`name: ${app}-visual-diffs`);
    expect(block).toContain(`name: ${app}-visual-report`);
  });

  it("publishes to its own sticky comment with VISUAL_SUITE set to the app", () => {
    const block = job(`publish-${app}-visual-diffs`);
    expect(block).toMatch(new RegExp(`VISUAL_SUITE:\\s*${app}\\s*$`, "m"));
    expect(block).toContain(`name: ${app}-visual-diffs`);
    expect(block).toContain("node scripts/publish-visual-diffs.mjs");
    expect(block).toMatch(/declined=true/);
  });

  // Main-derived baselines (#9701): same model as rialto-web-e2e.yml (#9696).
  it("fetches the main-derived baseline on pull requests only, before Playwright", () => {
    const block = job(`${app}-visual`);
    const idx = block.indexOf("- name: Fetch the main-derived baseline");
    expect(idx).toBeGreaterThan(-1);
    const step = block.slice(idx, block.indexOf("      - name:", idx + 1));
    expect(step).toContain("if: github.event_name == 'pull_request'");
    expect(step).toContain(
      "git fetch -q --no-tags --depth=1000 origin main:refs/remotes/origin/main"
    );
    expect(step).toContain(
      `node scripts/visual-baselines.mjs fetch --suite ${app} --dir apps/${app}/e2e/screenshots`
    );
    expect(idx).toBeLessThan(block.indexOf("- name: Run visual regression tests"));
  });

  it("passes --update-snapshots=all on push only", () => {
    const block = job(`${app}-visual`);
    expect(block).toContain(
      "UPDATE_FLAG: ${{ github.event_name == 'push' && '--update-snapshots=all' || '' }}"
    );
    expect(block).toMatch(
      /playwright test --reporter=github,json \$\{UPDATE_FLAG:\+"\$UPDATE_FLAG"\} --config/
    );
  });

  it("uploads the captured baseline on push after the visual step", () => {
    const block = job(`${app}-visual`);
    const idx = block.indexOf("- name: Upload the captured baseline");
    expect(idx).toBeGreaterThan(-1);
    const step = block.slice(idx, block.indexOf("      - name:", idx + 1));
    expect(step).toContain("if: success() && github.event_name == 'push'");
    expect(step).toContain(`name: ${app}-visual-baseline`);
    expect(step).toContain(`path: apps/${app}/e2e/screenshots/*.png`);
    expect(step).toContain("if-no-files-found: error");
    expect(step).toContain("retention-days: 3");
    expect(idx).toBeGreaterThan(block.indexOf("- name: Run visual regression tests"));
  });

  it("publishes the baseline from a push-only job with job-level contents: write", () => {
    const block = job(`publish-${app}-visual-baseline`);
    expect(block).toContain(`needs: [${app}-visual]`);
    expect(block).toContain(
      `if: github.event_name == 'push' && needs.${app}-visual.result == 'success'`
    );
    expect(block).toMatch(/permissions:\n\s+contents: write/);
    expect(block).toContain(`name: ${app}-visual-baseline`);
    expect(block).toContain(
      `node scripts/visual-baselines.mjs publish --suite ${app} --dir "$RUNNER_TEMP/baseline" --sha "$GITHUB_SHA"`
    );
  });

  it("opens every multi-line run block with set -o pipefail", () => {
    // GitHub's default shell is `bash -e` without pipefail (gotchas § CI): a
    // gate piped into anything reports the pipe's status. Every block opens
    // with it, so a pipe added later is covered before anyone thinks of it.
    const bodies = [`${app}-visual`, `publish-${app}-visual-diffs`].flatMap((name) =>
      [...job(name).matchAll(/run: \|\n\s*(\S[^\n]*)/g)].map((m) => m[1])
    );
    expect(bodies.length).toBeGreaterThan(0);
    for (const first of bodies) expect(first).toBe("set -o pipefail");
  });
});

describe("apps-visual.yml — triggers and gating", () => {
  it("path-filters on each app and on packages/rialto/src/**", () => {
    for (const path of ["apps/marketing/**", "apps/hospitality/**", "packages/rialto/src/**"]) {
      expect(WORKFLOW).toContain(`"${path}"`);
    }
  });

  it("watches scripts/visual-baselines.mjs on push and pull_request", () => {
    for (const trigger of ["push", "pull_request"]) {
      const re = new RegExp(
        trigger === "push"
          ? "^ {2}push:\\n([\\s\\S]*?)(?=^ {2}pull_request:)"
          : "^ {2}pull_request:\\n([\\s\\S]*?)(?=^permissions:)",
        "m"
      );
      expect(WORKFLOW.match(re)?.[1]).toContain('"scripts/visual-baselines.mjs"');
    }
  });

  // Review m3 / architecture re-entry 5: every fire pushes the ledger file's
  // audit columns to the `ui-quality/ledger` branch; the specs read only its
  // identity columns, which change only with routes.mjs / ledger.mjs.
  const TRIGGER_BLOCKS = [
    ["push", /^ {2}push:\n([\s\S]*?)(?=^ {2}pull_request:)/m],
    ["pull_request", /^ {2}pull_request:\n([\s\S]*?)(?=^permissions:)/m],
    ["paths-filter shared", /^ {12}shared: &shared\n([\s\S]*?)(?=^ {12}marketing:)/m],
  ];

  it.each(TRIGGER_BLOCKS)(
    "%s filters on the ledger's identity sources, never the ledger file itself",
    (_name, pattern) => {
      const block = WORKFLOW.match(pattern)?.[1];
      expect(block).toBeDefined();
      expect(block).not.toContain("metrics/ui-quality-ledger.jsonl");
      for (const path of [
        "scripts/ui-quality/route-fixtures.json",
        "scripts/ui-quality/routes.mjs",
        "scripts/ui-quality/ledger.mjs",
      ]) {
        expect(block).toContain(path);
      }
    }
  );

  it("skips hospitality for Dependabot, which holds no E2E secrets", () => {
    expect(job("hospitality-visual")).toMatch(/github\.actor != 'dependabot\[bot\]'/);
  });

  it("hands hospitality the five E2E_* secrets", () => {
    const block = job("hospitality-visual");
    for (const name of [
      "E2E_AUTH0_DOMAIN",
      "E2E_AUTH0_CLIENT_ID",
      "E2E_AUTH0_AUDIENCE",
      "E2E_AUTH_EMAIL",
      "E2E_AUTH_PASSWORD",
    ]) {
      expect(block).toMatch(new RegExp(`${name}:\\s*\\$\\{\\{\\s*secrets\\.${name}\\s*\\}\\}`));
    }
  });

  it("stays advisory — no ci.yml job needs it", () => {
    expect(CI).not.toMatch(/apps-visual/);
  });
});
