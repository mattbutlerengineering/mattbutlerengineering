---
paths:
  - ".claude/hooks/**"
  - ".claude/settings.json"
  - "scripts/hook-input.mjs"
  - "scripts/secret-scan.mjs"
  - "scripts/*hook*"
  - "scripts/__tests__/*hook*"
  - "lint-staged.config.js"
  - ".husky/**"
---

# Known gotchas: Claude Code hooks and pre-commit

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format.

- **Hooks get their input as JSON on stdin, never from `$CLAUDE_FILE_PATH`/`$CLAUDE_BASH_COMMAND`/`$CLAUDE_TOOL_INPUT`** (#3631): pinned by `scripts/__tests__/hook-input.test.mjs` (contract: `scripts/hook-input.mjs`). PostToolUse Edit|Write steps run from one dispatcher, `.claude/hooks/post-edit.sh` (#9068): add a step there, not a new settings entry.
- **`.claude/hooks/secret-scan.mjs` blocks Edit/Write (exit 2) on high-confidence secrets** (live Stripe keys, AWS key ids, JWTs, PEM headers); test keys, `.example`, `__tests__`/`fixtures`, `.md` allowlisted; fails CLOSED (exit 2, typed `BLOCK:`) on a malformed/empty payload, stdin error or timeout (#12831). Logic: `scripts/secret-scan.mjs`.
- **lint-staged passes generated files to ESLint as explicit args, bypassing config `ignores`**: pinned by `lint-staged-config.test.mjs`.
- Pre-commit runs `eslint --fix` (lint-staged) + `check-adr`. No `post-commit` or `post-checkout` hook (#6633).
- **Worktree-isolated subagent hooks run with `CLAUDE_PROJECT_DIR` = CWD = the MAIN checkout.** Tree resolution pinned by `hook-input.test.mjs`. Never read a worktree hook's silence as "nothing drifted".
- **`run-related-tests.sh` silence = pass _or_ no sibling test** (#8518; pinned by `run-related-tests-hook.test.mjs`).
- **`check-changeset.sh` warns on rialto published source changes without a changeset** (CI rule: `check-rialto-changeset.mjs`). Advisory (#8519), fails open: no warning is not proof CI passes.
- **Hook fail-open/closed split (#12831):** security hooks (`secret-scan.mjs`, the `settings.json` path guard via `hook-input.mjs --strict`) fail CLOSED on an unusable payload; convenience hooks (`pre-bash-guard.sh` cost/context checks, `post-edit.sh`, loggers) stay fail-open. A new security hook must be strict and tested with malformed, empty and field-less payloads. Pinned by `secret-scan.test.mjs` and `hook-input.test.mjs`.
