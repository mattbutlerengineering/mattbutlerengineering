---
paths:
  - "**/tsconfig*.json"
  - "turbo.json"
  - "tools/cli/**"
  - ".husky/**"
  - ".claude/hooks/pre-push-typecheck.sh"
  - "scripts/__tests__/typecheck-covers-tests.test.mjs"
  - "**/vitest.config.*"
---

# Known gotchas: typecheck, pre-push and CLI build

> Moved verbatim from `gotchas.md` to load only when matching files are read. Same entry format. The one-line rules (Vitest does not typecheck; run `pnpm typecheck`; run `pnpm` from a package dir) stay in `gotchas.md`.

- **Each package's `typecheck` must cover its tests** (#6158): pinned by `scripts/__tests__/typecheck-covers-tests.test.mjs`. New test location → also widen turbo `tasks.typecheck.inputs` (per-package `inputs` start with `$TURBO_EXTENDS$`; `turbo-task-inputs.test.mjs`) or a cached green replays. App `lint` covers `e2e/**` (`app-lint-covers-e2e.test.mjs`). JS tests still uncovered.
- **`.husky/pre-push` only runs `guard-direct-push-to-main.mjs`, `check-union-merge-format.mjs`, conditional CLI build + `pnpm regen`, and `pnpm regen --check`**; antipattern ratchet and destructive-migration check are pre-commit + CI only (#9069). A `merge=union` path is the one thing lint-staged never formats — git skips `pre-commit` for an automatic merge commit, and `pre-merge-commit` cannot repair it (git discards index changes that hook makes) — pinned by `scripts/__tests__/union-merge-format.test.mjs`. `.claude/hooks/pre-push-typecheck.sh` (via `.claude/settings.json`) typechecks changed packages before any `git push` Claude runs (bypass: `SKIP_PUSH_TYPECHECK=1` or `--no-verify`). Pushing outside Claude Code, run `pnpm typecheck` yourself; `CI Gate` gates either way.
- **`pnpm exec mbe` fails (`Command "mbe" not found`)**: bin never linked. Use `node tools/cli/dist/index.js <cmd>` or `pnpm --filter @mbe/cli start <cmd>`.
- **Orphaned CLI commands** (exported `new Command(...)` never `.addCommand()`ed): pinned by `scripts/check-orphaned-cli-commands.mjs` in `repo-audit`.
