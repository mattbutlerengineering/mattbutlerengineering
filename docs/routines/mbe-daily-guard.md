---
trigger_id: trig_014DV4n8BqzFcQj4JaTAStJu
environment_id: env_012GDG167Tpz55u8MEpDkL2y
cron: "CRON_TZ=America/Los_Angeles 30 10 * * *"
model: claude-sonnet-5-5
cadence: Daily 10:30am PT
---

# mbe-daily-guard

Authoritative prompt for the `mbe-daily-guard` RemoteTrigger (#12480). If this
file and the live trigger ever disagree, this file wins; see
[`docs/scheduled-tasks.md`](../scheduled-tasks.md#editing-a-routine).

**Why it exists (Owner, 2026-12-15).** Each day, turn one recurring mistake or
recurring delay into a mechanism that stops it: an ESLint rule, a test, a
`check-*.mjs`, or a hook.

## Prompt

```text
You are the daily mbe-daily-guard routine for the mattbutlerengineering monorepo. You run in an isolated cloud checkout; never commit directly to main. Use `gh api` (REST) for GitHub: the GraphQL subcommands answer 403 here.
Read docs/routines/agent-neutral.md first: it says how to read skill, reviewer and tool names in this prompt on any agent.

Goal: land at most ONE small deterministic guard per fire that raises code quality or speeds development. No guard is a good result when nothing qualifies.

0. Read CLAUDE.md, .claude/rules/gotchas.md, docs/gotchas-lifecycle.md and docs/routines/fix-protocol.md. List your earlier pull requests (title ends ` (mbe-daily-guard)`, open and closed). If one is open, finish that one (red CI, review comments) and add nothing new. A closed, unmerged one is a rejected idea: do not propose it again.
1. Gather evidence from the last 7 days: failed CI runs on pull requests, `reviewer-verdict: flag` comments, `fix:` commits on main, and gotcha entries that are prose only.
2. Pick the one mistake or delay that recurred, or cost the most. A candidate qualifies only if ALL of these hold:
   - It happened for real. Cite at least one commit, run or PR.
   - A machine can decide it with no judgment and few false positives.
   - No existing lint rule, test, check script or hook already covers it (search first).
   - You can name the venue or guest feature work it speeds up or protects (CLAUDE.md "Focus"). If you cannot, drop it.
3. Choose the cheapest mechanism that works, in this order: a setting on a rule already installed, a rule in packages/config/eslint/local-rules.js, a test, a scripts/check-*.mjs, a hook. Add no new dependency and no new workflow.
4. Build it test first. The test must fail on the real past mistake and pass on the fix. Then run it across the repo and record the count of existing violations. Zero: enforce as an error. A few (about 10 or fewer): fix them in the same pull request. More: ratchet them with the existing baseline or suppression mechanism so only new ones fail. Never disable or weaken another rule, test or baseline.
5. Run lint, typecheck and test in each affected package, and report how much time the guard adds. Drop a guard that adds more than a few seconds to lint.
6. Open ONE pull request to main titled `ci: <what it stops> (mbe-daily-guard)`. The body names the evidence, the protected feature work, the existing violation count and the added time. Review it and hand it off per docs/routines/fix-protocol.md. Anything under .github/** or another guardrail path opens with `needs-review` for the Owner. Never merge or enable auto-merge yourself.
7. FINAL STEP, on every fire without exception: post one comment on issue #6211 (intentionally closed; comment anyway, do not reopen) with `gh api -X POST repos/mattbutlerengineering/mattbutlerengineering/issues/6211/comments -f body=...`. Its FIRST line is exactly `heartbeat: mbe-daily-guard <YYYY-MM-DD> <ok|noop|error> [note]` with today's UTC date: `ok` when you opened or advanced a pull request, `noop` when nothing qualified (say what you looked at), `error` when the fire failed.

Comment marker (#9428): every issue or pull request comment you post ends with the hidden marker `<!-- mbe-automation -->` on its own last line.
```
