/**
 * The scripts a blobless job RUNS must use git in a way someone has reasoned
 * about, and nothing else in this repository checks that.
 *
 * `blobless-checkout-git-usage.test.mjs` scans the blobless jobs' `run:` text.
 * That is the right surface for `prepare`, whose git usage is inline shell, and
 * it is the wrong surface for `static-checks`, whose git usage sits entirely
 * inside the `node scripts/...` files the `run:` text only names. A guard that
 * scans one surface reads exactly like a guard that scans the subject (#10009,
 * standing rule 119), so this file states its surface in its own name: the
 * `node <script>` invocations of every job that checks out with
 * `filter: blob:none`, plus those scripts' first level of local imports.
 *
 * Not in this surface, and therefore audited by hand in `ci.yml`'s own comment
 * on the filter: `pnpm`/`turbo` tasks (turbo hashes from the index, and
 * `prepare` has run blobless over it since #10774), and
 * `pnpm --filter @mbe/cli start check-adr`, whose only git call sits behind the
 * `--staged` flag pre-commit passes and CI does not.
 *
 * **Why an exact allowlist and not a rule about flags.** The obvious rule —
 * "every `git diff` here must carry `--no-renames` or a pathspec" — is wrong
 * for this surface. `check-visual-tolerance-change.mjs` keeps rename detection
 * DELIBERATELY, because both of those forms move its gate's verdict in the
 * weakening direction (driven over real git in
 * `check-visual-tolerance-change.test.mjs`). What a blobless checkout actually
 * demands is that every git call be one someone has priced, so this guard
 * pins the git usage of the whole surface to `EXPECTED_GIT_USAGE` and records
 * the reason beside each entry. A new call, a changed argument list, or a
 * script that silently leaves the scanned set all turn it red.
 *
 * That last one is why the allowlist is exact rather than a "no offenders"
 * check: `nodeScriptPaths` and `localImports` read source text and will miss
 * some call form eventually, and a miss that only ever SHRINKS the scanned set
 * cannot redden a test that asserts the absence of offenders. It can redden one
 * that asserts the presence of known calls.
 *
 * Counting discipline, from standing rule 121: spawn sites are counted with one
 * pattern and their commands resolved with another, and a form this parser
 * cannot read is a FAILURE rather than a silent omission. Four forms would
 * otherwise drop a script's git usage while every assertion stayed green, and
 * each one is now rejected and pinned by a probe that was run and watched go
 * red:
 *
 *   execFileSync(GIT, [...])            the command behind an identifier
 *   execFileSync("bash", ["-c", "git …"]) the command behind a shell
 *   execFileSync("git", buildArgs())    the ARGUMENTS behind a call -- the
 *                                       command resolves fine, so resolving
 *                                       only the first argument is not enough
 *   cp.execFileSync("git", [...])       a member-expression callee, which an
 *                                       earlier pattern excluded along with the
 *                                       regex methods it meant to exclude
 *
 * A fifth was live in this repository rather than hypothetical: see the comment
 * on `codeOnly()`, where stripping block comments before line comments deleted
 * 19 lines of real code in a scanned file.
 *
 * What this file does NOT cover, stated so the next reader does not have to
 * infer it: `execa` or any other non-`child_process` spawner, a `node` command
 * built from a shell variable, and a `.ts` entry point. None is in `ci.yml` or
 * these scripts today, and the scanned-set equality assertion is what would
 * notice the surface moving under them.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { getJob, jobRunText, loadWorkflow } from "../lib/workflow.mjs";

const CI = loadWorkflow("ci.yml");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Every git call the current surface makes, with the reason it is acceptable on
 * a blobless clone. Keys are repo-relative script paths; each value is the
 * literal strings of one `git` argument list, in order. A non-literal element
 * (a variable path) contributes nothing, which is why the migration entry ends
 * at its `--`.
 */
