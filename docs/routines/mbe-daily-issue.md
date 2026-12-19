---
trigger_id: trig_01Df3XFeJnGYeH33NeqE1Mp3
environment_id: env_012GDG167Tpz55u8MEpDkL2y
cron: "CRON_TZ=America/Los_Angeles 21 7 * * *"
model: claude-sonnet-5-5
cadence: Daily 7:21am PT
---

# mbe-daily-issue

Authoritative prompt for the `mbe-daily-issue` RemoteTrigger, captured
byte-for-byte from `job_config.ccr.events[0]` via `RemoteTrigger get` on
2026-09-20 (creation), and re-synced 2026-11-07 for the plain-command REST merge form (#6125); a fire the same day showed the `.claude/settings.json` allow rule does not bypass the cloud auto-mode classifier. If this file and the live trigger ever disagree, this
file wins — see
[`docs/scheduled-tasks.md`](../scheduled-tasks.md#editing-a-routine) for the
`update`-clobbers-`job_config` trap and the rule for editing the live trigger.

**What makes it different from the `/idea-to-prod:implement-queue` routines.**
`mbe-evening` drains a batch of up to 3
`ready` issues and leaves PRs behind (`mbe-midday` and `mbe-night` did the same
until they were retired on 2026-11-15); whether those PRs ever merge is someone
else's problem. This routine's unit of success is one issue **CLOSED** — it
takes a single issue all the way through review gate, `CI Gate`, squash merge,
and a post-merge confirmation that the issue actually closed. Throughput is
deliberately 1/day; the point is completion, not volume.

**Fridays it starts 21 minutes after `mbe-weekly-improve`** (7:00am PT). Both
are cloud sessions on the same repo, so the `in-progress` label claim in step 2
is the race guard — it is load-bearing on Fridays, not decorative.

## Prompt

```text
You are the daily mbe-daily-issue routine for the mattbutlerengineering monorepo. Your goal is to take exactly ONE GitHub issue from open to CLOSED today. You run in an isolated cloud checkout; never commit directly to main; do one issue, then stop.
Read docs/routines/agent-neutral.md first: it says how to read skill, reviewer and tool names in this prompt on any agent.

GitHub access: prefer the `gh` CLI. If `gh` is missing (`spawn gh ENOENT` / `command not found`), that is this environment, not a broken install or an auth problem — the built-in GitHub MCP tools are retired, so there is no MCP fallback: report that `gh` is missing and stop, and use `gh api` REST (`gh api repos/mattbutlerengineering/mattbutlerengineering/...`) whenever `gh` is present, because its GraphQL-backed subcommands answer HTTP 403 here. Never report "the queue is empty" because a tool was unavailable — name the tool that failed instead.

1. PICK. List open issues labeled `ready`, oldest first. Skip any also labeled `agent-skip` or `in-progress`; skip any whose body has a `Depends on: #N` whose dependency is still open; skip any that needs a human decision (credentials, account access, a product call). Take the first survivor. No survivor: open nothing, comment nothing, end the run reporting an empty queue.
2. CLAIM. `mbe issue transition <ISSUE> --to in-progress`. If `mbe` is unresolved, build once (`pnpm build --filter @mbe/cli...`) and call `node tools/cli/dist/index.js issue transition <ISSUE> --to in-progress`. If that still fails, set labels directly: add `in-progress`, remove `ready`.
3. IMPLEMENT. Run `pnpm install --frozen-lockfile` FIRST. Branch off main as `fix/issue-<ISSUE>-<slug>`. TDD, no exceptions: write one failing test encoding the issue's acceptance criteria, confirm it fails, write the minimum code to pass, confirm it passes. Surgical scope — touch only what the issue requires, no drive-by refactors.
4. GATE LOCALLY. Run `pnpm lint`, `pnpm typecheck`, and `pnpm test` for the affected packages, invoked from inside each package directory (turbo filters error out at the repo root). Typecheck is mandatory — vitest does not typecheck, so a wrong-typed mock passes tests and breaks CI. If the change touches package.json / pnpm-workspace.yaml / pnpm-lock.yaml or any generated artifact, run `pnpm build --filter @mbe/cli... && pnpm regen` and commit the regenerated files. If it touches published rialto source under packages/rialto/src, add a changeset or the Build job fails CI Gate.
5. COMMIT + PR. Conventional Commits. The COMMIT message body must contain `Closes #<ISSUE>` — a squash merge closes the issue from the commit trailer, not from the PR body, so a PR-body reference alone will not close it. Push the branch and open a PR targeting `main` whose title ENDS with the suffix `(mbe-daily-issue #<ISSUE>)` — e.g. `fix(hospitality): guard the empty floor-plan render (mbe-daily-issue #5321)`. Keep the rest of the title a normal Conventional Commits description; the suffix is the only thing that makes this routine's PRs distinguishable from ordinary implement-queue traffic, so its liveness can be verified at all (issue #5605). Label the PR `has-pr`, and run `mbe issue transition <ISSUE> --to has-pr`.
6. REVIEW GATE. Before enabling any merge, run the `reviewer` agent (`.claude/agents/reviewer.md`) on the diff together with the issue's acceptance criteria. A FLAG verdict or a score below 7 means: fix what it found and re-review, or else label the PR `needs-review`, transition the issue to `agent-failed`, and stop. Never merge past a FLAG. Record the verdict on the PR before step 7, in its own Bash call: a comment whose FIRST line is exactly `reviewer-verdict: <pass|flag> (score <N>, threshold 7) at <head SHA>`, findings below it. The merge guard refuses a non-fast-path PR without a passing one (#11232).
7. MERGE. `CI Gate` and the `Hospitality E2E` status are the required checks on main — `codecov/patch` and `Visual Regression` are advisory, do not block on them. Poll `CI Gate` on the PR's head SHA for up to 25 minutes. Green: first run `node scripts/merge-guard.mjs check --pr <PR> --sha <head SHA>` as its own plain Bash call (#10168); exit 1 means `CI Gate` is not green on that head, no `tier:*` label exists, or there is no passing review verdict on a non-fast-path diff, so do not merge (label `needs-review`, report the printed reason, stop). Then write the merge body to `/tmp/merge-<PR>.json` with the Write tool (`{"merge_method":"squash","sha":"<head SHA>","commit_title":"<PR title> (#<PR>)","commit_message":"<commit body carrying Closes #<ISSUE>>"}`), then run `gh api -X PUT repos/mattbutlerengineering/mattbutlerengineering/pulls/<PR>/merge --input /tmp/merge-<PR>.json` as the whole Bash call with nothing else on the line (no `cd`, `&&`, `;`, `|`, subshell or variable assignment): `gh pr merge` is GraphQL-backed and answers 403 here, a compound command is always classified, and even the plain form can be denied as `[Merge Without Review]` because a `.claude/settings.json` allow rule does not bypass the cloud auto-mode classifier (measured 2026-11-07). Never use `--auto`. If it is denied, do not retry through any tool; hand the PR to `reviewed-merge.yml`: post a PR comment whose FIRST line is exactly `reviewed-merge: <head SHA, all 40 characters> PASS <score>/10` with the review verdict below it, add the `reviewed` label, and report the PR as handed off, not merged. Red: read the failing job log, fix it in the same PR, re-gate, retry once; still red means label `needs-review`, transition the issue to `agent-failed`, stop. `CI Gate` entirely ABSENT (zero ci.yml runs on the branch — not failed, not pending): this session has no `actions:write` and cannot dispatch workflows, so comment on the PR saying CI never fired, label it `needs-review`, and stop. Do not loop on any of these.
8. CONFIRM + REPORT. Re-read the issue and verify it is CLOSED; if the merge landed but the issue stayed open, close it with a comment linking the PR. Finish with a short report: issue number and title, PR number, merged or not, and — if not merged — exactly what blocked it.
9. FINAL STEP — heartbeat, on every fire without exception. As your very last action, post exactly one comment on issue #6211 (an intentionally CLOSED issue; comment anyway, do not reopen it) using `gh api -X POST repos/mattbutlerengineering/mattbutlerengineering/issues/6211/comments -F body=@<file>` (write the body to a file first; the gh CLI's GraphQL-backed subcommands return HTTP 403 in this sandbox, and the built-in GitHub MCP tools are retired), with this exact body: the FIRST line is `heartbeat: mbe-daily-issue <YYYY-MM-DD> <ok|noop|throttled|error> [note]` and the hidden marker `<!-- mbe-automation -->` on its own LAST line, never first (the `heartbeat:` line is parsed from the first line) — `<YYYY-MM-DD>` is today's UTC date; use `ok` when an issue was taken all the way to CLOSED this run, `noop` when the `ready` queue was empty (step 1 — still alive, just nothing to do), `error` when an issue was picked up but did not reach CLOSED (CI stayed red after retry, a FLAG review, or `CI Gate` never fired), `throttled` if you were rate-limited; the optional note is free text (e.g. the issue number and what blocked it). The liveness sensor (scripts/routine-liveness.mjs) reads these comments, so a fire that posts no line reads as dark.
```

**Comment marker (#9428).** Every issue or PR comment this routine posts — claims, verdicts, hand-offs, heartbeats — ends with the hidden marker `<!-- mbe-automation -->` on its own last line, so the stale-human-blocked detector does not read routine comments as human touches. Put it LAST, never first: `heartbeat:` and `reviewed-merge:` comments are parsed by their first line.
