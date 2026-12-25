import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const WORKFLOW = loadWorkflow("ci.yml");
const staticChecks = getJob(WORKFLOW, "static-checks");

/** Index of the step restoring the per-package `.eslintcache` files, or -1. */
const eslintCacheIndex = staticChecks.steps.findIndex((s) =>
  /\.eslintcache/.test(String(s.with?.path ?? ""))
);
const eslintCacheStep = staticChecks.steps[eslintCacheIndex];

/**
 * Every package's `lint` script already passes `--cache --cache-strategy content`
 * (pinned by eslint-lint-cache.test.mjs), but nothing in CI ever persisted the
 * `.eslintcache` files those runs write, so the flag was inert on a fresh
 * runner: each turbo `lint` cache miss re-linted every file from scratch.
 *
 * `Lint and Typecheck` is 85% of the Static Checks job (343s of 405s on job
 * 160221619931, 32 of 62 turbo tasks missing). Measured locally on 4 cores with
 * `pnpm turbo run lint --continue --force` (turbo forced both times, so the
 * only difference is ESLint's own cache): 189s cold against 25s warm, -87%.
 *
 * Staleness cannot false-pass a PR. With `--cache-strategy content` ESLint keys
 * each file on a hash of its contents, and on
 * `hash(eslintVersion_nodeVersion_stringify(config))` as well
 * (eslint/lib/cli-engine/lint-result-cache.js), so a changed file, a changed
 * rule, a changed ESLint version and a changed Node version each re-lint the
 * file. `packages/config/eslint/base.js` additionally embeds a sha1 of
 * `local-rules.js` in `settings`, so a local rule body is in that config hash
 * too. The GitHub cache key rotates on the lockfile and the shared config on
 * top of that, so it is transport only: ESLint's own per-file key is the
 * correctness authority, exactly as for the prettier cache (#10437,
 * ci-prettier-cache.test.mjs) and turbo's content-addressed cache.
 */
describe("ci.yml Static Checks eslint cache", () => {
  it("restores the per-package .eslintcache files", () => {
    expect(eslintCacheStep, "no cache step for **/.eslintcache").toBeDefined();
  });

  it("uses the pinned actions/cache, which also saves the cache", () => {
    // actions/cache/restore would never write an entry, and no other job
    // produces one, so the restore would always miss.
    expect(eslintCacheStep.uses).toMatch(/^actions\/cache@[0-9a-f]{40}$/);
  });

  it("keys it on the lockfile and the shared eslint config", () => {
    expect(eslintCacheStep.with.key).toMatch(/hashFiles\([^)]*pnpm-lock\.yaml/);
    expect(eslintCacheStep.with.key).toMatch(/hashFiles\([^)]*eslint\.config\.js/);
    expect(eslintCacheStep.with.key).toMatch(/hashFiles\([^)]*packages\/config\/eslint/);
  });

  it("falls back to the newest entry for the same lockfile and config", () => {
    expect(String(eslintCacheStep.with["restore-keys"] ?? "")).toMatch(/eslint-/);
  });

  it("restores it before Lint and Typecheck runs", () => {
    const lintIndex = staticChecks.steps.findIndex((s) =>
      /turbo run lint typecheck/.test(s.run ?? "")
    );
    expect(lintIndex).toBeGreaterThan(-1);
    expect(eslintCacheIndex).toBeGreaterThan(-1);
    expect(eslintCacheIndex).toBeLessThan(lintIndex);
  });
});
