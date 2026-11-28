import { describe, it, expect } from "vitest";
import { prettierArgs } from "../check-prettier.mjs";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";

const WORKFLOW = loadWorkflow("ci.yml");
const build = getJob(WORKFLOW, "build");
const docs = getJob(WORKFLOW, "docs-format");

/** Index of the step restoring node_modules/.cache/prettier, or -1. */
const prettierCacheIndex = (job) =>
  job.steps.findIndex((s) => /node_modules\/\.cache\/prettier/.test(String(s.with?.path ?? "")));

const buildCacheIndex = prettierCacheIndex(build);
const docsCacheIndex = prettierCacheIndex(docs);

/**
 * `pnpm repo-audit`'s prettier check took 41s of the Build job on main run
 * 37527830915. Prettier's cache (on by default, node_modules/.cache/prettier)
 * cuts a warm run to ~1s locally, but the node_modules cache only saves on a
 * lockfile miss, so CI never kept it. The cache is keyed on file content: a
 * file whose content changed with its mtime held is still re-checked (measured
 * 2026-10-06), so restoring an older commit's cache cannot false-pass a PR.
 * The key still rotates on the lockfile (prettier version, plugins) and on
 * the prettier config, so a formatting-rule change never reuses old verdicts.
 */
describe("ci.yml Build prettier cache", () => {
  const cacheIndex = buildCacheIndex;
  const cacheStep = build.steps[cacheIndex];

  it("restores prettier's cache in the Build job", () => {
    expect(cacheStep, "no cache step for node_modules/.cache/prettier").toBeDefined();
  });

  it("keys it on the lockfile and the prettier config", () => {
    expect(cacheStep.with.key).toMatch(/hashFiles\([^)]*pnpm-lock\.yaml/);
    expect(cacheStep.with.key).toMatch(/hashFiles\([^)]*\.prettierrc\.js/);
    expect(cacheStep.with.key).toMatch(/hashFiles\([^)]*\.prettierignore/);
  });

  it("restores it before the repo audit runs", () => {
    expect(cacheIndex).toBeGreaterThan(-1);
    const auditIndex = build.steps.findIndex((s) => /pnpm repo-audit/.test(s.run ?? ""));
    expect(auditIndex).toBeGreaterThan(-1);
    expect(cacheIndex).toBeLessThan(auditIndex);
  });
});

/**
 * The cache step above is only worth its restore if prettier actually consults
 * the cache. It did not: `prettierArgs` passed no `--cache`, and prettier skips
 * unchanged files only when it is given. Measured on CI run 46182678874
 * (Build): the restore hit its restore-key in 0.13s and `repo-audit: prettier`
 * then re-checked every file in 54.7s of the step's 69s.
 *
 * `--experimental-cli` has to go with it, and the reason is NOT that it ignores
 * a cache — it honours one. Its `cacheVersion` hashes the resolved
 * `--ignore-path` list, and `runCheck` passes a filename containing
 * `process.pid`, so its bucket id rotated every invocation and never hit
 * (37.7s cold, then 42.5s and 41.6s "warm"). With a stable ignore filename it
 * is the faster option by far (0.65s warm against this CLI's ~12s), so the
 * follow-up is to make that filename content-stable rather than to re-add the
 * flag here; see the comment in check-prettier.mjs for why that is its own
 * change. The stable CLI with `--cache --cache-strategy content` goes 97.8s
 * cold to 12.0s warm, which is the trade this test pins.
 *
 * `content` is required, not cosmetic: the default `metadata` strategy keys on
 * mtime and size, and a fresh CI checkout gives every file a new mtime, so a
 * restored cache would never hit. Keying on content is also what makes a
 * restored cache unable to false-pass — a file whose content changed is
 * re-checked however old the cache is — which is the guarantee the cache
 * step's own comment claims. Verified against prettier's own source as well as
 * empirically: `legacy-cli.mjs` sets a cache entry only when the file was not
 * different and calls `removeFormatResultsCache` otherwise, so a misformatted
 * file is never recorded clean.
 */
describe("check-prettier enables prettier's cache", () => {
  const args = prettierArgs();

  it("passes --cache so the restored cache is read", () => {
    expect(args).toContain("--cache");
  });

  it("keys the cache on file content, not mtime", () => {
    expect(args).toContain("--cache-strategy");
    expect(args[args.indexOf("--cache-strategy") + 1]).toBe("content");
  });

  it("does not pass --experimental-cli, whose cache key rotates per run", () => {
    expect(args).not.toContain("--experimental-cli");
  });
});

/**
 * `docs-format` is the other job that runs `pnpm check:prettier` (docs-only
 * PRs, where `has_code != 'true'` skips Build). It had no cache step, which did
 * not matter while no run could hit the cache: both jobs paid the same ~41s.
 * Once `--cache` is honoured the two paths diverge — the cached one drops to
 * ~12s and an uncached one pays prettier's stable-CLI cold cost (79.6s
 * locally), so a docs-only run would get SLOWER. Restoring the same cache under
 * the same key keeps the change positive on both paths.
 */
describe("ci.yml Docs Formatting prettier cache", () => {
  const cacheIndex = docsCacheIndex;

  it("restores prettier's cache before it checks formatting", () => {
    expect(cacheIndex, "no cache step for node_modules/.cache/prettier").toBeGreaterThan(-1);
    const checkIndex = docs.steps.findIndex((s) => /pnpm check:prettier/.test(s.run ?? ""));
    expect(checkIndex).toBeGreaterThan(-1);
    expect(cacheIndex).toBeLessThan(checkIndex);
  });

  it("uses the same path, key and restore-keys as Build, so both share one cache", () => {
    const a = docs.steps[cacheIndex].with;
    const b = build.steps[buildCacheIndex].with;
    expect(a.path).toBe(b.path);
    expect(a.key).toBe(b.key);
    expect(a["restore-keys"]).toBe(b["restore-keys"]);
  });
});
