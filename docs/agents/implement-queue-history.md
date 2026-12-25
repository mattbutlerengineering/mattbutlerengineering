# Implement-queue profile: history and reasons

Why the rules in [`.claude/implement-queue.md`](../../.claude/implement-queue.md)
exist. Nothing loads this by default, and nothing here is needed to run the
queue. The profile holds the rules (#11005). The full pre-split text is at
`git show 0264cde4f:.claude/implement-queue.md`.

## compose

- Without `filterActionableReady`, every `ready` issue body had to be opened by
  hand each cycle to find the ones that were not really ready (#10758).
- Same-zone PRs under strict `main` pay an N² `update-branch` and CI re-run tax
  (ADR-016). One worker and one PR per zone batch removes it (#10188).
- Strictness is probed each time because branch protection is repo state, not
  code. The probe fails closed.
- The shared registry paths are locked across zones because most PRs of a kind
  edit them (`scripts/issue-zone.mjs`).

## reconcile

Issues leak out of `ready` without closing: resolved with no PR, `has-pr`
outliving its PR, or filed with no state label (#8915).

## base-freshness

Measured 2026-09-20: the main checkout sat 368 commits behind `origin/main` with
a divergent local commit, and every worktree cut from it started there. An
`unrelated` base (#5296) makes `git merge` answer `refusing to merge unrelated
histories`.

## model and worker

One PR per issue saturated the CI queue (#10188). A bare `pnpm install` leaves
workspace `dist/` unbuilt, and the pre-bash guard blocks `pnpm exec vitest` until
bootstrap finishes. Stale generated artifacts are otherwise caught only at push.
A long merge train for one zone must not stall picking up fresh issues.

## ci-status

- PR #3968 opened with zero `pull_request` runs and sat `BLOCKED` with nothing
  red (#3969).
- On PR #4011, `gh pr merge --auto` was accepted with a dispatch-produced
  `CI Gate: success` on the head SHA, and the PR stayed `BLOCKED` (#4023).
  `ci.yml` now also publishes a commit status named `CI Gate` (#4046, closing
  #4025, `scripts/ci-gate-commit-status.mjs`, confirmed 2026-08-24).
- `gate-unattributed` was once masked by any unrelated check parked in `WAITING`,
  which never resolves. The classifier now ignores only that status when asking
  whether checks are still running; pinned with PR #4027's live shape (#4028).

## fast-path

- Precedence inside the command: dist untrusted or unloadable, empty diff, gate
  path, `needs-review` label, then `qualifiesForLowRiskFastPath(files)` and
  `reviewersForDiff(files)`.
- Both classifiers run from the built, gitignored `packages/agent-core/dist/`. A
  stale dist returns confident, narrower answers: on PR #3988 it returned no
  reviewers for a diff that needed `e2e-selector-drift-reviewer` (#3989). The
  command rebuilds once and otherwise fails closed.
- `isLowRiskPR` and `reviewersForDiff` can both fire on one diff. PR #4058, a
  pure dependency bump, matched `dependency-update-reviewer`; calling
  `isLowRiskPR` alone would have merged it unreviewed (#4063).
- Globs are not listed in the profile so doc and code cannot drift (#3887, #3916).

## verdict

The threshold of 7 matches the reviewer contract's "every criterion met, minor
nits only" band. The PR comment is the only review evidence that outlives the
session: the daily telemetry reconciler parses it for `review_coverage` (#9308).

## reviewers

- A mutating reviewer left a PR's changes staged in the main index, one commit
  from landing on an unrelated branch (#3917).
- This repo used to fail open on a reviewer error. A dispatch that died on host
  sleep let a real defect through (ADR-0087).
- Specialists catch what CI cannot, such as a drop-column migration paired with
  code that still reads the column.

## merge-command and tier hold

- `Bash(gh pr *)` in `.claude/settings.json` approves the plain call before the
  auto-mode classifier runs; a compound form can be denied (#6125).
- Matt's no-tier-hold policy dates to 2026-07-12, reaffirmed 2026-08-06, when a
  tier check in Phase 2 parked three review-gate-passed PRs and nothing merged.
  The unreviewed paths, `merge-queue.yml` (`isAutoMergeEligible` and the
  `enqueue-auto-merge` job, #3857/#13628), still block on tier. `docs/change-tiers.md`'s "T2+
  requires Matt's approval" is advisory for sessions that run the review gate.

## lock

The lock is keyed by a session id, not a PID: each call is a short-lived `node`
process. `heartbeat` keeps a long train from being reclaimed. A crash leaves the
lock for the 45-minute staleness reclaim.

## reap

- Successful worktrees are never auto-removed (#3950). The reaper refuses an open
  PR, a live process or recent activity, and needs merged-PR evidence, never git
  ancestry (#4122). Unregistered or out-of-tree worktrees are only reported.
- The daily GitHub backfill (#5921, `metrics-collectors.yml`) cannot recover
  tokens, tool uses, duration, model tier or verdict, so push the in-session row.
  Dedupe is by `pr_number`, and the in-session row wins.

## telemetry

Agent-tool workers never enter `@mbe/agent-core`, so `recordSpend` never sees
them. The `agentCost` sensor reads the telemetry row instead (#5885,
`queue-spend-attribution.test.mjs`). `review_coverage` counts only `pass` and
`flag`, so an `error` logged as `pass` hides a dead merge gate.

## feature-capacity reservation (#12305)

Why: queue priority and the drain ladder let `ci-fix` and audit chores starve
guest- and venue-facing features even on a green main. The rule lives only in
`docs/routines/mbe-feature-drain.md`; the queue profile's Priority line is
unchanged (its byte budget has no room, and no rule may be cut to fit).

Lead time ready(feature) to merged(feature) uses existing data only, no new
tooling: the `ready` label event on the issue (`gh api
repos/<owner>/<repo>/issues/<N>/events`) to the PR's `merged_at`. For issues the
queue claimed, `claimed_at` and `merged_at` in `.metrics-data/queue-telemetry.jsonl`
(`labels` includes `feature`) give the claim-to-merge part. Compare the median
over the 14 days before the rule landed with the 14 days after.