const EXPECTED_GIT_USAGE = [
  {
    file: "scripts/check-ai-antipatterns.mjs",
    args: ["ls-files", "-z"],
    reason: "Reads the index. No blob, no history.",
  },
  {
    file: "scripts/check-destructive-migrations.js",
    args: ["merge-base", "--end-of-options", "HEAD"],
    reason:
      "Resolves a commit, not a blob: merge-base walks commit parentage only. The ref argument " +
      "(a variable) contributes nothing to this literal list, which is why it ends at HEAD.",
  },
  {
    file: "scripts/check-destructive-migrations.js",
    args: ["diff", "--name-only", "--diff-filter=A", "HEAD", "--"],
    reason:
      "Name-only diff reads tree entries, not blob content, and --diff-filter=A plus the " +
      "migrations-only pathspec (a variable, excluded from this literal list) bounds it to new " +
      "migration SQL files. No rename detection to disable; fails closed on an unresolvable base.",
  },
  {
    file: "scripts/check-skill-sources.mjs",
    args: ["ls-files", "-z"],
    reason: "Reads the index. No blob, no history.",
  },
  {
    file: "scripts/check-visual-tolerance-change.mjs",
    args: ["diff", "--name-only", "origin/main...HEAD"],
    reason:
      "Keeps rename detection deliberately and so refetches a bounded set of blobs: both " +
      "--no-renames and a pathspec move this gate's verdict (pinned next door). Bounded by the " +
      "PR's own range, measured 0.003-0.324s over 5-40 commits, and fails closed.",
  },
  {
    file: "scripts/check-visual-tolerance-change.mjs",
    args: ["diff", "origin/main...HEAD", "--"],
    reason:
      "Pathspec-bounded content diff, reached only for a content candidate that is not already a " +
      "whole-file match, so the refetch is a handful of named paths. Fails closed.",
  },
];

/**
 * First arguments this parser cannot resolve to a literal, with the reason each
 * is not a git call. Every other unresolvable first argument fails the guard.
 */
const UNRESOLVED_FIRST_ARG = [
  {
    file: "scripts/check-dep-sync.mjs",
    identifier: "bin",
    reason:
      "depcheck's own entry point, from resolveDepcheck()/parseResolvedBin(). Spawned directly, " +
      "never git.",
  },
];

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
 * `node [flags] <path>` invocations in a job's `run:` text, for any repo-relative
 * path (not just `scripts/`): a check that moves to `plugins/` or `infrastructure/`
 * must stay in the set.
 */
