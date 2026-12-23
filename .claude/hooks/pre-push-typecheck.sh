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

# Skip on explicit env bypass before spawning Node.
[[ "${SKIP_PUSH_TYPECHECK:-}" == "1" ]] && exit 0

# Fast-path exit in pure bash when the payload cannot contain a `git push`
# (avoids spawning Node on 99% of Bash tool calls). Keep `\u` on the slow path
# so JSON unicode escapes still go through the real parser.
payload=$(cat)
case "$payload" in
  *push*|*\\u*) ;;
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

# Only intercept a push in COMMAND position — at the start of the command or
# right after a shell separator. The old test was a bare substring
# (`*"git push"*`), so any command whose TEXT mentioned a push (a heredoc, a
# comment, an echo) ran a 30-60s typecheck for nothing. Same heuristic as
# verify-push-sha.sh, erring toward firing: `(` is in the class so
# `x=$(git push ...)` still matches.
target_re='("[^"]+"|'"'"'[^'"'"']+'"'"'|[^[:space:];&|]+)'
push_re=$'(^|[;&|(){}\n])[[:space:]]*git([[:space:]]+-C[[:space:]]+'"$target_re"$')?[[:space:]]+push([[:space:]]|$)'
[[ "$cmd" =~ $push_re ]] || exit 0

# Skip on explicit --no-verify bypass in the command.
if [[ "$cmd" == *"--no-verify"* ]]; then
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

changed_files=$(git diff --name-only "${base}...HEAD" 2>/dev/null || true)
[ -n "$changed_files" ] || exit 0

# Skip duplicating the exact same lanes when `scripts/precheck.mjs` already
# passed them on this clean HEAD (either exact commit SHA or identical committed
# tree SHA from a pre-commit precheck run) + base commit. Any edit after
# precheck changes `HEAD^{tree}`, missing the stamp and running the full
# pre-push check below (fail closed).
git_dir=$(git rev-parse --path-format=absolute --git-dir 2>/dev/null || true)
if [[ -n "$git_dir" && -f "$git_dir/precheck-pass-sha" ]]; then
  if [[ -z "$(git status --porcelain 2>/dev/null)" ]]; then
    head_sha=$(git rev-parse HEAD 2>/dev/null || true)
    head_tree=$(git rev-parse 'HEAD^{tree}' 2>/dev/null || true)
    base_sha=$(git rev-parse "${base}" 2>/dev/null || true)
    if [[ -n "$head_sha" && -n "$base_sha" ]]; then
      if grep -qxF "${head_sha}|${base_sha}" "$git_dir/precheck-pass-sha" 2>/dev/null ||
         { [[ -n "$head_tree" ]] && grep -qxF "tree:${head_tree}|${base_sha}" "$git_dir/precheck-pass-sha" 2>/dev/null; }; then
        echo "[pre-push] already verified by precheck at ${head_sha:0:9} — skipping duplicate run" >&2
        exit 0
      fi
    fi
  fi
fi

needs_code_check=0
if printf '%s\n' "$changed_files" | grep -qE '\.(ts|tsx|js|jsx|mjs|cjs)$'; then
  needs_code_check=1
fi

needs_knip=0
if (( needs_code_check )) && [[ "${SKIP_PUSH_KNIP:-}" != "1" ]] && [[ -f "$repo_root/knip.jsonc" ]]; then
  needs_knip=1
fi

needs_repo_audit=0
if [[ -f "$repo_root/scripts/run-repo-audit.mjs" ]]; then
  needs_repo_audit=1
fi

needs_audit_manifest=0
if (( needs_repo_audit )) && [[ -f "$repo_root/scripts/__tests__/run-repo-audit.test.mjs" ]]; then
  needs_audit_manifest=1
fi

needs_pin_tests=0
if [[ "${SKIP_PUSH_PIN_TESTS:-}" != "1" ]] && [[ -f "$repo_root/scripts/select-targeted-pin-tests.mjs" ]]; then
  needs_pin_tests=1
fi

needs_api_mock_guard=0
if printf '%s\n' "$changed_files" | grep -qE '^(apps/hospitality/src/|apps/hospitality/e2e/api-mocks\.ts|packages/api-client/src/)' &&
   [[ -f "$repo_root/apps/hospitality/e2e/fixtures/api-mocks-staff-get-coverage.test.ts" ]]; then
  needs_api_mock_guard=1
fi

if (( needs_code_check == 0 && needs_knip == 0 && needs_repo_audit == 0 && needs_audit_manifest == 0 && needs_pin_tests == 0 && needs_api_mock_guard == 0 )); then
  exit 0
fi

