---
id: ADR-064
title: Workflow Hygiene Is a Ratcheted repo-audit Check
status: active
date: 2026-12-14
---

# ADR-064: Workflow Hygiene Is a Ratcheted repo-audit Check

Split of #12032's workflow steps (#12083), part 8/10b of tracker #12009. The issue reserved this as "ADR-066"; renumbered to the next gap-free id at commit time because `check-adr` rejects a non-sequential id (same precedent as ADR-063). Siblings that reference it by another number need updating once it lands.

## Context

`.github/workflows/` holds 91 workflow files. `check-action-pins.mjs` already enforces SHA-pinned `uses:`, but three cheap, static authoring practices are unenforced, and each closes a real cost or risk:

- **A job without `timeout-minutes`.** GitHub's default is 360 minutes. A hung step bills six hours of paid runner time (Actions is paid here, #10188) and holds a concurrency slot.
- **A missing top-level `permissions:`, or `permissions: write-all`.** Without a block the `GITHUB_TOKEN` inherits the repository default, which can be broader than the workflow needs; `write-all` grants every scope to every step, including third-party actions.
- **A `pull_request`/`push` workflow with no `concurrency:` group.** Superseded pushes keep running to completion, spending minutes on a SHA nobody will merge.

## Decision

- **`scripts/check-workflow-hygiene.mjs`**, wired into `pnpm repo-audit` the same way `check-action-pins.mjs` is (`REPO_AUDIT_CHECKS` in `scripts/run-repo-audit.mjs`, shared `runCheck()` reporter), parses every workflow with the repo's existing `js-yaml` through `scripts/lib/workflow.mjs` and checks four rules: `job-timeout`, `permissions-missing`, `permissions-write-all` (workflow or job level), `concurrency-missing` (only for workflows triggered by `pull_request` or `push`; schedule-only and dispatch-only workflows are exempt). Reusable-workflow call jobs (`uses:`) are exempt from `job-timeout` because GitHub does not allow `timeout-minutes` on them.
- **Existing gaps are a ratchet allowlist**, `scripts/workflow-hygiene-allowlist.json`, keyed rule, then file, then identifier (the job id, or `workflow`). Same shape and semantics as `infrastructure/dockerfile-hygiene-allowlist.json` (ADR-063): a gap not in the list fails, and an entry matching no real gap also fails, so the list only shrinks. The allowlist is per rule and identifier, not per file, so a new gap in an already-listed file still fails.
- **`--write-allowlist`** regenerates the file from the current tree, used once to seed it.
- **Out of scope:** fixing any workflow (burn-down issues, one per 10 workflows, `tier:critical`), actionlint, and new dependencies.

## Consequences

A new workflow, or a new job in an existing one, that regresses any rule fails `pnpm repo-audit` immediately, naming file, job and rule. Burn-down of the seeded gaps is tracked separately and is not blocked here. The check reads `permissions` and `concurrency` at the workflow level only; a workflow that sets them solely per job is reported and must be allowlisted or moved up.

## zizmor as a `CI Gate` need (decision, #12421)

