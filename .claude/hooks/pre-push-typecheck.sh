#!/usr/bin/env bash
# Pre-push CI guard: when Claude Code is about to run `git push`, run pnpm
# typecheck across the workspace first. Catches the class of failure that
# bit us in the auth + rialto + ci-cache PR stack — pre-existing TS errors
# on main that no local check surfaced before we shipped.
#
# Wired in via .claude/settings.json PreToolUse Bash matcher.
# Receives the hook payload as JSON on stdin; the about-to-execute command
# is read via hook-input.mjs (measured contract: scripts/hook-input.mjs).
#
# Behavior:
#   - Only fires for a `git push` in command position (not a mention in text)
#   - Runs `turbo run typecheck --filter=...[<upstream or origin/main>]` from the root of the tree being
#     pushed — a `git -C <dir>` / `cd <dir> &&` target in the command, else the
#     payload's `cwd` (for a worktree-isolated subagent, the linked worktree),
#     never this hook's own CWD (the main checkout)
#   - Exit 0 → allow the push
#   - Exit 2 → block (Claude Code halts the tool call and surfaces the message)
#
# Skip mechanisms:
#   - $SKIP_PUSH_TYPECHECK=1 → bypass entirely (use sparingly; defeats the guard)
#   - --no-verify in the git command → bypass (matches git's own convention)
set -uo pipefail

# Read the payload once — stdin can only be consumed once, and the adapter is
# asked for two fields: the command now, the tree it ran in further down.
payload=$(cat)
cmd=$(printf '%s' "$payload" | node "$CLAUDE_PROJECT_DIR/.claude/hooks/hook-input.mjs" command)
[ -n "$cmd" ] || exit 0

# Only intercept a push in COMMAND position — at the start of the command or
# right after a shell separator. The old test was a bare substring
# (`*"git push"*`), so any command whose TEXT mentioned a push (a heredoc, a
# comment, an echo) ran a 30-60s typecheck for nothing. Same heuristic as
# verify-push-sha.sh, erring toward firing: `(` is in the class so
# `x=$(git push ...)` still matches.
target_re='("[^"]+"|'"'"'[^'"'"']+'"'"'|[^[:space:];&|]+)'
push_re=$'(^|[;&|(){}\n])[[:space:]]*git([[:space:]]+-C[[:space:]]+'"$target_re"$')?[[:space:]]+push([[:space:]]|$)'
[[ "$cmd" =~ $push_re ]] || exit 0

# Skip on explicit bypass (env or --no-verify in the command).
if [[ "${SKIP_PUSH_TYPECHECK:-}" == "1" ]] || [[ "$cmd" == *"--no-verify"* ]]; then
  exit 0
fi

# The tree being pushed is the payload's `cwd`, not this hook's own CWD. Hooks
# run with CWD = $CLAUDE_PROJECT_DIR = the main checkout even for a
# worktree-isolated subagent, so `rev-parse --show-toplevel` here used to
# answer for the main checkout: its upstream, its unpushed commits, its
# typecheck. That tree usually sits on an unrelated branch with nothing to
# push, so the guard silently skipped exactly the worker pushes it exists for
# (measured 2026-10-15; the same defect verify-push-sha.sh records for branch
# resolution). The hook's CWD is only the fallback for a payload naming none.
tree=$(printf '%s' "$payload" | node "$CLAUDE_PROJECT_DIR/.claude/hooks/hook-input.mjs" cwd)
[[ -n "$tree" && -d "$tree" ]] || tree=$(pwd)

# The payload cwd is only where the SESSION is. The command can aim the push at
# another tree: `cd <dir> && git push` or `git -C <dir> push` from a session
# sitting in the main checkout, which then typechecked and diffed the wrong
# tree (#12008). Apply each `cd <dir>` before the push in order, then a
# `git -C <dir>` on the push itself; a target that is not a directory is
# ignored, so the payload cwd stays the fallback.
resolve_dir() { # <base> <raw target> -> prints an existing directory or nothing
  local t="$2"
  t="${t#\"}"; t="${t%\"}"; t="${t#\'}"; t="${t%\'}"
  [[ "$t" == "~" || "$t" == "~/"* ]] && t="$HOME${t#\~}"
  [[ "$t" == /* ]] || t="$1/$t"
  # A directory that is not inside a git work tree (a scoped `(cd /tmp && ls)`, say)
  # is not a push target: ignoring it keeps the payload cwd, so the check is not skipped.
  [[ -d "$t" ]] && git -C "$t" rev-parse --is-inside-work-tree >/dev/null 2>&1 && (cd "$t" && pwd -P)
}
cd_re=$'(^|[;&|(){}\n])[[:space:]]*cd[[:space:]]+'"$target_re"$'[[:space:]]*(&&|;|\n)'
[[ "$cmd" =~ $push_re ]]
push_at="${BASH_REMATCH[0]}"
# The regex ate the push's leading separator char; put it back so a trailing
# `&&` still reads as `&&` to cd_re.
before="${cmd%%"$push_at"*}${BASH_REMATCH[1]}"
while [[ "$before" =~ $cd_re ]]; do
  dir=$(resolve_dir "$tree" "${BASH_REMATCH[2]}") && [[ -n "$dir" ]] && tree="$dir"
  before="${before#*"${BASH_REMATCH[0]}"}"
done
c_re='git[[:space:]]+-C[[:space:]]+'"$target_re"'[[:space:]]+push([[:space:]]|$)'
if [[ "$cmd" =~ $c_re ]]; then
  dir=$(resolve_dir "$tree" "${BASH_REMATCH[1]}") && [[ -n "$dir" ]] && tree="$dir"
fi

repo_root=$(git -C "$tree" rev-parse --show-toplevel 2>/dev/null) || exit 0
[[ -n "$repo_root" ]] || exit 0
cd "$repo_root" || exit 0

# Baseline: the upstream branch, or origin/main for a new branch with none
# (workers push once with `-u`, so skipping there skipped the guard on the
# push it exists for; #9065). No baseline at all → nothing fair to compare.
base=$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || true)
if [[ -z "$base" ]]; then
  git rev-parse --verify --quiet origin/main >/dev/null 2>&1 || exit 0
  base="origin/main"
fi

# Cheap diff check: skip when no .ts/.tsx changes in the unpushed commits.
# Avoids a typecheck on docs-only or config-only branches.
if ! git diff --name-only "${base}...HEAD" 2>/dev/null | grep -qE '\.(ts|tsx)$'; then
  exit 0
fi

# A tree that never ran `pnpm install` cannot typecheck at all — a case that
# only became reachable once this hook looked at the right tree. Say so,
# rather than letting `pnpm -r typecheck` die with "tsc: not found" under a
# message that blames the types.
if [[ ! -d "$repo_root/node_modules" ]]; then
  cat >&2 <<EOF
BLOCK: node_modules missing at $repo_root — cannot typecheck this tree before push.
Run 'pnpm install --frozen-lockfile' and 'pnpm typecheck' first (gotchas.md #1
recurring CI failure), or set SKIP_PUSH_TYPECHECK=1 to bypass.
EOF
  exit 2
fi

echo "[pre-push-typecheck] typechecking packages changed since ${base} before push…" >&2
if ! pnpm exec turbo run typecheck "--filter=...[${base}]" >&2; then
  cat >&2 <<'EOF'

BLOCK: typecheck failed locally. CI would fail too.
Fix the type errors above before pushing, or set SKIP_PUSH_TYPECHECK=1
to bypass (only for genuinely-blocked situations — defeats the guard).
EOF
  exit 2
fi

exit 0
