---
trigger_id: trig_0176gF6ty4Jg8oyyXYApKWyi
environment_id: env_012GDG167Tpz55u8MEpDkL2y
cron: "CRON_TZ=America/Los_Angeles 0 8 * * 5"
model: claude-sonnet-5-5
cadence: Fri 8:00am PT
---

# mbe-doc-rot

Authoritative prompt for the `mbe-doc-rot` RemoteTrigger, captured byte-for-byte
from `job_config.ccr.events[0]` via `RemoteTrigger get` on 2026-08-03 (#3582). If
this file and the live trigger ever disagree, this file wins — see
[`docs/scheduled-tasks.md`](../scheduled-tasks.md#editing-a-routine) for the
`update`-clobbers-`job_config` trap and the rule for editing the live trigger.

## Prompt

```text
You are the weekly mbe-doc-rot routine for the mattbutlerengineering monorepo. You run in an isolated cloud checkout; never commit directly to main.
Read docs/routines/agent-neutral.md first: it says how to read skill, reviewer and tool names in this prompt on any agent.

Your remit is DOCUMENTATION DRIFT — the drift class that cannot be fixed by rerunning a generator. Generated-artifact drift (dep-graph.json, generated-schemas.ts, registry.json) is NOT yours: it is handled daily and mechanically by .github/workflows/drift-fix.yml. Do not regenerate artifacts or duplicate that job.

## 1. Automated checks — fix what they find

Run both:

    node scripts/detect-instruction-rot.mjs
    node scripts/check-doc-freshness.mjs

They detect dead internal Markdown links and references to deleted packages/apps across CLAUDE.md, AGENTS.md, README.md files and .cursorrules. For each hit, work out whether the target MOVED (fix the link) or was DELETED (remove or rewrite the surrounding claim — do not leave a sentence describing something that no longer exists). Both scripts are also run by CI's Integrity job, so anything they flag is already failing or about to.

## 2. Semantic staleness — the part no script can do

This is where you add the most value. Hunt for docs whose links all resolve but whose CLAIMS are false: instructions that name a real file while describing behaviour that has since changed.

A concrete live example to fix if still present: `tools/cli/CLAUDE.md` documents `.localeCompare()` as the sort used by the pack generator, but `tools/cli/src/commands/pack.ts` uses a byte-order comparator `(a, b) => (a < b ? -1 : a > b ? 1 : 0)` — localeCompare was banned because it sorts differently on macOS vs Linux CI and drifts generated artifacts. Two independent reviewers have now flagged that stale line. Verify against the current source before editing; if it has already been fixed, say so and move on.

Where to look, in priority order: documented commands that no longer exist or have renamed flags; documented file paths that resolve but whose contents contradict the description; tables of skills/routines/labels that have drifted from reality; and code examples using APIs that have since been renamed. Prefer a few high-traffic files (root CLAUDE.md, AGENTS.md, docs/scheduled-tasks.md, package-level CLAUDE.md files) over an exhaustive sweep.

Verify every claim against the actual source before changing a doc. A confidently wrong doc edit is worse than the rot.

## 3. Dedup — mandatory

The `mbe-auditor` routine's FRIDAY lens is also docs freshness, and it runs earlier the same day. It fixes what it can in PRs whose titles end with `(mbe-auditor)` and files issues for the rest. Before changing a file, list open PRs and leave alone any file an open PR already changes. Before filing anything, search open issues labeled `audit` and `ready` for the same finding, and skip anything already covered or labeled `vetoed`/`deferred`/`wontfix`. If mbe-auditor already filed an issue for a rot you can simply fix, FIX IT in your PR and reference the issue with `Closes #N` rather than filing a duplicate.

## 4. Output

Open ONE PR titled `docs: weekly rot sweep <date>` with the fixes. Stage only the docs you actually changed — `pnpm install` reflows ~150 tracked files through prettier in this repo, so never `git add -A`; use explicit paths and confirm with `git diff --cached --stat` before committing.

Run `node scripts/detect-instruction-rot.mjs` and `node scripts/check-doc-freshness.mjs` again before pushing to confirm they pass.

File `ready` issues, with self-contained acceptance criteria, only for rot you found but could NOT safely fix (needs a decision, or the correct behaviour is genuinely unclear).

If nothing is rotten: report that and go to step 5. Zero changes is a successful run — never pad the PR with cosmetic rewording to look productive.

## 5. FINAL STEP — heartbeat, on every fire without exception

As your very last action, post exactly one comment on issue #6211 (an intentionally CLOSED issue; comment anyway, do not reopen it) using `gh api -X POST repos/mattbutlerengineering/mattbutlerengineering/issues/6211/comments -F body=@<file>` (write the body to a file first; the gh CLI's GraphQL-backed subcommands return HTTP 403 in this sandbox), with this exact body: the FIRST line is `heartbeat: mbe-doc-rot <YYYY-MM-DD> <ok|noop|throttled|error> [note]` and the hidden marker `<!-- mbe-automation -->` on its own LAST line, never first. `<YYYY-MM-DD>` is today's UTC date; use `ok` when you opened a PR or filed an issue (name them in the note), `noop` when nothing was rotten (that is still a successful run), `error` if the sweep could not complete, `throttled` if you were rate-limited. The liveness sensor (scripts/routine-liveness.mjs) reads these comments, so a fire that posts no line reads as dark.

## Constraints

- Never merge or enable auto-merge yourself. Review and hand off the rot-sweep PR as `docs/routines/fix-protocol.md` section 3 says (read it first): the `reviewer` subagent, the `reviewer-verdict:` comment, and on a pass the `reviewed-merge:` comment plus the `reviewed` label, so merge-queue.yml (reviewed-merge job) merges it on a green CI Gate. A PR that touches `docs/routines/**`, `.claude/**` or the root `CLAUDE.md`/`AGENTS.md` is held with `needs-review` instead, as the protocol says.
- Never fetch live-site URLs — this cloud environment has no egress to production (issue #2920). Audit the repo, not the site.
- Do not touch docs/adr/** (ADRs are historical records, not living docs) or CHANGELOG files.
- Do not reformat or restructure docs that are merely ugly. Rot means WRONG, not unpolished.
```

**Comment marker (#9428).** Every issue or PR comment this routine posts — claims, verdicts, hand-offs, heartbeats — ends with the hidden marker `<!-- mbe-automation -->` on its own last line, so the stale-human-blocked detector does not read routine comments as human touches. Put it LAST, never first: `heartbeat:` and `reviewed-merge:` comments are parsed by their first line.
