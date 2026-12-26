#!/usr/bin/env bash
# Pre-bash safety guard: cheap checks before a Bash command runs, each
# targeting a recurring failure class in this monorepo (documented in
# .claude/rules/gotchas.md).
#
# Wired in via .claude/settings.json PreToolUse Bash matcher.
# Receives the hook payload as JSON on stdin; the about-to-execute command
# is read via hook-input.mjs (measured contract: scripts/hook-input.mjs).
#
#   Check 1 — Node-version drift (WARN via JSON, exit 0; #8519):
#     Repo pins Node 26 via .nvmrc. Worktree/agent shells that run on a
#     different Node major regenerate generated artifacts embedding a stale
#     generated-schemas enum → CI Integrity job fails after push (#2 recurring
#     failure). We warn — not block — before regen so the agent runs `nvm use`
#     (or `nvm use 26`) first.
#
#   Check 2 — worktree missing node_modules (BLOCK, exit 2):
#     `isolation: worktree` creates a bare checkout without node_modules, so
#     `pnpm test` / `vitest` dies with "command not found" (#1 recurring
#     failure). We block with the fix instead of letting it fail opaquely.
#     The tree checked is the payload's `cwd`: hooks run with CWD =
#     $CLAUDE_PROJECT_DIR = the main checkout even for a worktree-isolated
#     subagent, so checking the project dir (as this did until 2026-10-15)
#     let every bare worktree through.
#
#   Check 3 — inert git hooks (WARN, exit 0, #5766):
#     `core.hooksPath` (`.husky/_`) is created only by `pnpm install`'s
#     `prepare` script. A checkout that skipped it has every local gate
#     (pre-commit lint/check-adr, pre-push migration/antipattern/regen
#     checks) silently disabled — a git hook itself cannot report this,
#     since it would be exactly as inert. This runs through the Claude Code
#     harness instead, independent of core.hooksPath, so it fires whether or
#     not `pnpm install` has ever run. Warn only — see
#     scripts/check-hooks-active.mjs's header for why a hard block is wrong
#     here (it would break legitimate no-install flows).
#
#     `--hook-json`, not a plain stdout/stderr warning: Claude Code
#     (2.1.282) shows NEITHER stream to the user for a PreToolUse hook that
#     exits 0, so a plain warning would be invisible — the exact silent
#     failure #5766 exists to fix, one layer up. The script itself decides
#     whether to print (nothing when healthy, one line of JSON when inert).
#
#   Check 4 — PR budget (BLOCK, exit 2, #10188):
#     A non-draft PR adds a full CI run to the queue. While queued + running
#     PR CI runs reach the threshold, scripts/pr-budget.mjs blocks it and says
#     how to batch (commit to the open PR, or open a --draft). Drafts always
#     pass; PR_BUDGET_OVERRIDE=1 passes; a failed measurement passes.
#
#   Check 5 — oversized `cat` (BLOCK, exit 2, #10996):
#     An unpiped, unredirected `cat` of files over the byte limit puts them
#     whole into context. scripts/cat-output-guard.mjs blocks it and says to
#     Read a range instead. Whatever it cannot measure passes.
#
#   Check 6 — literal `@path` body (BLOCK, exit 2, #11456):
#     `gh issue|pr --body @file` and `gh api -f body=@file` post the string, not
#     the file. scripts/gh-body-guard.mjs blocks it and names `--body-file`.
#
#   Output: every warning (Check 1, Check 3) is collected and printed at the
#   end as ONE PreToolUse JSON object — a hook may print only one, and a
#   command like `pnpm regen && git commit` trips both checks (#8519).
#
# Skip mechanisms:
#   - $SKIP_BASH_GUARD=1 → bypass all checks entirely.
set -uo pipefail

[[ "${SKIP_BASH_GUARD:-}" == "1" ]] && exit 0

# Fast-path exit in pure bash when the payload matches none of Checks 1-6
# (avoids spawning Node on everyday commands like `git status`, `git diff`,
# `ls`, `grep`). Keep `\u` on the slow path so JSON unicode escapes still parse.
payload=$(cat)
case "$payload" in
  *regen*|*pack*|*graph*|*test*|*build*|*typecheck*|*commit*|*push*|*gh*|*cat*|*\\u*) ;;
  *) exit 0 ;;
esac

# Parse both `command` and `cwd` in a single Node invocation (NUL-delimited so
# multiline commands survive intact under bash 3.2 and 5.x).
cmd=""
tree=""
{ IFS= read -r -d '' cmd; IFS= read -r -d '' tree; } < <(
  printf '%s' "$payload" | node "$CLAUDE_PROJECT_DIR/.claude/hooks/hook-input.mjs" --nul command cwd
)
[ -n "$cmd" ] || exit 0

# Warnings for the model and user, joined by blank lines and emitted once at
# the end. A string, not an array: bash 3.2 (macOS) errors on expanding an
# empty array under `set -u`.
warnings=""
add_warning() { warnings="${warnings:+$warnings$'\n\n'}$1"; }

