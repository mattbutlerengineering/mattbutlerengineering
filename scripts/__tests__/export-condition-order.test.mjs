/**
 * `pnpm check:boundaries`'s enhanced-resolve options
 * (`conditionNames: ["mbe-source", "types", "import", "require", "default"]`)
 * pick the FIRST key of a package.json `exports` subpath object that is also
 * in that list — the object's own key order decides the winner, not the
 * order of `conditionNames` (that's Node's conditional-exports algorithm).
 * Most packages put `types` first and it happens to point at the same file
 * as `default`/`import`/`production`, so the order never mattered. `@mbe/mfe`'s
 * `./vite` export broke that coincidence: `types` pointed at a standalone
 * `vite.d.mts` stub (excluded from the crawl by the top-level
 * `exclude.path: ["\\.d\\.m?ts$", ...]` rule) while the real module was
 * `vite.mjs` under `default`. depcruise silently dropped the edge instead of
 * reporting it, so `packages/mfe/vite.mjs` false-positived as an orphan
 * even though four apps' `vite.mfe.config.ts` import it (found by the
 * Saturday architecture-drift lens of the `mbe-auditor` routine).
 */

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "../..");

const WORKSPACE_ROOTS = ["apps", "services", "packages", "tools"];
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage"]);

function findWorkspacePackageJsons() {
  const found = [];
  for (const root of WORKSPACE_ROOTS) {
    const rootDir = join(repoRoot, root);
    let entries;
    try {
      entries = readdirSync(rootDir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry)) continue;
      const pkgDir = join(rootDir, entry);
      if (!statSync(pkgDir).isDirectory()) continue;
      const pkgJson = join(pkgDir, "package.json");
      try {
        statSync(pkgJson);
      } catch {
        continue;
      }
      found.push(pkgJson);
    }
  }
  return found;
}

/** Conditions depcruise's enhancedResolveOptions will accept. */
const CONDITION_NAMES = new Set(["mbe-source", "types", "import", "require", "default"]);

// Mirrors .dependency-cruiser.cjs's top-level `options.exclude.path`: a
// resolution target matching one of these is dropped from the crawl
// entirely (not reported, not followed), so a subpath export whose winning
// condition resolves here hides whatever the subpath really is.
const CRAWL_EXCLUDED = [/(^|\/)dist\//, /(^|\/)build\//, /\.d\.m?ts$/];
const isExcludedFromCrawl = (target) => CRAWL_EXCLUDED.some((re) => re.test(target));

describe("package.json exports: `types` key order never hides the real module from depcruise", () => {
  it("never lets `types` win resolution (by being first) while its target is excluded from the crawl", () => {
    const violations = [];

    for (const pkgJsonPath of findWorkspacePackageJsons()) {
      const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
      const exportsField = pkg.exports;
      if (!exportsField || typeof exportsField !== "object") continue;

      for (const [subpath, conditions] of Object.entries(exportsField)) {
        if (typeof conditions !== "object" || conditions === null) continue;

        // Object.keys preserves the insertion (= JSON source) order for
        // string keys, which is exactly what Node's conditional-exports
        // algorithm — and depcruise's enhanced-resolve — walks in.
        const orderedKeys = Object.keys(conditions).filter((k) => CONDITION_NAMES.has(k));
        const winner = orderedKeys[0];
        if (winner !== "types") continue; // types isn't even resolved first here — fine

        const typesTarget = conditions.types;
        if (!isExcludedFromCrawl(typesTarget)) continue; // types points at a real, trackable file — harmless

        const otherRealCondition = orderedKeys
          .slice(1)
          .find((k) => !isExcludedFromCrawl(conditions[k]));
        if (!otherRealCondition) continue; // nothing real is hiding behind it

        violations.push(
          `${relative(repoRoot, pkgJsonPath)}: exports["${subpath}"] has "types" ` +
            `(-> ${typesTarget}, excluded from the depcruise crawl) before ` +
            `"${otherRealCondition}" (-> ${conditions[otherRealCondition]}); depcruise's ` +
            `enhanced-resolve will resolve this subpath to the excluded "types" target, ` +
            `hiding the real module and false-positiving it as a no-orphans violation. ` +
            `Put "${otherRealCondition}" (or any condition pointing at the real module) ` +
            `before "types" in this object.`
        );
      }
    }

    expect(violations).toEqual([]);
  });
});