function nodeScriptPaths(job) {
  const text = jobRunText(job);
  const re = /\bnode\s+(?:-[^\s]+\s+)*((?:\.\/)?[\w.\-/]+\.(?:mjs|cjs|js))/g;
  return [...text.matchAll(re)].map((m) => m[1].replace(/^\.\//, ""));
}

/**
 * One level of local imports, so a script's git usage cannot hide in a lib.
 * Covers `import ... from`, `export ... from`, `await import()` and `require()`,
 * and tolerates anything after the specifier on the line.
 */
function localImports(file) {
  const source = readFileSync(resolve(ROOT, file), "utf8");
  const patterns = [
    /\b(?:import|export)\b[^;]*?from\s*["'](\.[^"']+)["']/g,
    /\bimport\s*\(\s*["'](\.[^"']+)["']/g,
    /\brequire\s*\(\s*["'](\.[^"']+)["']/g,
  ];
  const found = new Set();
  for (const re of patterns) {
    for (const [, specifier] of source.matchAll(re)) {
      const path = relative(ROOT, resolve(ROOT, dirname(file), specifier));
      if (/\.(?:mjs|cjs|js)$/.test(path) && existsSync(resolve(ROOT, path))) found.add(path);
    }
  }
  return [...found];
}

/** Every script file reachable from a blobless job's `run:` text. */
function scannedScripts() {
  const files = new Set();
  for (const id of bloblessJobIds()) {
    for (const path of nodeScriptPaths(getJob(CI, id))) {
      if (!existsSync(resolve(ROOT, path))) continue;
      files.add(path);
      for (const imported of localImports(path)) files.add(imported);
    }
  }
  return [...files].sort();
}

/**
 * Strips comments so prose cannot be read as code. Prose in this very surface
 * already was: `check-dep-sync.mjs`'s doc comment says "will spawn (#10226,
 * #10009)", which the spawn-site pattern matched as a call with `#10226` for a
 * command.
 *
 * **Order matters, and getting it wrong deleted real code in this repository.**
 * Stripping block comments first lets a `/*` that lives inside a `//` line
 * comment open a span that closes at the next JSDoc's terminator:
 * `check-dep-sync.mjs:183` writes `.config/<star>.{json,yaml,yml}` inside a line
 * comment, which paired with the terminator of the next JSDoc block 18 lines later, deleting the
 * `.depcheckrc` search places in between — a window in which any `git` call
 * would have been invisible to every assertion in this file. Line comments are
 * therefore removed first, so such a `/*` is gone before block stripping runs.
 *
 * Stripping can still only ever REMOVE text, so it can hide an offender rather
 * than invent one — which is what `MIN_SPAWN_SITES` below is for: a stripper
 * that eats a call site drops the count and reddens this file.
 */
function codeOnly(source) {
  return source.replace(LINE_COMMENT_RE, "$1").replace(/\/\*[\s\S]*?\*\//g, " ");
}

/**
 * A `//` that starts a line comment: not the one in a `https://` URL, and not an
 * escaped one inside a regex literal. `[^:]` alone truncated
 * `const SNAPSHOT_DIR_PATTERNS = [/\/screenshots\//, ...]` at its first
 * `\//` in a scanned file, so a backslash excludes it too.
 */
const LINE_COMMENT_RE = /(^|[^:\\])\/\/.*$/gm;

/**
 * The number of child-process spawn sites each scanned file must still show
 * AFTER comment stripping. Hand-counted from the files, and the forcing function
 * on `codeOnly()`: the defect above showed up here as 2 -> 0 for
 * `check-dep-sync.mjs`.
 */
const MIN_SPAWN_SITES = {
  "scripts/check-dep-sync.mjs": 2,
  "scripts/check-ai-antipatterns.mjs": 1,
  "scripts/check-skill-sources.mjs": 1,
  "scripts/check-visual-tolerance-change.mjs": 2,
  "scripts/check-destructive-migrations.js": 2,
};

/**
 * Child-process spawn sites, counted without reading their arguments.
 *
 * A member-expression callee is deliberately allowed —
 * `cp.execFileSync("git", [...])` and
 * `require("child_process").execFileSync("git", [...])` are reachable forms, and
 * an earlier version of this pattern excluded them along with the regex methods.
 * Only BARE `exec` keeps the no-dot restriction, and that is what keeps
 * `FENCE_RE.exec(line)` and `linkPattern.exec(line)` — regex methods, live in
 * this very surface — out of the count, since no regex method is named
 * `execFileSync` or `spawnSync`.
 */
const SPAWN_SITE_RE = new RegExp(
  [
    // `[cp.]execSync|execFile[Sync|Async]|spawn[Sync|Async]`, two or one argument
    String.raw`(?<![\w$])(?:exec(?:Sync|Async)|execFile(?:Sync|Async)?|spawn(?:Sync|Async)?)\s*\(\s*([^\s,)]+)\s*[,)]`,
    // bare `exec(`, which a regex object also answers to, so no dot may precede
    String.raw`(?<![.\w$])exec\s*\(\s*([^\s,)]+)\s*[,)]`,
  ].join("|"),
  "g"
);

function spawnSites(source) {
  return [...codeOnly(source).matchAll(SPAWN_SITE_RE)].map((m) => (m[1] ?? m[2]).trim());
}

/** `const NAME = "literal"` in the same file, for a first argument held in one. */
function resolveIdentifier(source, identifier) {
  const match = new RegExp(String.raw`\bconst\s+${identifier}\s*=\s*["']([^"']*)["']`).exec(
    codeOnly(source)
  );
  return match ? match[1] : null;
}

/** The literal strings of each `git` argument list in a file, in source order. */
function gitArgLists(rawSource) {
  const source = codeOnly(rawSource);
  const lists = [];
  const re =
    /(?<![\w$])(?:exec(?:Sync|Async)|execFile(?:Sync|Async)?|spawn(?:Sync|Async)?)\s*\(\s*["']git["']\s*,\s*\[/g;
  for (const match of source.matchAll(re)) {
    const open = source.indexOf("[", match.index);
    const close = source.indexOf("]", open);
    if (close === -1) continue;
    lists.push([...source.slice(open, close + 1).matchAll(/["']([^"']*)["']/g)].map(([, v]) => v));
  }
  return lists;
}

/** `execSync("git ...")`: one command string, not an argument list. */
function gitCommandStrings(source) {
  return [
    ...codeOnly(source).matchAll(/\bexec(?:Sync|Async)?\s*\(\s*["'`](git\s[^"'`]*)["'`]/g),
  ].map(([, cmd]) => cmd);
}

const BLOB_READING_SUBCOMMANDS = ["show", "cat-file", "blame", "grep", "archive", "format-patch"];

describe("git usage of the scripts a blobless job runs", () => {
  it("static-checks and prepare both ask for a blobless clone with full history", () => {
    // Forcing function: dropping either half silently restores a 12s checkout
    // (static-checks, n=31) and a 12s one on every critical path (prepare).
    for (const id of ["prepare", "static-checks"]) {
      const checkout = getJob(CI, id).steps.find(
        (step) => typeof step.uses === "string" && step.uses.includes("actions/checkout")
      );
      expect(checkout?.with?.filter, id).toBe("blob:none");
      expect(String(checkout?.with?.["fetch-depth"]), id).toBe("0");
      expect(bloblessJobIds()).toContain(id);
    }
  });

  /**
   * Every file the scanners reach today. Asserted by EQUALITY, not containment:
   * a file that silently leaves the set (an import rewritten to a template
   * specifier, a `node` invocation form the pattern misses) takes its future git
   * calls out of the allowlist's reach, and a containment check on a subset
   * cannot see that.
   */
  const SCANNED_SURFACE = [
    "scripts/assert-vitest-ran.mjs",
    "scripts/audit-transient-error.mjs",
    "scripts/check-ai-antipatterns.mjs",
    "scripts/check-dep-sync.mjs",
    "scripts/check-destructive-migrations.js",
    "scripts/check-doc-freshness.mjs",
    "scripts/check-skill-references.mjs",
    "scripts/check-skill-sources.mjs",
    "scripts/check-visual-tolerance-change.mjs",
    "scripts/detect-instruction-rot.mjs",
    "scripts/discover-prisma-services.mjs",
    "scripts/lib/fitness-check.mjs",
    "scripts/lib/markdown-refs.mjs",
    "scripts/lib/ratchet.mjs",
    "scripts/lib/repo-scan.mjs",
    "scripts/metrics-store.mjs",
  ];

  it("scans exactly the files those jobs reach, naming each one", () => {
    expect(scannedScripts()).toEqual([...SCANNED_SURFACE].sort());
  });

  it("reads the command of every spawn site, and rejects the forms it cannot", () => {
    // Three escapes this rejects, each of which would otherwise make a git call
    // invisible to the allowlist below WITHOUT making any assertion red:
    //   execFileSync(GIT, [...])      -- the command behind an identifier
    //   execSync(cmd)                 -- the whole command behind one
    //   execFileSync("bash", ["-c" …]) -- the command behind a shell
    // Inline the literal `"git"` instead; that is the form the allowlist reads.
    const SHELLS = ["bash", "sh", "zsh", "dash"];
    const unreadable = [];
    let gitCallsWithLiteralArgs = 0;
    let gitArgListsRead = 0;
    for (const file of scannedScripts()) {
      const source = readFileSync(resolve(ROOT, file), "utf8");
      gitArgListsRead += gitArgLists(source).length + gitCommandStrings(source).length;
      for (const first of spawnSites(source)) {
        const literal = /^["']/.test(first) ? first.slice(1, -1) : resolveIdentifier(source, first);
        if (literal === null) {
          if (UNRESOLVED_FIRST_ARG.some((e) => e.file === file && e.identifier === first)) continue;
          unreadable.push(`${file}: unresolvable command \`${first}\``);
          continue;
        }
        if (SHELLS.includes(literal.replace(/^.*\//, ""))) {
          unreadable.push(`${file}: git could hide behind \`${literal}\``);
          continue;
        }
        // A command that IS git must be spelled as a literal at the call site...
        if (/^(?:.*\/)?git(?:\s|$)/.test(literal) && !/^["']git["']$/.test(first)) {
          unreadable.push(`${file}: git behind \`${first}\` -- inline the literal`);
          continue;
        }
        // ...and so must its argument list. `execFileSync("git", buildArgs())`
        // resolves its COMMAND fine and would otherwise contribute no entry to
        // the allowlist below, which is the v1 shortfall assertion's job done
        // where v1 did it with a count.
        if (/^["']git["']$/.test(first)) {
          gitCallsWithLiteralArgs += 1;
        }
      }
    }
    expect(
      unreadable,
      `spawn sites whose command this guard cannot read: ${unreadable.join(" | ") || "none"}`
    ).toEqual([]);
    // Every literal-`"git"` spawn site must have yielded a readable argument
    // list. A non-literal one (`buildArgs()`, `GIT_ARGS`) makes the difference
    // negative and reddens this, instead of quietly skipping the allowlist.
    expect(
      gitArgListsRead,
      `git spawn sites whose ARGUMENTS this guard cannot read: ${gitCallsWithLiteralArgs - gitArgListsRead}`
    ).toBeGreaterThanOrEqual(gitCallsWithLiteralArgs);
  });

  it("strips comments in the order that cannot swallow code", () => {
    // Direct forcing function on codeOnly(), because a per-file spawn-site floor
    // does NOT catch this: the span the wrong order deleted in
    // check-dep-sync.mjs happens to hold no spawn site, so the count stayed at 2
    // while 19 lines of real code vanished. This input is that file's shape.
    const source = [
      "// `() => null`, so `.cjs` and every `.config/*.{json,yaml,yml}` form loads",
      'const KEEP = ".depcheckrc";',
      "/** An ordinary JSDoc block, whose terminator is what the `/*` above paired with. */",
      'execFileSync("git", ["show", "HEAD:package.json"]);',
    ].join("\n");
    const stripped = codeOnly(source);
    expect(stripped).toContain('const KEEP = ".depcheckrc";');
    expect(stripped).toContain('execFileSync("git"');
    // ...and it still does its job on the prose that made it necessary.
    expect(codeOnly("// will spawn (#10226, #10009).")).not.toContain("spawn (#10226");
    // An escaped `//` inside a regex literal is not a comment. This exact line
    // lives in check-visual-tolerance-change.mjs and was being truncated at its
    // first `\//`.
    const regexLine = "const SNAPSHOT_DIR_PATTERNS = [/\\/screenshots\\//, /-snapshots\\//];";
    expect(codeOnly(regexLine)).toBe(regexLine);
  });

  it("never lets the line-comment pass delete a block comment's terminator", () => {
    // The unbounded variant of the defect above, reached from the other side: a
    // `//` appearing BEFORE a `*/` on one line would delete that terminator, and
    // the block pass would then pair the opener with the NEXT one and swallow
    // everything between. MIN_SPAWN_SITES only notices that when a counted site
    // happens to be inside the swallowed span, so assert the invariant directly.
    const terminators = (text) => text.split("*/").length - 1;
    for (const file of scannedScripts()) {
      const source = readFileSync(resolve(ROOT, file), "utf8");
      expect(
        terminators(source.replace(LINE_COMMENT_RE, "$1")),
        `${file}: the line-comment pass removed a block-comment terminator`
      ).toBe(terminators(source));
    }
  });

  it("keeps every scanned file's spawn sites visible through the comment stripper", () => {
    // Forcing function on codeOnly(): stripping in the wrong order once deleted
    // 19 lines of real code in check-dep-sync.mjs, and a git call anywhere in
    // that window was invisible to every other assertion in this file.
    for (const [file, floor] of Object.entries(MIN_SPAWN_SITES)) {
      expect(scannedScripts(), `${file} left the scanned set`).toContain(file);
      const source = readFileSync(resolve(ROOT, file), "utf8");
      expect(
        spawnSites(source).length,
        `${file} spawn sites after stripping`
      ).toBeGreaterThanOrEqual(floor);
    }
  });

  it("finds exactly the git calls EXPECTED_GIT_USAGE accounts for", () => {
    const found = [];
    for (const file of scannedScripts()) {
      const source = readFileSync(resolve(ROOT, file), "utf8");
      for (const args of gitArgLists(source)) found.push({ file, args });
      for (const command of gitCommandStrings(source)) {
        found.push({ file, args: command.split(/\s+/).slice(1) });
      }
    }
    const shape = ({ file, args }) => `${file}: git ${args.join(" ")}`;
    // Set equality in both directions: an unaccounted call is a decision nobody
    // made, and a missing one means the scanner stopped seeing a script.
    expect(found.map(shape).sort()).toEqual(EXPECTED_GIT_USAGE.map(shape).sort());
    for (const entry of EXPECTED_GIT_USAGE) expect(entry.reason.length).toBeGreaterThan(20);
  });

  it("no script in that surface reads a past revision with show/cat-file/blame/grep/archive/format-patch/log -p", () => {
    // Narrower than "reads no past revision's contents", and deliberately so:
    // check-visual-tolerance-change's pathspec'd `git diff <range> -- <path>`
    // DOES read a blob, by design and within its bounds. Naming the predicate
    // rather than the aspiration is the point of this file.
    const offenders = [];
    for (const file of scannedScripts()) {
      const source = readFileSync(resolve(ROOT, file), "utf8");
      const invocations = [
        ...gitArgLists(source).map((args) => ({ sub: args[0], text: `git ${args.join(" ")}` })),
        ...gitCommandStrings(source).map((cmd) => ({ sub: cmd.split(/\s+/)[1], text: cmd })),
      ];
      expect(invocations.length).toBeGreaterThanOrEqual(0);
      for (const { sub, text } of invocations) {
        if (BLOB_READING_SUBCOMMANDS.includes(sub)) offenders.push(`${file}: ${text}`);
        if (sub === "log" && /\s-[pSGU]\b/.test(text)) offenders.push(`${file}: ${text}`);
      }
    }
    expect(offenders, `blob-reading git: ${offenders.join(" | ") || "none"}`).toEqual([]);
  });
});
