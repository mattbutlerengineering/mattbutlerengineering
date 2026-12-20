#!/usr/bin/env bash
# SessionStart hook — hints (never acts) when a linked worktree needs
# `pnpm bootstrap:worktree`. Reads `cwd` from stdin JSON (falling back to
# $CLAUDE_PROJECT_DIR / git toplevel) so worktree-isolated subagents resolve
# their own linked worktree rather than the main checkout. Always exits 0.

set -uo pipefail

PROJECT_DIR="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"

payload=""
if [[ ! -t 0 ]]; then
  payload=$(cat 2>/dev/null || true)
fi

tree=""
if [[ -n "$payload" && -f "$PROJECT_DIR/.claude/hooks/hook-input.mjs" ]]; then
  tree=$(printf '%s' "$payload" | node "$PROJECT_DIR/.claude/hooks/hook-input.mjs" cwd 2>/dev/null || true)
fi

if [[ -n "$tree" && -d "$tree" ]]; then
  ROOT=$(git -C "$tree" rev-parse --show-toplevel 2>/dev/null || printf '%s' "$tree")
else
  ROOT="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}" || exit 0
fi

[[ -n "$ROOT" && -f "$ROOT/.git" ]] || exit 0
[[ -f "$ROOT/scripts/bootstrap-worktree.mjs" ]] || exit 0

OUT=$(cd "$ROOT" && node scripts/bootstrap-worktree.mjs --check 2>/dev/null) || exit 0
if [[ "$OUT" == *"pending"* ]]; then
  echo "worktree needs bootstrap — run: pnpm bootstrap:worktree"
fi

exit 0