Revisited at the first burn-down pass (#12421): is zizmor still advisory, or
does it become a `CI Gate` need now that the allowlist is shorter?

**Not yet.** #12421 fixed every `artipacked` finding where the checkout's job
does not later push with the persisted credential (17 of 46 raw findings,
10 workflow files fully cleared), lowering `MAX_ZIZMOR_IGNORE_ENTRIES` from
90 to 80 (1 of those 11 entries, `visual-diff-ref-sweep.yml`, was restored on
review: its checkout step's job does a bare, unconditional `git push
--delete` that needs the persisted credential, #12444). That is real
progress, but the allowlist still carries 80 entries across all nine rules
(`self-repository` 24, `dangerous-triggers` 17,
`artipacked` 18, `excessive-permissions` 7, `template-injection` 7,
`adhoc-packages` 4, `bot-conditions` 1, `archived-uses` 1, `github-env` 1) —
not the "short" list this ADR's `actionlint` precedent (burned to zero,
#12411) reached before it could be considered for gating. Promoting zizmor
to `CI Gate` now would block every PR on findings nobody has reviewed yet,
each burn-down PR would need to touch `.github/zizmor.yml` and the pin test
in the same commit as its fix (true already, but currently without gate
pressure), and several remaining `artipacked` findings are deliberately
risk-accepted (a job's only post-checkout git operation is a bare `git push`
using the credential `actions/checkout` persisted — see
`rialto-web-e2e.yml`'s `publish-visual-diffs` job) rather than bugs to fix,
so a naive "allowlist must hit zero" gate would never close.

Third pass (#12421): the allowlist went from 80 to 63 entries
(`template-injection` and `excessive-permissions` are clear, `adhoc-packages`
is 2, `archived-uses` is gone). What remains is blocked for a reason per rule:

- `self-repository` (24): actionlint 1.7.12, itself a gate, rejects `$/` `uses:`.
- `artipacked` (18): each job pushes with the persisted checkout credential.
- `dangerous-triggers` (17): the privileged trigger is the workflow's design.
- `adhoc-packages` (2): `changelog.yml` and `ci.yml` install tools that are not in the lockfile.
- `bot-conditions` (1): `github.actor` also stops human pushes to a Dependabot PR
  from auto-merging; zizmor's `user.login` rewrite would drop that.
- `github-env` (1): `pulumi-up.yml` adds the pinned Pulumi CLI to `GITHUB_PATH`.

**Owner decision, 2026-12-18 (#12766, from #12421).** The 63 remaining
entries are permanent exceptions, and zizmor stays advisory; it is not a
`CI Gate` need. The reason per rule:

- `self-repository` (24): the finding is the `$/` `uses:` form, which
  actionlint, itself a gate, requires. Fixing it for zizmor would fail the gate.
- `artipacked` (18): each job pushes with the credential `actions/checkout`
  persisted. Removing the credential would break the push.
- `dangerous-triggers` (17): the privileged trigger is the workflow's design.
- `adhoc-packages` (2): the two jobs install tools that are not in the lockfile.
- `bot-conditions` (1): `github.actor` is deliberate; see above.
- `github-env` (1): `pulumi-up.yml` adds the pinned Pulumi CLI to `GITHUB_PATH`.

The cap pin test (`MAX_ZIZMOR_IGNORE_ENTRIES` in
`scripts/__tests__/workflow-lint-pin.test.mjs`) stays as is: the list may
shrink but never grow.

**Owner amendment, 2026-12-19 (#12819).** To stop billing two runner-minutes
per PR for ~18 s of total work (saving ~101 billed min/day / ~710
runner-min/week), `zizmor` is merged as steps into the single required
`actionlint` job of `.github/workflows/workflow-lint.yml`. A new,
un-allowlisted zizmor finding now fails the required `actionlint` check. The
63 permanent exceptions in `.github/zizmor.yml` remain allowlisted and
ratcheted, `--offline` prevents newly published advisories from turning
unrelated PRs red, and `!cancelled()` step guards ensure an `actionlint`
failure still runs the `zizmor` audit.

## Alternatives

- **actionlint:** rejected for this check. It validates syntax, expressions and shell, and has no rule for missing timeouts, missing `permissions:` or missing concurrency. It remains a possible complement.
- **A GitHub org/repo default timeout or permissions setting:** rejected. Repo defaults are not reviewed in a PR, do not cover timeouts at all, and cannot express a per-file ratchet.
- **A new YAML dependency (`yaml`):** rejected. `js-yaml` already parses workflows for `scripts/lib/workflow.mjs` and dozens of workflow tests; a second parser buys nothing.
- **Enforce with no allowlist (fix all gaps first):** rejected. It would block the check on editing dozens of workflows in one risky PR; the ratchet stops regressions now and burns the debt down incrementally.

## Links

- Enforcing check: `scripts/check-workflow-hygiene.mjs` (test: `scripts/__tests__/check-workflow-hygiene.test.mjs`)
- Ratchet allowlist: `scripts/workflow-hygiene-allowlist.json`
- Pattern followed: ADR-063, `scripts/check-action-pins.mjs`
- Also enforced by: actionlint 1.7.12 (#12089), pinned by version and sha256 in `.github/workflows/workflow-lint.yml`, run on every PR to `main` so it can be a required check (#12509); ignore list `.github/actionlint.yaml` burned down to zero (#12411; test: `scripts/__tests__/workflow-lint-pin.test.mjs`, fails if any entry returns)
- Also enforced by: zizmor 1.33.1 (#12412, #12819), pinned by version and sha256 inside the required `actionlint` job of `.github/workflows/workflow-lint.yml`, run `--offline` so new un-allowlisted findings fail `actionlint`; ratcheted allowlist `.github/zizmor.yml` of rule plus workflow-file entries (same test, fails if the list grows)
- Also enforced by: `scripts/check-adr-index.mjs` (test: `scripts/__tests__/check-adr-index.test.mjs`), the same ratchet applied to `docs/adr/README.md` against the ADR files; allowlist `scripts/adr-index-allowlist.json`
