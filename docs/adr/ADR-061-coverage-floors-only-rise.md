---
id: ADR-061
title: Coverage Floors Only Rise
status: active
date: 2026-12-13
---

# ADR-061: Coverage Floors Only Rise

Decides #12069. Splits steps 3-4 of #12031. Tracker #12009.

## Context

CI enforces the repo-wide coverage floor in `.coverage-thresholds.json` (global and per-package overrides) and the hospitality floor in `apps/hospitality/.coverage-thresholds.json`. Nothing stops a PR from editing those files: lowering a number, or deleting a package override, turns a red coverage step green without adding a test. Coverage then drifts down one reasonable-looking exception at a time.

## Decision

A coverage floor only rises.

- `scripts/check-coverage-ratchet.mjs` reads both threshold files from the working tree and from `origin/main` (`git show origin/main:<path>`) and fails when any numeric value decreased or a package override was removed.
- Raising a value, leaving it unchanged, and adding a package override all pass.
- Lowering or removing needs an entry in `scripts/coverage-ratchet-waivers.json`: `{ "path", "key", "value", "issue" }`. `key` is the dotted path (`global.lines`, `packages.agent-core.branches`); `value` is the new number, or `null` for a removed key. The `issue` links the reason. The waiver list is the allowlist: each entry is reviewed in its PR and the list only shrinks, because a waiver is deleted once the lowered floor is the new base.
- The check runs in `pnpm repo-audit` (`check-coverage-ratchet`) and as `pnpm check:coverage-ratchet`.
- A base without the file (a new threshold file) skips that file. A checkout with no `origin/main` ref skips the check and prints why.

Reading two threshold files from the base fetches two small blobs. `blobless-checkout-git-usage.test.mjs` forbids blob-reading git in repo-audit checks, so it carries one named exemption for this script.

## Rejected options

- **Per-file coverage gating** (a floor per source file): large config surface, churns on every refactor, and punishes moving code. The package and global floors already catch the aggregate.
- **An external coverage service** (Codecov status checks as the gate): `codecov/patch` stays advisory, and a required third-party status adds an outage and a token dependency to every merge. The floor lives in the repo and is checked in the repo.
- **A free-form "allow lowering" label or commit trailer**: invisible in review diffs and easy to leave on. A waiver file entry is a reviewed, greppable line.

## Consequences

- Lowering a floor is a visible, ticketed decision.
- The ratchet does not raise any floor; raising stays a separate, deliberate change.
- Link: [`scripts/check-coverage-ratchet.mjs`](../../scripts/check-coverage-ratchet.mjs).

## Enforcement

Test hygiene follows the same ratchet shape (#12072): [`scripts/check-test-hygiene.mjs`](../../scripts/check-test-hygiene.mjs), run by `pnpm repo-audit` and `pnpm check:test-hygiene`, fails a committed `.only(`, a `.skip(`/`.todo(` with no `#<issue>` on the same or previous line, and nonzero `retries` in a Playwright or vitest config. Existing hits are counted per rule and file in [`scripts/test-hygiene-allowlist.json`](../../scripts/test-hygiene-allowlist.json); a count above the record fails, and a stale (now lower) count fails until lowered, so the list only shrinks.
