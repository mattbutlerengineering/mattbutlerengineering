/**
 * Every package's `lint` script that invokes `eslint` directly must pass
 * `--cache` (#dev-speed). A bare `eslint <paths>` reparses and relints every
 * file on each run; measured on apps/hospitality (1412 source files, no
 * prior `.eslintcache`): 60.1s cold, 57.4s cold-with-`--cache` (first run,
 * same cost), 1.4s on a second run with no files changed — a ~41x repeat-run
 * speedup with no change to findings. This is local-loop speed (fix one
 * error, rerun `pnpm lint`), independent of turbo's task-level cache, which
 * still reruns the whole command on any input change.
 *
 * The cache file is gitignored. `--cache-strategy content` makes ESLint key
 * each file by a hash of its contents (the default `metadata` strategy keys on
 * mtime and size, so a same-size edit with a restored mtime kept a stale clean
 * result). An absent cache (every fresh CI checkout) never hides a finding;
 * it only skips relinting files ESLint already knows are unchanged.
 */

import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "..", "..", "..");

/** Resolve `pnpm-workspace.yaml`'s `packages` globs to real package directories. */
function discoverWorkspacePackageDirs(root) {
  const workspace = load(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"));
  const dirs = [];
  for (const pattern of workspace.packages ?? []) {
    if (pattern.endsWith("/*")) {
      const parent = join(root, pattern.slice(0, -2));
      if (!existsSync(parent)) continue;
      for (const dirent of readdirSync(parent, { withFileTypes: true })) {
        if (dirent.isDirectory()) dirs.push(join(parent, dirent.name));
      }
    } else {
      dirs.push(join(root, pattern));
    }
  }
  return dirs;
}

/** Package directories whose `package.json` declares a `lint` script that runs `eslint` directly. */
function findEslintLintScripts(root) {
  const found = [];
  for (const dir of discoverWorkspacePackageDirs(root)) {
    const pkgPath = join(dir, "package.json");
    if (!existsSync(pkgPath)) continue;
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    const lintScript = pkg.scripts?.lint;
    if (typeof lintScript === "string" && /(^|&&|;|\|\||\|)\s*eslint\b/.test(lintScript)) {
      found.push({ label: pkg.name ?? dir, script: lintScript });
    }
  }
  return found;
}

describe("eslint cache is keyed on local rule bodies", () => {
  it("base config embeds a sha1 of local-rules.js in settings", async () => {
    // @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
    const { default: base, localRulesHash } = await import(
      join(REPO_ROOT, "packages/config/eslint/base.js")
    );
    const expected = createHash("sha1")
      .update(readFileSync(join(REPO_ROOT, "packages/config/eslint/local-rules.js")))
      .digest("hex");

    expect(localRulesHash).toBe(expected);
    expect(base.some((c) => c.settings?.["mbe-local-rules-hash"] === expected)).toBe(true);
  });
});

describe("eslint lint scripts use --cache", () => {
  it("found at least one eslint-backed lint script (sanity check this test runs against something)", () => {
    expect(findEslintLintScripts(REPO_ROOT).length).toBeGreaterThan(10);
  });

  it("every eslint-backed lint script passes --cache", () => {
    const missing = findEslintLintScripts(REPO_ROOT).filter(
      ({ script }) => !script.includes("--cache")
    );

    expect(missing).toEqual([]);
  });

  it("every eslint-backed lint script uses the content cache strategy", () => {
    const missing = findEslintLintScripts(REPO_ROOT).filter(
      ({ script }) => !/--cache-strategy[ =]content\b/.test(script)
    );

    expect(missing).toEqual([]);
  });
});
