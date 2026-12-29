/**
 * Guard for the one class of commit that no local formatter ever sees: the
 * automatic merge commit of a `merge=union` path.
 *
 * `git merge` does not run `pre-commit`, so lint-staged's `prettier --write`
 * never touches a merge result, and `merge=union` is the only strategy here
 * that synthesizes content neither side ever formatted — it concatenates both
 * sides' appended lines, which drops the blank line markdown needs before a
 * heading. CI's repo-audit prettier step then fails a full round-trip later.
 *
 * Real occurrences (both `.claude/improvement-loop/log.md`, both merge
 * commits, both caught only by CI):
 *   - 2026-12-18, commit 848ba654f, Build job 154863100810 (run 50213281350)
 *   - 2026-12-15, commit 8bb651803, Build job 152298990469 (run 49473280501)
 *
 * `pre-merge-commit` cannot fix this: git commits the tree it computed and
 * ignores index changes a hook makes (verified 2026-12-18 — the hook's
 * `git add` succeeds and the merge commit still records the union content),
 * so the gate has to refuse at push time instead.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  unionFormattablePaths,
  parseCheckAttr,
  parseFileInfo,
  runUnionMergeCheck,
} from "../check-union-merge-format.mjs";

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "check-union-merge-format.mjs");

/** @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout;
}

describe("parseCheckAttr", () => {
  // `git check-attr merge -z --stdin` emits `path\0merge\0value\0` per path,
  // so the payload ends with a trailing NUL and `split` leaves an empty last
  // field that must not be read as a fourth triple member.
  it("reads one NUL-separated triple per path", () => {
    expect(parseCheckAttr("a.md\0merge\0union\0b.ts\0merge\0unspecified\0")).toEqual({
      "a.md": "union",
      "b.ts": "unspecified",
    });
  });

  it("is empty for no paths", () => {
    expect(parseCheckAttr("")).toEqual({});
  });

  it("keeps a path containing a space or a newline, which -z emits unquoted", () => {
    expect(parseCheckAttr("dir/two words.md\0merge\0union\0odd\nname.md\0merge\0union\0")).toEqual({
      "dir/two words.md": "union",
      "odd\nname.md": "union",
    });
  });

  it("ignores a trailing partial record rather than inventing a path", () => {
    expect(parseCheckAttr("a.md\0merge\0union\0b.md\0merge\0")).toEqual({ "a.md": "union" });
  });
});

describe("parseFileInfo", () => {
  it("reads prettier's answer", () => {
    expect(parseFileInfo('{ "ignored": false, "inferredParser": "markdown" }')).toEqual({
      ignored: false,
      inferredParser: "markdown",
    });
  });

  it("returns null for an unparseable answer, so the path is simply left out", () => {
    expect(parseFileInfo("not json")).toBeNull();
    expect(parseFileInfo("")).toBeNull();
  });
});

describe("unionFormattablePaths", () => {
  it("keeps a union path prettier can parse", () => {
    expect(
      unionFormattablePaths(
        ["a.md", "b.jsonl"],
        { "a.md": "union", "b.jsonl": "union" },
        { "a.md": { ignored: false, inferredParser: "markdown" } }
      )
    ).toEqual(["a.md"]);
  });

  it("drops a union path with no prettier parser, so metrics JSONL is never checked", () => {
    expect(
      unionFormattablePaths(
        ["b.jsonl"],
        { "b.jsonl": "union" },
        { "b.jsonl": { ignored: false, inferredParser: null } }
      )
    ).toEqual([]);
  });

  it("drops a path prettier ignores", () => {
    expect(
      unionFormattablePaths(
        ["gen.md"],
        { "gen.md": "union" },
        { "gen.md": { ignored: true, inferredParser: "markdown" } }
      )
    ).toEqual([]);
  });

  it("drops a path with no union merge attribute", () => {
    expect(
      unionFormattablePaths(
        ["plain.md"],
        { "plain.md": "unspecified" },
        { "plain.md": { ignored: false, inferredParser: "markdown" } }
      )
    ).toEqual([]);
  });
});

describe("check-union-merge-format (real union merge)", () => {
  let templateRoot;
  let baseTemplate;
  let mergedTemplate;
  let prettierApi;
  let dir;

  beforeAll(async () => {
    templateRoot = mkdtempSync(join(tmpdir(), "union-merge-format-tpl-"));
    baseTemplate = join(templateRoot, "base");
    mergedTemplate = join(templateRoot, "merged");

    git(templateRoot, ["init", "-q", "-b", "main", baseTemplate]);
    git(baseTemplate, ["config", "user.email", "guard@test.invalid"]);
    git(baseTemplate, ["config", "user.name", "guard"]);
    // Newer git runs this in the background after a commit; its lock file can vanish mid-cpSync.
    git(baseTemplate, ["config", "maintenance.auto", "false"]);
    // Mirror the repo's own attribute for .claude/improvement-loop/log.md.
    writeFileSync(join(baseTemplate, ".gitattributes"), "log.md merge=union\n");
    writeFileSync(join(baseTemplate, "log.md"), "# Loop log\n");
    git(baseTemplate, ["add", "-A"]);
    git(baseTemplate, ["commit", "-qm", "base"]);

    // Prebuild the union-merged fixture once and clone it per test via cpSync.
    cpSync(baseTemplate, mergedTemplate, { recursive: true });
    git(mergedTemplate, ["checkout", "-qb", "side"]);
    writeFileSync(
      join(mergedTemplate, "log.md"),
      "# Loop log\n\n## 2026-12-18 — routine B\n\n- row B\n"
    );
    git(mergedTemplate, ["commit", "-qam", "side append"]);
    git(mergedTemplate, ["checkout", "-q", "main"]);
    writeFileSync(
      join(mergedTemplate, "log.md"),
      "# Loop log\n\n## 2026-12-18 — routine A\n\n- row A\n"
    );
    git(mergedTemplate, ["commit", "-qam", "main append"]);
    git(mergedTemplate, ["merge", "--no-edit", "side"]);

    const prettierEntry = join(REPO_ROOT, "node_modules", ".bin", "..", "prettier", "index.mjs");
    prettierApi = await import(pathToFileURL(prettierEntry).href);
  });

  afterAll(() => {
    rmSync(templateRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "union-merge-format-"));
    cpSync(baseTemplate, dir, { recursive: true });
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /**
   * Reproduce the shape that bit us: two routines each append a dated section,
   * so union concatenation puts side B's `## heading` straight after side A's
   * last paragraph line with no blank line between them.
   */
  function mergeTwoAppends() {
    rmSync(dir, { recursive: true, force: true });
    cpSync(mergedTemplate, dir, { recursive: true });
  }

  function runCheck() {
    return spawnSync("node", [SCRIPT_PATH], { cwd: dir, encoding: "utf-8" });
  }

  async function runCheckInProcess(overrides = {}) {
    const errors = [];
    const status = await runUnionMergeCheck({
      cwd: dir,
      logError: (line) => errors.push(line),
      ...overrides,
    });
    return { status, stderr: errors.join("\n") };
  }

  it("refuses the union merge result that CI's prettier step rejected", () => {
    mergeTwoAppends();
    // The merge itself must succeed and leave both sides' rows: union is doing
    // its job, the formatting is the only casualty.
    const merged = readFileSync(join(dir, "log.md"), "utf-8");
    expect(merged).toContain("- row A");
    expect(merged).toContain("- row B");

    const r = runCheck();
    expect(r.status).toBe(1);
    expect(r.stdout + r.stderr).toContain("log.md");
  });

  async function prettierWriteLog() {
    const filePath = join(dir, "log.md");
    const raw = readFileSync(filePath, "utf-8");
    const formatted = await prettierApi.format(raw, { filepath: filePath });
    writeFileSync(filePath, formatted);
  }

  it("passes once the formatted merge result is committed", async () => {
    mergeTwoAppends();
    await prettierWriteLog();
    git(dir, ["commit", "-qam", "format the merge result"]);

    expect((await runCheckInProcess()).status).toBe(0);
  });

  it("still refuses when only the worktree was formatted and the commit was not", async () => {
    // The gate prints `prettier --write <path>`; running just that and pushing
    // would send the unformatted merge commit regardless, so reading the
    // worktree instead of HEAD would let the same CI failure through.
    mergeTwoAppends();
    await prettierWriteLog();

    const r = await runCheckInProcess();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("formatting the worktree alone will not clear it");
  });

  it("passes a clean tree with nothing merged", async () => {
    expect((await runCheckInProcess()).status).toBe(0);
  });

  /**
   * Run a copy of the script from `scriptDir`, which has no sibling
   * node_modules — so the copy cannot resolve prettier, which is exactly the
   * state of a worktree before `pnpm bootstrap:worktree`.
   */
  function runCopyFrom(scriptDir) {
    const copied = join(scriptDir, "check-union-merge-format.mjs");
    cpSync(SCRIPT_PATH, copied);
    return spawnSync("node", [copied], { cwd: dir, encoding: "utf-8" });
  }

  it("refuses when prettier cannot be found, instead of passing in silence", async () => {
    mergeTwoAppends();
    const inProc = await runCheckInProcess({ prettierBin: join(dir, "missing-prettier") });
    expect(inProc.status).toBe(1);
    expect(inProc.stderr).toContain("prettier is not installed");

    const plain = mkdtempSync(join(tmpdir(), "union-merge-noprettier-"));
    try {
      const r = runCopyFrom(plain);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("prettier is not installed");
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it("judges the commit, not the worktree, when a union path is deleted unstaged", async () => {
    // `git ls-files` reads the index, so the path is still listed with the file
    // gone. Reading the worktree made prettier exit non-zero for a missing file,
    // which this gate reported as a formatting problem. HEAD still holds the
    // committed bytes, which are what the push carries.
    rmSync(join(dir, "log.md"));

    const r = await runCheckInProcess();
    expect(r.status).toBe(0);
    expect(r.stderr).not.toContain("not prettier-clean");
  });

  it("refuses when prettier runs but cannot answer, instead of passing in silence", async () => {
    mergeTwoAppends();
    // A config prettier cannot parse: it runs, exits non-zero, and judges
    // nothing. Dropping the path there is how a gate silently approves the one
    // file it exists to protect.
    writeFileSync(join(dir, ".prettierrc"), "{ this is not json\n");

    const r = await runCheckInProcess();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("cannot judge");
  });

  it("still runs main() when its own path contains a space", () => {
    // The repo's usual ``import.meta.url === `file://${argv[1]}``` guard
    // compares a percent-encoded URL with a decoded path, so a space in the
    // path skips main() entirely and the gate exits 0 on anything. Reaching
    // the prettier-not-installed refusal proves main() ran.
    mergeTwoAppends();
    const spaced = mkdtempSync(join(tmpdir(), "union merge space-"));
    try {
      const r = runCopyFrom(spaced);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("prettier is not installed");
    } finally {
      rmSync(spaced, { recursive: true, force: true });
    }
  });

  it("ignores a union JSONL whose lines prettier cannot parse", async () => {
    writeFileSync(join(dir, ".gitattributes"), "log.md merge=union\nrows.jsonl merge=union\n");
    writeFileSync(join(dir, "rows.jsonl"), '{"a":1}\n{"b":2}\n');
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", "add jsonl"]);

    expect((await runCheckInProcess()).status).toBe(0);
  });

  it("respects .prettierignore for a union path", async () => {
    mergeTwoAppends();
    writeFileSync(join(dir, ".prettierignore"), "log.md\n");

    expect((await runCheckInProcess()).status).toBe(0);
  });
});
