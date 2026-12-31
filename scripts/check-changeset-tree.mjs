#!/usr/bin/env node

/**
 * Fails when `changeset version` would error before it ever reaches the
 * Release workflow (#3322).
 *
 * Root cause of the incident this guards against: `packages/rialto`
 * declared `@mbe/api-client` (a `private: true` workspace-only package) as
 * a `peerDependencies` entry. `.changeset/config.json` has no
 * `privatePackages.version` override, so private packages are always
 * "skipped" for versioning (`@changesets/should-skip-package`). A
 * `dependencies`/`peerDependencies`/`optionalDependencies` edge onto a
 * skipped package makes the *depending* package's tree invalid unless it's
 * skipped too (`@changesets/config`'s `alsoSkipDependentsOfSkipped` rule)
 * — `devDependencies` edges are exempt. rialto is public and versioned by
 * design, so `changeset version` errored with "Invalid tree" on every push
 * to main once #5713 removed the NPM_TOKEN credential guard that used to
 * skip the step.
 *
 * First version of this check (#5721) shelled out to `changeset status` to
 * reuse @changesets/config's own validation. That broke on every CI PR:
 * `changeset status` runs `git merge-base main HEAD` internally, and a CI
 * PR checkout has no local `main` ref (only `origin/main`, detached at
 * `pull/N/merge`) — it only passed locally because this worktree happens
 * to share the main checkout's `main` branch. It also inherited
 * `changeset status`'s behavior around an empty `.changeset/` directory,
 * which is a different, unrelated concern (changeset *presence*, not tree
 * *validity*) this check has no business enforcing.
 *
 * This version replicates the actual rule directly over `package.json`
 * files instead: no git, no changesets CLI, so it can't depend on checkout
 * shape or pending-changeset state. It reads pnpm-workspace.yaml's globs
 * (via the same `dep-graph-discovery.mjs` every other workspace-enumerating
 * check in this repo uses) and `.changeset/config.json`'s `ignore` list,
 * nothing else.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { discoverWorkspaceGlobs, resolveGlob, root } from "./dep-graph-discovery.mjs";
import { parseChangesetPackages } from "./check-rialto-changeset.mjs";
import { runCheck } from "./lib/fitness-check.mjs";

/** Dependency fields @changesets/config's tree validator treats as real edges. */
const NON_DEV_DEPENDENCY_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];

/**
 * @typedef {object} WorkspacePackage
 * @property {string} name
 * @property {boolean} private
 * @property {Record<string, Set<string>>} deps - one Set per NON_DEV_DEPENDENCY_FIELDS entry
 */

/**
 * Every workspace package's name, privacy, and non-dev dependency edges.
 * Pure filesystem reads through pnpm-workspace.yaml's globs — no git, no
 * changesets CLI — so this is identical in a shallow CI PR checkout and
 * locally.
 *
 * @param {string} [repoRoot]
 * @returns {WorkspacePackage[]}
 */
export function loadWorkspacePackages(repoRoot = root) {
  const globs = discoverWorkspaceGlobs(repoRoot);
  return globs.flatMap((glob) =>
    resolveGlob(glob, repoRoot).map(({ pkgJsonPath }) => {
      const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf-8"));
      const deps = {};
      for (const field of NON_DEV_DEPENDENCY_FIELDS) {
        deps[field] = new Set(Object.keys(pkg[field] ?? {}));
      }
      return { name: pkg.name, private: pkg.private === true, deps };
    })
  );
}

/**
 * True when changesets would treat this package as "skipped" for
 * versioning — mirrors `@changesets/should-skip-package`'s
 * `shouldSkipPackage` (ignore or private; this repo never omits a version
 * field, so that third branch isn't replicated here).
 *
 * @param {WorkspacePackage} pkg
 * @param {string[]} ignore
 * @returns {boolean}
 */
function isSkipped(pkg, ignore) {
  return ignore.includes(pkg.name) || pkg.private;
}

/**
 * The direct rule `@changesets/config`'s `alsoSkipDependentsOfSkipped`
 * enforces: a non-skipped workspace package must not have a non-dev
 * dependency edge onto a package that IS skipped. `changeset version`
 * errors with "Invalid tree" the instant this is true — for any pending
 * changeset, or none at all. It's a standing structural property of the
 * package.json graph, not something the changesets CLI needs to compute.
 *
 * @param {object} input
 * @param {WorkspacePackage[]} input.packages
 * @param {string[]} input.ignore - `.changeset/config.json`'s `ignore` list
 * @returns {string[]} findings; empty means PASS
 */
