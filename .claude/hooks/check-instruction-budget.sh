#!/usr/bin/env bash
# PostToolUse hook: block at edit time when CLAUDE.md or
# .claude/rules/gotchas.md goes over its byte budget.
#
# Thin wrapper only. The rule lives in scripts/instruction-budget-hook.mjs,
# which reuses scripts/check-instruction-budget.mjs's BUDGET_BYTES so the
# two cannot drift apart. Previously this budget was enforced only in CI's
# docs-only lane (#8396): an agent appended a bullet, pushed, and learned
# about the overflow a CI round later, then compressed by hand under time
# pressure (#8392, #8393, #8397, #8399, #8400).
#
# Blocking: exits 2 (printing file/size/limit to stderr) when the edited
# file is over budget. Fails open (exit 0) for every other file and on any
# internal error (missing root, unreadable file, broken import) so this can
# never deadlock an edit unrelated to the two budgeted files.
#
# Silent and fast on every other file means no node spawn for them, not just
# an exit 0 that node happens to print — this runs on EVERY Edit|Write. A
# cheap basename match rules out the overwhelming majority of edits before
# any subprocess at all; only a file actually named CLAUDE.md or gotchas.md
# pays for a git call to resolve the repo root, and only an exact match on
# root CLAUDE.md or .claude/rules/gotchas.md — never one of the repo's 20+
# nested per-package CLAUDE.md files — pays for the node spawn.
set -uo pipefail

file_path="${1:-}"
[[ -z "$file_path" ]] && exit 0

case "$file_path" in
  */CLAUDE.md | CLAUDE.md | */gotchas.md | gotchas.md | */implement-queue.md | implement-queue.md) ;;
  *) exit 0 ;;
esac

# The tree to ask about is the one the edited file lives in, NOT
# $CLAUDE_PROJECT_DIR: hooks run with that set to the MAIN checkout even for a
# worktree-isolated subagent (see gotchas.md). See check-changeset.sh for the
# same resolution and why the `cd` is load-bearing.
root=$(git -C "$(dirname "$file_path")" rev-parse --show-toplevel 2>/dev/null)
if [[ -z "$root" || ! -d "$root" ]]; then
  root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
fi
[[ -z "$root" ]] && exit 0

# git prints a physical root (/private/var/... on macOS), while the edited
# path may run through a symlink (/var/...). Compare physical paths, or the
# strip below misses and the budget check is skipped (#9850).
root=$(cd "$root" 2>/dev/null && pwd -P) || exit 0
file_dir=$(cd "$(dirname "$file_path")" 2>/dev/null && pwd -P) || exit 0
physical_path="$file_dir/$(basename "$file_path")"

# Exact repo-relative match, not a basename match: a nested CLAUDE.md
# (packages/rialto/CLAUDE.md, services/agent/CLAUDE.md, ...) is not budgeted
# and must not reach node either.
relative="${physical_path#"$root"/}"
case "$relative" in
  CLAUDE.md | .claude/rules/gotchas.md | .claude/implement-queue.md) ;;
  *) exit 0 ;;
esac

[[ -f "$root/scripts/instruction-budget-hook.mjs" ]] || exit 0
cd "$root" || exit 0

message=$(node "$root/scripts/instruction-budget-hook.mjs" "$physical_path" 2>/dev/null)
code=$?
[[ -n "$message" ]] && printf '%s\n' "$message" >&2

exit "$code"
