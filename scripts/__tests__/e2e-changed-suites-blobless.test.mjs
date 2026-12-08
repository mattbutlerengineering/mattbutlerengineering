/**
 * `e2e.yml`'s `changes` job takes `fetch-depth: 0` purely to resolve
 * `origin/main...HEAD`, so its clone may be blobless — and the script it runs
 * must keep it that way.
 *
 * That job is the one checkout in this repository that still clones every blob
 * of every past revision. Measured over `e2e.yml`'s own runs created
 * 2026-12-01T01:22Z…2026-12-08T00:59Z: `Run actions/checkout` reads a **13s
 * median** (p75 14s, p90 15s, max 55s, mean 13.0s) over **n = 393 executions
 * in 394 runs**, i.e. **12.1 runner-min/day** — while `apps-visual.yml`'s
 * `Detect changed apps` does the same `dorny/paths-filter` work in 3s. The
 * blobless form of this same checkout measured 12.8s/263 MB against 4.6s/52 MB
 * when `ci.yml`'s `prepare` took it (#10009, #10774), and `Prepare`, `Build`
 * and `Static Checks` have all read 4-5s since.
 *
 * All this job ever asks of that history is which paths changed, which commits
 * and trees alone can answer.
 *
 * **The subtlety this guard exists for, and it is not hypothetical here.**
 * `git diff --name-only` is NOT blob-free: rename detection is on by default
 * and INEXACT rename detection compares file CONTENTS, so on a blobless clone
 * a bare `--name-only` silently refetches blobs from the promisor remote. That
 * undoes the saving and adds a network dependency to the step that decides
 * which E2E suites run at all. `blobless-checkout-git-usage.test.mjs` records
 * the measurement that found it, with `GIT_NO_LAZY_FETCH=1` turning any such
 * refetch into a hard error:
 *
 *   full clone      diff --name-only                -> 195 paths
 *   blobless        diff --name-only                -> fatal: could not fetch
 *   blobless        diff --name-only --no-renames   -> 196 paths, no fetch
 *
 * Re-checked against a blobless clone of this repository while taking this
 * change: the three-dot diff resolves and `--no-renames` reports a rename as
 * the deletion of the old path beside the addition of the new one, two paths
 * where rename detection reports one.
 *
 * So `--no-renames` WIDENS the path set, and this script turns that set into
 * "run this suite". Widening only ever runs a suite that was not needed; it can
 * never skip one that was, which is the direction `e2e.yml` already fails in
 * (#9834: a suite outside the diff is skipped, never left unreported). The
 * third test below drives that property over the real filters rather than
 * asserting it in prose.
 *
 * Why an exact argument list and not a rule about flags: the sibling guard
 * `blobless-checkout-script-git-usage.test.mjs` is scoped to `loadWorkflow("ci.yml")`,
 * so it does not see this script at all, and a rule like "every `git diff`
 * carries `--no-renames`" is wrong elsewhere in the repo
 * (`check-visual-tolerance-change.mjs` keeps rename detection deliberately).
 * What a blobless checkout demands is that every git call be one someone has
 * priced. This file prices the only one there is, and a second call, a changed
 * argument, or a spawn form this parser cannot read all turn it red rather
 * than passing silently (standing rule 121).
 *
 * Refs #10009.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { getJob, loadWorkflow } from "../lib/workflow.mjs";
import { E2E_SUITE_FILTERS, suitesForPaths } from "../e2e-changed-suites.mjs";

const E2E = loadWorkflow("e2e.yml");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = "scripts/e2e-changed-suites.mjs";

/**
 * The one git call this script is allowed to make. `--name-only` reads tree
 * entries, `--no-renames` keeps it from reading blob contents, and the
 * three-dot range needs the commit graph only.
 */
const EXPECTED_GIT_ARGS = ["diff", "--name-only", "--no-renames", "origin/main...HEAD"];

/** git subcommands that cannot be served without a blob. */
const BLOB_READING_SUBCOMMANDS = ["show", "cat-file", "blame", "grep", "archive", "format-patch"];

/**
 * Every `execFileSync`/`spawnSync`-family call in the script, as
 * `{ command, args }` where both are read from literals. A call whose command
 * or argument list is not a literal is returned with `args: null` so the test
 * can fail on it instead of skipping it.
 */
