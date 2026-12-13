# Gotchas lifecycle

How an entry in `.claude/rules/gotchas.md` and its `gotchas-*.md` siblings is added, pinned, proven stale and removed (#11907). The byte budget (`scripts/check-instruction-budget.mjs`) caps size; this page decides which entries leave. The Owner decides every removal; no script or agent deletes an entry.

## Add

- **Mechanism first.** A repo-side trap gets a deterministic check in the same PR as its entry, and the entry is then one line ending "pinned by `<file>`". Pick the cheapest that fits: an ESLint rule (`packages/config/eslint/base.js`), a test in `scripts/__tests__` or the package, a `scripts/check-*.mjs` wired into `repo-audit`, a `.claude/hooks/pre-bash-guard.sh` rule for shell traps, or a tsconfig or typecheck setting. Prose alone is allowed only when the cause is outside the repo (GitHub, DigitalOcean, Cloudflare, Auth0, zsh, `gh`) or needs human judgment; say which in the entry, as "no check: external" or "no check: judgment". An entry with neither a pin nor that reason is not ready to land.
- A trap earns an entry only if it recurs or costs a CI round-trip. Format: rule, reason in a clause, issue or PR link. Narratives go in the PR, `docs/fixes/<slug>/` or `.claude/reflections/`.
- Proposals come from `.claude/memory/` corrections or `/idea-to-prod:knowledge-base` harvest (`kb.py harvest <main checkout root> --days N`). Both are proposals; a human review lands the entry.
- Put it in the path-scoped sibling when one fits, not in always-loaded `gotchas.md`.

## Pin

A trap that a test, hook or lint rule now enforces no longer needs prose. Shrink the entry to one line ending "pinned by `<test file>`" (name the file, so the checker can see it exists), then drop it at the next review once the test has run green on `main`.

## Prove stale

An entry is a removal candidate when one of these holds. Each needs a human to confirm.

1. **Missing path:** it cites a file that no longer exists (`node scripts/check-gotcha-staleness.mjs`, kind `missing-path`).
2. **Pinned:** it says "pinned" and cites an existing test (kind `pinned-by-test`); shrink or drop it.
3. **Fixed root cause:** the issue or PR it cites closed with a fix that removes the trap. Check by hand; a closed issue alone is not proof, as most cited issues are closed fixes for traps that still bite.
4. **Not needed:** the agent gets the task right with the entry removed. Check by hand for now.

## Remove

Remove in a PR of its own, listing each entry removed and the proof (candidate kind, or the closing PR). Never fold removal into feature work. When a budget is hit, the PR must remove or demote an entry, not raise the ceiling.

## Cadence

Run `pnpm check:gotcha-staleness` (a manual root script, deliberately not a CI gate) when `/claude-md-improver` runs, or before compressing for budget. It only reports and always exits 0.

## Not built yet

A scheduled routine, per-entry date and pin metadata, a probation staging file for harvested entries, and the "remove the entry and re-run a sample task" check are not built. See #11907.
