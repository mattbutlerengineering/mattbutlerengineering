---
id: ADR-069
title: New Migrations Are Scanned for Locking Hazards in repo-audit
status: active
date: 2026-12-14
---

# ADR-069: New Migrations Are Scanned for Locking Hazards in repo-audit

Part 4/10b of tracker #12028 (#12080). The issue reserved this as "ADR-065"; ADR-065 through ADR-068 are already taken on main, so it takes the next gap-free id, which `check-adr` requires (same precedent as ADR-063 and ADR-064).

## Context

`check-destructive-migrations.js` catches data loss (`DROP`, `TRUNCATE`, `DELETE`). It does not catch statements that lose no data but take a long lock on a live table and stall every reader and writer behind it: a plain `CREATE INDEX`, `ADD COLUMN ... NOT NULL` with no default, `ALTER COLUMN ... TYPE` (a table rewrite), `ADD CONSTRAINT` that validates every row under lock, and `RENAME` (breaks code deployed against the old name). Review catches these only when the reviewer thinks to look.

## Decision

- **`scripts/check-migration-safety.mjs`**, registered in `REPO_AUDIT_CHECKS` next to `check-destructive-migrations`, scans migration SQL files **added** since the merge-base with `origin/main` and reports file, line and hazard name: `create-index`, `add-column-not-null`, `alter-column-type`, `add-constraint`, `rename`.
- **Intentional use** carries `-- UNSAFE-OK: <reason>` on the statement or the line above it. A marker with no reason is itself a finding (`unsafe-ok-without-reason`).
- **Same-file tables are exempt.** A table created in the same migration has no traffic to lock.
- **No allowlist.** Only new files are scanned, so existing migrations are never read and the ratchet is "new files only". Nothing to seed, nothing to burn down.
- **Fail closed.** Base resolution matches `check-destructive-migrations.js`: an unresolvable base exits 10 and is BLOCKED in repo-audit, never a pass. Zero new migrations is a printed pass.
- **Complementary to the migration-reviewer agent.** This is a mechanical regex floor; the agent still judges intent, table size and rollout order, and is not replaced. A PR that adds a migration still needs it.
- **Out of scope:** editing existing migrations, changing `check-destructive-migrations`.

## Consequences

A migration that would lock a hot table fails `pnpm repo-audit` with the line and hazard before review. The scan is statement-level regex, not a SQL parser, so it can miss an exotic form or over-flag a harmless one; the `UNSAFE-OK` marker with a reason is the escape hatch for the latter.

## Alternatives

- **squawk:** rejected for now. It is a stronger linter but a new binary dependency that would need an exact pin and a test (`gotchas.md` CI rule); the five hazards here are cheap to match directly. It stays a possible upgrade.
- **Rely on migration-reviewer alone:** rejected. Judgment is inconsistent for mechanical patterns; a script is consistent and free.
- **Scan all migrations with an allowlist:** rejected. It buys nothing over "new files only" and creates debt to maintain.

## Links

- Enforcing check: `scripts/check-migration-safety.mjs` (test: `scripts/__tests__/check-migration-safety.test.mjs`)
- Pattern followed: `scripts/check-destructive-migrations.js`, ADR-063
