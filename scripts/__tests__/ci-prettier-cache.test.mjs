import { describe, it, expect } from "vitest";
import { IGNORE_FILE_NAME, prettierArgs } from "../check-prettier.mjs";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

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
 * the cache. Two separate things had to be true for that, and #10437 fixed only
 * the first: `prettierArgs` passed no `--cache` at all (measured on CI run
 * 46182678874, Build: the restore hit its restore-key in 0.13s and
 * `repo-audit: prettier` then re-checked every file in 54.7s of the step's 69s).
 *
 * The second is which CLI reads it. `--experimental-cli` never ignored a cache
 * -- it honours one -- but its `cacheVersion` hashes the resolved
 * `--ignore-path` list, and `runCheck` used to pass a filename containing
 * `process.pid`, so its bucket id rotated every invocation and could never hit.
 * With the stable ignore filename this test pins, it wins on BOTH axes (same
 * tree, same container, 2026-11-28): `pnpm check:prettier` 79.2s cold / 12.6s
 * warm on the stable CLI against 38.0s / 1.21s here, so unlike #10437 this
 * trades nothing away on a cache miss. Earlier figures on this file quoted the
 * cold cost as ~80s / 79.6s / 97.8s / 1m35.5s -- all real but of different runs
 * and trees, so the pair above is the one to compare against.
 *
 * `--cache-strategy` must NOT go with it: the experimental CLI deletes the
 * option and exits non-zero when it is passed ("the metadata strategy is no
 * longer supported", experimental-cli.mjs:12775). That deletion is also why the
 * safety argument survives the switch rather than needing a new flag -- content
 * hashing is the only strategy it has. Re-established against ITS cache, which
 * is a genuinely different implementation (its bucket records ignored files
 * too): `Cache.get` reads the file and compares `sha1base64(content)` with the
 * stored hash, so a mismatch forces a real check; a cached verdict is honoured
 * whether true OR false (`if (isBoolean(data?.formatted)) return
 * data.formatted`), so a misformatted file in the cache still fails rather than
 * being skipped; and `cacheVersion` hashes prettier's version, the CLI version,
 * plugin names and versions, every editorconfig and prettier config, and the
 * `--ignore-path` list's paths AND contents, so a config or rule change
 * invalidates the whole bucket.
 *
 * Probed in the exact scenario a metadata strategy would false-pass: appended
 * misformatted code to scripts/lib/shipped-runs.mjs, then `touch -r` to restore
 * its original mtime so only the content differed. The warm check still exited
 * 1 and named the file, and a second run -- now reading a cached negative
 * verdict -- failed identically. Restoring the content passed again from cache.
 */
describe("check-prettier enables prettier's cache", () => {
  const args = prettierArgs();

  it("passes --cache so the restored cache is read", () => {
    expect(args).toContain("--cache");
  });

  it("passes --experimental-cli, which is the CLI that can hit a warm cache", () => {
    expect(args).toContain("--experimental-cli");
  });

  it("does not pass --cache-strategy, which the experimental CLI exits on", () => {
    expect(args).not.toContain("--cache-strategy");
  });
});

/**
 * The experimental CLI's bucket id hashes the `--ignore-path` list, so the
 * shipped-run ignore file this script generates must have a STABLE name or no
 * run can ever hit the cache -- that single `process.pid` in the old filename
 * is what made the cache dead for the experimental CLI.
 *
 * Stability is why the file is written atomically and then left in place rather
 * than removed. `process.pid` was there to stop two concurrent runs sharing one
 * path; with the name fixed they do share it, and DELETING it is the half that
 * would race: prettier reads the ignore file once at startup and treats an
 * unreadable one as empty, which would silently re-check shipped-run markdown.
 * A rename is atomic, so a concurrent reader sees either the old file or the new
 * one and never a partial write, and two runs over one tree write identical
 * bytes anyway. Leaving it costs nothing as long as it stays out of git, which
 * the last test here is what actually pins.
 */
describe("check-prettier's shipped-run ignore file is cache-stable", () => {
  it("has a fixed name, so the cache bucket id does not rotate per run", () => {
    expect(IGNORE_FILE_NAME).not.toMatch(/\d/);
    expect(IGNORE_FILE_NAME).toBe(".check-prettier.ignore");
  });

  it("is passed to prettier as an --ignore-path alongside the base ignore files", () => {
    const withIgnore = prettierArgs(IGNORE_FILE_NAME, ["."]);
    const paths = withIgnore.flatMap((a, i) => (a === "--ignore-path" ? [withIgnore[i + 1]] : []));
    expect(paths).toEqual([".gitignore", ".prettierignore", IGNORE_FILE_NAME]);
  });

  it("is gitignored, so leaving it in place does not dirty the tree", () => {
    const result = execFileSync("git", ["check-ignore", "-q", IGNORE_FILE_NAME], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(result).toBe("");
  });

  it("leaves no .tmp residue from the atomic write", () => {
    const residue = readdirSync(ROOT).filter(
      (f) => f.startsWith(".check-prettier") && f.endsWith(".tmp")
    );
    expect(residue).toEqual([]);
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
