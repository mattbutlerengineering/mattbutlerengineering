---
paths:
  - ".claude/hooks/**"
  - ".claude/settings.json"
  - "scripts/hook-input.mjs"
  - "scripts/secret-scan.mjs"
  - "scripts/__tests__/*hook*"
  - "lint-staged.config.js"
  - ".husky/**"
---

# Known gotchas: Claude Code hooks and pre-commit

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **Hooks get their input as JSON on stdin, never from `$CLAUDE_FILE_PATH`/`$CLAUDE_BASH_COMMAND`/`$CLAUDE_TOOL_INPUT` (those don't exist; #3631).** Read the path with `FILE=$(node "$CLAUDE_PROJECT_DIR/.claude/hooks/hook-input.mjs"); [ -n "$FILE" ] || exit 0;`. All PostToolUse Edit|Write steps run from one dispatcher, `.claude/hooks/post-edit.sh` (#9068) — add a step there, not a new settings entry. **Never pass an unguarded variable to a formatter** — an empty arg means "everything" to prettier/eslint (once reformatted the whole repo). Contract: `scripts/hook-input.mjs`, pinned by `scripts/__tests__/hook-input.test.mjs`.
- **In a worktree-isolated subagent, hooks still run with `CLAUDE_PROJECT_DIR` = CWD = the MAIN checkout.** Bash hooks resolve the real tree via `hook-input.mjs cwd` + `git -C "$cwd" rev-parse --show-toplevel`; PostToolUse path hooks (`regen-dep-graph.sh`, `check-changeset.sh`) resolve the edited file's own tree via `git -C "$(dirname "$file_path")"`. Pinned by the worktree cases in `hook-input.test.mjs`. Never read a worktree hook's silence as "nothing drifted".
- **`.claude/hooks/secret-scan.mjs` blocks Edit/Write (exit 2) on high-confidence secrets** (live Stripe keys, AWS key ids, JWTs, PEM headers); test keys, `.example`, `__tests__`/`fixtures`, `.md` allowlisted; fails open on parse error. Logic: `scripts/secret-scan.mjs`.
- **lint-staged passes generated files to ESLint as explicit args, bypassing config `ignores`** — `lint-staged.config.js` filters `/generated/` paths first; keep it.
- **`run-related-tests.sh` reports a failing sibling test as `additionalContext`; silence = pass _or_ no sibling test** (#8518; pinned by `run-related-tests-hook.test.mjs`).
- **`check-changeset.sh` warns when rialto published source changes without a changeset in the diff** (same rule as CI's `check-rialto-changeset.mjs`). Advisory via `additionalContext` (#8519), fails open — a missing warning is not proof CI passes.
