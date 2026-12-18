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

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { unionFormattablePaths } from "../check-union-merge-format.mjs";

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), "..", "..", "..");
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "check-union-merge-format.mjs");

/** @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout;
}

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
  let dir;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "union-merge-format-"));
    git(dir, ["init", "-q", "-b", "main"]);
    git(dir, ["config", "user.email", "guard@test.invalid"]);
    git(dir, ["config", "user.name", "guard"]);
    // Mirror the repo's own attribute for .claude/improvement-loop/log.md.
    writeFileSync(join(dir, ".gitattributes"), "log.md merge=union\n");
    writeFileSync(join(dir, "log.md"), "# Loop log\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", "base"]);
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /**
   * Reproduce the shape that bit us: two routines each append a dated section,
   * so union concatenation puts side B's `## heading` straight after side A's
   * last paragraph line with no blank line between them.
   */
  function mergeTwoAppends() {
    git(dir, ["checkout", "-qb", "side"]);
    writeFileSync(join(dir, "log.md"), "# Loop log\n\n## 2026-12-18 — routine B\n\n- row B\n");
    git(dir, ["commit", "-qam", "side append"]);
    git(dir, ["checkout", "-q", "main"]);
    writeFileSync(join(dir, "log.md"), "# Loop log\n\n## 2026-12-18 — routine A\n\n- row A\n");
    git(dir, ["commit", "-qam", "main append"]);
    git(dir, ["merge", "--no-edit", "side"]);
  }

  function runCheck() {
    return spawnSync("node", [SCRIPT_PATH], { cwd: dir, encoding: "utf-8" });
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

  it("passes once the merge result is formatted", () => {
    mergeTwoAppends();
    const write = spawnSync(
      "node",
      [join(REPO_ROOT, "node_modules", "prettier", "bin", "prettier.cjs"), "--write", "log.md"],
      { cwd: dir, encoding: "utf-8" }
    );
    expect(write.status).toBe(0);

    expect(runCheck().status).toBe(0);
  });

  it("passes a clean tree with nothing merged", () => {
    expect(runCheck().status).toBe(0);
  });

  it("ignores a union JSONL whose lines prettier cannot parse", () => {
    writeFileSync(join(dir, ".gitattributes"), "log.md merge=union\nrows.jsonl merge=union\n");
    writeFileSync(join(dir, "rows.jsonl"), '{"a":1}\n{"b":2}\n');
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", "add jsonl"]);

    expect(runCheck().status).toBe(0);
  });
});
