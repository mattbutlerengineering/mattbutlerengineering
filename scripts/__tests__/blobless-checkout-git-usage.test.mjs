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
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { getJob, jobRunText, loadWorkflow } from "../lib/workflow.mjs";
import { REPO_AUDIT_CHECKS } from "../run-repo-audit.mjs";

const CI = loadWorkflow("ci.yml");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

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
  // Forcing function: dropping either half of a job's pair silently restores a
  // 12-13s checkout. `prepare` is on the critical path of every run; `build`
  // pays the same checkout on every code PR for the same `merge-base` need.
  it.each(["prepare", "build"])("%s still asks for a blobless clone with full history", (id) => {
    const checkout = getJob(CI, id).steps.find(
      (step) => typeof step.uses === "string" && step.uses.includes("actions/checkout")
    );
    expect(checkout?.with?.filter).toBe("blob:none");
    expect(String(checkout?.with?.["fetch-depth"])).toBe("0");
    expect(bloblessJobIds()).toContain(id);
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

/**
 * `pnpm repo-audit` runs inside the blobless `build` job, so the git usage of
 * every check it runs is as load-bearing as the workflow's own -- and the
 * scanners above read `run:` text, so they cannot see any of it. This is the
 * same shape of hole that carried a false premise for two fires once before:
 * a scan that covers one surface reads like a scan that covers the subject.
 *
 * What makes a diff blob-free here is one of two things:
 *
 *   --no-renames   the similarity check never runs, so no blob is read.
 *   -- <pathspec>  rename detection only ever pairs an ADDITION with a
 *                  DELETION, and a pathspec bounds the candidates to that
 *                  pathspec's own adds and deletes. The common PR shapes
 *                  under these pathspecs (a migration added, a changeset
 *                  added, neither touched) produce no pair at all.
 *
 * A pathspec BOUNDS the refetch, it does not forbid it: a diff that both adds
 * and deletes a similar file inside the pathspec -- a regenerated migration,
 * a renamed changeset -- still fetches those few small blobs. That is the
 * accepted trade, because both consumers fail CLOSED if the fetch errors
 * (check-rialto-changeset exits BLOCKED, check-destructive-migrations throws)
 * and never pass silently, whereas `--no-renames` there would move a gate's
 * verdict. Verdict preservation outranks the last few KB.
 *
 * The unpathspec'd, rename-detecting form is the expensive one: every addition
 * and deletion in the whole diff becomes a candidate whose blob must be read.
 *
 * Why the pathspec branch is not just laziness: `--no-renames` is not
 * semantically free. `check-destructive-migrations.js` filters on `A`, and
 * `check-rialto-changeset.mjs` filters on `AM` under `-- .changeset`; a rename
 * reports as `R` today and as `A`+`D` without rename detection. Forcing
 * `--no-renames` there would make the rialto changeset gate PASS on a diff
 * that merely renames an existing changeset, which it fails today. A speed
 * change may not move a gate's verdict, so those two keep their pathspec and
 * their present behaviour.
 */
function repoAuditScriptFiles() {
  const rootPkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf-8"));
  const normalize = (token) => token.replace(/^\.\//, "");
  // Tolerates a `./` prefix and a subdirectory: `scripts/ui-quality/x.mjs`
  // and `./scripts/x.mjs` are both forms this repository already uses, and a
  // regex that rejected them would drop a script from the scanned set
  // silently -- which the identity assertions below exist to catch.
  const isScript = (token) => /^(?:\.\/)?scripts\/[\w.\-/]+\.(?:mjs|js)$/.test(token);
  const files = new Set();

  for (const check of REPO_AUDIT_CHECKS) {
    for (const arg of check.args) {
      if (isScript(arg)) files.add(normalize(arg));
      // `{ command: "pnpm", args: ["check:prettier"] }` hides its script
      // behind a package.json script; resolve one level, not recursively.
      else if (check.command === "pnpm") {
        for (const token of String(rootPkg.scripts?.[arg] ?? "").split(/\s+/)) {
          if (isScript(token)) files.add(normalize(token));
        }
      }
    }
  }
  return [...files];
}

/**
 * A call to a local git wrapper. `git(...)` is the idiom in these scripts, but
 * a SECOND-level wrapper is just as common and was invisible to an earlier
 * form of this scanner: `check-rialto-changeset.mjs` reaches git through both
 * `git("merge-base", ...)` and `gitOutput("rev-parse", ...)`, and matching
 * only the bare name read four of its six calls.
 */
const GIT_WRAPPER_CALL = /\bgit[A-Za-z]*\(/;

/**
 * Every place a source file hands work to git, counted without parsing the
 * arguments. This is the denominator: `gitArgLists` below reads only
 * double-quoted literals, which is how all of git's arguments are written in
 * these scripts today, but `execFileSync("git", args)` with a built array is a
 * form used elsewhere in `scripts/`. Counting the sites separately is what
 * makes an unparsable call FAIL rather than silently leave the scanned set.
 */
function gitSpawnSites(source) {
  const spawn = /(?:execFileSync|execFile|execSync|spawnSync|spawn|execFileAsync)\(\s*["'`]git\b/g;
  const wrapper = new RegExp(GIT_WRAPPER_CALL.source + String.raw`\s*["'\`]`, "g");
  // `function git(...args) { execFileSync("git", args) }` is the plumbing
  // UNDER those wrapper calls, not a site of its own; counting it as well
  // would make every script that defines the idiom fail by one.
  const plumbing = [...source.matchAll(/function git\(\s*\.\.\./g)].length;
  return [...source.matchAll(spawn), ...source.matchAll(wrapper)].length - plumbing;
}

/**
 * Argument lists of every git invocation a source file makes, however it
 * spawns git: the `git(...)` helper these scripts define, or node's own
 * child_process entry points.
 */
function gitArgLists(source) {
  const callForms = [
    new RegExp(GIT_WRAPPER_CALL.source + String.raw`\s*([^)]*)\)`, "g"),
    /(?:execFileSync|execFile|execSync|spawnSync|spawn|execFileAsync)\(\s*"git"\s*,\s*\[([^\]]*)\]/g,
  ];
  const lists = [];
  for (const form of callForms) {
    for (const match of source.matchAll(form)) {
      lists.push([...match[1].matchAll(/"([^"]*)"/g)].map((arg) => arg[1]));
    }
  }
  return lists;
}

describe("repo-audit checks read git history in blob-free ways", () => {
  it("runs inside a blobless job, which is what makes this guard load-bearing", () => {
    expect(bloblessJobIds()).toContain("build");
    expect(jobRunText(getJob(CI, "build"))).toContain("pnpm repo-audit");
  });

  it("every git diff in a repo-audit check is rename-free or pathspec-bounded", () => {
    const offenders = [];
    for (const file of repoAuditScriptFiles()) {
      const source = readFileSync(resolve(ROOT, file), "utf-8");
      for (const args of gitArgLists(source)) {
        if (!args.includes("diff")) continue;
        if (args.includes("--no-renames") || args.includes("--")) continue;
        offenders.push(`${file}: git ${args.join(" ")}`);
      }
    }
    expect(offenders, `blob-reading diffs: ${offenders.join(" | ") || "none"}`).toEqual([]);
  });

  it("no repo-audit check runs a git command that reads file contents", () => {
    // The same subcommand list the workflow scanner uses, applied to the
    // sources. Without this, wiring a new check that shells
    // `git show <base>:package.json` into REPO_AUDIT_CHECKS would refetch
    // from the promisor remote with both scanners green.
    const blobReading = new Set(
      BLOB_READING_GIT.map(({ label }) => label.replace(/^git /, "").split(" ")[0])
    );
    // ADR-061: check-coverage-ratchet reads exactly two threshold files from
    // the base with `git show`, a bounded refetch of two ~200-byte blobs.
    const BOUNDED_SHOW = "scripts/check-coverage-ratchet.mjs";
    const offenders = [];
    for (const file of repoAuditScriptFiles()) {
      for (const args of gitArgLists(readFileSync(resolve(ROOT, file), "utf-8"))) {
        const subcommand = args.find((arg) => !arg.startsWith("-"));
        if (file === BOUNDED_SHOW && subcommand === "show") continue;
        if (subcommand && blobReading.has(subcommand)) {
          offenders.push(`${file}: git ${subcommand}`);
        }
      }
    }
    expect(offenders, `blob-reading git: ${offenders.join(" | ") || "none"}`).toEqual([]);
  });

  it("parses every git call it finds, so an unreadable call form fails loudly", () => {
    // Fail-closed completeness, not a floor: the two scanners above read
    // double-quoted argument literals, so `execFileSync("git", args)` with a
    // built array would leave the scanned set with no test going red. Counting
    // spawn sites independently of parsing them is what catches that.
    const unparsed = [];
    for (const file of repoAuditScriptFiles()) {
      const source = readFileSync(resolve(ROOT, file), "utf-8");
      const sites = gitSpawnSites(source);
      const parsed = gitArgLists(source).filter((args) => args.length > 0).length;
      if (parsed < sites) unparsed.push(`${file}: ${parsed} parsed of ${sites} git calls`);
    }
    expect(unparsed, `unparsed git calls: ${unparsed.join(" | ") || "none"}`).toEqual([]);
  });

  it("scans the checks that actually use git, by name", () => {
    // Identity, not a count (a slack floor let a moved or renamed script leave
    // the set while 35 of 36 still cleared it). These two are the only
    // repo-audit checks that diff against history; both resolve through
    // REPO_AUDIT_CHECKS, so a check removed from the audit drops out here too
    // -- which is correct, and visible.
    const files = repoAuditScriptFiles();
    expect(files).toContain("scripts/check-rialto-changeset.mjs");
    expect(files).toContain("scripts/check-destructive-migrations.js");
    // Resolved through a package.json script rather than a direct `node` arg,
    // so this pins that indirection too.
    expect(files).toContain("scripts/check-prettier.mjs");
    for (const file of files) {
      expect(() => readFileSync(resolve(ROOT, file), "utf-8"), file).not.toThrow();
    }
    const diffs = files
      .flatMap((file) => gitArgLists(readFileSync(resolve(ROOT, file), "utf-8")))
      .filter((args) => args.includes("diff"));
    expect(diffs.length).toBeGreaterThanOrEqual(3);
  });
});
