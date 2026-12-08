import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findLiteralAtBody } from "../gh-body-guard.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

describe("findLiteralAtBody", () => {
  it.each([
    "gh issue create --title t --body @/tmp/batch.md",
    'gh issue create --body "@/tmp/batch.md"',
    "gh issue create --body='@batch.md'",
    "gh pr create -b @body.md",
    'gh pr comment 1 -b"@body.md"',
    'gh issue edit 1 --body "@$BODY_FILE"',
    "gh issue create \\\n  --title t \\\n  --body @/tmp/batch.md",
    "cd /repo && GH_TOKEN=x gh issue create --body @a.md",
    "url=$(gh issue create --body @a.md)",
    "echo y | gh issue comment 1 --body @a.md",
    "gh api repos/o/r/issues/1 -X PATCH -f body=@/tmp/a.md",
    'gh api repos/o/r/issues -f title=t -f "body=@a.md"',
    "gh api repos/o/r/issues --raw-field body=@a.md",
    "gh api repos/o/r/issues --raw-field=body=@a.md",
    // #11463: a substitution inside double quotes still runs.
    'url="$(gh issue create --body @a.md)"',
    'echo "created $(gh pr create -b @a.md) ok"',
    'echo "$(gh issue create --title "a (b)" --body "@a.md")"',
    'echo "$(cd /repo && gh issue comment 1 --body @a.md)"',
    'echo "$(echo "$(gh issue comment 1 --body @a.md)")"',
    // #11463: flags before the command group, and `gh` called by path.
    "gh -R o/r issue create --body @a.md",
    "gh --repo o/r pr comment 1 -b @a.md",
    "gh --repo=o/r issue create --body @a.md",
    "/opt/homebrew/bin/gh issue create --body @a.md",
    "url=$(/usr/bin/gh issue create --body @a.md)",
    "./bin/gh api repos/o/r/issues -f body=@a.md",
    // #11483: backticks run too, and a `case` pattern's `)` does not end `$(`.
    "url=`gh issue create --body @a.md`",
    'url="`gh issue create --body @a.md`"',
    'echo "created `gh pr create -b @a.md` ok"',
    'echo "$(echo `gh issue comment 1 --body @a.md`)"',
    'echo "$(case $x in a) gh issue create --body @a.md ;; esac)"',
    'echo "$(case "$x" in a) true ;; *) gh issue create --body @a.md ;; esac)"',
    'echo "$(case $x in (a) true ;; esac; gh issue create --body @a.md)"',
  ])("blocks %j", (command) => {
    expect(findLiteralAtBody(command)).toMatch(/^@/);
  });

  it.each([
    "gh issue create --body-file /tmp/a.md",
    "gh issue create -F /tmp/a.md",
    'gh issue create --body "Closes #1"',
    'gh pr comment 1 --body "@dependabot rebase"',
    'gh issue create --body "Ping @octocat"',
    // `-F` / `--field` read the file; only `-f` / `--raw-field` post it literally.
    "gh api repos/o/r/issues/1 -F body=@/tmp/a.md",
    "gh api repos/o/r/issues/1 --field body=@/tmp/a.md",
    "gh api repos/o/r/issues/1 -f title=@x",
    'git commit -m "fix: gh issue create --body @path posts literally"',
    "grep -rn -- '--body @' .claude",
    "cat > a.md <<'EOF'\ngh issue create --body @x.md\nEOF",
    "git log -b @{u}",
    // Not substitutions: single-quoted, escaped, commented, or prose in a heredoc.
    "echo '\"$(gh issue create --body @a.md)\"'",
    'echo "\\$(gh issue create --body @a.md)"',
    '# "$(gh issue create --body @a.md)"',
    "git commit -m \"$(cat <<'EOF'\ngh -R o/r issue create --body @x.md\nEOF\n)\"",
    'echo "it\'s $(date) (gh issue create --body @a.md)"',
    'url="$(gh issue create --body-file a.md)"',
    "gh -R o/r issue create --body-file a.md",
    "echo '`gh issue create --body @a.md`'",
    'echo "\\`gh issue create --body @a.md\\`"',
    "# `gh issue create --body @a.md`",
    "git commit -F - <<'EOF'\n`gh issue create --body @x.md`\nEOF",
    'url="`gh issue create --body-file a.md`"',
    'echo "$(case $x in a) true ;; esac) (gh issue create --body @a.md)"',
    'echo "$(echo in case of emergency) (gh issue create --body @a.md)"',
    "pnpm test",
  ])("allows %j", (command) => {
    expect(findLiteralAtBody(command)).toBeNull();
  });
});

describe("pre-bash-guard.sh gh body check", () => {
  const runGuard = (command) =>
    spawnSync("bash", [join(REPO_ROOT, ".claude/hooks/pre-bash-guard.sh")], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: REPO_ROOT }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: REPO_ROOT, SKIP_BASH_GUARD: "" },
      encoding: "utf8",
    });

  it("blocks a literal @path body and names --body-file", () => {
    const result = runGuard("gh issue create --title t --body @/tmp/a.md");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("BLOCK");
    expect(result.stderr).toContain("--body-file");
  });

  it("allows --body-file", () => {
    expect(runGuard("gh issue comment 1 --body-file /tmp/@a.md").status).toBe(0);
  });
});