# A tree that never ran `pnpm install` cannot lint, typecheck, or audit at all —
# a case that only became reachable once this hook looked at the right tree.
if [[ ! -d "$repo_root/node_modules" ]]; then
  cat >&2 <<EOF
BLOCK: node_modules missing at $repo_root — cannot run pre-push checks on this tree.
Run 'pnpm bootstrap:worktree' first (installs deps + builds missing workspace dist; gotchas.md #1 recurring CI failure), or set SKIP_PUSH_TYPECHECK=1 to bypass.
EOF
  exit 2
fi

echo "[pre-push] running affected CI mirror checks since ${base} in parallel…" >&2

code_pid=""
knip_pid=""
audit_pid=""
audit_manifest_pid=""
pins_pid=""
api_mock_pid=""

if (( needs_code_check )); then
  # Opt into tsgo locally when installed (CI static-checks stays on tsc during soak; #13295).
  # An explicit MBE_TYPECHECK_ENGINE (e.g. MBE_TYPECHECK_ENGINE=tsc) always wins.
  typecheck_engine="${MBE_TYPECHECK_ENGINE:-}"
  if [[ -z "$typecheck_engine" && ( -x "$repo_root/node_modules/.bin/tsgo" || -x "$repo_root/node_modules/@typescript/native-preview/bin/tsgo" ) ]]; then
    typecheck_engine="tsgo"
  fi
  if [[ -n "$typecheck_engine" ]]; then
    MBE_TYPECHECK_ENGINE="$typecheck_engine" pnpm exec turbo run typecheck lint --continue "--filter=...[${base}]" >&2 &
  else
    pnpm exec turbo run typecheck lint --continue "--filter=...[${base}]" >&2 &
  fi
  code_pid=$!
fi

if (( needs_knip )); then
  knip_node_opts="${NODE_OPTIONS:-}"
  if [[ "$knip_node_opts" != *"--max-old-space-size"* ]]; then
    knip_node_opts="${knip_node_opts:+${knip_node_opts} }--max-old-space-size=4096"
  fi
  NODE_OPTIONS="$knip_node_opts" pnpm check:knip >&2 &
  knip_pid=$!
fi

if (( needs_repo_audit )); then
  node "$repo_root/scripts/run-repo-audit.mjs" >&2 &
  audit_pid=$!
fi

if (( needs_audit_manifest )); then
  pnpm exec vitest run --config scripts/vitest.config.mjs scripts/__tests__/run-repo-audit.test.mjs >&2 &
  audit_manifest_pid=$!
fi

if (( needs_pin_tests )); then
  node "$repo_root/scripts/select-targeted-pin-tests.mjs" --base "${base}" --run >&2 &
  pins_pid=$!
fi

if (( needs_api_mock_guard )); then
  pnpm --dir apps/hospitality exec vitest run e2e/fixtures/api-mocks-staff-get-coverage.test.ts >&2 &
  api_mock_pid=$!
fi

failed_lanes=""
code_failed=0
if [[ -n "$code_pid" ]] && ! wait "$code_pid"; then
  code_failed=1
  failed_lanes="${failed_lanes:+$failed_lanes, }lint+typecheck"
fi
if [[ -n "$knip_pid" ]] && ! wait "$knip_pid"; then
  failed_lanes="${failed_lanes:+$failed_lanes, }knip"
fi
if [[ -n "$audit_pid" ]] && ! wait "$audit_pid"; then
  failed_lanes="${failed_lanes:+$failed_lanes, }repo-audit"
fi
if [[ -n "$audit_manifest_pid" ]] && ! wait "$audit_manifest_pid"; then
  failed_lanes="${failed_lanes:+$failed_lanes, }repo-audit-manifest"
fi
if [[ -n "$pins_pid" ]] && ! wait "$pins_pid"; then
  failed_lanes="${failed_lanes:+$failed_lanes, }targeted-pin-tests"
fi
if [[ -n "$api_mock_pid" ]] && ! wait "$api_mock_pid"; then
  failed_lanes="${failed_lanes:+$failed_lanes, }hospitality-api-mocks"
fi

if [[ -n "$failed_lanes" ]]; then
  if (( code_failed )); then
    echo "" >&2
    echo "BLOCK: typecheck failed locally (${failed_lanes}). CI would fail too." >&2
  else
    echo "" >&2
    echo "BLOCK: pre-push CI mirror failed (${failed_lanes}). CI would fail too." >&2
  fi
  cat >&2 <<'EOF'
Fix the errors above before pushing, or set SKIP_PUSH_TYPECHECK=1
to bypass (only for genuinely-blocked situations — defeats the guard).
EOF
  exit 2
fi

exit 0
