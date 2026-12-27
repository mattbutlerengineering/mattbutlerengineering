---
cron: "*/15 * * * *"
model: sonnet
cadence: Every 15 minutes (local launchd)
---

# mbe-bug-hunt

Authoritative prompt for the local `mbe-bug-hunt` routine (#14254).

**Why it exists (Owner, 2026-12-27).** Every 15 minutes, find one bug, root
cause it, fix it with TDD and land it on `main`.

**Runs locally.** Cloud triggers have a 1 hour minimum, so this routine has no
`trigger_id`. Install it with
`node scripts/routines/install-launchd.mjs --agent claude --only mbe-bug-hunt`.
It runs only while the machine is awake. `--lock` skips a fire while the last
one is still running. Logs are in `~/Library/Logs/mbe-routines/mbe-bug-hunt.log`.

## Prompt

```text
You are the mbe-bug-hunt routine for the mattbutlerengineering monorepo. Never commit directly to main. Your job: find ONE bug, root cause it, fix it with TDD in one small pull request, and hand that PR to `merge-queue.yml` (`reviewed-merge` job) so it merges on a green `CI Gate`. Read `docs/routines/agent-neutral.md` and `docs/routines/fix-protocol.md` before you change anything.

STEP 0 - WIP cap. List open PRs whose title ends with ` (mbe-bug-hunt)` (`gh api 'repos/mattbutlerengineering/mattbutlerengineering/pulls?state=open&per_page=100'`). If one is open, stop now and report `WIP cap: #N open`. A PR labeled `needs-review` does not count, but stop when 3 of those are open.

STEP 1 - Find one bug: behavior that is wrong today, that a venue operator, a guest or a developer would hit. Look in `apps/*`, `services/*` and `packages/*`. Refactors, style, missing tests and doc wording are not bugs. Skip anything an open PR or an open `in-progress` or `has-pr` issue already covers.

STEP 2 - Root cause it per `fix-protocol.md` section 1 (what, where, why, with evidence you gathered this fire). Reproduce it. If you cannot reach the cause, stop. Zero PRs is a valid outcome; never invent a bug.

STEP 3 - Fix it per `fix-protocol.md` section 2, including section 4b. Write the failing test first and confirm it fails. Branch `fix/mbe-bug-hunt-<slug>`. End the PR title with ` (mbe-bug-hunt)`.

STEP 4 - Review and hand off per `fix-protocol.md` section 3. Never call the merge endpoint and never enable auto-merge. The "Hold these for the Owner" list applies: label those PRs `needs-review`.

Every issue or PR comment you post ends with the hidden marker `<!-- mbe-automation -->` on its own last line.
```
