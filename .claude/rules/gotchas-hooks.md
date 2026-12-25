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

- **Add PostToolUse Edit|Write steps in `.claude/hooks/post-edit.sh`** (#9068).
- **`.claude/hooks/secret-scan.mjs` blocks Edit/Write (exit 2) on high-confidence secrets** (live Stripe keys, AWS key ids, JWTs, PEM headers); test keys, `.example`, `__tests__`/`fixtures`, `.md` allowlisted; fails CLOSED (exit 2, typed `BLOCK:`) on a malformed/empty payload, stdin error or timeout (#12831). Logic: `scripts/secret-scan.mjs`.
- Pre-commit runs `eslint --fix` (lint-staged) + `check-adr`. No `post-commit` or `post-checkout` hook (#6633).
- **`check-changeset.sh` warns on rialto published source changes without a changeset** (CI rule: `check-rialto-changeset.mjs`). Advisory (#8519), fails open: no warning is not proof CI passes.
- **`.claude/hooks/pre-bash-guard.sh`** (PreToolUse `Bash`): warns on Node-version drift and inert git hooks (exit 0); **blocks (exit 2)** a non-draft PR while the CI queue is saturated (#10188), an oversized `cat` (#10996), a literal `@path` `gh` body (#11456), and test/build/typecheck when the `cwd` tree has no `node_modules` (#1 recurring failure) — see [gotchas.md § Build / pnpm / turbo](./gotchas.md#build--pnpm--turbo).
- **`.claude/hooks/gate-slot.mjs`** (PreToolUse `Bash`, advisory queue, fails open): queues a gate command (lint/typecheck/test/build) aimed at a `.claude/worktrees/<name>` tree until fewer than `GATE_SLOT_MAX` other worktrees run one; a parse/`ps` error or hitting `MAX_WAIT_MS` lets the command run anyway (#10082).
- **`.claude/hooks/verify-push-sha.sh`** (PostToolUse `Bash`, advisory): after a `git push`, compares local `HEAD` to `git ls-remote origin <branch>`; mismatch prints to stderr (visible to Claude) so a silently-failed push gets re-pushed instead of arming auto-merge on stale code. Never blocks — the push already ran.
- **`.claude/hooks/worktree-bootstrap-hint.sh`** (SessionStart, advisory, always exits 0): hints `pnpm bootstrap:worktree` when the session's linked worktree still needs it; never runs the install itself.
- **`.claude/hooks/check-instruction-budget.sh`** (dispatched from `post-edit.sh`, blocking exit 2 only on the exact repo-relative paths `CLAUDE.md`, `.claude/rules/gotchas.md` and `.claude/implement-queue.md`; nested `CLAUDE.md` files are exempt): thin wrapper around `scripts/check-instruction-budget.mjs`'s `BUDGET_BYTES`; fails open (exit 0) for every other file and on internal error.
- **`.claude/hooks/run-related-tests.sh`** (dispatched from `post-edit.sh`, advisory, 60 s cap, always exits 0): runs the edited source file's matching `*.test.ts`/`*.spec.ts` via vitest; a failure surfaces only as `hookSpecificOutput.additionalContext` JSON, never stderr. Skipped for worktree queue workers (`.claude/worktrees/`) unless `FORCE_POST_EDIT_TESTS=1`, and for `SKIP_POST_EDIT_TESTS=1`.
- **Drift check:** `scripts/check-hooks-documented.mjs` compares every `.claude/hooks/*` script wired in `.claude/settings.json` or dispatched from `post-edit.sh` against backtick-wrapped mentions across the instruction files; a newly wired hook with no doc update fails it (#13760).
