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

- **Each package's `typecheck` runs `tsc` over tests via a sibling `tsconfig.test.json`** (`extends ./tsconfig.json`, `noEmit`, explicit `"exclude": []` because `exclude` is inherited). Same-basename `foo.test.ts` + `foo.test.tsx`: tsc silently drops the `.tsx`. Pinned by `scripts/__tests__/typecheck-covers-tests.test.mjs` (#6158). New test location → also widen turbo `tasks.typecheck.inputs` (per-package `inputs` start with `$TURBO_EXTENDS$`; `turbo-task-inputs.test.mjs`) or a cached green replays. App `lint` covers `e2e/**` (`app-lint-covers-e2e.test.mjs`). JS tests still uncovered.
- **`.husky/pre-push` only runs `guard-direct-push-to-main.mjs`, conditional CLI build + `pnpm regen`, and `pnpm regen --check`**; antipattern ratchet and destructive-migration check are pre-commit + CI only (#9069). `.claude/hooks/pre-push-typecheck.sh` (via `.claude/settings.json`) typechecks changed packages before any `git push` Claude runs (bypass: `SKIP_PUSH_TYPECHECK=1` or `--no-verify`). Pushing outside Claude Code, run `pnpm typecheck` yourself; `CI Gate` gates either way.
- **`pnpm exec mbe` fails (`Command "mbe" not found`)**: bin never linked. Use `node tools/cli/dist/index.js <cmd>` or `pnpm --filter @mbe/cli start <cmd>`.
- **An exported `new Command(...)` nobody `.addCommand()`s is unreachable, yet its unit tests pass.** Guard: `scripts/check-orphaned-cli-commands.mjs` in `repo-audit`.
