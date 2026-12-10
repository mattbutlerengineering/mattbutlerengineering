#!/usr/bin/env node

/**
 * visual-baselines.mjs — visual-regression baselines derived from `main`,
 * stored outside the tracked tree.
 *
 * A push to `main` captures the visual suite with `--update-snapshots=all`
 * and publishes the PNGs as ONE orphan commit on a ref only that suite and
 * main commit name: `visual-baselines/<suite>/<sha>`. A pull request's visual
 * job fetches the baseline of the nearest first-parent ancestor of
 * `origin/main` that has one, and plants it into the suite's
 * `snapshotPathTemplate` folder before Playwright runs. Merging the PR is the
 * approval: the next main push publishes its screenshots as the new baseline,
 * so no "regenerate visual baselines" PR is needed.
 *
 * Same storage rules as `visual-diff-refs.mjs`: one ref per writer, nothing
 * ever overwrites a ref, `--force` is never used. Retention is `planBaselineSweep`
 * (#9703) — `visual-diff-refs.mjs`'s `main()` lists this namespace alongside
 * `visual-diffs/**` and applies it, keeping the newest `DEFAULT_DEPTH` refs
 * per suite by commit date. `planBaselineSweep` and this namespace's ref-name
 * helpers are defined in `visual-diff-refs.mjs`, not here, and re-exported
 * below under their original names — this file's own `buildOrphanCommit`
 * import (via `publish-visual-diffs.mjs`) reaches `visual-diff-refs.mjs`
 * transitively, so defining them here instead would close an import cycle
 * back to this file (`no-circular`, dependency-cruiser).
 *
 * Runs with bare `node` and no `node_modules`. Every shell-out is
 * `execFileSync` with an argv array.
 *
 * CLI:
 *   node scripts/visual-baselines.mjs publish --suite <s> --dir <d> --sha <sha>
 *   node scripts/visual-baselines.mjs fetch   --suite <s> --dir <d> [--base origin/main] [--depth 1000]
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { buildOrphanCommit } from "./publish-visual-diffs.mjs";
import {
  BASELINE_PREFIX,
  DEFAULT_DEPTH,
  REF_ROOT,
  buildBaselineRefName,
  parseBaselineRefName,
  planBaselineSweep,
} from "./visual-diff-refs.mjs";

export {
  BASELINE_PREFIX,
  DEFAULT_DEPTH,
  buildBaselineRefName,
  parseBaselineRefName,
  planBaselineSweep,
};

/**
 * How far back along `main` a fetch looks. A suite publishes only when a push
 * touches it, so this is far deeper than the `DEFAULT_DEPTH` refs retention
 * keeps. Every workflow that runs `fetch` must fetch `main` at least this deep.
 */
export const LOOKUP_DEPTH = 1000;

/** Baseline ref names from `git ls-remote` output, without the ref root. */
export function parseLsRemote(output) {
  const prefix = `${REF_ROOT}/`;
  return output
    .split("\n")
    .map((line) => line.split("\t")[1] ?? "")
    .filter((ref) => ref.startsWith(prefix))
    .map((ref) => ref.slice(prefix.length))
    .filter((name) => parseBaselineRefName(name) !== null);
}

/**
 * The nearest ancestor (in the order given, nearest first) holding a baseline
 * for `suite`, or `null`.
 *
 * @returns {{sha: string, refName: string, distance: number} | null}
 */
export function pickBaseline({ suite, ancestors, refNames }) {
  const available = new Set(
    refNames
      .map(parseBaselineRefName)
      .filter((parsed) => parsed?.suite === suite)
      .map((parsed) => parsed.sha)
  );
  const distance = ancestors.findIndex((sha) => available.has(sha));
  if (distance === -1) return null;
  const sha = ancestors[distance];
  return { sha, refName: buildBaselineRefName({ suite, sha }), distance };
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function pngNames(dir) {
  return readdirSync(dir).filter((name) => name.endsWith(".png"));
}

/** Push `dir`'s PNGs as the baseline for `sha`. Never touches the work tree. */
export function publishBaseline({ dir, suite, sha, cwd, remote = "origin" }) {
  const refName = buildBaselineRefName({ suite, sha });
  const files = pngNames(dir).map((name) => ({ name, path: join(dir, name) }));
  if (files.length === 0)
    throw new Error(`no PNG files in ${dir}; refusing to publish an empty baseline`);
  const commit = buildOrphanCommit({ files, message: `visual baseline: ${suite} @ ${sha}`, cwd });
  git(["push", "-q", remote, `${commit}:${REF_ROOT}/${refName}`], cwd);
  return { refName, commit, count: files.length };
}

/**
 * Plant the nearest ancestor's baseline into `dir`, creating it if needed.
 * Throws when no ancestor within `depth` has one: there is nothing to compare
 * against.
 */
export function fetchBaseline({
  dir,
  suite,
  base = "origin/main",
  cwd,
  remote = "origin",
  depth = LOOKUP_DEPTH,
}) {
  const ancestors = git(["rev-list", "--first-parent", "-n", String(depth), base], cwd)
    .split("\n")
    .filter(Boolean);
  const refNames = parseLsRemote(
    git(["ls-remote", remote, `${REF_ROOT}/${BASELINE_PREFIX}/${suite}/*`], cwd)
  );
  const picked = pickBaseline({ suite, ancestors, refNames });
  if (!picked) {
    throw new Error(
      `no published baseline for ${suite} within ${depth} commits of ${base}; ` +
        `a push to main that runs the ${suite} visual suite publishes one`
    );
  }

  git(["fetch", "-q", "--depth=1", remote, `${REF_ROOT}/${picked.refName}`], cwd);
  const commit = git(["rev-parse", "FETCH_HEAD"], cwd);

  const names = git(["ls-tree", "--name-only", commit], cwd).split("\n").filter(Boolean);
  // Overwrite only what the baseline holds: a PNG the PR itself adds has no
  // baseline yet and must survive, or its new test reports a missing snapshot.
  mkdirSync(dir, { recursive: true });
  const archiveDir = mkdtempSync(join(tmpdir(), "visual-baseline-archive-"));
  try {
    const tarPath = join(archiveDir, "baseline.tar");
    git(["archive", "--format=tar", "-o", tarPath, commit], cwd);
    execFileSync("tar", ["-xf", tarPath, "-C", dir]);
  } finally {
    rmSync(archiveDir, { recursive: true, force: true });
  }
  return { ...picked, commit, count: names.length };
}

function summary(line) {
  process.stdout.write(`${line}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      suite: { type: "string" },
      dir: { type: "string" },
      sha: { type: "string" },
      base: { type: "string", default: "origin/main" },
      depth: { type: "string", default: String(LOOKUP_DEPTH) },
    },
  });
  const [command] = positionals;
  if (!values.suite || !values.dir) throw new Error("--suite and --dir are required");

  if (command === "publish") {
    const result = publishBaseline({ dir: values.dir, suite: values.suite, sha: values.sha });
    summary(`Published ${result.count} baseline PNGs to \`${result.refName}\`.`);
    return;
  }
  if (command === "fetch") {
    const result = fetchBaseline({
      dir: values.dir,
      suite: values.suite,
      base: values.base,
      depth: Number(values.depth),
    });
    summary(
      `Using ${result.count} baseline PNGs from \`${result.refName}\` (${result.distance} commits behind ${values.base}).`
    );
    return;
  }
  throw new Error(`unknown command: ${command ?? "(none)"}; expected publish or fetch`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`visual-baselines: ${error.message}`);
    process.exit(1);
  }
}
