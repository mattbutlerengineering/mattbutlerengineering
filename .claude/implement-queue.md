---
merge: auto
max_workers: 3
required_check: CI Gate
hold_labels: [needs-review]
priority: [security, feature, ci-fix, audit]
---

# Implement-queue profile — mattbutlerengineering

The `idea-to-prod` [`implement-queue`](https://github.com/mattbutlerengineering/skills/blob/main/skills/implement-queue/SKILL.md)
skill reads each section below as a **hook**. Why: [history](../docs/agents/implement-queue-history.md). `merge: auto` is the
Owner's standing consent (skills ADR-0087). Cloud routines and Actions (#6332)
clone the skills repo and follow `skills/implement-queue/SKILL.md` by path.

**Priority: Security > Features > CI fixes > Audit findings.** Security =
`fix(security):` titles and Dependabot-sourced `ci-fix`. Red main is
`preflight`'s job, not a tier; other `ci-fix` chores sort after features
(#8741). Within Features, hospitality guest/venue-facing (label
`area:hospitality`, `ux`, `accessibility`, or `apps/hospitality/**`) sorts
before rialto, gen, marketing, metrics ([PRODUCT.md](../PRODUCT.md)).

**Reservation (#12305):** main green and a user-facing `ready` feature or
feature PR exists (`area:hospitality`, `ux`, `accessibility`, guest/staff
routes): at least one batch MUST target it, displacing audit, then non-critical
`ci-fix`. Only red main and the Security tier above (incl. Dependabot `ci-fix`) preempt. Lead time:
[history](../docs/agents/implement-queue-history.md).

## preflight

```bash
gh run list --branch main --limit 5 --json status,conclusion,name,databaseId \
  | jq '[.[] | select(.conclusion == "failure")]'
```

Any entry = main is red: fixing it IS the iteration.

## transition

Move state labels (`ready`, `in-progress`, `has-pr`, `agent-failed`, `agent-skip`) only with `mbe issue transition <N> --to <state>`. No `mbe` on PATH: `pnpm build --filter @mbe/cli...`, then `node tools/cli/dist/index.js issue transition <N> --to <state>`.

## compose

1. **First (#10758):** `node scripts/filter-actionable-ready.mjs check` drops `tracking`, `deferred` and unmet-precondition issues; only `.actionable` goes on.
2. `selectZoneSpreadBatch` (`scripts/issue-zone.mjs`; ADR-023, ADR-027) takes priority-sorted, independence-filtered `{ number, title, labels, body }` and picks ≤3 lead issues, one per zone when main is strict. Probe strictness every iteration.
3. **Fill (#10188):** each lead takes up to 2 more same-zone `ready` issues. `security`, `tier:sensitive`, global-zone and open-`Depends on:` issues stay solo. When non-strict, the script still locks shared registry paths and workflow files to one batch (#10217).

```js
import { selectZoneSpreadBatch, fillZoneWorkerBatches } from "./scripts/issue-zone.mjs";
import { probeMainStrictness } from "./scripts/main-strictness.mjs";

const { strictMain } = probeMainStrictness();
const batch = selectZoneSpreadBatch(ready, { maxWorkers: 3, strictMain });
const workerBatches = fillZoneWorkerBatches(batch, ready, { maxPerWorker: 3 });
```

Zones come only from `scripts/zone-vocabulary.mjs`.

## reconcile

Phase 0 (#8915); report the counts:

```bash
node scripts/reconcile-issue-states.mjs check
node scripts/reconcile-issue-states.mjs check --apply   # unmerged -> ready only
```

A merged-PR `has-pr` issue is for a human or reviewer.

## promote

Phase 1, batch short: read the reconciler's `stateless` issues and `transition` at most `max_workers` well-specified, still-open-worthy ones to `ready`. Never promote `feature-proposal`, `tracking` or `ideation-batch`. Close already-resolved ones with an evidence comment.

## base-freshness

Before dispatching (worktrees are cut from this checkout):

```bash
node scripts/worktree-base-freshness.mjs check
# exit 1 -> "unrelated" | "stale" | "unknown", all fail closed
```

On exit 1: `git fetch origin && git reset --hard origin/main`. Never soften `unrelated` (#5296, `gh pr update-branch` can't repair it) into `stale`, or treat unknown as usable.

## model

```bash
mbe check-model --issue <N>   # tier on stdout
```

Honors `model:` in the issue's ```yaml agent block, else `model-router.ts`.

**Dispatch one worker per zone batch** (#10188): each group of up to 3 issues from the same zone goes to ONE worker, which opens ONE PR closing all. Claim all of `workerBatches`; never bundle across zones, or a `security`/`tier:sensitive` issue with anything. Batch tier = highest among its issues. Send all workers **in a single message**; `model:` takes the tier (`opus`/`sonnet`/`haiku`), not a model ID; omit it if `check-model` fails (`sonnet` default).

`mbe agent run`: `haiku`/`sonnet` use `--adapter auto`, `opus` pins `--adapter claude`.

## worker

`subagent_type: "implement-queue-worker"` (`.claude/agents/implement-queue-worker.md`), `isolation: "worktree"`, `model:` per `model`. Dispatch while fewer than 3 are active; never wait on the merge-train lock.

Each prompt MUST include:

1. Every batch issue (number, title, full body), in implementation order.
2. **First step: `node scripts/worktree-base-freshness.mjs check`, then `pnpm bootstrap:worktree`** (not `pnpm install`).
3. TDD per vertical slice: failing test first.
4. `pnpm lint`, `pnpm typecheck` (mandatory), `pnpm test` on affected packages; before first push `pnpm build --filter @mbe/cli...` and `pnpm regen`, staging artifacts by path.
5. Push, open one PR with a `Closes #<N>` line per issue, **verify base is `main`**. Do NOT merge.
6. > Never introduce hardcoded secrets, SQL injection, XSS, or other OWASP Top 10 vulnerabilities. Never commit `.env` files, credentials, or tokens. Parameterized queries only. Validate external data at boundaries. If you discover an existing vulnerability, stop feature work and fix it first.

**As each agent finishes**, label every batch issue (except ones it reports dropped, already `ready`):

- PR created, gates green: `mbe issue transition <N> --to has-pr`
- Partial work (draft PR): `gh issue edit <N> --add-label "needs-review" --remove-label "in-progress"`
- No usable changes: `mbe issue transition <N> --to agent-failed`
- Second failure on same issue: `gh issue edit <N> --add-label "stealable"`

## ci-status

Only `state` decides; `--watch` looks clean even when CI never ran (#3969).

```bash
gh pr checks <N> --watch
node scripts/ci-gate-status.mjs check --pr <N>   # → {state, reason}
```

- `green` → `fast-path`.
- `failed` → fix (or `agent-failed` if unfixable now); do not enqueue.
- `pending` → keep polling; do not enqueue.
- `gate-missing` → **never enqueue**: `gh workflow run ci.yml --ref <branch>`, re-poll.
- `gate-unattributed` → **never enqueue, do NOT re-dispatch**: `CI Gate` ran outside `statusCheckRollup` (#4023). Read head-SHA commit statuses (#4025), then escalate.
- `unknown` → **never enqueue, do NOT re-dispatch**: check-runs fetch failed (#6290). Re-poll; escalate if it persists.

## fast-path

`needs-review` holds; `tier:*` does not ([No tier hold](#no-tier-hold)).

```bash
node scripts/fast-path-decision.mjs check --pr <N>
# → {fastPath, reviewers, holdForHuman, reason}
```

Exit 2 = usage; 1 = PR fetch failed, **not** a decision (retry or hold). Branch on the JSON once per PR; never re-derive it (#4063). It checks dist freshness itself.

- `fastPath: true` → skip review; enqueue pinned to the head decided on (`gh pr view <N> --json headRefOid`). Guard as its own Bash call; on exit 1 do not merge:

  ```bash
  node scripts/merge-guard.mjs check --pr <N> --sha <headRefOid>
  gh pr merge <N> --auto --squash --delete-branch --match-head-commit <headRefOid>
  ```

- `holdForHuman: true` → gate-path file (ADRs, design docs, PRDs, architecture docs): review, then hold for a human merge (ADR-0087).
- else → `reviewers`: the universal reviewer plus every name in `reviewers`.

## verdict

Owner's standing consent (2026-11-12): every PR passing this gate may merge under `merge: auto`. Runs on the universal reviewer's `score` (one quoted argument, validated bare number 0-10); act on the exit code only (ADR-0123). Threshold lives only here.

```bash
score="$1"
if [ "$#" -ne 1 ]; then echo "reviewer-verdict: error (wrong argument count)"; exit 2; fi
if awk -v s="$score" 'BEGIN { exit !(s >= 7) }'; then
  echo "reviewer-verdict: pass (score $score, threshold 7)"; exit 0
else
  echo "reviewer-verdict: flag (score $score, threshold 7)"; exit 1
fi
```

**Comment on every reviewed PR before merging** (#9308), first line the output plus the head: `reviewer-verdict: <pass|flag> (score <N>, threshold 7) at <head SHA>`.

## reviewers

`ReviewInput` comes from `gh pr diff <N>` (diff) and `gh pr diff <N> --name-only` (changedFiles). **Truncate** `diff` over 40,000 chars to that plus `\n\n... (diff truncated)`, and `verificationOutput` over 10,000 plus `\n... (truncated)` (exact markers `.claude/agents/reviewer.md` expects).

**Wrap every reviewer dispatch, specialists too** (read-only in main; code runs in the worker's worktree):

```bash
BEFORE=$(git status --porcelain)
# dispatch, await verdict
AFTER=$(git status --porcelain)
[ "$BEFORE" = "$AFTER" ] || echo "MISMATCH — reviewer mutated the main checkout"
```

A mismatch is a **failed review**, whatever the verdict (#3917): inspect before discarding (it may overlap other work), restore `BEFORE`, re-dispatch.

Dispatch `subagent_type: "reviewer"`, `isolation: "none"`, model `haiku` (`sonnet` if security-sensitive), budget `$0.05`. Prompt MUST include the full [Reviewer Contract](../docs/agents/reviewer-contract.md) and `ReviewInput` (diff, verification output, task description, acceptance criteria, changed files, commit message).

**On timeout/error:** record `reviewer_verdict: "error"`, re-dispatch once; a second error **holds the PR for a human, do not enqueue**.

**Specialists:** dispatch each name in `fast-path`'s `reviewers` (never call `reviewersForDiff` by hand). **A `block` verdict holds the PR.**

## merge-command

All pass + green CI: enqueue unless `holdForHuman`:

```bash
node scripts/merge-guard.mjs check --pr <N> --sha <headRefOid>
gh pr merge <N> --auto --squash --delete-branch --match-head-commit <headRefOid>
```

**Post the § verdict comment, then guard, as its own Bash call (#10168, #11232):** exit 1 means `CI Gate` is not green on head, no `tier:*` label ([no tier hold](#no-tier-hold)), or an unreviewed non-fast-path agent PR. Do not merge; report `held — merge-guard: <reason>`.

`<headRefOid>` is the SHA the review passed (read before dispatching reviewers). If GitHub refuses a moved head, re-review; never drop the flag.

The merge line is the whole Bash call (no `cd`, `&&`, `;`, `|`, subshell, assignment), or the classifier may deny it. Cloud routines (403 on `gh pr merge`) use the REST form in `docs/routines/mbe-feature-drain.md`.
**If the plain call is still denied** (`[Merge Without Review]`, #6125; check it matched exactly): no retry by any tool this session. Comment the verdict, record "reviewed, green, awaiting human merge", keep reviewing the rest ([gotchas](rules/gotchas.md#claude-code-remote--cloud-sessions)).

**On `"flag"` verdict or specialist `block`:** one retry (new worker, same branch, `--no-pr`); if it flags again, label every linked issue `needs-review` and **do not enqueue**.

**After `needs-review`:** a human or new session fixes from the PR comment, pushes, re-reviews, then § merge-command.

### No tier hold

<a id="no-tier-hold"></a>

**`tier:standard` / `tier:sensitive` / `tier:critical` do NOT block an implement-queue merge** (Matt's policy): the review gate ran. Unreviewed `merge-queue.yml` (`isAutoMergeEligible`) and `auto-merge.yml` still block on tier. Do not reintroduce a tier check into Phase 2 (it deadlocked the queue). Holds: `flag`/`block` verdict, reviewer errored twice, gate-path file, `needs-review`, red CI Gate.

## update-branch

`gh pr update-branch <N>`, **unless `package.json` changed on either side** (lockfile desync): then rebase locally, `pnpm install --lockfile-only`, commit, push. If CI then fails: one small fix in the main session, or file `ci-fix` and label the original `agent-failed`; counts toward the circuit breaker.

## lock

**At most one update-branch per zone across all sessions** (Phase 3).

Owner: `$CLAUDE_CODE_SESSION_ID`, else ONE `SESSION_ID=$(uuidgen)` reused. Zone: `zoneForPaths(<changed files>)`; `null` takes the global lock (omit `--zone`).

```bash
OWNER="${CLAUDE_CODE_SESSION_ID:-$SESSION_ID}"   # one id per session, never per call
node scripts/merge-train-lock.mjs acquire --zone "$ZONE" --owner "$OWNER"
```

Exit: `0` ok, `1` refused, `2` usage. On `1`, no `update-branch` in that zone (monitor only). On `0`, `heartbeat` at the **start of each PR iteration**, `release` when the train ends (completion, circuit-break, abort); same arguments:

```bash
node scripts/merge-train-lock.mjs heartbeat --zone "$ZONE" --owner "$OWNER"
node scripts/merge-train-lock.mjs release --zone "$ZONE" --owner "$OWNER"
```

## reap

- **Release every lock you acquired** before looping or stopping.
- After Phase 3: `DRY_RUN=false node scripts/reap-worktrees.mjs`. Sweep unmerged ones by hand.
- `ready` issues and budget left → Phase 0.
- **Circuit breaker:** 3 consecutive failures (agents or merge-train CI) → release locks, stop, report.
- **Persist telemetry** (`metrics-data` branch at `.metrics-data/`): `node scripts/metrics-data.mjs pull` before the first append if missing; `node scripts/metrics-data.mjs push -m "chore(metrics): queue telemetry <YYYY-MM-DD>"` before stopping (direct push, no PR).
- Report issues claimed, PRs created and merged, failures.

Recurring: `/loop 30m /idea-to-prod:implement-queue`.

## telemetry

After each worker, append one row **per batch issue** (#10188) to `.metrics-data/queue-telemetry.jsonl` (`scripts/queue-telemetry-store.mjs`). `subagent_tokens`, `cost_usd`, `tool_uses` go on the first row only (`0`/`null` after).

```js
import { appendTelemetryRow } from "./scripts/queue-telemetry-store.mjs";

appendTelemetryRow({
  issue_number: 2747, // required
  labels: ["feature", "ready"],
  model_tier: "sonnet", // haiku | sonnet | opus
  subagent_tokens: usage.totalTokens, // from worker completion <usage>
  tool_uses: usage.toolUses ?? 0,
  duration_ms: Date.now() - claimedAt,
  pr_number: prNumber ?? null,
  merged: null,
  ci_first_pass: null,
  rework_cycles: null,
  reviewer_verdict: verdict, // "pass" | "flag" | "skipped" | "error"
  claimed_at: claimedAtIso,
  merged_at: null,
  cost_usd: usage.costUsd ?? null,
});
```

- Schema fields only (unknown keys throw). Idempotent per `(issue_number, pr_number)`.
- `reviewer_verdict`: `skipped` = fast path, `error` = could not run. **Never record a fail-open as `pass`.**
- `reconcile-queue-telemetry.mjs` fills nulls.
- **This row is the worker's spend record (#5885):** always pass `<usage>` tokens, never also call `recordSpend`, never estimate `cost_usd` (leave `null`).

## Labels

`stealable` is applied raw. `/ci-monitor`, `/site-audit`, `/sentry-triage`, `/decompose` file `ci-fix`, `audit`, `feature` issues.