export function findInvalidChangesetTreeEdges({ packages, ignore }) {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const findings = [];

  for (const dependent of packages) {
    if (isSkipped(dependent, ignore)) continue;
    for (const field of NON_DEV_DEPENDENCY_FIELDS) {
      for (const depName of dependent.deps[field]) {
        const dependency = byName.get(depName);
        if (!dependency) continue; // not a workspace package; changesets doesn't track it
        if (!isSkipped(dependency, ignore)) continue;
        findings.push(
          `"${dependent.name}" depends on the skipped package "${depName}" via ` +
            `"${field}", but "${dependent.name}" is not skipped.`
        );
      }
    }
  }

  return findings;
}

/**
 * Every pending `.changeset/*.md` entry (excluding `README.md`), path +
 * raw content, in stable sorted order.
 *
 * @param {string} [repoRoot]
 * @returns {{path: string, content: string}[]}
 */
export function loadChangesetFiles(repoRoot = root) {
  const dir = join(repoRoot, ".changeset");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .sort()
    .map((f) => ({
      path: `.changeset/${f}`,
      content: readFileSync(join(dir, f), "utf-8"),
    }));
}

/**
 * The other way `changeset version` throws before it reaches the Release
 * workflow (2026-12-16: `.changeset/feedback-button-icon-slot.md` mixed
 * `@mattbutlerengineering/rialto` and `@mbe/hospitality`, sibling of
 * `findInvalidChangesetTreeEdges` above):
 * `getRelevantChangesets` throws "Found mixed changeset <name> ... Mixed
 * changesets that contain both ignored and not ignored packages are not
 * allowed" the instant one `.changeset/*.md` file's frontmatter names both a
 * skipped (private or `ignore`d) package and a non-skipped one — independent
 * of whether any dependency edge exists between them. A changeset documenting
 * a change that spans a published package (e.g. rialto) and a private app
 * (e.g. hospitality) must be split into one file per skip-status, never
 * combined.
 *
 * @param {object} input
 * @param {{path: string, content: string}[]} input.changesetFiles
 * @param {WorkspacePackage[]} input.packages
 * @param {string[]} input.ignore - `.changeset/config.json`'s `ignore` list
 * @returns {string[]} findings; empty means PASS
 */
export function findMixedSkipChangesets({ changesetFiles, packages, ignore }) {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const findings = [];

  for (const file of changesetFiles) {
    const names = parseChangesetPackages(file.content);
    if (!names || names.length < 2) continue;

    const skipped = [];
    const notSkipped = [];
    for (const name of names) {
      const pkg = byName.get(name);
      if (!pkg) continue; // not a workspace package; changesets doesn't track it
      (isSkipped(pkg, ignore) ? skipped : notSkipped).push(name);
    }

    if (skipped.length > 0 && notSkipped.length > 0) {
      findings.push(
        `"${file.path}" mixes skipped package(s) (${skipped.join(", ")}) with non-skipped ` +
          `package(s) (${notSkipped.join(", ")}) in one changeset — split into separate files.`
      );
    }
  }

  return findings;
}

/**
 * The third way `changeset version` throws: "Found changeset <name> for package <pkg> which is not
 * in the workspace". One wrong name blocks every release until someone reads the failed run.
 *
 * @param {object} input
 * @param {{path: string, content: string}[]} input.changesetFiles
 * @param {WorkspacePackage[]} input.packages
 * @returns {string[]} findings; empty means PASS
 */
export function findUnknownChangesetPackages({ changesetFiles, packages }) {
  const known = new Set(packages.map((pkg) => pkg.name));
  return changesetFiles.flatMap(({ path, content }) =>
    (parseChangesetPackages(content) ?? [])
      .filter((name) => !known.has(name))
      .map((name) => `"${path}" names "${name}", which is not a workspace package.`)
  );
}

const isMain = process.argv[1] && process.argv[1].endsWith("check-changeset-tree.mjs");

if (isMain) {
  const { ignore = [] } = JSON.parse(
    readFileSync(join(root, ".changeset", "config.json"), "utf-8")
  );
  const packages = loadWorkspacePackages();
  const changesetFiles = loadChangesetFiles();
  const findings = [
    ...findInvalidChangesetTreeEdges({ packages, ignore }),
    ...findMixedSkipChangesets({ changesetFiles, packages, ignore }),
    ...findUnknownChangesetPackages({ changesetFiles, packages }),
  ];

  process.exit(
    runCheck({
      name: "changeset tree validity",
      findings,
      formatFinding: (line) => line,
      passMessage: "PASS: changeset tree validity (`changeset version` would not error)",
      failMessage:
        "FAIL: `changeset version` would error before it reaches the Release workflow.\n" +
        "Either a public/versioned package has a dependencies/peerDependencies/optionalDependencies\n" +
        'edge onto a private or "ignore"d workspace package (move the edge to devDependencies, or\n' +
        "revisit .changeset/config.json's ignore/privatePackages settings), or one changeset file\n" +
        "names both a skipped and a non-skipped package (split it into one file per package), or a\n" +
        "changeset names a package that is not in the workspace (use the package.json name).\n" +
        "See .claude/rules/gotchas.md § Releases.",
    })
  );
}
