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

- **JS tests are not covered by package `typecheck`** (#6158): widen turbo `inputs` via `$TURBO_EXTENDS$` when adding test configs.
- **`.husky/pre-push` runs `guard-direct-push-to-main.mjs`, `check-union-merge-format.mjs`, conditional CLI build + `pnpm regen --check`** (#9069). `.claude/hooks/pre-push-typecheck.sh` guards Claude pushes; outside Claude Code, run `pnpm typecheck`.
- **`pnpm exec mbe` fails (`Command "mbe" not found`)**: bin never linked. Use `node tools/cli/dist/index.js <cmd>` or `pnpm --filter @mbe/cli start <cmd>`.
- **Orphaned CLI commands** (exported `new Command(...)` never `.addCommand()`ed): pinned by `scripts/check-orphaned-cli-commands.mjs` in `repo-audit`.