function spawnSites(source) {
  const sites = [];
  const re = /\b(?:\w+\.)?(?:execFileSync|execFile|spawnSync|spawn|execSync|exec)\s*\(/g;
  for (const match of source.matchAll(re)) {
    const open = source.indexOf("(", match.index);
    const close = source.indexOf(")", open);
    const call = source.slice(open + 1, close);
    const command = /^\s*["']([^"']*)["']/.exec(call);
    const listOpen = source.indexOf("[", open);
    const listClose = source.indexOf("]", listOpen);
    const inRange = listOpen > open && listOpen < close + 1;
    const args = inRange
      ? [...source.slice(listOpen + 1, listClose).matchAll(/["']([^"']*)["']/g)].map((m) => m[1])
      : null;
    sites.push({ command: command ? command[1] : null, args, raw: call.trim() });
  }
  return sites;
}

const source = readFileSync(resolve(ROOT, SCRIPT), "utf8");

describe("e2e.yml's changes job clones blobless (#10009)", () => {
  const checkout = getJob(E2E, "changes").steps.find(
    (step) => typeof step.uses === "string" && step.uses.includes("actions/checkout")
  );

  it("checks out with full history", () => {
    expect(checkout).toBeDefined();
    expect(checkout.with?.["fetch-depth"]).toBe(0);
  });

  it("asks for that history without the blobs", () => {
    expect(checkout.with?.filter).toBe("blob:none");
  });
});

describe(`${SCRIPT} uses git in a way a blobless clone can serve`, () => {
  const sites = spawnSites(source);

  it("spawns git exactly once, with the priced argument list", () => {
    const gitSites = sites.filter((site) => site.command === "git");
    expect(gitSites).toHaveLength(1);
    expect(gitSites[0].args).toEqual(EXPECTED_GIT_ARGS);
  });

  it("spawns nothing this parser cannot read, and nothing but git", () => {
    const unreadable = sites.filter((site) => site.command === null || site.args === null);
    expect(unreadable.map((site) => site.raw)).toEqual([]);
    expect([...new Set(sites.map((site) => site.command))]).toEqual(["git"]);
  });

  it("names no git subcommand that needs a blob", () => {
    for (const site of sites.filter((s) => s.command === "git")) {
      expect(BLOB_READING_SUBCOMMANDS).not.toContain(site.args[0]);
    }
  });

  it("is not vacuous: the parser finds the real call", () => {
    expect(source).toContain("--no-renames");
    expect(spawnSites('execFileSync("git", ["diff", "--name-only"])')).toEqual([
      {
        command: "git",
        args: ["diff", "--name-only"],
        raw: '"git", ["diff", "--name-only"]',
      },
    ]);
  });
});

describe("--no-renames widens the path set, and widening only ever runs more", () => {
  /**
   * `--no-renames` reports a rename as a deletion of the old path beside the
   * addition of the new one. Rename detection would have reported the new path
   * alone, so for every suite and every pair of real paths, the wider set
   * cannot un-select a suite the narrower one selected.
   */
  const SAMPLE_PATHS = [
    ...new Set(
      Object.values(E2E_SUITE_FILTERS)
        .flat()
        .map((entry) => (entry.endsWith("/") ? `${entry}some/file.ts` : entry))
    ),
    "docs/unrelated.md",
  ];

  it.each(Object.keys(E2E_SUITE_FILTERS))("%s is never un-selected by the extra path", (suite) => {
    for (const newPath of SAMPLE_PATHS) {
      for (const oldPath of SAMPLE_PATHS) {
        const narrow = suitesForPaths([newPath])[suite];
        const wide = suitesForPaths([oldPath, newPath])[suite];
        if (narrow) expect(wide).toBe(true);
      }
    }
  });

  it("really is wider for a cross-suite rename", () => {
    expect(suitesForPaths(["apps/marketing/page.tsx"])).toMatchObject({ hospitality: false });
    expect(suitesForPaths(["apps/hospitality/old.tsx", "apps/marketing/page.tsx"])).toMatchObject({
      hospitality: true,
      marketing: true,
    });
  });
});