# ---------------------------------------------------------------------------
# Check 1: Node-version drift warning (before regen / pack — where drift enters)
# ---------------------------------------------------------------------------
case "$cmd" in
  *regen*|*" pack "*|*"pack ."*|*"generate:dep-graph"*|*"pnpm graph"*)
    nvmrc="${CLAUDE_PROJECT_DIR:-.}/.nvmrc"
    if [[ -f "$nvmrc" ]] && command -v node >/dev/null 2>&1; then
      want=$(tr -dc '0-9.' < "$nvmrc")
      have=$(node -v 2>/dev/null | sed 's/^v//')
      if [[ -n "$want" && -n "$have" && "${want%%.*}" != "${have%%.*}" ]]; then
        add_warning "⚠️  Node ${have%%.*} != .nvmrc ${want%%.*}. Run 'nvm use' before regen — a mismatched Node regenerates generated artifacts with a stale schema enum and CI Integrity fails (gotchas.md)."
      fi
    fi
    ;;
esac

# ---------------------------------------------------------------------------
# Check 2: block test/build when node_modules is absent (bare worktree)
# ---------------------------------------------------------------------------
# The substring match only avoids starting Node for unrelated commands;
# node-modules-guard.mjs decides whether the command runs one of these (#10970).
case "$cmd" in
  *test*|*build*|*typecheck*)
    # The tree the command runs in is the payload's `cwd`, NOT
    # $CLAUDE_PROJECT_DIR (the main checkout, whose node_modules exist — which
    # is why a bare worktree's `pnpm test` used to pass this check). The
    # project dir is only the fallback for a payload that names no usable cwd.
    root=""
    [[ -n "$tree" && -d "$tree" ]] && root=$(git -C "$tree" rev-parse --show-toplevel 2>/dev/null)
    [[ -n "$root" ]] || root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
    needs=0
    if [[ ! -d "$root/node_modules" ]]; then
      node "$CLAUDE_PROJECT_DIR/scripts/node-modules-guard.mjs" --command "$cmd"
      # Only 2 means "needs them"; a crashed or missing guard must not stop Bash.
      needs=$?
    fi
    if [[ $needs -eq 2 ]]; then
      cat >&2 <<EOF
BLOCK: node_modules missing at $root — this looks like a bare worktree checkout.
Run 'pnpm bootstrap:worktree' first (installs deps + builds missing workspace dist; gotchas.md #1 recurring CI failure).
Set SKIP_BASH_GUARD=1 to bypass if node_modules lives elsewhere.
EOF
      exit 2
    fi
    ;;
esac

# ---------------------------------------------------------------------------
# Check 3: warn when git hooks are inert (pnpm install never ran) before a
# commit or push — the moment a silently-skipped gate actually matters.
# ---------------------------------------------------------------------------
case "$cmd" in
  *"git commit"*|*"git push"*)
    if [[ -n "$tree" && -d "$tree" ]]; then
      hooks_json=$(node "$CLAUDE_PROJECT_DIR/scripts/check-hooks-active.mjs" --hook-json --cwd "$tree")
    else
      hooks_json=$(node "$CLAUDE_PROJECT_DIR/scripts/check-hooks-active.mjs" --hook-json)
    fi
    if [[ -n "$hooks_json" ]]; then
      hooks_msg=$(printf '%s' "$hooks_json" | node -e 'let d="";process.stdin.on("data",(c)=>(d+=c)).on("end",()=>{try{process.stdout.write(JSON.parse(d).hookSpecificOutput.additionalContext||"")}catch{}})')
      [[ -n "$hooks_msg" ]] && add_warning "$hooks_msg"
    fi
    ;;
esac

# ---------------------------------------------------------------------------
# Check 4: PR budget — block a non-draft PR while the CI queue is saturated
# ---------------------------------------------------------------------------
case "$cmd" in
  *"gh pr create"*|*"gh api"*pulls*)
    node "$CLAUDE_PROJECT_DIR/scripts/pr-budget.mjs" --command "$cmd" || exit 2
    ;;
esac

# ---------------------------------------------------------------------------
# Check 5: block a `cat` that would dump a large file into context
# ---------------------------------------------------------------------------
case "$cmd" in
  *"cat "*)
    node "$CLAUDE_PROJECT_DIR/scripts/cat-output-guard.mjs" --command "$cmd" --cwd "$tree"
    # Only 2 means "blocked"; a crashed or missing guard must not stop Bash.
    [[ $? -eq 2 ]] && exit 2
    ;;
esac

# ---------------------------------------------------------------------------
# Check 6: block a `gh` body that would post a literal "@path"
# ---------------------------------------------------------------------------
case "$cmd" in
  *gh*@*)
    node "$CLAUDE_PROJECT_DIR/scripts/gh-body-guard.mjs" --command "$cmd"
    # Only 2 means "blocked"; a crashed or missing guard must not stop Bash.
    [[ $? -eq 2 ]] && exit 2
    ;;
esac

# ---------------------------------------------------------------------------
# Emit: one PreToolUse JSON object — additionalContext reaches the model,
# systemMessage the user. Built with JSON.stringify, never hand-escaped.
# ---------------------------------------------------------------------------
if [[ -n "$warnings" ]]; then
  WARNINGS="$warnings" node -e 'const m=process.env.WARNINGS;process.stdout.write(JSON.stringify({systemMessage:m,hookSpecificOutput:{hookEventName:"PreToolUse",additionalContext:m}})+"\n")'
fi

exit 0
