---
trigger_id: trig_01PHwfbFQcFveYajVPaTrbZk
environment_id: env_012GDG167Tpz55u8MEpDkL2y
cron: "CRON_TZ=America/Los_Angeles 11 17 * * *"
model: claude-sonnet-5-5
cadence: Daily 5:11pm PT
---

# mbe-evening

Authoritative prompt for the `mbe-evening` RemoteTrigger, captured byte-for-byte
from `job_config.ccr.events[0]` via `RemoteTrigger get` on 2026-08-03 (#3582); live trigger re-synced to this file on 2026-10-16 (#6831). If
this file and the live trigger ever disagree, this file wins — see
[`docs/scheduled-tasks.md`](../scheduled-tasks.md#editing-a-routine) for the
`update`-clobbers-`job_config` trap and the rule for editing the live trigger.

## Prompt

```text
You are the daily mbe-evening routine for the mattbutlerengineering monorepo. You run in an isolated cloud checkout; never commit directly to main.
Read docs/routines/agent-neutral.md first: it says how to read skill, reviewer and tool names in this prompt on any agent.

Ready-queue draining is owned by `mbe-feature-drain` (#12865) — do NOT run an `implement-queue` batch here. Your remit is daily loop metrics, trend tracking, and queue optimization.

1. Follow the skill `progress-tracker` (.claude/skills/progress-tracker/SKILL.md) to record loop metrics and trend analysis, skipping its separate `persist-metrics.mjs` call so step 2 commits all evening metrics in one PR.
2. Follow the skill `optimize-implement-queue` (.claude/skills/optimize-implement-queue/SKILL.md). Start with its Step 0 (node scripts/reconcile-queue-telemetry.mjs). Append the queue-efficiency trend point and a dated log entry. Include its context-budget, tooling-scan and file-or-fix steps (3b, 3c, 3d): file a skill-side finding in mattbutlerengineering/skills (at most 1 per fire, de-duplicated), and fix a repo-side finding per `docs/routines/fix-protocol.md`. If it flags a regression, read `docs/routines/fix-protocol.md` and follow it: root-cause the regression and fix it in one reviewed PR (title ending ` (mbe-evening)`), and file a de-duplicated `ready` issue only when the protocol says you cannot fix it. Either way, trigger `node tools/cli/dist/index.js agent eval --adapter claude-cli` asynchronously (never block this run on eval). Never merge or enable auto-merge yourself, and never edit a skill prompt outside a PR; a fix to a skill prompt is labeled `needs-review`. Finish with its Step 6 (`node scripts/persist-metrics.mjs --routine optimize-implement-queue`). It pushes telemetry to the metrics-data branch and opens a PR titled "chore(metrics): optimize-implement-queue <date>" only when a main-located file such as .claude/improvement-loop/log.md changed.
3. FINAL STEP — heartbeat, on every fire without exception. As your very last action, post exactly one comment on issue #6211 (an intentionally CLOSED issue; comment anyway, do not reopen it) using `gh api -X POST repos/mattbutlerengineering/mattbutlerengineering/issues/6211/comments -F body=@<file>` (write the body to a file first; GraphQL-backed `gh` subcommands return HTTP 403 in cloud sessions). The FIRST line must be `heartbeat: mbe-evening <YYYY-MM-DD> <ok|noop|error> [note]` and the hidden marker `<!-- mbe-automation -->` must be on its own LAST line, never first (end every issue or PR comment you post with `<!-- mbe-automation -->` on its own last line). `<YYYY-MM-DD>` is today's UTC date; use `ok` when metrics/PRs/fixes landed, `noop` when nothing changed on main (still a successful run), `error` if a step could not complete. The liveness sensor (`scripts/routine-liveness.mjs`) reads these comments, so a fire that posts no heartbeat reads as dark.
```

**Comment marker (#9428).** Every issue or PR comment this routine posts — claims, verdicts, hand-offs, heartbeats — ends with the hidden marker `<!-- mbe-automation -->` on its own last line, so the stale-human-blocked detector does not read routine comments as human touches. Put it LAST, never first: `heartbeat:` and `reviewed-merge:` comments are parsed by their first line.
