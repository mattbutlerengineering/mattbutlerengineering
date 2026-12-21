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

- **Hooks read JSON on stdin, never `$CLAUDE_*` env** (#3631): pinned by `scripts/__tests__/hook-input.test.mjs`. Add PostToolUse Edit|Write steps in `.claude/hooks/post-edit.sh` (#9068).
- **`.claude/hooks/secret-scan.mjs` blocks Edit/Write (exit 2) on high-confidence secrets** (live Stripe keys, AWS key ids, JWTs, PEM headers); test keys, `.example`, `__tests__`/`fixtures`, `.md` allowlisted; fails CLOSED (exit 2, typed `BLOCK:`) on a malformed/empty payload, stdin error or timeout (#12831). Logic: `scripts/secret-scan.mjs`.
- **lint-staged passes generated files to ESLint as explicit args, bypassing config `ignores`**: pinned by `lint-staged-config.test.mjs`.
- Pre-commit runs `eslint --fix` (lint-staged) + `check-adr`. No `post-commit` or `post-checkout` hook (#6633).
- **Worktree subagent hooks run with `CLAUDE_PROJECT_DIR` = CWD = main checkout**: pinned by `hook-input.test.mjs`.
- **`run-related-tests.sh` silence = pass _or_ no sibling test** (#8518; pinned by `run-related-tests-hook.test.mjs`).
- **`check-changeset.sh` warns on rialto published source changes without a changeset** (CI rule: `check-rialto-changeset.mjs`). Advisory (#8519), fails open: no warning is not proof CI passes.
- **Security hooks fail CLOSED; convenience hooks fail open** (#12831): pinned by `secret-scan.test.mjs` and `hook-input.test.mjs`.
