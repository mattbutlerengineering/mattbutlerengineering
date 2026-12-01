/**
 * A job that checks out with `filter: blob:none` may only read git history in
 * ways that need no blob.
 *
 * `ci.yml`'s `prepare` gates every other job, so its checkout is on the
 * critical path of every run. It takes `fetch-depth: 0` purely to resolve
 * `origin/<base>...HEAD`, and all it ever asks of that history is which paths
 * changed. A blobless partial clone serves that from commits and trees alone:
 * measured on this repository, 12.8s and 263 MB of `.git` for a full clone
 * against 4.6s and 52 MB blobless (`Prepare :: Run actions/checkout` read a
 * 12s median, n=47, before the change). Refs #10009.
 *
 * The subtlety this guard exists for: `git diff --name-only` is NOT blob-free.
 * Rename detection is on by default and compares file CONTENTS, so on a
 * blobless clone a bare `--name-only` silently refetches blobs from the
 * promisor remote -- undoing the saving and adding a network dependency to a
 * step that decides whether CI runs at all. Verified with
 * `GIT_NO_LAZY_FETCH=1`, which turns any such refetch into a hard error:
 *
 *   full clone      diff --name-only                -> 195 paths
 *   blobless        diff --name-only                -> fatal: could not fetch
 *   blobless        diff --name-only --no-renames   -> 196 paths, no fetch
 *
 * The 196th path is the old name of a rename, which `--no-renames` reports as
 * a deletion beside the addition. So it WIDENS the path set, and every
 * consumer in `prepare` turns that set into "run this check" or "audit this
 * package" -- widening only ever runs more, never less, which is the
 * direction those steps already fail in.
 *
 * Derived from the workflow rather than hardcoded: any job that gains the
 * filter later is covered the moment it does, and `prepare` is asserted to
 * still carry it so the measured saving cannot be dropped silently.
 */
import { describe, it, expect } from "vitest";
import { getJob, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");

/**
 * Reduces a `run:` script to the text that is actually a command. A `run:`
 * string carries shell comments and quoted arguments, and both hold prose that
 * reads like a command -- `echo "dependency-sync scope: all (git diff failed)"`
 * matched as a rename-detecting diff before this stripped them.
 *
 * Both passes are line-local and only ever REMOVE text, so an unbalanced quote
 * in prose cannot swallow the rest of the script. Removing text can only hide
 * an offender, never invent one, which is what the vacuity test below is for.
 */
function shellCommands(text) {
  return text
    .split("\n")
    .map((line) =>
      line
        .replace(/"[^"]*"/g, " ")
        .replace(/'[^']*'/g, " ")
        .replace(/#.*$/, "")
    )
    .join("\n");
}

/** Job ids whose checkout asks for a blobless partial clone. */
function bloblessJobIds() {
  return Object.entries(CI.jobs)
    .filter(([, job]) =>
      job.steps.some(
        (step) =>
          typeof step.uses === "string" &&
          step.uses.includes("actions/checkout") &&
          step.with?.filter === "blob:none"
      )
    )
    .map(([id]) => id);
}

/**
 * Leading options between `git` and its subcommand. An option may take a
 * SEPARATE argument -- `git -C <dir>` and `git -c <key>=<value>` both do, and
 * `-C` is an active idiom in this repository. An earlier form here consumed
 * only the flag, so `git -C . show HEAD:package.json` matched nothing and the
 * scanners passed it.
 */
const GIT_LEADING_OPTS = String.raw`(?:-[A-Za-z-]+(?:\s+[^\s|]+)?\s+)*`;

/** `git <opts> <subcommand>`, where the subcommand is the first capture's text. */
function gitSubcommand(pattern) {
  return new RegExp(String.raw`\bgit\s+` + GIT_LEADING_OPTS + pattern);
}

/**
 * Git invocations that read a blob's contents, and so defeat the filter. Each
 * is matched against comment- and quote-stripped command text.
 */
const BLOB_READING_GIT = [
  { label: "git show", re: gitSubcommand(String.raw`show\b`) },
  { label: "git cat-file", re: gitSubcommand(String.raw`cat-file\b`) },
  { label: "git blame", re: gitSubcommand(String.raw`blame\b`) },
  { label: "git grep", re: gitSubcommand(String.raw`grep\b`) },
  { label: "git archive", re: gitSubcommand(String.raw`archive\b`) },
  { label: "git format-patch", re: gitSubcommand(String.raw`format-patch\b`) },
  // `git checkout <ref> -- <path>` and `git restore --source=<ref> <path>`
  // both materialize a past revision's contents, so both refetch. A plain
  // `git checkout -b` or a branch switch needs no historical blob, which is
  // why these look for the pathspec form rather than the subcommand alone.
  {
    label: "git checkout of a pathspec",
    re: gitSubcommand(String.raw`checkout\b[^\n|]*\s--\s`),
  },
  { label: "git restore --source", re: gitSubcommand(String.raw`restore\b[^\n|]*--source`) },
  {
    label: "git log with a content flag",
    re: gitSubcommand(String.raw`log\b[^\n|]*\s-[pSGU]\b`),
  },
];

/** Every `git diff` invocation in a job's run scripts, one per match. */
function gitDiffInvocations(job) {
  const commands = shellCommands(jobRunText(job));
  const re = new RegExp(String.raw`\bgit\s+` + GIT_LEADING_OPTS + String.raw`diff\b[^\n|]*`, "g");
  return [...commands.matchAll(re)].map((m) => m[0].trim());
}

describe("blobless checkouts only read git history in blob-free ways", () => {
  it("prepare still asks for a blobless clone with full history", () => {
    // Forcing function: dropping either half silently restores a 12s checkout
    // on the critical path of every CI run.
    const checkout = getJob(CI, "prepare").steps.find(
      (step) => typeof step.uses === "string" && step.uses.includes("actions/checkout")
    );
    expect(checkout?.with?.filter).toBe("blob:none");
    expect(String(checkout?.with?.["fetch-depth"])).toBe("0");
    expect(bloblessJobIds()).toContain("prepare");
  });

  it("every git diff in a blobless job disables rename detection", () => {
    const offenders = [];
    for (const id of bloblessJobIds()) {
      for (const invocation of gitDiffInvocations(getJob(CI, id))) {
        // `--name-only` keeps the diff to tree entries; `--no-renames` is what
        // stops the similarity check from pulling blobs in anyway.
        if (!invocation.includes("--name-only") || !invocation.includes("--no-renames")) {
          offenders.push(`${id}: ${invocation}`);
        }
      }
    }
    expect(offenders, `blob-reading diffs: ${offenders.join(" | ") || "none"}`).toEqual([]);
  });

  it("a blobless job runs no git command that reads file contents", () => {
    const offenders = [];
    for (const id of bloblessJobIds()) {
      const commands = shellCommands(jobRunText(getJob(CI, id)));
      for (const { label, re } of BLOB_READING_GIT) {
        if (re.test(commands)) offenders.push(`${id}: ${label}`);
      }
    }
    expect(offenders, `blob-reading git: ${offenders.join(" | ") || "none"}`).toEqual([]);
  });

  it("finds the diffs it claims to check, so a parser change cannot empty it", () => {
    // Vacuity guard: the two assertions above pass trivially on zero matches.
    const ids = bloblessJobIds();
    expect(ids.length).toBeGreaterThan(0);
    const total = ids.reduce((sum, id) => sum + gitDiffInvocations(getJob(CI, id)).length, 0);
    expect(total).toBeGreaterThanOrEqual(5);
  });
});
